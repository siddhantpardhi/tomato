import { setTimeout as sleep } from "node:timers/promises";
import { Queue, Worker } from "bullmq";
import config from "../config.js";
import { redis } from "../database/redis.js";
import { findOrdersWithoutRider } from "../models/order.model.js";
import { dispatchOrder, endOverdueOffers } from "../services/dispatch.service.js";

const QUEUE_NAME = "dispatch";
const SWEEP_INTERVAL = 1000;

const logError = (error) => console.error(`Dispatch queue error: ${error.message || error.code}`);

const queue = new Queue(QUEUE_NAME, {
    connection: redis,
    defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
});
queue.on("error", logError);

export const queueOrders = async (orderIds) => {
    try {
        await queue.addBulk(
            orderIds.map((orderId) => ({ name: "dispatch", data: { orderId }, opts: { jobId: orderId } }))
        );
    } catch (error) {
        console.error("[DISPATCH QUEUE - queueOrders]", error);
    }
};

const sweep = async () => {
    try {
        await endOverdueOffers();
        await queueOrders(await findOrdersWithoutRider());
    } catch (error) {
        console.error("[DISPATCH QUEUE - sweep]", error);
    }
};

export const startDispatch = () => {
    const worker = new Worker(QUEUE_NAME, ({ data }) => dispatchOrder(data.orderId), {
        connection: { url: config.redisUrl, maxRetriesPerRequest: null },
        concurrency: 5,
    });
    worker.on("error", logError);

    let isStopping = false;

    const keepSweeping = async () => {
        while (!isStopping) {
            await sweep();
            await sleep(SWEEP_INTERVAL);
        }
    };
    const sweeping = keepSweeping();

    return async () => {
        isStopping = true;
        await Promise.all([worker.close(), sweeping]);
    };
};
