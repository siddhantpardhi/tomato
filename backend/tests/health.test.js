import assert from "node:assert/strict";
import { test } from "node:test";
import { request } from "./helpers/app.js";

test("the health check answers", async () => {
    const { status, body } = await request("GET", "/health");

    assert.equal(status, 200);
    assert.deepEqual(body, { status: "ok" });
});

test("an unknown URL gets a 404 in our error format", async () => {
    const { status, body } = await request("GET", "/nope");

    assert.equal(status, 404);
    assert.deepEqual(body, {
        error: { code: "NOT_FOUND", message: "No route for GET /nope", details: null },
    });
});
