import { pool } from "../database/database.js";

export const findFreeRiders = async (orderId, nearbyRiderIds) => {
    try {
        const { rows } = await pool.query(
            `SELECT user_id FROM riders
             WHERE user_id = ANY($1) AND slots_used < capacity
             ORDER BY
                 (SELECT count(*) FROM offers WHERE order_id = $2 AND rider_id = user_id),
                 array_position($1, user_id)`,
            [nearbyRiderIds, orderId]
        );
        return rows.map((row) => row.user_id);
    } catch (error) {
        console.error("[RIDER MODEL - findFreeRiders]", error);
        throw error;
    }
};

export const takeSlot = async (client, riderId) => {
    try {
        const { rows } = await client.query(
            `UPDATE riders SET slots_used = slots_used + 1
             WHERE user_id = $1 AND slots_used < capacity
             RETURNING user_id`,
            [riderId]
        );
        return rows.length > 0;
    } catch (error) {
        console.error("[RIDER MODEL - takeSlot]", error);
        throw error;
    }
};

export const freeSlot = async (client, riderId) => {
    try {
        await client.query("UPDATE riders SET slots_used = slots_used - 1 WHERE user_id = $1", [riderId]);
    } catch (error) {
        console.error("[RIDER MODEL - freeSlot]", error);
        throw error;
    }
};
