import { pool, withTransaction } from "../database/database.js";
import { closeOffer } from "./offer.model.js";
import { freeSlot } from "./rider.model.js";

const ORDER_COLUMNS = "id, status, total, items, customer_id, restaurant_id, rider_id, drop_lat, drop_lng, created_at";

export const createOrder = async ({ customer, restaurant, items, total, idempotencyKey }) => {
    try {
        const { rows } = await pool.query(
            `INSERT INTO orders (customer_id, restaurant_id, items, total, drop_lat, drop_lng, idempotency_key)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             ON CONFLICT (customer_id, idempotency_key) DO NOTHING
             RETURNING ${ORDER_COLUMNS}`,
            [
                customer.user_id,
                restaurant.user_id,
                JSON.stringify(items),
                total,
                customer.lat,
                customer.lng,
                idempotencyKey,
            ]
        );
        return rows[0];
    } catch (error) {
        console.error("[ORDER MODEL - createOrder]", error);
        throw error;
    }
};

export const findOrderByKey = async (customerId, idempotencyKey) => {
    try {
        const { rows } = await pool.query(
            `SELECT ${ORDER_COLUMNS} FROM orders WHERE customer_id = $1 AND idempotency_key = $2`,
            [customerId, idempotencyKey]
        );
        return rows[0];
    } catch (error) {
        console.error("[ORDER MODEL - findOrderByKey]", error);
        throw error;
    }
};

export const findOrderById = async (id) => {
    try {
        const { rows } = await pool.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1`, [id]);
        return rows[0];
    } catch (error) {
        console.error("[ORDER MODEL - findOrderById]", error);
        throw error;
    }
};

export const lockOrder = async (client, id) => {
    try {
        await client.query("SELECT id FROM orders WHERE id = $1 FOR UPDATE", [id]);
    } catch (error) {
        console.error("[ORDER MODEL - lockOrder]", error);
        throw error;
    }
};

export const needsRider = async (client, id) => {
    try {
        const { rows } = await client.query(
            `SELECT id FROM orders
             WHERE id = $1 AND status = 'READY' AND rider_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM offers WHERE order_id = $1 AND status = 'PENDING')`,
            [id]
        );
        return rows.length > 0;
    } catch (error) {
        console.error("[ORDER MODEL - needsRider]", error);
        throw error;
    }
};

export const saveRider = async (client, id, riderId) => {
    try {
        await client.query("UPDATE orders SET rider_id = $1 WHERE id = $2", [riderId, id]);
    } catch (error) {
        console.error("[ORDER MODEL - saveRider]", error);
        throw error;
    }
};

export const moveOrder = async (client, { orderId, from, to, changedBy }) => {
    try {
        const { rows } = await client.query(
            `UPDATE orders SET status = $1
             WHERE id = $2 AND status = ANY($3)
             RETURNING ${ORDER_COLUMNS}`,
            [to, orderId, from]
        );
        if (!rows[0]) return null;

        await client.query("INSERT INTO order_status_changes (order_id, status, changed_by) VALUES ($1, $2, $3)", [
            orderId,
            to,
            changedBy,
        ]);
        if (to === "DELIVERED" || to === "CANCELLED") {
            const riderId = await closeOffer(client, orderId);
            if (riderId) await freeSlot(client, riderId);
        }

        return rows[0];
    } catch (error) {
        console.error("[ORDER MODEL - moveOrder]", error);
        throw error;
    }
};

export const updateOrderStatus = async (change) => {
    try {
        return await withTransaction((client) => moveOrder(client, change));
    } catch (error) {
        console.error("[ORDER MODEL - updateOrderStatus]", error);
        throw error;
    }
};

export const findOrdersWithoutRider = async () => {
    try {
        const { rows } = await pool.query(
            `SELECT orders.id
             FROM orders
             JOIN order_status_changes AS ready ON ready.order_id = orders.id AND ready.status = 'READY'
             WHERE orders.status = 'READY' AND orders.rider_id IS NULL
             AND ready.created_at > now() - interval '30 minutes'
             AND NOT EXISTS (SELECT 1 FROM offers WHERE offers.order_id = orders.id AND offers.status = 'PENDING')
             ORDER BY ready.created_at`
        );
        return rows.map((row) => row.id);
    } catch (error) {
        console.error("[ORDER MODEL - findOrdersWithoutRider]", error);
        throw error;
    }
};

const SELECT_TIMELINE = `
    SELECT orders.id, orders.status, orders.restaurant_id, orders.rider_id,
        orders.drop_lat, orders.drop_lng, orders.created_at,
        max(changes.created_at) FILTER (WHERE changes.status = 'ACCEPTED') AS paid_at,
        max(changes.created_at) FILTER (WHERE changes.status = 'READY') AS ready_at,
        max(changes.created_at) FILTER (WHERE changes.status = 'PICKED_UP') AS picked_up_at,
        max(changes.created_at) FILTER (WHERE changes.status IN ('DELIVERED', 'CANCELLED')) AS finished_at,
        (SELECT max(created_at) FROM offers
            WHERE order_id = orders.id AND rider_id = orders.rider_id) AS rider_accepted_at,
        (SELECT count(*)::int FROM offers WHERE order_id = orders.id AND status = 'EXPIRED') AS expired_offers
    FROM orders
    LEFT JOIN order_status_changes AS changes ON changes.order_id = orders.id`;

export const findCustomerTimeline = async (orderId, customerId) => {
    try {
        const { rows } = await pool.query(
            `${SELECT_TIMELINE}
             WHERE orders.id = $1 AND orders.customer_id = $2
             GROUP BY orders.id`,
            [orderId, customerId]
        );
        return rows[0];
    } catch (error) {
        console.error("[ORDER MODEL - findCustomerTimeline]", error);
        throw error;
    }
};

export const findLatestTimelines = async (customerId) => {
    try {
        const { rows } = await pool.query(
            `${SELECT_TIMELINE}
             WHERE orders.customer_id = $1
             GROUP BY orders.id
             ORDER BY orders.created_at DESC
             LIMIT 5`,
            [customerId]
        );
        return rows;
    } catch (error) {
        console.error("[ORDER MODEL - findLatestTimelines]", error);
        throw error;
    }
};

export const findRecentTimelines = async () => {
    try {
        const { rows } = await pool.query(
            `${SELECT_TIMELINE}
             WHERE orders.created_at > now() - interval '24 hours'
             GROUP BY orders.id`
        );
        return rows;
    } catch (error) {
        console.error("[ORDER MODEL - findRecentTimelines]", error);
        throw error;
    }
};
