import { pool } from "../database/database.js";

export const findRestaurantById = async (id) => {
    try {
        const { rows } = await pool.query("SELECT user_id, lat, lng, dish_price FROM restaurants WHERE user_id = $1", [
            id,
        ]);
        return rows[0];
    } catch (error) {
        console.error("[RESTAURANT MODEL - findRestaurantById]", error);
        throw error;
    }
};
