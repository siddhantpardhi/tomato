import { redis } from "../database/redis.js";

export const countRequest = async (key, seconds) => {
    try {
        const replies = await redis.multi().incr(key).expire(key, seconds, "NX").ttl(key).exec();
        const failed = replies.find(([error]) => error);
        if (failed) throw failed[0];

        const [[, count], , [, secondsLeft]] = replies;
        return { count, secondsLeft };
    } catch (error) {
        console.error("[RATE LIMIT MODEL - countRequest]", error);
        throw error;
    }
};
