import { EventEmitter } from "node:events";
import { redis, subscriber } from "./redis.js";

const listeners = new EventEmitter();
listeners.setMaxListeners(0);

subscriber.on("message", (channel, message) => listeners.emit(channel, JSON.parse(message)));

export const orderChannel = (orderId) => `order:${orderId}`;
export const riderChannel = (riderId) => `rider:${riderId}`;

export const publish = async (channel, message) => {
    try {
        await redis.publish(channel, JSON.stringify(message));
    } catch (error) {
        console.error("[PUBSUB - publish]", error);
    }
};

const unsubscribe = async (channel, listener) => {
    try {
        listeners.off(channel, listener);
        if (!listeners.listenerCount(channel)) await subscriber.unsubscribe(channel);
    } catch (error) {
        console.error("[PUBSUB - unsubscribe]", error);
    }
};

export const subscribe = async (channel, listener) => {
    try {
        listeners.on(channel, listener);
        await subscriber.subscribe(channel);
        return () => unsubscribe(channel, listener);
    } catch (error) {
        listeners.off(channel, listener);
        console.error("[PUBSUB - subscribe]", error);
        throw error;
    }
};
