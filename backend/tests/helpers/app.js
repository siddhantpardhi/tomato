import { once } from "node:events";
import { after } from "node:test";
import { app } from "../../src/app.js";
import { pool } from "../../src/database/database.js";

const server = app.listen(0);
await once(server, "listening");

const { port } = server.address();

export const request = async (method, path, { body, token, headers: extraHeaders } = {}) => {
    const headers = { "Content-Type": "application/json", ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`http://localhost:${port}${path}`, {
        method,
        headers,
        body: JSON.stringify(body),
    });

    return { status: response.status, body: await response.json() };
};

after(async () => {
    server.close();
    await pool.end();
});
