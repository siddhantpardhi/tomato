import { isDeepStrictEqual } from "node:util";
import { findCustomerById } from "../models/customer.model.js";
import { createOrder, findOrderById, findOrderByKey, updateOrderStatus } from "../models/order.model.js";
import { findRestaurantById } from "../models/restaurant.model.js";
import { queueOrders } from "../queues/dispatch.queue.js";
import { publishOrderChange, watchOrder } from "../services/tracking.service.js";
import {
    IdempotencyKeyReusedError,
    InvalidPermissionsError,
    InvalidStatusChangeError,
    NotFoundError,
    UnauthorizedError,
} from "../utils/errors.js";
import { ALLOWED_CHANGES } from "../utils/orderStatus.js";
import { openStream } from "../utils/sse.js";

const hasAccess = (order, { id, role }) =>
    role === "admin" || [order.customer_id, order.restaurant_id, order.rider_id].includes(id);

export const placeOrder = async (req, res) => {
    try {
        const idempotencyKey = req.headers["idempotency-key"];
        const { restaurant_id, items } = req.body;

        const [customer, restaurant] = await Promise.all([
            findCustomerById(req.user.id),
            findRestaurantById(restaurant_id),
        ]);
        if (!customer) throw new UnauthorizedError("This account no longer exists");
        if (!restaurant) throw new NotFoundError("Restaurant not found");

        const dishes = items.reduce((sum, { qty }) => sum + qty, 0);
        const total = restaurant.dish_price * dishes;

        const newOrder = await createOrder({ customer, restaurant, items, total, idempotencyKey });
        if (newOrder) return res.status(201).json(newOrder);

        const savedOrder = await findOrderByKey(customer.user_id, idempotencyKey);
        const isSameOrder =
            savedOrder.restaurant_id === restaurant.user_id && isDeepStrictEqual(savedOrder.items, items);
        if (!isSameOrder) throw new IdempotencyKeyReusedError();

        res.status(200).json(savedOrder);
    } catch (error) {
        console.error("[ORDER CONTROLLER - placeOrder]", error);
        throw error;
    }
};

export const getOrder = async (req, res) => {
    try {
        const order = await findOrderById(req.params.id);
        if (!order) throw new NotFoundError("Order not found");
        if (!hasAccess(order, req.user)) throw new InvalidPermissionsError("You can't see this order");

        res.status(200).json(order);
    } catch (error) {
        console.error("[ORDER CONTROLLER - getOrder]", error);
        throw error;
    }
};

export const trackOrder = async (req, res) => {
    const stream = openStream(res);

    try {
        const order = await findOrderById(req.params.id);
        if (!order) throw new NotFoundError("Order not found");
        if (!hasAccess(order, req.user)) throw new InvalidPermissionsError("You can't see this order");

        await watchOrder(order.id, stream);
        res.end();
    } catch (error) {
        console.error("[ORDER CONTROLLER - trackOrder]", error);
        throw error;
    }
};

export const changeOrderStatus = async (req, res) => {
    try {
        const { status } = req.body;
        const { id: userId, role } = req.user;

        const order = await findOrderById(req.params.id);
        if (!order) throw new NotFoundError("Order not found");
        if (!hasAccess(order, req.user)) throw new InvalidPermissionsError("You can't change this order");

        const allowedFrom = ALLOWED_CHANGES[role][status];
        if (!allowedFrom) throw new InvalidPermissionsError(`You can't set an order to ${status}`);

        const changedOrder = await updateOrderStatus({
            orderId: order.id,
            from: allowedFrom,
            to: status,
            changedBy: userId,
        });
        if (changedOrder) {
            await publishOrderChange(order.id);
            if (status === "READY") await queueOrders([order.id]);
            return res.status(200).json(changedOrder);
        }

        const currentOrder = await findOrderById(order.id);
        if (currentOrder.status !== status) throw new InvalidStatusChangeError(currentOrder.status, status);

        res.status(200).json(currentOrder);
    } catch (error) {
        console.error("[ORDER CONTROLLER - changeOrderStatus]", error);
        throw error;
    }
};
