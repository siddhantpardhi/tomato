import { pool } from "../database/database.js";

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
