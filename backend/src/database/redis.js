import { once } from "node:events";
import { Redis } from "ioredis";
import config from "../config.js";
import { connectTo } from "./connect.js";

export const redis = new Redis(config.redisUrl, { commandTimeout: 2000, enableOfflineQueue: false });
export const subscriber = redis.duplicate({ lazyConnect: true, enableOfflineQueue: true });

const logConnectionError = (error) => {
    console.error(`Redis connection error: ${error.message || error.code}`);
};

redis.on("error", logConnectionError);
subscriber.on("error", logConnectionError);

export const waitForRedis = async () => {
    if (redis.status !== "ready") await once(redis, "ready");
};

export const connectRedis = () => connectTo("Redis", waitForRedis);

export const disconnectRedis = () => {
    redis.disconnect();
    subscriber.disconnect();
};
