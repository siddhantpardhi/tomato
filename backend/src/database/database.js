import { setTimeout as sleep } from "node:timers/promises";
import pg from "pg";
import config from "../config.js";

const MAX_TRIES = 5;
const RETRY_INTERVAL = 3000;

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

export const connectDB = async () => {
    for (let attempt = 1; attempt <= MAX_TRIES; attempt++) {
        try {
            await pool.query("SELECT 1");
            console.log("Postgres connected");
            return;
        } catch (error) {
            console.error(`Try ${attempt} of ${MAX_TRIES} to reach Postgres failed: ${error.message || error.code}`);
            if (attempt < MAX_TRIES) await sleep(RETRY_INTERVAL);
        }
    }
    process.exit(1);
};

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
