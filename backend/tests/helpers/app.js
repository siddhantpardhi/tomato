import { once } from "node:events";
import { after, mock } from "node:test";
import { app } from "../../src/app.js";
import { pool } from "../../src/database/database.js";
import { disconnectRedis, waitForRedis } from "../../src/database/redis.js";
import { RATE_LIMITS } from "../../src/utils/rateLimits.js";

RATE_LIMITS.login.max = Infinity;
RATE_LIMITS.everything.max = Infinity;

const printError = console.error;

mock.method(console, "warn", () => {});
mock.method(console, "error", (...args) => {
    if (!args[1]?.isTomatoError) printError(...args);
});

const server = app.listen(0);
await once(server, "listening");
await waitForRedis();

export const baseUrl = `http://localhost:${server.address().port}`;

export const request = async (method, path, { body, token, headers: extraHeaders } = {}) => {
    const headers = { "Content-Type": "application/json", ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: typeof body === "string" ? body : JSON.stringify(body),
    });

    return { status: response.status, body: await response.json() };
};

after(async () => {
    server.close();
    server.closeAllConnections();
    await pool.end();
    disconnectRedis();
});
