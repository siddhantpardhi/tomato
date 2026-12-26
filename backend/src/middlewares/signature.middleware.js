import { timingSafeEqual } from "node:crypto";
import { InvalidFieldsError, UnauthorizedError } from "../utils/errors.js";
import { sign } from "../utils/signature.js";

const MAX_AGE_SECONDS = 300;

const parseJson = (text) => {
    try {
        return JSON.parse(text);
    } catch {
        throw new InvalidFieldsError({ body: "must be valid JSON" });
    }
};

export const verifySignature = (req, res, next) => {
    const rawBody = req.body ?? "";
    const [, timestamp, signature] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(req.headers["x-signature"]) ?? [];
    if (!signature) throw new UnauthorizedError("The X-Signature header is missing or has the wrong format");

    const isGenuine = timingSafeEqual(Buffer.from(signature), Buffer.from(sign(timestamp, rawBody)));
    if (!isGenuine) throw new UnauthorizedError("The signature is wrong");

    const age = Math.abs(Date.now() / 1000 - timestamp);
    if (age > MAX_AGE_SECONDS) throw new UnauthorizedError("The signature is too old");

    req.body = parseJson(rawBody);
    next();
};
