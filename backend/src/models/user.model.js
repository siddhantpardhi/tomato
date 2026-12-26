import { pool, withTransaction } from "../database/database.js";

export const createUser = async ({ role, name, email, passwordHash, lat, lng, dish_price }) => {
    try {
        return await withTransaction(async (client) => {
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
                await client.query("INSERT INTO restaurants (user_id, lat, lng, dish_price) VALUES ($1, $2, $3, $4)", [
                    user.id,
                    lat,
                    lng,
                    dish_price,
                ]);
            }
            if (role === "customer") {
                await client.query("INSERT INTO customers (user_id, lat, lng) VALUES ($1, $2, $3)", [
                    user.id,
                    lat,
                    lng,
                ]);
            }

            return user;
        });
    } catch (error) {
        console.error("[USER MODEL - createUser]", error);
        throw error;
    }
};

const insertTestUsers = async (client, role, count) => {
    const { rows } = await client.query(
        `INSERT INTO users (role, name, email)
         SELECT $1, $1 || ' ' || n, $1 || '-' || gen_random_uuid() || '@eval.tomato.test'
         FROM generate_series(1, $2) AS n
         RETURNING id`,
        [role, count]
    );
    return rows.map((row) => row.id);
};

const MAX_OFFSET_DEGREES = 0.013;

const randomlyNear = (value) => value + (Math.random() * 2 - 1) * MAX_OFFSET_DEGREES;

const insertLocations = (client, table, userIds, near) =>
    client.query(
        `INSERT INTO ${table} (user_id, lat, lng)
         SELECT * FROM unnest($1::uuid[], $2::float8[], $3::float8[])`,
        [userIds, userIds.map(() => randomlyNear(near.lat)), userIds.map(() => randomlyNear(near.lng))]
    );

export const createTestUsers = async ({ riders, restaurants, customers, near, capacity }) => {
    try {
        return await withTransaction(async (client) => {
            const riderIds = await insertTestUsers(client, "rider", riders);
            const restaurantIds = await insertTestUsers(client, "restaurant", restaurants);
            const customerIds = await insertTestUsers(client, "customer", customers);

            await client.query("INSERT INTO riders (user_id, capacity) SELECT unnest($1::uuid[]), $2", [
                riderIds,
                capacity,
            ]);
            await insertLocations(client, "restaurants", restaurantIds, near);
            await insertLocations(client, "customers", customerIds, near);

            return { riders: riderIds, restaurants: restaurantIds, customers: customerIds };
        });
    } catch (error) {
        console.error("[USER MODEL - createTestUsers]", error);
        throw error;
    }
};

export const findUserByEmail = async (email) => {
    try {
        const { rows } = await pool.query("SELECT id, role, name, email, password_hash FROM users WHERE email = $1", [
            email,
        ]);
        return rows[0];
    } catch (error) {
        console.error("[USER MODEL - findUserByEmail]", error);
        throw error;
    }
};

export const findUserById = async (id) => {
    try {
        const { rows } = await pool.query("SELECT id, role, name, email FROM users WHERE id = $1", [id]);
        return rows[0];
    } catch (error) {
        console.error("[USER MODEL - findUserById]", error);
        throw error;
    }
};
