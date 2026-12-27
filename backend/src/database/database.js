import pg from "pg";
import config from "../config.js";
import { connectTo } from "./connect.js";

export const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    max: 10,
    connectionTimeoutMillis: 5000,
});

const logConnectionError = (error) => {
    console.error(`Postgres connection error: ${error.message || error.code}`);
};

pool.on("error", logConnectionError);
pool.on("connect", (client) => client.on("error", logConnectionError));

export const connectDB = () => connectTo("Postgres", () => pool.query("SELECT 1"));

export const withTransaction = async (work) => {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
    } finally {
        client.release();
    }
};
