import { riderChannel } from "../database/pubsub.js";
import { redis } from "../database/redis.js";

const LOCATIONS = "riders:locations";
const LAST_SEEN = "riders:last_seen";
const OFFLINE_AFTER = 60000;

export const saveLocations = async (riders) => {
    try {
        if (!riders.length) return;

        const now = Date.now();
        const commands = redis
            .multi()
            .geoadd(LOCATIONS, ...riders.flatMap(({ id, lat, lng }) => [lng, lat, id]))
            .zadd(LAST_SEEN, ...riders.flatMap(({ id }) => [now, id]));
        for (const { id, lat, lng } of riders) commands.publish(riderChannel(id), JSON.stringify({ lat, lng }));

        const replies = await commands.exec();
        const failed = replies.find(([error]) => error);
        if (failed) throw failed[0];
    } catch (error) {
        console.error("[LOCATION MODEL - saveLocations]", error);
        throw error;
    }
};

const removeSilentRiders = async () => {
    const silent = await redis.zrangebyscore(LAST_SEEN, 0, Date.now() - OFFLINE_AFTER);
    if (!silent.length) return;

    await redis
        .multi()
        .zrem(LOCATIONS, ...silent)
        .zrem(LAST_SEEN, ...silent)
        .exec();
};

export const findRidersNear = async ({ lat, lng }, radiusInKm) => {
    try {
        await removeSilentRiders();
        return await redis.geosearch(LOCATIONS, "FROMLONLAT", lng, lat, "BYRADIUS", radiusInKm, "km", "ASC");
    } catch (error) {
        console.error("[LOCATION MODEL - findRidersNear]", error);
        throw error;
    }
};

export const findRiderLocation = async (id) => {
    try {
        const [[position], lastSeen] = await Promise.all([redis.geopos(LOCATIONS, id), redis.zscore(LAST_SEEN, id)]);
        if (!position || lastSeen < Date.now() - OFFLINE_AFTER) return null;

        const [lng, lat] = position.map(Number);
        return { lat, lng };
    } catch (error) {
        console.error("[LOCATION MODEL - findRiderLocation]", error);
        throw error;
    }
};
