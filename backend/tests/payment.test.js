import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import pg from "pg";
import { pool } from "../src/database/database.js";
import { sign } from "../src/utils/signature.js";
import { request } from "./helpers/app.js";

const { body: actors } = await request("POST", "/api/eval/actors", {
    body: { riders: 0, restaurants: 1, customers: 1, near: { lat: 12.97, lng: 77.59 } },
});
const [customer] = actors.customers;
const [restaurant] = actors.restaurants;

const placeOrder = async () => {
    const { body } = await request("POST", "/api/orders", {
        token: customer.token,
        headers: { "Idempotency-Key": randomUUID() },
        body: { restaurant_id: restaurant.id, items: [{ name: "Dosa", qty: 2 }] },
    });
    return body;
};

const statusOf = async (order) => {
    const { body } = await request("GET", `/api/orders/${order.id}`, { token: customer.token });
    return body.status;
};

const savedEvents = async (order) => {
    const { rows } = await pool.query("SELECT id, amount FROM payment_events WHERE order_id = $1", [order.id]);
    return rows;
};

const now = () => Math.floor(Date.now() / 1000);

const paymentFor = (order, changes) => ({
    id: `evt_${randomUUID()}`,
    type: "payment.succeeded",
    data: { order_id: order.id, amount: order.total },
    ...changes,
});

const send = (event, { timestamp = now(), signature } = {}) => {
    const body = typeof event === "string" ? event : JSON.stringify(event);
    return request("POST", "/api/payments/webhook", {
        body,
        headers: { "X-Signature": signature ?? `t=${timestamp},v1=${sign(timestamp, body)}` },
    });
};

const countOf = (responses, status) => responses.filter((response) => response.status === status).length;

test("our signature is the same as the one openssl makes", () => {
    const signature = "bcfd009ab09f45194ece411f35aefb0533b95c5a206d603da147580b132a265a";

    assert.equal(sign(1798313400, '{"id":"evt_1","amount":200.0}'), signature);
});

describe("a valid payment", () => {
    test("accepts the order and is saved", async () => {
        const order = await placeOrder();
        const event = paymentFor(order);
        const { status, body } = await send(event);

        assert.equal(status, 200);
        assert.deepEqual(body, { received: true });
        assert.equal(await statusOf(order), "ACCEPTED");
        assert.deepEqual(await savedEvents(order), [{ id: event.id, amount: 200 }]);
    });

    test("can have any spacing, because the original text is checked", async () => {
        const order = await placeOrder();
        const text = `{ "id" : "evt_${randomUUID()}", "type": "payment.succeeded",
            "data": { "amount": 200.0, "order_id": "${order.id}" } }`;
        const { status } = await send(text);

        assert.equal(status, 200);
        assert.equal(await statusOf(order), "ACCEPTED");
    });

    test("can be 4 minutes old", async () => {
        const order = await placeOrder();
        const { status } = await send(paymentFor(order), { timestamp: now() - 240 });

        assert.equal(status, 200);
    });
});

describe("a forged or old event gets a 401 and changes nothing", () => {
    const signedWith = (secret, timestamp, event) =>
        createHmac("sha256", secret).update(`${timestamp}.${JSON.stringify(event)}`).digest("hex");

    const refused = {
        "a wrong secret": (event) => ({ signature: `t=${now()},v1=${signedWith("wrong", now(), event)}` }),
        "another event's signature": (event) => ({
            signature: `t=${now()},v1=${sign(now(), JSON.stringify({ ...event, id: "evt_other" }))}`,
        }),
        "a changed time": (event) => ({ signature: `t=${now()},v1=${sign(now() - 1000, JSON.stringify(event))}` }),
        "a signature that isn't hex": () => ({ signature: `t=${now()},v1=${"z".repeat(64)}` }),
        "a signature that is too short": () => ({ signature: `t=${now()},v1=abc` }),
        "no time": (event) => ({ signature: `v1=${sign(now(), JSON.stringify(event))}` }),
        "an empty signature": () => ({ signature: "" }),
        "6 minutes old": () => ({ timestamp: now() - 360 }),
        "6 minutes in the future": () => ({ timestamp: now() + 360 }),
    };

    for (const [name, optionsFor] of Object.entries(refused)) {
        test(name, async () => {
            const order = await placeOrder();
            const event = paymentFor(order);
            const { status, body } = await send(event, optionsFor(event));

            assert.equal(status, 401);
            assert.equal(body.error.code, "UNAUTHORIZED");
            assert.equal(await statusOf(order), "PLACED");
            assert.deepEqual(await savedEvents(order), []);
        });
    }

    test("no X-Signature header", async () => {
        const order = await placeOrder();
        const { status } = await request("POST", "/api/payments/webhook", { body: paymentFor(order) });

        assert.equal(status, 401);
        assert.equal(await statusOf(order), "PLACED");
    });
});

describe("a repeated payment gets a 409", () => {
    const alreadyProcessed = {
        code: "PAYMENT_ALREADY_PROCESSED",
        message: "This event was already processed, or the order isn't waiting for a payment",
        details: null,
    };

    test("the same event again", async () => {
        const order = await placeOrder();
        const event = paymentFor(order);
        await send(event);
        const { status, body } = await send(event);

        assert.equal(status, 409);
        assert.deepEqual(body.error, alreadyProcessed);
        assert.equal(await statusOf(order), "ACCEPTED");
        assert.equal((await savedEvents(order)).length, 1);
    });

    test("an event id that was already used for another order", async () => {
        const [first, second] = [await placeOrder(), await placeOrder()];
        const event = paymentFor(first);
        await send(event);
        const { status } = await send(paymentFor(second, { id: event.id }));

        assert.equal(status, 409);
        assert.equal(await statusOf(second), "PLACED");
    });

    test("a second payment for a paid order, which is still saved", async () => {
        const order = await placeOrder();
        await send(paymentFor(order));
        const { status, body } = await send(paymentFor(order));

        assert.equal(status, 409);
        assert.deepEqual(body.error, alreadyProcessed);
        assert.equal((await savedEvents(order)).length, 2);
    });

    test("10 events, each sent 5 times at once, are processed once each", async () => {
        const orders = await Promise.all(Array.from({ length: 10 }, placeOrder));
        const events = orders.map((order) => paymentFor(order));
        const responses = await Promise.all(events.flatMap((event) => Array.from({ length: 5 }, () => send(event))));

        assert.equal(countOf(responses, 200), 10);
        assert.equal(countOf(responses, 409), 40);
        for (const order of orders) {
            assert.equal(await statusOf(order), "ACCEPTED");
            assert.equal((await savedEvents(order)).length, 1);
        }
    });

    test("10 orders, each paid 5 times at once, are accepted once each", async () => {
        const orders = await Promise.all(Array.from({ length: 10 }, placeOrder));
        const responses = await Promise.all(
            orders.flatMap((order) => Array.from({ length: 5 }, () => send(paymentFor(order))))
        );

        assert.equal(countOf(responses, 200), 10);
        assert.equal(countOf(responses, 409), 40);
    });
});

describe("an event that doesn't fit the order", () => {
    test("a wrong amount gets a 400, and the right amount still works", async () => {
        const order = await placeOrder();

        for (const amount of [199, 201, 0, -200, 200.5]) {
            const { status, body } = await send(paymentFor(order, { data: { order_id: order.id, amount } }));

            assert.equal(status, 400);
            assert.deepEqual(body.error.details, { "data.amount": "must be the same as the order's total" });
        }
        assert.equal(await statusOf(order), "PLACED");
        assert.deepEqual(await savedEvents(order), []);

        assert.equal((await send(paymentFor(order))).status, 200);
        assert.equal(await statusOf(order), "ACCEPTED");
    });

    test("an unknown order gets a 404", async () => {
        const { status, body } = await send(paymentFor({ id: randomUUID(), total: 200 }));

        assert.equal(status, 404);
        assert.equal(body.error.message, "Order not found");
    });

    test("a missing or invalid field gets a 400 that names it", async (t) => {
        const event = paymentFor({ id: randomUUID(), total: 200 });

        const badEvents = [
            ["no id", { ...event, id: undefined }, "MISSING_FIELDS", ["id"]],
            ["no type", { ...event, type: undefined }, "MISSING_FIELDS", ["type"]],
            ["no data", { ...event, data: undefined }, "MISSING_FIELDS", ["data"]],
            ["empty data", { ...event, data: {} }, "MISSING_FIELDS", ["data.order_id", "data.amount"]],
            ["order abc", { ...event, data: { order_id: "abc", amount: 200 } }, "INVALID_FIELDS", ["data.order_id"]],
            ["amount as text", { ...event, data: { ...event.data, amount: "200" } }, "INVALID_FIELDS", ["data.amount"]],
            ["256-character id", { ...event, id: "x".repeat(256) }, "INVALID_FIELDS", ["id"]],
            ["broken JSON", "{bad", "INVALID_FIELDS", ["body"]],
            ["a list", "[]", "INVALID_FIELDS", ["body"]],
            ["an empty body", "", "INVALID_FIELDS", ["body"]],
        ];

        for (const [name, badEvent, code, fields] of badEvents) {
            await t.test(name, async () => {
                const { status, body } = await send(badEvent);

                assert.equal(status, 400);
                assert.equal(body.error.code, code);
                assert.deepEqual(Object.keys(body.error.details), fields);
            });
        }
    });

    test("another type gets a 200, is logged and changes nothing", async (t) => {
        const order = await placeOrder();
        const print = t.mock.method(console, "log", () => {});
        const { status, body } = await send(paymentFor(order, { type: "payment.failed" }));

        assert.equal(status, 200);
        assert.deepEqual(body, { received: true });
        assert.deepEqual(print.mock.calls[0].arguments, [
            "[PAYMENT CONTROLLER - handlePaymentEvent] Nothing to do for payment.failed",
        ]);
        assert.equal(await statusOf(order), "PLACED");

        assert.equal((await send(paymentFor(order))).status, 200);
        assert.equal(await statusOf(order), "ACCEPTED");
    });
});

test("if the database fails halfway, nothing is saved and the same event works later", async (t) => {
    const order = await placeOrder();
    const event = paymentFor(order);

    const { query } = pg.Client.prototype;
    const failing = t.mock.method(pg.Client.prototype, "query", function (...args) {
        if (String(args[0]).startsWith("UPDATE orders")) throw new Error("the database is down");
        return query.apply(this, args);
    });
    const print = t.mock.method(console, "error", () => {});
    const first = await send(event);
    failing.mock.restore();
    print.mock.restore();

    assert.equal(first.status, 500);
    assert.deepEqual(
        print.mock.calls.map((call) => call.arguments[0]),
        [
            "[ORDER MODEL - moveOrder]",
            "[PAYMENT MODEL - acceptPaidOrder]",
            "[PAYMENT CONTROLLER - handlePaymentEvent]",
            "POST /api/payments/webhook 500 INTERNAL_ERROR: Something went wrong on our side",
        ]
    );
    assert.equal(await statusOf(order), "PLACED");
    assert.deepEqual(await savedEvents(order), []);

    assert.equal((await send(event)).status, 200);
    assert.equal(await statusOf(order), "ACCEPTED");
});
