import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import { pool } from "../src/database/database.js";
import { redis } from "../src/database/redis.js";
import { request } from "./helpers/app.js";

const { body: actors } = await request("POST", "/api/eval/actors", {
    body: { riders: 2, restaurants: 1, customers: 1, near: { lat: 12.97, lng: 77.59 } },
});
const [rider, otherRider] = actors.riders;

const ping = (id, body, { token }) => request("POST", `/api/riders/${id}/location`, { token, body });

const positionOf = async (id) => {
    const [position] = await redis.geopos("riders:locations", id);
    return position && { lng: Number(position[0]), lat: Number(position[1]) };
};

const lastSeen = async (id) => Number(await redis.zscore("riders:last_seen", id));

const assertAt = (position, { lat, lng }) => {
    assert.ok(Math.abs(position.lat - lat) < 0.00001, `lat is ${position.lat}, not ${lat}`);
    assert.ok(Math.abs(position.lng - lng) < 0.00001, `lng is ${position.lng}, not ${lng}`);
};

describe("a ping", () => {
    test("saves where the rider is, and when", async () => {
        const before = Date.now();
        const { status, body } = await ping(rider.id, { lat: 12.95, lng: 77.61 }, rider);
        const seen = await lastSeen(rider.id);

        assert.equal(status, 200);
        assert.deepEqual(body, { received: true });
        assertAt(await positionOf(rider.id), { lat: 12.95, lng: 77.61 });
        assert.ok(seen >= before && seen <= Date.now());
    });

    test("replaces the rider's last one", async () => {
        const riders = await request("POST", "/api/eval/actors", {
            body: { riders: 1, restaurants: 0, customers: 0, near: { lat: 12.97, lng: 77.59 } },
        });
        const [mover] = riders.body.riders;

        await ping(mover.id, { lat: 10, lng: 70 }, mover);
        const firstSeen = await lastSeen(mover.id);
        await new Promise((resolve) => setTimeout(resolve, 5));
        await ping(mover.id, { lat: 11, lng: 71 }, mover);

        assertAt(await positionOf(mover.id), { lat: 11, lng: 71 });
        assert.ok((await lastSeen(mover.id)) > firstSeen);
    });

    test("doesn't need Postgres", async (t) => {
        const fail = async () => {
            throw new Error("the database is down");
        };
        t.mock.method(pool, "query", fail);
        t.mock.method(pool, "connect", fail);
        const { status } = await ping(rider.id, { lat: 12.96, lng: 77.6 }, rider);

        assert.equal(status, 200);
    });

    test("100 riders can ping at once, and each keeps their own position", async () => {
        const { body } = await request("POST", "/api/eval/actors", {
            body: { riders: 100, restaurants: 0, customers: 0, near: { lat: 12.97, lng: 77.59 } },
        });
        const placeOf = (index) => ({ lat: 13 + index / 1000, lng: 78 - index / 1000 });
        const responses = await Promise.all(
            body.riders.map((person, index) => ping(person.id, placeOf(index), person))
        );
        const positions = await Promise.all(body.riders.map(({ id }) => positionOf(id)));

        assert.ok(responses.every(({ status }) => status === 200));
        positions.forEach((position, index) => assertAt(position, placeOf(index)));
    });
});

describe("a refused ping", () => {
    test("another rider's id gets a 403, and nothing is saved", async () => {
        const before = await positionOf(otherRider.id);

        for (const id of [otherRider.id, randomUUID(), "abc"]) {
            const { status, body } = await ping(id, { lat: 1, lng: 1 }, rider);

            assert.equal(status, 403);
            assert.equal(body.error.message, "You can only do this for yourself");
        }
        assert.deepEqual(await positionOf(otherRider.id), before);
    });

    test("only a rider can send one", async () => {
        for (const person of [actors.customers[0], actors.restaurants[0]]) {
            const { status, body } = await ping(person.id, { lat: 1, lng: 1 }, person);

            assert.equal(status, 403);
            assert.equal(body.error.message, "Only a rider can do this");
            assert.equal(await positionOf(person.id), null);
        }
    });

    test("no token gets a 401", async () => {
        const { status } = await ping(rider.id, { lat: 1, lng: 1 }, {});

        assert.equal(status, 401);
    });

    test("a missing or impossible position gets a 400 that names it", async (t) => {
        const badPositions = [
            ["no lat", { lng: 77 }, "MISSING_FIELDS", ["lat"]],
            ["nothing", undefined, "MISSING_FIELDS", ["lat", "lng"]],
            ["lat 85.01", { lat: 85.01, lng: 77 }, "INVALID_FIELDS", ["lat"]],
            ["lat -85.01", { lat: -85.01, lng: 77 }, "INVALID_FIELDS", ["lat"]],
            ["lng 180.01", { lat: 12, lng: 180.01 }, "INVALID_FIELDS", ["lng"]],
            ["lat as text", { lat: "12", lng: 77 }, "INVALID_FIELDS", ["lat"]],
        ];

        for (const [name, position, code, fields] of badPositions) {
            await t.test(name, async () => {
                const { status, body } = await ping(rider.id, position, rider);

                assert.equal(status, 400);
                assert.equal(body.error.code, code);
                assert.deepEqual(Object.keys(body.error.details), fields);
            });
        }
    });
});

test("the edges of what Redis can store are accepted", async () => {
    for (const position of [
        { lat: 85, lng: 180 },
        { lat: -85, lng: -180 },
    ]) {
        const { status } = await ping(rider.id, position, rider);

        assert.equal(status, 200);
        assertAt(await positionOf(rider.id), position);
    }
});

test("while Redis is down, commands fail at once and don't pile up in memory", async () => {
    const down = redis.duplicate({ port: 1 });
    down.on("error", () => {});
    const results = await Promise.allSettled(Array.from({ length: 100 }, () => down.ping()));
    const waiting = down.offlineQueue.length;
    down.disconnect();

    assert.ok(results.every(({ status }) => status === "rejected"));
    assert.equal(waiting, 0);
});

describe("when Redis fails, the error is logged and hidden from the rider", () => {
    const redisError = new Error("redis is down");

    const failures = {
        "Redis doesn't answer": async () => {
            throw redisError;
        },
        "Redis refuses one of the commands": async () => [
            [redisError, null],
            [null, 1],
        ],
    };

    for (const [name, exec] of Object.entries(failures)) {
        test(name, async (t) => {
            const commands = { exec };
            for (const name of ["incr", "expire", "ttl", "geoadd", "zadd", "publish"]) commands[name] = () => commands;
            t.mock.method(redis, "multi", () => commands);
            const print = t.mock.method(console, "error", () => {});
            const { status, body } = await ping(rider.id, { lat: 12, lng: 77 }, rider);

            assert.equal(status, 500);
            assert.equal(body.error.message, "Something went wrong on our side");
            assert.deepEqual(
                print.mock.calls.map((call) => call.arguments),
                [
                    ["[RATE LIMIT MODEL - countRequest]", redisError],
                    ["[LOCATION MODEL - saveLocations]", redisError],
                    ["[RIDER CONTROLLER - saveLocation]", redisError],
                    [
                        `POST /api/riders/${rider.id}/location 500 INTERNAL_ERROR: Something went wrong on our side`,
                        redisError,
                    ],
                ]
            );
        });
    }
});
