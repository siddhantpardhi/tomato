import config from "./config.js";
import { app } from "./app.js";
import { createAdmin } from "./database/createAdmin.js";
import { connectDB, pool } from "./database/database.js";
import { runMigrations } from "./database/migrate.js";
import { connectRedis, redis } from "./database/redis.js";
import { startDispatch } from "./queues/dispatch.queue.js";

const SHUTDOWN_TIMEOUT = 10000;

await connectDB();
await connectRedis();
await runMigrations();
await createAdmin();

const stopDispatch = startDispatch();

const server = app.listen(config.port, (error) => {
    if (error) {
        console.error(`Could not start on port ${config.port}: ${error.message}`);
        process.exit(1);
    }
    console.log(`Server is running on http://localhost:${config.port}`);
});

let isShuttingDown = false;

const shutDown = (signal) => {
    if (isShuttingDown) return;
    isShuttingDown = true;
    console.log(`${signal} received, finishing the requests in progress`);

    server.close(async () => {
        await stopDispatch();
        await pool.end();
        redis.disconnect();
        console.log("Server stopped");
        process.exit(0);
    });

    setTimeout(() => {
        console.error("Some requests took too long, stopping anyway");
        process.exit(1);
    }, SHUTDOWN_TIMEOUT).unref();
};

process.on("SIGINT", () => shutDown("SIGINT"));
process.on("SIGTERM", () => shutDown("SIGTERM"));
