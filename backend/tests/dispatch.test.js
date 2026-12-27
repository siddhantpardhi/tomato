import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { Queue } from "bullmq";
import { pool } from "../src/database/database.js";
import { redis } from "../src/database/redis.js";
import { findOrdersWithoutRider, updateOrderStatus } from "../src/models/order.model.js";
import { startDispatch } from "../src/queues/dispatch.queue.js";
import { dispatchOrder } from "../src/services/dispatch.service.js";
import { request } from "./helpers/app.js";
import {
    accept,
    createAcceptedOrder,
    createActors,
    createReadyOrder,
    endOffer,
    moveRider,
    offersOf,
    setStatus,
    slotsOf,
    waitFor,
    waitForOffer,
} from "./helpers/dispatch.js";

let lat = -60;
const newPlace = () => ({ lat: (lat += 1), lng: 10 });

const riderOf = async (order) => {
    const { rows } = await pool.query("SELECT rider_id FROM orders WHERE id = $1", [order.id]);
    return rows[0].rider_id;
};

describe("dispatch", () => {
    let stopDispatch;

    before(() => {
        stopDispatch = startDispatch();
    });
    after(() => stopDispatch());

    describe("a READY order", () => {
        test("is offered to the nearest rider who is online and has a free slot", async () => {
            const actors = await createActors(newPlace(), { riders: 5 });
            const [far, nearest, full, offline, tooFar] = actors.riders;
            await moveRider(far, actors.restaurant, 2);
            await moveRider(nearest, actors.restaurant, 1);
            await moveRider(full, actors.restaurant, 0.5);
            await moveRider(offline, actors.restaurant, 0.2);
            await moveRider(tooFar, actors.restaurant, 5.1);
            await pool.query("UPDATE riders SET slots_used = capacity WHERE user_id = $1", [full.id]);
            await redis.zadd("riders:last_seen", Date.now() - 61000, offline.id);

            const order = await createReadyOrder(actors);
            const offer = await waitForOffer(nearest);
            const { status, body } = await request("GET", `/api/riders/${nearest.id}/offers`, {
                token: nearest.token,
            });

            assert.equal(status, 200);
            assert.deepEqual(body, { offers: [{ offer_id: offer.offer_id, order_id: order.id }] });
            for (const rider of [far, full, offline, tooFar]) assert.deepEqual(await offersOf(rider), []);
            assert.equal(await slotsOf(nearest), 1);
        });

        test("waits when no rider is within 5 km, and is offered once one comes closer", async () => {
            const actors = await createActors(newPlace());
            const [rider] = actors.riders;
            await moveRider(rider, actors.restaurant, 5.1);

            const order = await createReadyOrder(actors);
            await dispatchOrder(order.id);
            assert.deepEqual(await offersOf(rider), []);

            await moveRider(rider, actors.restaurant, 4.9);
            assert.equal((await waitForOffer(rider)).order_id, order.id);
        });

        test("waits when the only rider is full, and is offered once they deliver", async () => {
            const actors = await createActors(newPlace(), { capacity: 1 });
            const [rider] = actors.riders;
            const first = await createReadyOrder(actors);
            await accept(rider, (await waitForOffer(rider)).offer_id);

            const second = await createReadyOrder(actors);
            await dispatchOrder(second.id);
            assert.deepEqual(await offersOf(rider), []);

            await setStatus(first, "PICKED_UP", rider);
            await dispatchOrder(second.id);
            assert.deepEqual(await offersOf(rider), []);

            await setStatus(first, "DELIVERED", rider);
            assert.equal((await waitForOffer(rider)).order_id, second.id);
            assert.equal(await slotsOf(rider), 1);
        });

        test("is found by the sweep when its job is lost", async () => {
            const actors = await createActors(newPlace());
            const order = await createAcceptedOrder(actors);
            await updateOrderStatus({ orderId: order.id, from: ["ACCEPTED"], to: "READY" });

            assert.equal((await waitForOffer(actors.riders[0])).order_id, order.id);
        });

        test("is READY even when the queue is down", async (t) => {
            const actors = await createActors(newPlace());
            const order = await createAcceptedOrder(actors);
            const queueError = new Error("the queue is down");
            const add = t.mock.method(Queue.prototype, "addBulk", async () => {
                throw queueError;
            });
            const print = t.mock.method(console, "error", () => {});
            const { status, body } = await setStatus(order, "READY", actors.restaurant);
            add.mock.restore();

            assert.equal(status, 200);
            assert.equal(body.status, "READY");
            assert.deepEqual(print.mock.calls[0].arguments, ["[DISPATCH QUEUE - queueOrders]", queueError]);
            assert.equal((await waitForOffer(actors.riders[0])).order_id, order.id);
        });

        test("isn't tried again after 30 minutes", async () => {
            const actors = await createActors(newPlace(), { riders: 0 });
            const orders = [await createReadyOrder(actors), await createReadyOrder(actors)];
            const setReadyTime = (order, minutes) =>
                pool.query(
                    `UPDATE order_status_changes SET created_at = now() - make_interval(mins => $2)
                     WHERE order_id = $1 AND status = 'READY'`,
                    [order.id, minutes]
                );
            await setReadyTime(orders[0], 29);
            await setReadyTime(orders[1], 31);
            const waiting = await findOrdersWithoutRider();

            assert.ok(waiting.includes(orders[0].id));
            assert.ok(!waiting.includes(orders[1].id));
        });
    });

    describe("two orders with the same nearest rider", () => {
        const readyAtOnce = async (capacity) => {
            const actors = await createActors(newPlace(), { riders: 2, capacity });
            const [near, far] = actors.riders;
            await moveRider(near, actors.restaurant, 0.4);
            await moveRider(far, actors.restaurant, 1.2);
            await Promise.all([createReadyOrder(actors), createReadyOrder(actors)]);
            await waitFor(async () => (await slotsOf(near)) + (await slotsOf(far)) === 2, "two offers");
            return [(await offersOf(near)).length, (await offersOf(far)).length];
        };

        test("both go to that rider if they have two free slots", async () => {
            assert.deepEqual(await readyAtOnce(2), [2, 0]);
        });

        test("one goes to the next rider if they have one free slot", async () => {
            assert.deepEqual(await readyAtOnce(1), [1, 1]);
        });
    });

    describe("an offer", () => {
        test("gives the order to the rider who accepts it", async () => {
            const actors = await createActors(newPlace());
            const [rider] = actors.riders;
            const order = await createReadyOrder(actors);
            const offer = await waitForOffer(rider);
            const { status, body } = await accept(rider, offer.offer_id);

            assert.equal(status, 200);
            assert.deepEqual(body, { ...order, status: "READY", rider_id: rider.id });
            assert.deepEqual(await offersOf(rider), []);
            assert.equal(await slotsOf(rider), 1);
            assert.equal((await request("GET", `/api/orders/${order.id}`, { token: rider.token })).status, 200);
        });

        test("ends after 30 seconds", async () => {
            const actors = await createActors(newPlace());
            await createReadyOrder(actors);
            const { offer_id: offerId } = await waitForOffer(actors.riders[0]);
            const { rows } = await pool.query(
                "SELECT extract(epoch FROM expires_at - created_at)::float8 AS seconds FROM offers WHERE id = $1",
                [offerId]
            );

            assert.equal(rows[0].seconds, 30);
        });

        test("accepted too late gets a 409, and the order moves to the next rider", async () => {
            const actors = await createActors(newPlace(), { riders: 2 });
            const [first, second] = actors.riders;
            await moveRider(first, actors.restaurant, 1);
            await moveRider(second, actors.restaurant, 2);
            const order = await createReadyOrder(actors);
            const { offer_id: offerId } = await waitForOffer(first);

            await endOffer(offerId);
            const tooLate = await accept(first, offerId);
            const offersAfterwards = await offersOf(first);
            const nextOffer = await waitForOffer(second);
            const stillTooLate = await accept(first, offerId);

            for (const { status, body } of [tooLate, stillTooLate]) {
                assert.equal(status, 409);
                assert.deepEqual(body.error, {
                    code: "OFFER_NOT_AVAILABLE",
                    message: "This offer is no longer open",
                    details: null,
                });
            }
            assert.deepEqual(offersAfterwards, []);
            assert.equal(await riderOf(order), null);
            assert.equal(await slotsOf(first), 0);

            assert.equal((await accept(second, nextOffer.offer_id)).status, 200);
            assert.equal(await riderOf(order), second.id);
        });

        test("comes back to the same rider when there is nobody else", async () => {
            const actors = await createActors(newPlace());
            const [rider] = actors.riders;
            const order = await createReadyOrder(actors);
            const firstOffer = await waitForOffer(rider);
            await endOffer(firstOffer.offer_id);
            const secondOffer = await waitForOffer(rider);

            assert.notEqual(secondOffer.offer_id, firstOffer.offer_id);
            assert.equal(secondOffer.order_id, order.id);
            assert.equal(await slotsOf(rider), 1);
        });

        test("goes round to everyone before anyone gets it twice", async () => {
            const actors = await createActors(newPlace(), { riders: 3 });
            await Promise.all(actors.riders.map((rider, index) => moveRider(rider, actors.restaurant, index + 1)));
            await createReadyOrder(actors);

            for (const rider of [...actors.riders, actors.riders[0]]) {
                const { offer_id: offerId } = await waitForOffer(rider);
                await endOffer(offerId);
            }
        });
    });

    describe("a cancelled order", () => {
        test("closes its open offer, and the slot is free again", async () => {
            const actors = await createActors(newPlace());
            const [rider] = actors.riders;
            const order = await createReadyOrder(actors);
            const { offer_id: offerId } = await waitForOffer(rider);
            await setStatus(order, "CANCELLED", actors.restaurant);

            assert.deepEqual(await offersOf(rider), []);
            assert.equal((await accept(rider, offerId)).status, 409);
            assert.equal(await slotsOf(rider), 0);
            assert.equal(await riderOf(order), null);
        });

        test("frees the slot of the rider who accepted it", async () => {
            const actors = await createActors(newPlace());
            const [rider] = actors.riders;
            const order = await createReadyOrder(actors);
            await accept(rider, (await waitForOffer(rider)).offer_id);
            await setStatus(order, "CANCELLED", actors.restaurant);
            await setStatus(order, "CANCELLED", actors.restaurant);

            assert.equal(await slotsOf(rider), 0);
        });

        test("is never offered", async () => {
            const actors = await createActors(newPlace());
            const order = await createAcceptedOrder(actors);
            await setStatus(order, "CANCELLED", actors.restaurant);
            await dispatchOrder(order.id);

            assert.deepEqual(await offersOf(actors.riders[0]), []);
        });
    });

    describe("a refused request", () => {
        test("another rider's offer, or one that doesn't exist, gets a 404", async () => {
            const actors = await createActors(newPlace(), { riders: 2 });
            const [rider, otherRider] = actors.riders;
            await moveRider(rider, actors.restaurant, 1);
            await moveRider(otherRider, actors.restaurant, 2);
            await createReadyOrder(actors);
            const { offer_id: offerId } = await waitForOffer(rider);

            for (const id of [offerId, randomUUID()]) {
                const { status, body } = await accept(otherRider, id);
                assert.equal(status, 404);
                assert.equal(body.error.message, "Offer not found");
            }
            assert.equal((await offersOf(rider)).length, 1);
        });

        test("an offer id that isn't an id gets a 400", async () => {
            const actors = await createActors(newPlace());
            const { status, body } = await accept(actors.riders[0], "abc");

            assert.equal(status, 400);
            assert.deepEqual(body.error.details, { offerId: "must be a valid id" });
        });

        test("only the rider can see and accept their offers", async () => {
            const { riders, customer, restaurant } = await createActors(newPlace(), { riders: 2 });
            const [rider, otherRider] = riders;
            const requests = [
                ["GET", `/api/riders/${rider.id}/offers`],
                ["POST", `/api/riders/${rider.id}/offers/${randomUUID()}/accept`],
            ];

            for (const [method, path] of requests) {
                const asOtherRider = await request(method, path, { token: otherRider.token });
                assert.equal(asOtherRider.status, 403);
                assert.equal(asOtherRider.body.error.message, "You can only do this for yourself");

                for (const { token } of [customer, restaurant]) {
                    const { status, body } = await request(method, path, { token });
                    assert.equal(status, 403);
                    assert.equal(body.error.message, "Only a rider can do this");
                }

                assert.equal((await request(method, path)).status, 401);
            }
        });
    });
});
