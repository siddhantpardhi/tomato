import { withTransaction } from "../database/database.js";
import { findRidersNear } from "../models/location.model.js";
import { findOverdueOffers, insertOffer, markAccepted, markExpired } from "../models/offer.model.js";
import { findOrderById, lockOrder, needsRider, saveRider } from "../models/order.model.js";
import { findRestaurantById } from "../models/restaurant.model.js";
import { findFreeRiders, freeSlot, takeSlot } from "../models/rider.model.js";

const SEARCH_RADIUS_KM = 5;

const createOffer = (orderId, riderId) =>
    withTransaction(async (client) => {
        await lockOrder(client, orderId);
        if (!(await needsRider(client, orderId))) return true;
        if (!(await takeSlot(client, riderId))) return false;

        await insertOffer(client, orderId, riderId);
        return true;
    });

const expireOffer = ({ id, order_id }) =>
    withTransaction(async (client) => {
        await lockOrder(client, order_id);
        const riderId = await markExpired(client, id);
        if (riderId) await freeSlot(client, riderId);
    });

export const dispatchOrder = async (orderId) => {
    try {
        const order = await findOrderById(orderId);
        if (order?.status !== "READY") return;

        const restaurant = await findRestaurantById(order.restaurant_id);
        const nearbyRiderIds = await findRidersNear(restaurant, SEARCH_RADIUS_KM);

        for (const riderId of await findFreeRiders(orderId, nearbyRiderIds)) {
            const isDone = await createOffer(orderId, riderId);
            if (isDone) return;
        }
    } catch (error) {
        console.error("[DISPATCH SERVICE - dispatchOrder]", error);
        throw error;
    }
};

export const acceptOffer = async ({ id, order_id, rider_id }) => {
    try {
        return await withTransaction(async (client) => {
            await lockOrder(client, order_id);
            if (!(await markAccepted(client, id))) return false;

            await saveRider(client, order_id, rider_id);
            return true;
        });
    } catch (error) {
        console.error("[DISPATCH SERVICE - acceptOffer]", error);
        throw error;
    }
};

export const endOverdueOffers = async () => {
    try {
        for (const offer of await findOverdueOffers()) await expireOffer(offer);
    } catch (error) {
        console.error("[DISPATCH SERVICE - endOverdueOffers]", error);
        throw error;
    }
};
