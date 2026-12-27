import { randomUUID } from "node:crypto";
import config from "../src/config.js";
import { sign } from "../src/utils/signature.js";

const [orderId, amount] = process.argv.slice(2);

if (!orderId || !amount) {
    console.error("Usage: npm run pay -- <order_id> <amount>");
    process.exit(1);
}

const body = JSON.stringify({
    id: `evt_${randomUUID()}`,
    type: "payment.succeeded",
    data: { order_id: orderId, amount: Number(amount) },
});
const timestamp = Math.floor(Date.now() / 1000);
const baseUrl = process.env.BASE_URL ?? `http://localhost:${config.port}`;

const response = await fetch(`${baseUrl}/api/payments/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Signature": `t=${timestamp},v1=${sign(timestamp, body)}` },
    body,
});

console.log(response.status, await response.json());
