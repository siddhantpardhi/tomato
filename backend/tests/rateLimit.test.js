import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { redis } from "../src/database/redis.js";
import { RATE_LIMITS } from "../src/utils/rateLimits.js";
import { createToken } from "../src/utils/token.js";
import { baseUrl, request } from "./helpers/app.js";

const setLimit = (t, name, max, seconds = 60) => {
    const before = { ...RATE_LIMITS[name] };
    Object.assign(RATE_LIMITS[name], { max, seconds });
    t.after(() => Object.assign(RATE_LIMITS[name], before));
};

const newIp = () => `test-${randomUUID()}`;
const newCustomer = () => createToken({ id: randomUUID(), role: "customer" });

const login = (ip, path = "/api/auth/login") => request("POST", path, { body: {}, headers: { "X-Real-IP": ip } });

const statusesOf = async (count, send) => {
    const statuses = [];
    for (let i = 0; i < count; i++) statuses.push((await send()).status);
    return statuses;
};

test("too many logins from one IP address get a 429, and other addresses don't", async (t) => {
    setLimit(t, "login", 3);
    const ip = newIp();

    assert.deepEqual(await statusesOf(3, () => login(ip)), [400, 400, 400]);
    const { status, body } = await login(ip);
    assert.equal(status, 429);
    assert.equal(body.error.code, "TOO_MANY_REQUESTS");
    assert.match(body.error.message, /^Too many requests, try again in (59|60) seconds$/);
    assert.equal((await login(newIp())).status, 400);
});

test("registering and logging in share one limit", async (t) => {
    setLimit(t, "login", 2);
    const ip = newIp();

    assert.deepEqual(await statusesOf(2, () => login(ip, "/api/auth/register")), [400, 400]);
    assert.equal((await login(ip)).status, 429);
});

test("the Retry-After header says how long to wait, and then it works again", async (t) => {
    setLimit(t, "login", 1, 1);
    const ip = newIp();
    await login(ip);
    const response = await fetch(`${baseUrl}/api/auth/login`, { method: "POST", headers: { "X-Real-IP": ip } });
    await new Promise((resolve) => setTimeout(resolve, 1100));

    assert.equal(response.status, 429);
    assert.equal(response.headers.get("retry-after"), "1");
    assert.equal((await login(ip)).status, 400);
});

test("trying again and again doesn't make the wait longer", async (t) => {
    setLimit(t, "login", 1, 1);
    const ip = newIp();
    const statuses = await statusesOf(8, async () => {
        await new Promise((resolve) => setTimeout(resolve, 200));
        return login(ip);
    });

    assert.deepEqual(statuses.slice(0, 2), [400, 429]);
    assert.ok(statuses.slice(2).includes(400));
});

test("every user has their own limit, whatever their IP address is", async (t) => {
    setLimit(t, "everything", 3);
    const ip = newIp();
    const [first, second] = [newCustomer(), newCustomer()];
    const getOrder = (token) => request("GET", "/api/orders/abc", { token, headers: { "X-Real-IP": ip } });

    assert.deepEqual(await statusesOf(5, () => getOrder(first)), [400, 400, 400, 429, 429]);
    assert.deepEqual(await statusesOf(3, () => getOrder(second)), [400, 400, 400]);
    assert.deepEqual(await statusesOf(4, () => getOrder()), [401, 401, 401, 429]);
});

test("support questions have their own limit per user", async (t) => {
    setLimit(t, "support", 2);
    const [first, second] = [newCustomer(), newCustomer()];
    const ask = (token) => request("POST", "/api/support/ask", { token, body: {} });

    assert.deepEqual(await statusesOf(3, () => ask(first)), [400, 400, 429]);
    assert.equal((await ask(second)).status, 400);
});

test("payments are never limited", async (t) => {
    setLimit(t, "everything", 0);
    const pay = () => request("POST", "/api/payments/webhook", { body: "{}", headers: { "X-Real-IP": newIp() } });

    assert.deepEqual(await statusesOf(3, pay), [401, 401, 401]);
});

test("everything still works when Redis can't count", async (t) => {
    setLimit(t, "login", 0);
    const redisError = new Error("redis is down");
    t.mock.method(redis, "multi", () => {
        throw redisError;
    });
    const print = t.mock.method(console, "error", () => {});

    assert.equal((await login(newIp())).status, 400);
    assert.deepEqual(print.mock.calls[0].arguments, ["[RATE LIMIT MODEL - countRequest]", redisError]);
});
