import { countRequest } from "../models/rateLimit.model.js";
import { TooManyRequestsError } from "../utils/errors.js";
import { RATE_LIMITS } from "../utils/rateLimits.js";
import { readToken } from "../utils/token.js";

const byIp = (req) => req.headers["x-real-ip"] ?? req.ip;

const byUser = (req) => {
    try {
        return readToken(req.headers.authorization.split(" ")[1]).id;
    } catch {
        return byIp(req);
    }
};

const limitRequests = (name, findCaller) => async (req, res, next) => {
    const { max, seconds } = RATE_LIMITS[name];
    const result = await countRequest(`limit:${name}:${findCaller(req)}`, seconds).catch(() => null);

    if (result?.count > max) {
        res.set("Retry-After", String(result.secondsLeft));
        throw new TooManyRequestsError(result.secondsLeft);
    }
    next();
};

export const limitEverything = limitRequests("everything", byUser);
export const limitLogins = limitRequests("login", byIp);
export const limitQuestions = limitRequests("support", byUser);
