import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { pool } from "../src/database/database.js";
import { startDispatch } from "../src/queues/dispatch.queue.js";
import { dispatchOrder } from "../src/services/dispatch.service.js";
import "./helpers/app.js";
import {
    accept,
    createAcceptedOrder,
    createActors,
    createReadyOrder,
    setStatus,
    waitFor,
} from "./helpers/dispatch.js";

const createMany = (count, create) => Promise.all(Array.from({ length: count }, create));

const slotsAndOffersOf = async (riders) => {
    const { rows } = await pool.query(
        `SELECT capacity, slots_used,
             (SELECT count(*)::int FROM offers WHERE rider_id = user_id AND status IN ('PENDING', 'ACCEPTED')) AS offers
         FROM riders WHERE user_id = ANY($1)`,
        [riders.map(({ id }) => id)]
    );
    return rows;
};

const assertSlotsMatchOffers = async (riders) => {
    for (const { capacity, slots_used: slotsUsed, offers } of await slotsAndOffersOf(riders)) {
        assert.equal(slotsUsed, offers);
        assert.ok(offers <= capacity, `a rider has ${offers} orders, but can carry ${capacity}`);
    }
};

const openOffersFor = async (orders) => {
    const { rows } = await pool.query(
        "SELECT id, order_id, rider_id FROM offers WHERE order_id = ANY($1) AND status = 'PENDING'",
        [orders.map(({ id }) => id)]
    );
    return rows;
};

const ordersNow = async (orders) => {
    const { rows } = await pool.query("SELECT id, status, rider_id FROM orders WHERE id = ANY($1)", [
        orders.map(({ id }) => id),
    ]);
    return new Map(rows.map((order) => [order.id, order]));
};

const tokenOf = (riders, riderId) => riders.find(({ id }) => id === riderId).token;

const waitForOffers = (orders) =>
    waitFor(async () => {
        const offers = await openOffersFor(orders);
        return offers.length === orders.length && offers;
    }, `${orders.length} offers`);

describe("dispatch, with everything at once", () => {
    const workers = [];

    before(() => {
        workers.push(startDispatch(), startDispatch());
    });
    after(() => Promise.all(workers.map((stop) => stop())));

    test("300 orders, 100 riders and 2 workers: one rider per order, and never more than 2 orders", async () => {
        const actors = await createActors({ lat: 40, lng: 20 }, { riders: 100 });
        const orders = await createMany(300, () => createAcceptedOrder(actors));
        const accepted = new Map();

        const deliver = async (offer) => {
            const rider = { id: offer.rider_id, token: tokenOf(actors.riders, offer.rider_id) };
            const answers = await createMany(2, () => accept(rider, offer.id));
            assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
            accepted.set(offer.order_id, [...(accepted.get(offer.order_id) ?? []), rider.id]);

            await setStatus({ id: offer.order_id }, "PICKED_UP", rider);
            await setStatus({ id: offer.order_id }, "DELIVERED", rider);
        };

        await Promise.all(orders.map((order) => setStatus(order, "READY", actors.restaurant)));
        await waitFor(async () => {
            await assertSlotsMatchOffers(actors.riders);
            await Promise.all((await openOffersFor(orders)).map(deliver));
            return accepted.size === orders.length;
        }, "300 deliveries");

        for (const [orderId, order] of await ordersNow(orders)) {
            assert.equal(order.status, "DELIVERED");
            assert.deepEqual(accepted.get(orderId), [order.rider_id]);
        }
        assert.ok((await slotsAndOffersOf(actors.riders)).every((rider) => rider.slots_used === 0));
    });

    test("more orders than slots: every slot is used, and nobody gets more", async () => {
        const actors = await createActors({ lat: 42, lng: 20 }, { riders: 20 });
        await createMany(60, () => createReadyOrder(actors));
        await waitFor(async () => {
            const riders = await slotsAndOffersOf(actors.riders);
            return riders.every((rider) => rider.slots_used === 2);
        }, "20 full riders");

        await sleep(1500);
        await assertSlotsMatchOffers(actors.riders);
    });

    test("20 orders, each dispatched 5 times at once: one offer per order", async () => {
        const actors = await createActors({ lat: 44, lng: 20 }, { riders: 40 });
        const orders = await createMany(20, () => createAcceptedOrder(actors));
        await pool.query("UPDATE orders SET status = 'READY' WHERE id = ANY($1)", [orders.map(({ id }) => id)]);
        await Promise.all(orders.flatMap(({ id }) => Array.from({ length: 5 }, () => dispatchOrder(id))));

        assert.equal((await openOffersFor(orders)).length, 20);
        await assertSlotsMatchOffers(actors.riders);
    });

    test("accepting while the offer expires: either the rider has the order, or it's free again", async () => {
        const actors = await createActors({ lat: 46, lng: 20 }, { riders: 50 });
        const orders = await createMany(100, () => createReadyOrder(actors));
        const offers = await waitForOffers(orders);
        await pool.query(
            "UPDATE offers SET expires_at = now() + random() * interval '2 seconds' WHERE id = ANY($1)",
            [offers.map(({ id }) => id)]
        );
        const answers = await Promise.all(
            offers.map(async (offer) => {
                await sleep(Math.random() * 2000);
                const rider = { id: offer.rider_id, token: tokenOf(actors.riders, offer.rider_id) };
                return { offer, status: (await accept(rider, offer.id)).status };
            })
        );
        const { rows } = await pool.query("SELECT id, status FROM offers WHERE id = ANY($1)", [
            offers.map(({ id }) => id),
        ]);
        const offerStatuses = new Map(rows.map(({ id, status }) => [id, status]));
        const current = await ordersNow(orders);

        for (const { offer, status } of answers) {
            if (status === 200) {
                assert.equal(offerStatuses.get(offer.id), "ACCEPTED");
                assert.equal(current.get(offer.order_id).rider_id, offer.rider_id);
            } else {
                assert.equal(status, 409);
                assert.notEqual(offerStatuses.get(offer.id), "ACCEPTED");
                assert.equal(current.get(offer.order_id).rider_id, null);
            }
        }
        assert.ok(new Set(answers.map(({ status }) => status)).size === 2, "both answers should happen");
        await assertSlotsMatchOffers(actors.riders);
    });

    test("accepting while the restaurant cancels: every slot is free again", async () => {
        const actors = await createActors({ lat: 48, lng: 20 }, { riders: 50 });
        const orders = await createMany(100, () => createReadyOrder(actors));
        const offers = await waitForOffers(orders);
        await Promise.all(
            offers.flatMap((offer) => [
                accept({ id: offer.rider_id, token: tokenOf(actors.riders, offer.rider_id) }, offer.id),
                setStatus({ id: offer.order_id }, "CANCELLED", actors.restaurant),
            ])
        );

        assert.ok([...(await ordersNow(orders)).values()].every(({ status }) => status === "CANCELLED"));
        assert.ok((await slotsAndOffersOf(actors.riders)).every((rider) => rider.slots_used === 0));
        await assertSlotsMatchOffers(actors.riders);
    });
});
