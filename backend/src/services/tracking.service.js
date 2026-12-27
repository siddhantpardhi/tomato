import { EventEmitter, on } from "node:events";
import { orderChannel, publish, riderChannel, subscribe } from "../database/pubsub.js";
import { findRiderLocation } from "../models/location.model.js";
import { findOrderById } from "../models/order.model.js";
import { findRestaurantById } from "../models/restaurant.model.js";
import { etaInMinutes } from "../utils/eta.js";

const REFRESH_INTERVAL = 15000;

const isOver = (order) => order.status === "DELIVERED" || order.status === "CANCELLED";

export const createUpdate = (order, restaurant, rider) => {
    const customer = { lat: order.drop_lat, lng: order.drop_lng };
    const stops = order.status === "PICKED_UP" ? [rider, customer] : [rider, restaurant, customer];

    return {
        order_id: order.id,
        status: order.status,
        rider,
        eta_minutes: rider && etaInMinutes(stops),
    };
};

export const publishOrderChange = (orderId) => publish(orderChannel(orderId), null);

export const watchOrder = async (orderId, { send, signal }) => {
    const inbox = new EventEmitter();
    const refresh = () => inbox.emit("message", null);
    const showLocation = (location) => inbox.emit("message", location);

    const timer = setInterval(refresh, REFRESH_INTERVAL);
    const subscriptions = [];

    try {
        const messages = on(inbox, "message", { signal });
        subscriptions.push(await subscribe(orderChannel(orderId), refresh));
        refresh();

        let order;
        let restaurant;
        let rider;
        let isFollowingRider = false;

        for await (const [location] of messages) {
            if (location) {
                rider = location;
            } else {
                order = await findOrderById(orderId);
                restaurant ??= await findRestaurantById(order.restaurant_id);

                if (order.rider_id && !isFollowingRider) {
                    subscriptions.push(await subscribe(riderChannel(order.rider_id), showLocation));
                    isFollowingRider = true;
                }
                rider = order.rider_id && !isOver(order) ? await findRiderLocation(order.rider_id) : null;
            }

            send(createUpdate(order, restaurant, rider));
            if (isOver(order)) return;
        }
    } catch (error) {
        if (signal.aborted) return;
        console.error("[TRACKING SERVICE - watchOrder]", error);
        throw error;
    } finally {
        clearInterval(timer);
        await Promise.all(subscriptions.map((stopListening) => stopListening()));
    }
};
