import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { pool } from "../src/database/database.js";
import { createToken } from "../src/utils/token.js";
import { request } from "./helpers/app.js";

const id = "3fa85f64-5717-4562-b3fc-2c963f66afa6";
const token = createToken({ id, role: "customer" });
const near = { lat: 12.97, lng: 77.59 };
const account = { role: "customer", name: "Asha", email: "asha@example.test", password: "correct-password", ...near };
const actors = { riders: 1, restaurants: 1, customers: 1, near };
const order = { restaurant_id: id, items: [{ name: "Dosa", qty: 2 }] };

const argumentsOf = (print) => print.mock.calls.map((call) => call.arguments);

describe("when the database fails, the error is logged at every stage and hidden from the user", () => {
    const failingRequests = [
        ["POST", "/api/auth/register", account, ["USER MODEL - createUser", "AUTH CONTROLLER - register"]],
        ["POST", "/api/auth/login", account, ["USER MODEL - findUserByEmail", "AUTH CONTROLLER - login"]],
        ["GET", "/api/auth/me", undefined, ["USER MODEL - findUserById", "AUTH CONTROLLER - getMe"]],
        ["POST", "/api/eval/actors", actors, ["USER MODEL - createTestUsers", "EVAL CONTROLLER - createActors"]],
        ["GET", `/api/orders/${id}`, undefined, ["ORDER MODEL - findOrderById", "ORDER CONTROLLER - getOrder"]],
        [
            "POST",
            `/api/orders/${id}/status`,
            { status: "CANCELLED" },
            ["ORDER MODEL - findOrderById", "ORDER CONTROLLER - changeOrderStatus"],
        ],
        [
            "POST",
            "/api/orders",
            order,
            [
                "CUSTOMER MODEL - findCustomerById",
                "RESTAURANT MODEL - findRestaurantById",
                "ORDER CONTROLLER - placeOrder",
            ],
        ],
    ];

    for (const [method, path, body, stages] of failingRequests) {
        test(`${method} ${path}`, async (t) => {
            const databaseError = new Error("the database is down");
            const fail = async () => {
                throw databaseError;
            };
            const print = t.mock.method(console, "error", () => {});
            t.mock.method(pool, "query", fail);
            t.mock.method(pool, "connect", fail);

            const response = await request(method, path, { body, token, headers: { "Idempotency-Key": "key" } });

            assert.equal(response.status, 500);
            assert.deepEqual(response.body.error, {
                code: "INTERNAL_ERROR",
                message: "Something went wrong on our side",
                details: null,
            });
            assert.deepEqual(argumentsOf(print), [
                ...stages.map((stage) => [`[${stage}]`, databaseError]),
                [`${method} ${path} 500 INTERNAL_ERROR: Something went wrong on our side`, databaseError],
            ]);
        });
    }
});

test("a refused request is logged in one line", async (t) => {
    const print = t.mock.method(console, "warn", () => {});

    await request("GET", "/api/auth/me");
    await request("GET", "/api/orders/abc", { token });

    assert.deepEqual(argumentsOf(print), [
        ["GET /api/auth/me 401 UNAUTHORIZED: Log in first", ""],
        ["GET /api/orders/abc 400 INVALID_FIELDS: Invalid fields: id", { id: "must be a valid id" }],
    ]);
});
