import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { describe, test } from "node:test";
import { pool } from "../src/database/database.js";
import { redis } from "../src/database/redis.js";
import { dispatchOrder } from "../src/services/dispatch.service.js";
import { publishOrderChange } from "../src/services/tracking.service.js";
import { closeStreams } from "../src/utils/sse.js";
import { baseUrl, request } from "./helpers/app.js";
import {
    accept,
    createAcceptedOrder,
    createActors,
    createReadyOrder,
    moveRider,
    pay,
    placeOrder,
    setStatus,
    waitFor,
    waitForOffer,
} from "./helpers/dispatch.js";

const KM_PER_DEGREE = 111.2;

let lat = 50;
const newPlace = () => ({ lat: (lat += 1), lng: 10 });

const listenersOf = async (channel) => {
    const [, count] = await redis.pubsub("NUMSUB", channel);
    return Number(count);
};

const track = async (order, { token }, url = baseUrl) => {
    const connection = new AbortController();
    const response = await fetch(`${url}/api/orders/${order.id}/track`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: connection.signal,
    });
    const updates = [];

    const read = async () => {
        const decoder = new TextDecoder();
        let text = "";
        for await (const chunk of response.body) {
            text += decoder.decode(chunk, { stream: true });
            const messages = text.split("\n\n");
            text = messages.pop();
            updates.push(...messages.map((message) => JSON.parse(message.slice("data: ".length))));
        }
        return "closed by the server";
    };

    return {
        response,
        updates,
        end: read().catch(() => "closed by the customer"),
        leave: () => connection.abort(),
        close: async () => {
            connection.abort();
            await waitFor(async () => !(await listenersOf(`order:${order.id}`)), "the server to stop listening");
        },
        waitFor: (isRight) => waitFor(() => updates.find(isRight), "an update", 5),
    };
};

const acceptOrder = async (order, rider) => {
    await dispatchOrder(order.id);
    return accept(rider, (await waitForOffer(rider)).offer_id);
};

const createAcceptedDelivery = async () => {
    const actors = await createActors(newPlace());
    const order = await createReadyOrder(actors);
    await acceptOrder(order, actors.riders[0]);
    return { ...actors, order, rider: actors.riders[0] };
};

describe("live tracking", () => {
    test("starts with the current state", async () => {
        const actors = await createActors(newPlace());
        const order = await placeOrder(actors);
        const tracking = await track(order, actors.customer);
        const first = await tracking.waitFor(() => true);
        await tracking.close();

        assert.equal(tracking.response.status, 200);
        assert.equal(tracking.response.headers.get("content-type"), "text/event-stream");
        assert.deepEqual(first, { order_id: order.id, status: "PLACED", rider: null, eta_minutes: null });
    });

    test("sends every change of the order, and closes after the last one", async () => {
        const actors = await createActors(newPlace());
        const [rider] = actors.riders;
        const order = await placeOrder(actors);
        const tracking = await track(order, actors.customer);
        const waitForStatus = (status) => tracking.waitFor((update) => update.status === status);

        await waitForStatus("PLACED");
        await pay(order);
        await waitForStatus("ACCEPTED");
        await setStatus(order, "READY", actors.restaurant);
        await waitForStatus("READY");
        await acceptOrder(order, rider);
        await tracking.waitFor((update) => update.status === "READY" && update.rider);
        await setStatus(order, "PICKED_UP", rider);
        await waitForStatus("PICKED_UP");
        await setStatus(order, "DELIVERED", rider);

        assert.equal(await tracking.end, "closed by the server");
        assert.deepEqual(
            tracking.updates.map(({ status }) => status),
            ["PLACED", "ACCEPTED", "READY", "READY", "PICKED_UP", "DELIVERED"]
        );
        assert.deepEqual(tracking.updates.at(-1), {
            order_id: order.id,
            status: "DELIVERED",
            rider: null,
            eta_minutes: null,
        });
    });

    test("sends every new location with an ETA that fits the way that's left", async () => {
        const actors = await createActors(newPlace());
        const [rider] = actors.riders;
        const order = await createReadyOrder(actors);
        const kmFromRestaurant = ({ north = 0, east = 0 }) => ({
            lat: actors.restaurant.lat + north / KM_PER_DEGREE,
            lng: actors.restaurant.lng + east / (KM_PER_DEGREE * Math.cos((actors.restaurant.lat * Math.PI) / 180)),
        });
        const moveTo = async (distances) => {
            const location = kmFromRestaurant(distances);
            await request("POST", `/api/riders/${rider.id}/location`, { token: rider.token, body: location });
            return location;
        };
        const customer = kmFromRestaurant({ east: 2 });
        await pool.query("UPDATE orders SET drop_lat = $1, drop_lng = $2 WHERE id = $3", [
            customer.lat,
            customer.lng,
            order.id,
        ]);
        await moveTo({ north: 1 });
        await acceptOrder(order, rider);
        const tracking = await track(order, actors.customer);

        const etaAfterMovingTo = async (distances) => {
            const { lat, lng } = await moveTo(distances);
            const update = await tracking.waitFor(({ rider }) => rider?.lat === lat && rider.lng === lng);
            return update.eta_minutes;
        };

        assert.equal((await tracking.waitFor(() => true)).eta_minutes, 10.6);
        assert.equal(await etaAfterMovingTo({ north: 0.5 }), 8.9);
        assert.equal(await etaAfterMovingTo({ north: 0 }), 7.1);

        await setStatus(order, "PICKED_UP", rider);
        assert.equal((await tracking.waitFor(({ status }) => status === "PICKED_UP")).eta_minutes, 7.1);
        assert.equal(await etaAfterMovingTo({ east: 1 }), 3.5);
        assert.equal(await etaAfterMovingTo({ east: 2 }), 0);
        await tracking.close();
    });

    test("works when the rider and the customer are on different servers", async () => {
        const { order, rider, customer, restaurant } = await createAcceptedDelivery();
        const secondServer = fork(new URL("./helpers/secondServer.js", import.meta.url));
        const [port] = await once(secondServer, "message");
        const tracking = await track(order, customer, `http://localhost:${port}`);
        await tracking.waitFor(() => true);

        await moveRider(rider, restaurant, 3);
        await tracking.waitFor((update) => update.rider?.lat === restaurant.lat + 3 / KM_PER_DEGREE);
        await setStatus(order, "PICKED_UP", rider);
        await tracking.waitFor(({ status }) => status === "PICKED_UP");
        await tracking.close();
        secondServer.kill();
    });

    test("has no location and no ETA for a rider who has been silent for 60 seconds", async () => {
        const { order, rider, customer } = await createAcceptedDelivery();
        const tracking = await track(order, customer);
        await tracking.waitFor((update) => update.rider && update.eta_minutes > 0);

        await redis.zadd("riders:last_seen", Date.now() - 61000, rider.id);
        await publishOrderChange(order.id);
        const update = await tracking.waitFor((update) => !update.rider);
        await tracking.close();

        assert.deepEqual(update, { order_id: order.id, status: "READY", rider: null, eta_minutes: null });
    });

    test("sends the current state again every 15 seconds, so a lost message repairs itself", async (t) => {
        t.mock.timers.enable({ apis: ["setInterval"] });
        const actors = await createActors(newPlace());
        const order = await createAcceptedOrder(actors);
        const tracking = await track(order, actors.customer);
        await tracking.waitFor(() => true);
        await pool.query("UPDATE orders SET status = 'READY' WHERE id = $1", [order.id]);

        t.mock.timers.tick(14999);
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(tracking.updates.map(({ status }) => status), ["ACCEPTED"]);

        t.mock.timers.tick(1);
        await tracking.waitFor(({ status }) => status === "READY");
        await tracking.close();
    });

    test("sends one message and closes when the order is already over", async () => {
        const actors = await createActors(newPlace());
        const order = await createAcceptedOrder(actors);
        await setStatus(order, "CANCELLED", actors.restaurant);
        const tracking = await track(order, actors.customer);

        assert.equal(await tracking.end, "closed by the server");
        assert.deepEqual(tracking.updates, [
            { order_id: order.id, status: "CANCELLED", rider: null, eta_minutes: null },
        ]);
    });

    test("stops listening once the last customer has left, without logging an error", async (t) => {
        const print = t.mock.method(console, "error");
        const { order, rider, customer } = await createAcceptedDelivery();
        const channels = [`order:${order.id}`, `rider:${rider.id}`];
        const countListeners = () => Promise.all(channels.map(listenersOf));
        const trackings = await Promise.all([track(order, customer), track(order, customer)]);
        await Promise.all(trackings.map((tracking) => tracking.waitFor(() => true)));
        assert.deepEqual(await countListeners(), [1, 1]);

        trackings[0].leave();
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.deepEqual(await countListeners(), [1, 1]);

        trackings[1].leave();
        await waitFor(async () => (await countListeners()).every((count) => count === 0), "nobody listening");
        assert.equal(print.mock.callCount(), 0);
    });

    test("leaves nothing running when the customer disconnects right away", async (t) => {
        const { order, customer } = await createAcceptedDelivery();
        const query = pool.query.bind(pool);
        t.mock.method(pool, "query", async (...args) => {
            await new Promise((resolve) => setTimeout(resolve, 100));
            return query(...args);
        });
        const connection = new AbortController();
        const answer = fetch(`${baseUrl}/api/orders/${order.id}/track`, {
            headers: { Authorization: `Bearer ${customer.token}` },
            signal: connection.signal,
        });
        setTimeout(() => connection.abort(), 30);
        await assert.rejects(answer);
        await new Promise((resolve) => setTimeout(resolve, 500));

        assert.equal(await listenersOf(`order:${order.id}`), 0);
    });

    test("ends every open connection when the server stops", async () => {
        const { order, customer } = await createAcceptedDelivery();
        const tracking = await track(order, customer);
        await tracking.waitFor(() => true);
        closeStreams();

        assert.equal(await tracking.end, "closed by the server");
    });

    test("never breaks the request that changes the order", async (t) => {
        const { order, rider } = await createAcceptedDelivery();
        const redisError = new Error("redis is down");
        t.mock.method(redis, "publish", async () => {
            throw redisError;
        });
        const print = t.mock.method(console, "error", () => {});
        const { status, body } = await setStatus(order, "PICKED_UP", rider);

        assert.equal(status, 200);
        assert.equal(body.status, "PICKED_UP");
        assert.deepEqual(print.mock.calls[0].arguments, ["[PUBSUB - publish]", redisError]);
    });
});

describe("who can track an order", () => {
    test("its customer, restaurant and rider", async () => {
        const { order, customer, restaurant, rider } = await createAcceptedDelivery();

        for (const person of [customer, restaurant, rider]) {
            const tracking = await track(order, person);
            assert.equal(tracking.response.status, 200);
            await tracking.close();
        }
    });

    test("nobody else, and they get a normal error", async () => {
        const actors = await createActors(newPlace(), { customers: 2 });
        const { token } = actors.customers[1];
        const ownToken = actors.customer.token;
        const order = await placeOrder(actors);
        const refused = [
            ["someone else's order", `${order.id}/track`, { token }, 403, "You can't see this order"],
            ["an unknown order", `${randomUUID()}/track`, { token }, 404, "Order not found"],
            ["an invalid id", "abc/track", { token }, 400, "Invalid fields: id"],
            ["no token", `${order.id}/track`, {}, 401, "Log in first"],
            ["a wrong token", `${order.id}/track`, { token: "abc" }, 401, "Your token is invalid or has expired"],
            ["a token in the URL", `${order.id}/track?token=${ownToken}`, {}, 401, "Log in first"],
        ];

        for (const [name, path, options, status, message] of refused) {
            const answer = await request("GET", `/api/orders/${path}`, options);
            assert.equal(answer.status, status, name);
            assert.equal(answer.body.error.message, message, name);
        }
    });
});
