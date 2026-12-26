import { pool, withTransaction } from "../database/database.js";

export const createUser = ({ role, name, email, passwordHash, lat, lng }) =>
    withTransaction(async (client) => {
        const { rows } = await client.query(
            `INSERT INTO users (role, name, email, password_hash)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (email) DO NOTHING
             RETURNING id, role, name, email`,
            [role, name, email, passwordHash]
        );
        const user = rows[0];
        if (!user) return null;

        if (role === "rider") {
            await client.query("INSERT INTO riders (user_id) VALUES ($1)", [user.id]);
        }
        if (role === "restaurant") {
            await client.query("INSERT INTO restaurants (user_id, lat, lng) VALUES ($1, $2, $3)", [user.id, lat, lng]);
        }

        return user;
    });

export const findUserByEmail = async (email) => {
    const { rows } = await pool.query("SELECT id, role, name, email, password_hash FROM users WHERE email = $1", [email]);
    return rows[0];
};

export const findUserById = async (id) => {
    const { rows } = await pool.query("SELECT id, role, name, email FROM users WHERE id = $1", [id]);
    return rows[0];
};
