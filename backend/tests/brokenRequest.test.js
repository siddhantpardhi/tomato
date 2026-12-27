import assert from "node:assert/strict";
import { test } from "node:test";
import { baseUrl, request } from "./helpers/app.js";

const brokenRequests = [
    ["broken JSON", "/api/auth/login", '{"email": ', 400, "The body must be valid JSON"],
    ["text instead of an object", "/api/auth/login", '"hello"', 400, "The body must be valid JSON"],
    ["a body over 100 KB", "/api/auth/login", `"${"a".repeat(110000)}"`, 413, "The body must be at most 100 KB"],
    ["a payment over 100 KB", "/api/payments/webhook", "a".repeat(110000), 413, "The body must be at most 100 KB"],
    ["a broken URL", "/api/orders/%E0%A4%A/status", "{}", 400, "Failed to decode param '%E0%A4%A'"],
];

for (const [name, path, body, status, message] of brokenRequests) {
    test(`${name} gets a ${status}, not a 500`, async (t) => {
        const print = t.mock.method(console, "error");
        const answer = await request("POST", path, { body });

        assert.equal(answer.status, status);
        assert.deepEqual(answer.body, { error: { code: "INVALID_REQUEST", message, details: null } });
        assert.equal(print.mock.callCount(), 0);
    });
}

test("a normal request still works after a broken one", async () => {
    await request("POST", "/api/auth/login", { body: "{" });

    assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
});
