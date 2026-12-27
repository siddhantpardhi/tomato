import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { pool } from "../../src/database/database.js";
import { sign } from "../../src/utils/signature.js";
import { request } from "./app.js";

const KM_PER_DEGREE = 111.2;

export const createActors = async (near, { riders = 1, customers = 1, capacity = 2 } = {}) => {
    const { body } = await request("POST", "/api/eval/actors", {
        body: { riders, restaurants: 1, customers, near, rider_capacity: capacity },
    });
    const [restaurant] = body.restaurants;
    const { rows } = await pool.query("SELECT lat, lng FROM restaurants WHERE user_id = $1", [restaurant.id]);
    return { ...body, customer: body.customers[0], restaurant: { ...restaurant, ...rows[0] } };
};

export const moveRider = (rider, restaurant, km) =>
    request("POST", `/api/riders/${rider.id}/location`, {
        token: rider.token,
        body: { lat: restaurant.lat + km / KM_PER_DEGREE, lng: restaurant.lng },
    });

export const setStatus = (order, status, { token }) =>
    request("POST", `/api/orders/${order.id}/status`, { token, body: { status } });

export const placeOrder = async ({ customer, restaurant }) => {
    const { body: order } = await request("POST", "/api/orders", {
        token: customer.token,
        headers: { "Idempotency-Key": randomUUID() },
        body: { restaurant_id: restaurant.id, items: [{ name: "Dosa", qty: 1 }] },
    });
    return order;
};

export const pay = (order) => {
    const body = JSON.stringify({
        id: `evt_${randomUUID()}`,
        type: "payment.succeeded",
        data: { order_id: order.id, amount: order.total },
    });
    const timestamp = Math.floor(Date.now() / 1000);
    return request("POST", "/api/payments/webhook", {
        body,
        headers: { "X-Signature": `t=${timestamp},v1=${sign(timestamp, body)}` },
    });
};

export const createAcceptedOrder = async (actors) => {
    const order = await placeOrder(actors);
    await pool.query("UPDATE orders SET status = 'ACCEPTED' WHERE id = $1", [order.id]);
    return order;
};

export const createReadyOrder = async (actors) => {
    const order = await createAcceptedOrder(actors);
    await setStatus(order, "READY", actors.restaurant);
    return order;
};

export const offersOf = async (rider) => {
    const { body } = await request("GET", `/api/riders/${rider.id}/offers`, { token: rider.token });
    return body.offers;
};

export const accept = (rider, offerId) =>
    request("POST", `/api/riders/${rider.id}/offers/${offerId}/accept`, { token: rider.token });

export const waitFor = async (check, description, seconds = 20) => {
    const deadline = Date.now() + seconds * 1000;
    while (Date.now() < deadline) {
        const result = await check();
        if (result) return result;
        await sleep(20);
    }
    throw new Error(`Waited ${seconds} seconds for ${description}`);
};

export const waitForOffer = (rider) =>
    waitFor(async () => {
        const [offer] = await offersOf(rider);
        return offer;
    }, "an offer");

export const slotsOf = async (rider) => {
    const { rows } = await pool.query("SELECT slots_used FROM riders WHERE user_id = $1", [rider.id]);
    return rows[0].slots_used;
};

export const endOffer = (offerId) =>
    pool.query("UPDATE offers SET expires_at = now() - interval '1 second' WHERE id = $1", [offerId]);
