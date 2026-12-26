import { createHmac } from "node:crypto";
import config from "../config.js";

export const sign = (timestamp, rawBody) =>
    createHmac("sha256", config.paymentWebhookSecret).update(`${timestamp}.`).update(rawBody).digest("hex");
