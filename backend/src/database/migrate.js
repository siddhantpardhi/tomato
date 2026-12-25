import { readdir, readFile } from "node:fs/promises";
import { pool, withTransaction } from "./database.js";

const MIGRATIONS_FOLDER = new URL("../../migrations/", import.meta.url);

export const runMigrations = async () => {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            name text PRIMARY KEY,
            run_at timestamptz NOT NULL DEFAULT now()
        )
    `);

    const { rows } = await pool.query("SELECT name FROM schema_migrations");
    const alreadyRun = rows.map((row) => row.name);

    const files = await readdir(MIGRATIONS_FOLDER);
    const newFiles = files.filter((file) => file.endsWith(".sql") && !alreadyRun.includes(file)).sort();

    for (const file of newFiles) {
        console.log(`Running migration ${file}`);
        const sql = await readFile(new URL(file, MIGRATIONS_FOLDER), "utf8");

        await withTransaction(async (client) => {
            await client.query(sql);
            await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        });
    }
};
