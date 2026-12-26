import pg from "pg";
import config from "../../src/config.js";
import { pool } from "../../src/database/database.js";
import { runMigrations } from "../../src/database/migrate.js";

const url = new URL(config.databaseUrl);
const name = url.pathname.slice(1);

if (!name.endsWith("_test")) {
    console.error(`Won't recreate "${name}": the name of a test database must end in _test`);
    process.exit(1);
}

url.pathname = "/postgres";
const client = new pg.Client({ connectionString: url.href });

await client.connect();
await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(name)} WITH (FORCE)`);
await client.query(`CREATE DATABASE ${client.escapeIdentifier(name)}`);
await client.end();

await runMigrations();
await pool.end();
