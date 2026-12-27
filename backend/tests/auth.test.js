import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import jwt from "jsonwebtoken";
import config from "../src/config.js";
import { pool } from "../src/database/database.js";
import { readToken } from "../src/utils/token.js";
import { request } from "./helpers/app.js";

const newAccount = (details) => ({
    role: "customer",
    name: "Asha",
    email: `${randomUUID()}@example.test`,
    password: "correct-password",
    lat: 12.97,
    lng: 77.59,
    ...details,
});

const register = (body) => request("POST", "/api/auth/register", { body });
const login = (body) => request("POST", "/api/auth/login", { body });
const getMe = (token) => request("GET", "/api/auth/me", { token });

const checkToken = async (token, user) => {
    const { id, role } = readToken(token);
    const me = await getMe(token);

    assert.deepEqual({ id, role }, { id: user.id, role: user.role });
    assert.equal(me.status, 200);
    assert.deepEqual(me.body, { user });
};

describe("register", () => {
    const accounts = [
        newAccount({ role: "customer" }),
        newAccount({ role: "rider" }),
        newAccount({ role: "restaurant" }),
    ];

    for (const account of accounts) {
        test(`a ${account.role} can register and use the token`, async () => {
            const { status, body } = await register(account);
            const { id, role, name, email } = body.user;

            assert.equal(status, 201);
            assert.deepEqual(body, { user: { id, role, name, email }, token: body.token });
            assert.deepEqual([role, name, email], [account.role, account.name, account.email]);
            await checkToken(body.token, body.user);
        });
    }

    test("a rider gets a capacity, and a restaurant and a customer get a location", async () => {
        const rider = await register(newAccount({ role: "rider" }));
        const restaurant = await register(newAccount({ role: "restaurant" }));
        const customer = await register(newAccount({ role: "customer", lat: 13.01, lng: 77.62 }));

        const riders = await pool.query("SELECT capacity, slots_used FROM riders WHERE user_id = $1", [
            rider.body.user.id,
        ]);
        const restaurants = await pool.query("SELECT lat, lng FROM restaurants WHERE user_id = $1", [
            restaurant.body.user.id,
        ]);
        const customers = await pool.query("SELECT lat, lng FROM customers WHERE user_id = $1", [
            customer.body.user.id,
        ]);

        assert.deepEqual(riders.rows, [{ capacity: 2, slots_used: 0 }]);
        assert.deepEqual(restaurants.rows, [{ lat: 12.97, lng: 77.59 }]);
        assert.deepEqual(customers.rows, [{ lat: 13.01, lng: 77.62 }]);
    });

    test("a dish costs 100 unless the restaurant sets its own price", async () => {
        const withoutPrice = await register(newAccount({ role: "restaurant" }));
        const withPrice = await register(newAccount({ role: "restaurant", dish_price: 250 }));

        for (const [{ body }, dish_price] of [
            [withoutPrice, 100],
            [withPrice, 250],
        ]) {
            const { rows } = await pool.query("SELECT dish_price FROM restaurants WHERE user_id = $1", [body.user.id]);
            assert.deepEqual(rows, [{ dish_price }]);
        }
    });

    test("a dish price must be a whole number from 1 to 10000", async () => {
        for (const dish_price of [0, 99.5, "100", 10001]) {
            const { status, body } = await register(newAccount({ role: "restaurant", dish_price }));

            assert.equal(status, 400);
            assert.deepEqual(Object.keys(body.error.details), ["dish_price"]);
        }
    });

    for (const role of ["customer", "restaurant"]) {
        test(`missing fields are named for a ${role}`, async () => {
            const { status, body } = await register({ role, name: "Asha" });

            assert.equal(status, 400);
            assert.equal(body.error.code, "MISSING_FIELDS");
            assert.deepEqual(Object.keys(body.error.details).sort(), ["email", "lat", "lng", "password"]);
        });
    }

    test("a latitude must be from -85 to 85, because Redis can't store more", async () => {
        for (const [lat, expected] of [
            [85, 201],
            [-85, 201],
            [85.01, 400],
            [-85.01, 400],
        ]) {
            const { status } = await register(newAccount({ role: "restaurant", lat }));

            assert.equal(status, expected, `latitude ${lat}`);
        }
    });

    test("a rider doesn't need a location", async () => {
        const { status } = await register(newAccount({ role: "rider", lat: undefined, lng: undefined }));

        assert.equal(status, 201);
    });

    test("invalid fields are named", async () => {
        const { status, body } = await register(newAccount({ email: "not-an-email", password: "short" }));

        assert.equal(status, 400);
        assert.equal(body.error.code, "INVALID_FIELDS");
        assert.deepEqual(Object.keys(body.error.details).sort(), ["email", "password"]);
    });

    test("a name in Hindi with an emoji is saved as it was sent", async () => {
        const { body } = await register(newAccount({ name: "आशा 🍅" }));
        const me = await getMe(body.token);

        assert.equal(me.body.user.name, "आशा 🍅");
    });

    test("a name that is too long or can't be saved gets a 400", async () => {
        const badNames = [
            ["x".repeat(101), "must be at most 100 characters"],
            ["a\0b", "contains a character we can't save"],
            ["a\ud83d", "contains a character we can't save"],
        ];

        for (const [name, message] of badNames) {
            const { status, body } = await register(newAccount({ name }));

            assert.equal(status, 400);
            assert.deepEqual(body.error.details, { name: message });
        }
    });

    test("nobody can register as an admin", async () => {
        const { status, body } = await register(newAccount({ role: "admin" }));

        assert.equal(status, 400);
        assert.deepEqual(body.error.details, { role: "must be customer, rider or restaurant" });
    });

    test("20 registrations with the same email at once create one account", async () => {
        const account = newAccount();
        const responses = await Promise.all(Array.from({ length: 20 }, () => register(account)));

        const created = responses.filter(({ status }) => status === 201);
        const refused = responses.filter(({ body }) => body.error?.code === "EMAIL_ALREADY_REGISTERED");

        assert.equal(created.length, 1);
        assert.equal(refused.length, 19);
        assert.ok(refused.every(({ status }) => status === 409));
    });

    test("the same email in capital letters is already taken", async () => {
        const account = newAccount();
        await register(account);

        const { status } = await register({ ...account, email: account.email.toUpperCase() });

        assert.equal(status, 409);
    });
});

describe("login", () => {
    test("the right password returns the user and a working token", async () => {
        const account = newAccount();
        const registered = await register(account);

        const { status, body } = await login({ email: account.email, password: account.password });

        assert.equal(status, 200);
        assert.deepEqual(body, { user: registered.body.user, token: body.token });
        await checkToken(body.token, body.user);
    });

    test("a wrong password and an unknown email get the same 401", async () => {
        const account = newAccount();
        await register(account);

        const wrongPassword = await login({ email: account.email, password: "wrong-password" });
        const unknownEmail = await login({ email: newAccount().email, password: account.password });

        assert.equal(wrongPassword.status, 401);
        assert.deepEqual(wrongPassword, unknownEmail);
    });
});

test("a bad token gets a 401", async (t) => {
    const { body } = await register(newAccount());
    const { id, role } = body.user;

    const badTokens = {
        missing: undefined,
        broken: `${body.token}x`,
        forged: jwt.sign({ id, role }, "someone-elses-secret"),
        expired: jwt.sign({ id, role }, config.jwtSecret, { expiresIn: -1 }),
    };

    for (const [kind, token] of Object.entries(badTokens)) {
        await t.test(kind, async () => {
            const me = await getMe(token);

            assert.equal(me.status, 401);
            assert.equal(me.body.error.code, "UNAUTHORIZED");
        });
    }
});
