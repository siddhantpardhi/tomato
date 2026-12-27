import assert from "node:assert/strict";
import { test } from "node:test";
import { pool } from "../src/database/database.js";
import { redis } from "../src/database/redis.js";
import { readToken } from "../src/utils/token.js";
import { request } from "./helpers/app.js";

const near = { lat: 12.97, lng: 77.59 };

const createActors = (body) => request("POST", "/api/eval/actors", { body });
const idsOf = (actors) => actors.map(({ id }) => id);

test("the response has exactly the fields from the brief", async () => {
    const { status, body } = await createActors({ riders: 3, restaurants: 2, customers: 4, near, rider_capacity: 5 });

    assert.equal(status, 201);
    assert.deepEqual(Object.keys(body).sort(), ["customers", "restaurants", "riders"]);
    assert.equal(body.riders.length, 3);
    assert.equal(body.restaurants.length, 2);
    assert.equal(body.customers.length, 4);

    for (const rider of body.riders) {
        assert.deepEqual(rider, { id: rider.id, token: rider.token, capacity: 5 });
    }
    for (const actor of [...body.restaurants, ...body.customers]) {
        assert.deepEqual(actor, { id: actor.id, token: actor.token });
    }
});

test("every token belongs to its own user and role", async () => {
    const { body } = await createActors({ riders: 2, restaurants: 2, customers: 2, near });
    const roles = { rider: body.riders, restaurant: body.restaurants, customer: body.customers };

    for (const [role, actors] of Object.entries(roles)) {
        for (const { id, token } of actors) {
            const inToken = readToken(token);
            const me = await request("GET", "/api/auth/me", { token });

            assert.deepEqual([inToken.id, inToken.role], [id, role]);
            assert.equal(me.status, 200);
            assert.deepEqual([me.body.user.id, me.body.user.role], [id, role]);
        }
    }
});

test("riders are saved with their capacity, and restaurants and customers near the point", async () => {
    const { body } = await createActors({ riders: 3, restaurants: 3, customers: 3, near, rider_capacity: 5 });

    const riders = await pool.query("SELECT capacity, slots_used FROM riders WHERE user_id = ANY($1)", [
        idsOf(body.riders),
    ]);
    const restaurants = await pool.query("SELECT lat, lng FROM restaurants WHERE user_id = ANY($1)", [
        idsOf(body.restaurants),
    ]);
    const customers = await pool.query("SELECT lat, lng FROM customers WHERE user_id = ANY($1)", [
        idsOf(body.customers),
    ]);

    assert.deepEqual(riders.rows, Array(3).fill({ capacity: 5, slots_used: 0 }));
    assert.equal(restaurants.rows.length, 3);
    assert.equal(customers.rows.length, 3);

    for (const { lat, lng } of [...restaurants.rows, ...customers.rows]) {
        assert.ok(Math.abs(lat - near.lat) < 0.014, `lat ${lat} is too far away`);
        assert.ok(Math.abs(lng - near.lng) < 0.014, `lng ${lng} is too far away`);
    }
});

test("test riders start online, each at their own point near the given one", async () => {
    const before = Date.now();
    const { body } = await createActors({ riders: 3, restaurants: 0, customers: 0, near });
    const positions = await redis.geopos("riders:locations", ...idsOf(body.riders));
    const lastSeen = await redis.zmscore("riders:last_seen", ...idsOf(body.riders));

    for (const [lng, lat] of positions) {
        assert.ok(Math.abs(lat - near.lat) < 0.014, `lat ${lat} is too far away`);
        assert.ok(Math.abs(lng - near.lng) < 0.014, `lng ${lng} is too far away`);
    }
    assert.equal(new Set(positions.flat()).size, 6);
    assert.ok(lastSeen.every((time) => Number(time) >= before));
});

test("a dish costs 100 at a test restaurant", async () => {
    const { body } = await createActors({ riders: 0, restaurants: 2, customers: 0, near });
    const { rows } = await pool.query("SELECT dish_price FROM restaurants WHERE user_id = ANY($1)", [
        idsOf(body.restaurants),
    ]);

    assert.deepEqual(rows, Array(2).fill({ dish_price: 100 }));
});

test("the capacity is 2 when it isn't sent", async () => {
    const { body } = await createActors({ riders: 1, restaurants: 0, customers: 0, near });

    assert.equal(body.riders[0].capacity, 2);
});

test("zeros give empty lists", async () => {
    const { status, body } = await createActors({ riders: 0, restaurants: 0, customers: 0, near });

    assert.equal(status, 201);
    assert.deepEqual(body, { riders: [], restaurants: [], customers: [] });
});

test("bad input gets a 400 that names the field", async (t) => {
    const valid = { riders: 1, restaurants: 1, customers: 1, near };

    const badBodies = [
        ["no near", { ...valid, near: undefined }, "MISSING_FIELDS", "near"],
        ["no customers", { ...valid, customers: undefined }, "MISSING_FIELDS", "customers"],
        ["-1 riders", { ...valid, riders: -1 }, "INVALID_FIELDS", "riders"],
        ["501 customers", { ...valid, customers: 501 }, "INVALID_FIELDS", "customers"],
        ["1.5 restaurants", { ...valid, restaurants: 1.5 }, "INVALID_FIELDS", "restaurants"],
        ["latitude 86", { ...valid, near: { ...near, lat: 86 } }, "INVALID_FIELDS", "near.lat"],
        ["capacity 0", { ...valid, rider_capacity: 0 }, "INVALID_FIELDS", "rider_capacity"],
    ];

    for (const [name, badBody, code, field] of badBodies) {
        await t.test(name, async () => {
            const { status, body } = await createActors(badBody);

            assert.equal(status, 400);
            assert.equal(body.error.code, code);
            assert.deepEqual(Object.keys(body.error.details), [field]);
        });
    }
});

test("10 calls at once create different users", async () => {
    const responses = await Promise.all(
        Array.from({ length: 10 }, () => createActors({ riders: 50, restaurants: 1, customers: 1, near }))
    );

    assert.ok(responses.every(({ status }) => status === 201));
    assert.equal(new Set(responses.flatMap(({ body }) => idsOf(body.riders))).size, 500);
});
