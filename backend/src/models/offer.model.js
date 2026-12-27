import { pool } from "../database/database.js";

export const insertOffer = async (client, orderId, riderId) => {
    try {
        await client.query(
            `INSERT INTO offers (order_id, rider_id, expires_at)
             VALUES ($1, $2, now() + interval '30 seconds')`,
            [orderId, riderId]
        );
    } catch (error) {
        console.error("[OFFER MODEL - insertOffer]", error);
        throw error;
    }
};

export const markAccepted = async (client, id) => {
    try {
        const { rows } = await client.query(
            `UPDATE offers SET status = 'ACCEPTED'
             WHERE id = $1 AND status = 'PENDING' AND expires_at > now()
             RETURNING id`,
            [id]
        );
        return rows.length > 0;
    } catch (error) {
        console.error("[OFFER MODEL - markAccepted]", error);
        throw error;
    }
};

export const markExpired = async (client, id) => {
    try {
        const { rows } = await client.query(
            "UPDATE offers SET status = 'EXPIRED' WHERE id = $1 AND status = 'PENDING' RETURNING rider_id",
            [id]
        );
        return rows[0]?.rider_id;
    } catch (error) {
        console.error("[OFFER MODEL - markExpired]", error);
        throw error;
    }
};

export const closeOffer = async (client, orderId) => {
    try {
        const { rows } = await client.query(
            `UPDATE offers SET status = 'CLOSED'
             WHERE order_id = $1 AND status IN ('PENDING', 'ACCEPTED')
             RETURNING rider_id`,
            [orderId]
        );
        return rows[0]?.rider_id;
    } catch (error) {
        console.error("[OFFER MODEL - closeOffer]", error);
        throw error;
    }
};

export const findOverdueOffers = async () => {
    try {
        const { rows } = await pool.query(
            "SELECT id, order_id FROM offers WHERE status = 'PENDING' AND expires_at <= now()"
        );
        return rows;
    } catch (error) {
        console.error("[OFFER MODEL - findOverdueOffers]", error);
        throw error;
    }
};

export const findOpenOffers = async (riderId) => {
    try {
        const { rows } = await pool.query(
            `SELECT id AS offer_id, order_id FROM offers
             WHERE rider_id = $1 AND status = 'PENDING' AND expires_at > now()
             ORDER BY created_at`,
            [riderId]
        );
        return rows;
    } catch (error) {
        console.error("[OFFER MODEL - findOpenOffers]", error);
        throw error;
    }
};

export const findOffer = async (id, riderId) => {
    try {
        const { rows } = await pool.query(
            "SELECT id, order_id, rider_id FROM offers WHERE id = $1 AND rider_id = $2",
            [id, riderId]
        );
        return rows[0];
    } catch (error) {
        console.error("[OFFER MODEL - findOffer]", error);
        throw error;
    }
};
