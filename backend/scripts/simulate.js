import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import config from "../src/config.js";
import { sign } from "../src/utils/signature.js";

const BASE_URL = process.env.BASE_URL ?? `http://localhost:${config.port}`;
const ORDERS = 200;
const RIDERS = 100;
const RESTAURANTS = 10;
const CUSTOMERS = 50;
const CAPACITY = 2;
const FOLLOWED_ORDERS = 20;
const LAZY_RIDERS = 5;
const ORDER_TIME = 40000;
const TIME_LIMIT = 240000;
const CENTER = { lat: 12.97, lng: 77.59 };

const readyAt = new Map();
const offeredAfter = [];
const ridersOf = new Map();
const problems = [];
let placed = 0;
let delivered = 0;
let mostOrdersAtOnce = 0;
let liveUpdates = 0;
let isFinished = false;

const randomBetween = (min, max) => min + Math.random() * (max - min);
const pick = (list) => list[Math.floor(Math.random() * list.length)];

const call = async (method, path, { token, body, headers } = {}) => {
    const response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(token && { Authorization: `Bearer ${token}` }),
            ...headers,
        },
        body: typeof body === "string" ? body : JSON.stringify(body),
    });
    const answer = await response.json();
    if (response.status >= 500 || response.status === 429) {
        problems.push(`${method} ${path.replace(/[0-9a-f-]{36}/g, ":id")} ${response.status}`);
    }
    return { status: response.status, body: answer };
};

const setStatus = (orderId, status, { token }) =>
    call("POST", `/api/orders/${orderId}/status`, { token, body: { status } });

const pay = (order) => {
    const body = JSON.stringify({
        id: `evt_${randomUUID()}`,
        type: "payment.succeeded",
        data: { order_id: order.id, amount: order.total },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    return call("POST", "/api/payments/webhook", {
        body,
        headers: { "X-Signature": `t=${timestamp},v1=${sign(timestamp, body)}` },
    });
};

const follow = async (orderId, { token }) => {
    const response = await fetch(`${BASE_URL}/api/orders/${orderId}/track`, {
        headers: { Authorization: `Bearer ${token}` },
    });
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
        liveUpdates += decoder.decode(chunk, { stream: true }).split("data: ").length - 1;
    }
};

const createOrder = async (index, { customers, restaurants }) => {
    await sleep(randomBetween(0, ORDER_TIME));
    const customer = pick(customers);
    const restaurant = pick(restaurants);
    const { body: order } = await call("POST", "/api/orders", {
        token: customer.token,
        headers: { "Idempotency-Key": randomUUID() },
        body: { restaurant_id: restaurant.id, items: [{ name: "Dosa", qty: 1 }] },
    });
    placed++;
    if (index < FOLLOWED_ORDERS) follow(order.id, customer).catch((error) => problems.push(`live: ${error.message}`));

    await pay(order);
    await setStatus(order.id, "READY", restaurant);
    readyAt.set(order.id, Date.now());
};

const move = async (rider) => {
    const position = {
        lat: CENTER.lat + randomBetween(-0.013, 0.013),
        lng: CENTER.lng + randomBetween(-0.013, 0.013),
    };
    while (!isFinished) {
        position.lat += randomBetween(-0.001, 0.001);
        position.lng += randomBetween(-0.001, 0.001);
        await call("POST", `/api/riders/${rider.id}/location`, { token: rider.token, body: position });
        await sleep(5000);
    }
};

const deliver = async (orderId, rider) => {
    await sleep(randomBetween(3000, 8000));
    await setStatus(orderId, "PICKED_UP", rider);
    await sleep(randomBetween(3000, 8000));
    const { status } = await setStatus(orderId, "DELIVERED", rider);
    if (status === 200) delivered++;
    rider.orders--;
};

const takeOffers = async (rider, isLazy) => {
    while (!isFinished) {
        const { body } = await call("GET", `/api/riders/${rider.id}/offers`, { token: rider.token });

        for (const { offer_id: offerId, order_id: orderId } of body.offers ?? []) {
            if (readyAt.has(orderId) && !ridersOf.has(orderId)) {
                offeredAfter.push(Date.now() - readyAt.get(orderId));
                ridersOf.set(orderId, []);
            }
            if (isLazy) continue;

            const { status } = await call("POST", `/api/riders/${rider.id}/offers/${offerId}/accept`, {
                token: rider.token,
            });
            if (status !== 200) continue;

            ridersOf.set(orderId, [...(ridersOf.get(orderId) ?? []), rider.id]);
            rider.orders++;
            mostOrdersAtOnce = Math.max(mostOrdersAtOnce, rider.orders);
            deliver(orderId, rider);
        }
        await sleep(1000);
    }
};

const started = Date.now();
const seconds = () => Math.round((Date.now() - started) / 1000);

console.log(`Creating ${ORDERS} orders and ${RIDERS} moving riders on ${BASE_URL}`);
const { status, body: actors } = await call("POST", "/api/eval/actors", {
    body: {
        riders: RIDERS,
        restaurants: RESTAURANTS,
        customers: CUSTOMERS,
        near: CENTER,
        rider_capacity: CAPACITY,
    },
});
if (status !== 201) {
    console.error(`Could not create the test users: ${status}. Is EVAL_HOOKS_ENABLED=true?`);
    process.exit(1);
}

const riders = actors.riders.map((rider) => ({ ...rider, orders: 0 }));
for (const [index, rider] of riders.entries()) {
    move(rider);
    takeOffers(rider, index < LAZY_RIDERS);
}
for (let index = 0; index < ORDERS; index++) createOrder(index, actors);

while (delivered < ORDERS && Date.now() - started < TIME_LIMIT) {
    await sleep(5000);
    console.log(`${seconds()} s: ${placed} placed, ${readyAt.size} ready, ${delivered} delivered`);
}
isFinished = true;
await sleep(1000);

offeredAfter.sort((a, b) => a - b);
const half = offeredAfter[Math.floor(offeredAfter.length / 2)];
const twice = [...ridersOf.values()].filter((list) => list.length > 1).length;

console.log(`\n${delivered} of ${ORDERS} orders delivered in ${seconds()} s`);
console.log(`A rider saw the offer after READY: half within ${half} ms, slowest ${offeredAfter.at(-1)} ms`);
console.log(`Orders given to two riders: ${twice}`);
console.log(`Most orders one rider carried at once: ${mostOrdersAtOnce} (allowed: ${CAPACITY})`);
console.log(`Live updates for the ${FOLLOWED_ORDERS} customers who followed their order: ${liveUpdates}`);
console.log(problems.length ? `Problems: ${[...new Set(problems)].join(", ")}` : "No failed requests");
process.exit(delivered === ORDERS && !twice && mostOrdersAtOnce <= CAPACITY && !problems.length ? 0 : 1);
