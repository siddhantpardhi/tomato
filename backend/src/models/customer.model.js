import { pool } from "../database/database.js";

export const findCustomerById = async (id) => {
    const { rows } = await pool.query("SELECT user_id, lat, lng FROM customers WHERE user_id = $1", [id]);
    return rows[0];
};
