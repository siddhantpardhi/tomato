import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import { pool } from "../src/database/database.js";
import { validate } from "../src/middlewares/validate.middleware.js";
import { orderHeaders } from "../src/schemas/order.schema.js";
import { createToken } from "../src/utils/token.js";
import { request } from "./helpers/app.js";

const near = { lat: 12.97, lng: 77.59 };

const { body: actors } = await request("POST", "/api/eval/actors", {
    body: { riders: 2, restaurants: 2, customers: 2, near },
});

const [customer, otherCustomer] = actors.customers;
const [restaurant, otherRestaurant] = actors.restaurants;
const [rider, otherRider] = actors.riders;
const admin = { token: createToken({ id: randomUUID(), role: "admin" }) };

const twoDosas = { restaurant_id: restaurant.id, items: [{ name: "Dosa", qty: 2 }] };

const placeOrder = ({ token = customer.token, key = randomUUID(), body = twoDosas } = {}) =>
    request("POST", "/api/orders", { token, body, headers: { "Idempotency-Key": key } });

const getOrder = (id, token) => request("GET", `/api/orders/${id}`, { token });

const countOrders = async (key) => {
    const { rows } = await pool.query("SELECT id FROM orders WHERE idempotency_key = $1", [key]);
    return rows.length;
};

describe("placing an order", () => {
    test("the order has the right total and goes to the customer's address", async () => {
        const items = [
            { name: "मसाला डोसा 🥞", qty: 2 },
            { name: "Chai", qty: 3 },
        ];
        const { status, body } = await placeOrder({ body: { restaurant_id: restaurant.id, items } });
        const { rows } = await pool.query("SELECT lat, lng FROM customers WHERE user_id = $1", [customer.id]);

        assert.equal(status, 201);
        assert.deepEqual(body, {
            id: body.id,
            status: "PLACED",
            total: 500,
            items,
            customer_id: customer.id,
            restaurant_id: restaurant.id,
            rider_id: null,
            drop_lat: rows[0].lat,
            drop_lng: rows[0].lng,
            created_at: body.created_at,
        });
    });

    test("the restaurant's price is used, even if the customer sends one", async () => {
        const expensive = await request("POST", "/api/auth/register", {
            body: {
                role: "restaurant",
                name: "Thali House",
                email: `${randomUUID()}@example.test`,
                password: "correct-password",
                ...near,
                dish_price: 250,
            },
        });
        const { status, body } = await placeOrder({
            body: { restaurant_id: expensive.body.user.id, items: [{ name: "Thali", qty: 3, price: 1 }], total: 1 },
        });

        assert.equal(status, 201);
        assert.equal(body.total, 750);
        assert.deepEqual(body.items, [{ name: "Thali", qty: 3 }]);
    });

    test("an unknown restaurant gets a 404", async () => {
        for (const id of [randomUUID(), rider.id]) {
            const { status, body } = await placeOrder({ body: { ...twoDosas, restaurant_id: id } });

            assert.equal(status, 404);
            assert.equal(body.error.message, "Restaurant not found");
        }
    });

    test("only a customer can place an order", async (t) => {
        for (const [role, { token }] of Object.entries({ rider, restaurant, admin })) {
            await t.test(role, async () => {
                const { status, body } = await placeOrder({ token });

                assert.equal(status, 403);
                assert.deepEqual(body.error, {
                    code: "INVALID_PERMISSIONS",
                    message: "Only a customer can do this",
                    details: null,
                });
            });
        }
    });

    test("no token and a deleted account get a 401", async () => {
        const noToken = await placeOrder({ token: null });
        const deleted = await placeOrder({ token: createToken({ id: randomUUID(), role: "customer" }) });

        assert.equal(noToken.status, 401);
        assert.equal(deleted.status, 401);
        assert.equal(deleted.body.error.message, "This account no longer exists");
    });

    test("a bad order gets a 400 that names the field", async (t) => {
        const item = { name: "Dosa", qty: 2 };
        const withItems = (...items) => ({ restaurant_id: restaurant.id, items });

        const badOrders = [
            ["no restaurant", { items: [item] }, "MISSING_FIELDS", "restaurant_id"],
            ["restaurant abc", { restaurant_id: "abc", items: [item] }, "INVALID_FIELDS", "restaurant_id"],
            ["no items", { restaurant_id: restaurant.id }, "MISSING_FIELDS", "items"],
            ["0 items", withItems(), "INVALID_FIELDS", "items"],
            ["51 items", withItems(...Array(51).fill(item)), "INVALID_FIELDS", "items"],
            ["no name", withItems({ qty: 2 }), "MISSING_FIELDS", "items.0.name"],
            ["blank name", withItems({ name: " ", qty: 2 }), "INVALID_FIELDS", "items.0.name"],
            ["NUL in a name", withItems({ name: "a\0b", qty: 2 }), "INVALID_FIELDS", "items.0.name"],
            ["half an emoji in a name", withItems({ name: "a\ud83d", qty: 2 }), "INVALID_FIELDS", "items.0.name"],
            ["no qty", withItems({ name: "Dosa" }), "MISSING_FIELDS", "items.0.qty"],
            ["qty 0", withItems(item, { name: "Chai", qty: 0 }), "INVALID_FIELDS", "items.1.qty"],
            ["qty 1.5", withItems({ name: "Dosa", qty: 1.5 }), "INVALID_FIELDS", "items.0.qty"],
            ["qty 101", withItems({ name: "Dosa", qty: 101 }), "INVALID_FIELDS", "items.0.qty"],
        ];

        for (const [name, badOrder, code, field] of badOrders) {
            await t.test(name, async () => {
                const { status, body } = await placeOrder({ body: badOrder });

                assert.equal(status, 400);
                assert.equal(body.error.code, code);
                assert.deepEqual(Object.keys(body.error.details), [field]);
            });
        }
    });
});

describe("the Idempotency-Key", () => {
    test("the same key and order again returns the first order", async () => {
        const key = randomUUID();
        const first = await placeOrder({ key });
        const second = await placeOrder({ key });

        assert.equal(first.status, 201);
        assert.equal(second.status, 200);
        assert.deepEqual(second.body, first.body);
        assert.equal(await countOrders(key), 1);
    });

    test("20 orders, each sent 5 times at once, are created once each", async () => {
        const keys = Array.from({ length: 20 }, () => randomUUID());
        const responses = await Promise.all(
            keys.flatMap((key) => Array.from({ length: 5 }, () => placeOrder({ key })))
        );

        assert.equal(responses.filter(({ status }) => status === 201).length, 20);
        assert.equal(responses.filter(({ status }) => status === 200).length, 80);
        assert.equal(new Set(responses.map(({ body }) => body.id)).size, 20);
        for (const key of keys) assert.equal(await countOrders(key), 1);
    });

    test("the same key for a different order gets a 422", async (t) => {
        const key = randomUUID();
        const first = await placeOrder({ key });

        const differentOrders = {
            "another qty": { ...twoDosas, items: [{ name: "Dosa", qty: 3 }] },
            "another dish": { ...twoDosas, items: [{ name: "Idli", qty: 2 }] },
            "another restaurant": { ...twoDosas, restaurant_id: otherRestaurant.id },
        };

        for (const [name, body] of Object.entries(differentOrders)) {
            await t.test(name, async () => {
                const second = await placeOrder({ key, body });

                assert.equal(second.status, 422);
                assert.equal(second.body.error.code, "IDEMPOTENCY_KEY_REUSED");
            });
        }

        const saved = await getOrder(first.body.id, customer.token);
        assert.deepEqual(saved.body, first.body);
        assert.equal(await countOrders(key), 1);
    });

    test("two customers can use the same key", async () => {
        const key = randomUUID();
        const mine = await placeOrder({ key });
        const theirs = await placeOrder({ key, token: otherCustomer.token });

        assert.deepEqual([mine.status, theirs.status], [201, 201]);
        assert.equal(theirs.body.customer_id, otherCustomer.id);
        assert.notEqual(mine.body.id, theirs.body.id);
    });

    test("a new key makes a new order, even for the same items", async () => {
        const first = await placeOrder();
        const second = await placeOrder();

        assert.deepEqual([first.status, second.status], [201, 201]);
        assert.notEqual(first.body.id, second.body.id);
    });

    test("it's required and can have at most 255 characters", async () => {
        const noKey = await request("POST", "/api/orders", { token: customer.token, body: twoDosas });
        const emptyKey = await placeOrder({ key: "" });
        const longest = await placeOrder({ key: randomUUID().padEnd(255, "k") });
        const tooLong = await placeOrder({ key: randomUUID().padEnd(256, "k") });

        assert.equal(noKey.status, 400);
        assert.deepEqual(noKey.body.error.details, { "idempotency-key": "is required" });
        assert.equal(emptyKey.status, 400);
        assert.deepEqual(emptyKey.body.error.details, { "idempotency-key": "can't be empty" });
        assert.equal(longest.status, 201);
        assert.equal(tooLong.status, 400);
        assert.deepEqual(tooLong.body.error.details, { "idempotency-key": "must be at most 255 characters" });
    });

    test("checking it keeps the other headers", () => {
        const headers = { authorization: "Bearer token", "idempotency-key": "key" };
        const req = { headers };
        validate(orderHeaders, "headers")(req, null, () => {});

        assert.deepEqual(req.headers, headers);
    });
});

describe("reading an order", () => {
    const placeOrderWithRider = async () => {
        const { body } = await placeOrder();
        await pool.query("UPDATE orders SET rider_id = $1 WHERE id = $2", [rider.id, body.id]);
        return { ...body, rider_id: rider.id };
    };

    test("its customer, restaurant and rider, and an admin, can read it", async (t) => {
        const order = await placeOrderWithRider();

        for (const [who, { token }] of Object.entries({ customer, restaurant, rider, admin })) {
            await t.test(who, async () => {
                const { status, body } = await getOrder(order.id, token);

                assert.equal(status, 200);
                assert.deepEqual(body, order);
            });
        }
    });

    test("nobody else can read it", async (t) => {
        const order = await placeOrderWithRider();

        for (const [who, { token }] of Object.entries({ otherCustomer, otherRestaurant, otherRider })) {
            await t.test(who, async () => {
                const { status, body } = await getOrder(order.id, token);

                assert.equal(status, 403);
                assert.deepEqual(body.error, {
                    code: "INVALID_PERMISSIONS",
                    message: "You can't see this order",
                    details: null,
                });
            });
        }
    });

    test("no token gets a 401", async () => {
        const { body } = await placeOrder();
        const { status } = await getOrder(body.id);

        assert.equal(status, 401);
    });

    test("an order that doesn't exist gets a 404", async () => {
        const { status, body } = await getOrder(randomUUID(), customer.token);

        assert.equal(status, 404);
        assert.equal(body.error.message, "Order not found");
    });

    test("an invalid id gets a 400", async () => {
        const { status, body } = await getOrder("abc", customer.token);

        assert.equal(status, 400);
        assert.deepEqual(body.error.details, { id: "must be a valid id" });
    });
});
