import { redis } from "../database/redis.js";

const LOCATIONS = "riders:locations";
const LAST_SEEN = "riders:last_seen";

export const saveLocations = async (riders) => {
    try {
        if (!riders.length) return;

        const now = Date.now();
        const replies = await redis
            .multi()
            .geoadd(LOCATIONS, ...riders.flatMap(({ id, lat, lng }) => [lng, lat, id]))
            .zadd(LAST_SEEN, ...riders.flatMap(({ id }) => [now, id]))
            .exec();

        const failed = replies.find(([error]) => error);
        if (failed) throw failed[0];
    } catch (error) {
        console.error("[LOCATION MODEL - saveLocations]", error);
        throw error;
    }
};
