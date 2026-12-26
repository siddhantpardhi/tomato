import { withTransaction } from "../database/database.js";

export const acceptPaidOrder = async ({ eventId, orderId, amount }) => {
    try {
        return await withTransaction(async (client) => {
            const savedEvent = await client.query(
                `INSERT INTO payment_events (id, order_id, amount)
                 VALUES ($1, $2, $3)
                 ON CONFLICT (id) DO NOTHING
                 RETURNING id`,
                [eventId, orderId, amount]
            );
            if (!savedEvent.rows[0]) return null;

            const acceptedOrder = await client.query(
                `UPDATE orders SET status = 'ACCEPTED'
                 WHERE id = $1 AND status = 'PLACED'
                 RETURNING id`,
                [orderId]
            );
            return acceptedOrder.rows[0];
        });
    } catch (error) {
        console.error("[PAYMENT MODEL - acceptPaidOrder]", error);
        throw error;
    }
};
