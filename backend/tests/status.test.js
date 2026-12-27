import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import pg from "pg";
import { pool } from "../src/database/database.js";
import { sign } from "../src/utils/signature.js";
import { createToken } from "../src/utils/token.js";
import { request } from "./helpers/app.js";

const STATUSES = ["PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"];

const { body: actors } = await request("POST", "/api/eval/actors", {
    body: { riders: 2, restaurants: 2, customers: 2, near: { lat: 12.97, lng: 77.59 } },
});
const [customer, otherCustomer] = actors.customers;
const [restaurant, otherRestaurant] = actors.restaurants;
const [rider, otherRider] = actors.riders;

const createAdmin = async () => {
    const { rows } = await pool.query(
        "INSERT INTO users (role, name, email) VALUES ('admin', 'Admin', $1) RETURNING id",
        [`${randomUUID()}@example.test`]
    );
    return { id: rows[0].id, token: createToken({ id: rows[0].id, role: "admin" }) };
};
const admin = await createAdmin();

const placeOrder = async () => {
    const { body } = await request("POST", "/api/orders", {
        token: customer.token,
        headers: { "Idempotency-Key": randomUUID() },
        body: { restaurant_id: restaurant.id, items: [{ name: "Dosa", qty: 2 }] },
    });
    return body;
};

const orderWith = async (status) => {
    const order = await placeOrder();
    await pool.query("UPDATE orders SET status = $1, rider_id = $2 WHERE id = $3", [status, rider.id, order.id]);
    return { ...order, status, rider_id: rider.id };
};

const ordersWith = (status, count) => Promise.all(Array.from({ length: count }, () => orderWith(status)));

const setStatus = (order, status, { token }) =>
    request("POST", `/api/orders/${order.id}/status`, { token, body: { status } });

const pay = (order) => {
    const body = JSON.stringify({
        id: `evt_${randomUUID()}`,
        type: "payment.succeeded",
        data: { order_id: order.id, amount: order.total },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    return request("POST", "/api/payments/webhook", {
        body,
        headers: { "X-Signature": `t=${timestamp},v1=${sign(timestamp, body)}` },
    });
};

const statusOf = async (order) => {
    const { rows } = await pool.query("SELECT status FROM orders WHERE id = $1", [order.id]);
    return rows[0].status;
};

const historyOf = async (order) => {
    const { rows } = await pool.query(
        "SELECT status, changed_by FROM order_status_changes WHERE order_id = $1 ORDER BY created_at",
        [order.id]
    );
    return rows;
};

const countPayments = async (order) => {
    const { rows } = await pool.query("SELECT id FROM payment_events WHERE order_id = $1", [order.id]);
    return rows.length;
};

describe("every role, from every status to every status", () => {
    const people = { customer, restaurant, rider, admin };

    const canSet = {
        customer: ["CANCELLED"],
        restaurant: ["ACCEPTED", "READY", "CANCELLED"],
        rider: ["PICKED_UP", "DELIVERED"],
        admin: ["CANCELLED"],
    };

    const legalChanges = {
        customer: ["PLACED to CANCELLED"],
        restaurant: ["ACCEPTED to READY", "PLACED to CANCELLED", "ACCEPTED to CANCELLED", "READY to CANCELLED"],
        rider: ["READY to PICKED_UP", "PICKED_UP to DELIVERED"],
        admin: ["PLACED to CANCELLED", "ACCEPTED to CANCELLED", "READY to CANCELLED"],
    };

    for (const [role, person] of Object.entries(people)) {
        test(role, async () => {
            for (const from of STATUSES) {
                for (const to of STATUSES) {
                    const change = `${from} to ${to}`;
                    const isLegal = legalChanges[role].includes(change);
                    const order = await orderWith(from);
                    const { status, body } = await setStatus(order, to, person);

                    if (!canSet[role].includes(to)) {
                        assert.equal(status, 403, change);
                        assert.equal(body.error.message, `You can't set an order to ${to}`);
                    } else if (isLegal || from === to) {
                        assert.equal(status, 200, change);
                        assert.deepEqual(body, { ...order, status: to }, change);
                    } else {
                        assert.equal(status, 409, change);
                        assert.deepEqual(body.error, {
                            code: "INVALID_STATUS_CHANGE",
                            message: `An order can't go from ${change}`,
                            details: null,
                        });
                    }

                    assert.equal(await statusOf(order), isLegal ? to : from, change);
                    assert.deepEqual(
                        await historyOf(order),
                        isLegal ? [{ status: to, changed_by: person.id }] : [],
                        change
                    );
                }
            }
        });
    }
});

test("a whole order, from PLACED to DELIVERED, is saved in the history", async () => {
    const order = await placeOrder();

    assert.equal((await pay(order)).status, 200);
    assert.equal((await setStatus(order, "READY", restaurant)).status, 200);
    await pool.query("UPDATE orders SET rider_id = $1 WHERE id = $2", [rider.id, order.id]);
    assert.equal((await setStatus(order, "PICKED_UP", rider)).status, 200);
    assert.equal((await setStatus(order, "DELIVERED", rider)).status, 200);

    assert.deepEqual(await historyOf(order), [
        { status: "ACCEPTED", changed_by: null },
        { status: "READY", changed_by: restaurant.id },
        { status: "PICKED_UP", changed_by: rider.id },
        { status: "DELIVERED", changed_by: rider.id },
    ]);
});

describe("a refused request", () => {
    test("someone else's order gets a 403", async () => {
        const strangers = [
            [otherCustomer, "PLACED", "CANCELLED"],
            [otherRestaurant, "ACCEPTED", "READY"],
            [otherRider, "READY", "PICKED_UP"],
        ];

        for (const [stranger, from, to] of strangers) {
            const order = await orderWith(from);
            const { status, body } = await setStatus(order, to, stranger);

            assert.equal(status, 403);
            assert.equal(body.error.message, "You can't change this order");
            assert.equal(await statusOf(order), from);
        }
    });

    test("an order without a rider can't be picked up", async () => {
        const order = await placeOrder();
        await pool.query("UPDATE orders SET status = 'READY' WHERE id = $1", [order.id]);
        const { status } = await setStatus(order, "PICKED_UP", rider);

        assert.equal(status, 403);
        assert.equal(await statusOf(order), "READY");
    });

    test("no token gets a 401", async () => {
        const { status } = await setStatus(await placeOrder(), "CANCELLED", {});

        assert.equal(status, 401);
    });

    test("an unknown order gets a 404, and an invalid id a 400", async () => {
        const unknown = await setStatus({ id: randomUUID() }, "CANCELLED", customer);
        const invalid = await setStatus({ id: "abc" }, "CANCELLED", customer);

        assert.equal(unknown.status, 404);
        assert.equal(invalid.status, 400);
        assert.deepEqual(invalid.body.error.details, { id: "must be a valid id" });
    });

    test("a missing or unknown status gets a 400", async () => {
        const order = await placeOrder();
        const message = "must be one of PLACED, ACCEPTED, READY, PICKED_UP, DELIVERED, CANCELLED";

        for (const [status, details] of [
            [undefined, { status: "is required" }],
            ["COOKED", { status: message }],
            ["cancelled", { status: message }],
            [5, { status: message }],
        ]) {
            const response = await setStatus(order, status, customer);

            assert.equal(response.status, 400);
            assert.deepEqual(response.body.error.details, details);
        }
    });
});

describe("at the same moment", () => {
    test("a customer cancels just as their payment arrives: exactly one wins", async () => {
        const orders = await Promise.all(Array.from({ length: 20 }, placeOrder));

        await Promise.all(
            orders.map(async (order) => {
                const [cancel, payment] = await Promise.all([setStatus(order, "CANCELLED", customer), pay(order)]);
                const winner = cancel.status === 200 ? "CANCELLED" : "ACCEPTED";

                assert.deepEqual([cancel.status, payment.status].sort(), [200, 409]);
                assert.equal(await statusOf(order), winner);
                assert.deepEqual(
                    (await historyOf(order)).map(({ status }) => status),
                    [winner]
                );
                assert.equal(await countPayments(order), 1);
            })
        );
    });

    test("a restaurant cancels just as the rider picks the order up: exactly one wins", async () => {
        const orders = await ordersWith("READY", 20);

        await Promise.all(
            orders.map(async (order) => {
                const [cancel, pickUp] = await Promise.all([
                    setStatus(order, "CANCELLED", restaurant),
                    setStatus(order, "PICKED_UP", rider),
                ]);
                const winner = cancel.status === 200 ? "CANCELLED" : "PICKED_UP";

                assert.deepEqual([cancel.status, pickUp.status].sort(), [200, 409]);
                assert.equal(await statusOf(order), winner);
                assert.deepEqual(
                    (await historyOf(order)).map(({ status }) => status),
                    [winner]
                );
            })
        );
    });

    test("the same change is sent 5 times: all get a 200, and it's saved once", async () => {
        const orders = await ordersWith("ACCEPTED", 10);
        const responses = await Promise.all(
            orders.flatMap((order) => Array.from({ length: 5 }, () => setStatus(order, "READY", restaurant)))
        );

        assert.ok(responses.every(({ status, body }) => status === 200 && body.status === "READY"));
        for (const order of orders) {
            assert.deepEqual(await historyOf(order), [{ status: "READY", changed_by: restaurant.id }]);
        }
    });
});

test("a payment for a cancelled order is saved, but the order stays cancelled", async () => {
    const order = await placeOrder();
    await setStatus(order, "CANCELLED", customer);
    const { status, body } = await pay(order);

    assert.equal(status, 409);
    assert.equal(body.error.message, "This event was already processed, or the order isn't waiting for a payment");
    assert.equal(await statusOf(order), "CANCELLED");
    assert.equal(await countPayments(order), 1);
});

test("if the history can't be saved, the status doesn't change either", async (t) => {
    const order = await orderWith("ACCEPTED");

    const { query } = pg.Client.prototype;
    const failing = t.mock.method(pg.Client.prototype, "query", function (...args) {
        if (String(args[0]).startsWith("INSERT INTO order_status_changes")) throw new Error("the database is down");
        return query.apply(this, args);
    });
    const print = t.mock.method(console, "error", () => {});
    const first = await setStatus(order, "READY", restaurant);
    failing.mock.restore();
    print.mock.restore();

    assert.equal(first.status, 500);
    assert.deepEqual(
        print.mock.calls.map((call) => call.arguments[0]),
        [
            "[ORDER MODEL - moveOrder]",
            "[ORDER MODEL - updateOrderStatus]",
            "[ORDER CONTROLLER - changeOrderStatus]",
            `POST /api/orders/${order.id}/status 500 INTERNAL_ERROR: Something went wrong on our side`,
        ]
    );
    assert.equal(await statusOf(order), "ACCEPTED");

    assert.equal((await setStatus(order, "READY", restaurant)).status, 200);
    assert.equal(await statusOf(order), "READY");
});
