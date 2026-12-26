import { pool } from "../database/database.js";

export const findRestaurantById = async (id) => {
    const { rows } = await pool.query("SELECT user_id, dish_price FROM restaurants WHERE user_id = $1", [id]);
    return rows[0];
};
