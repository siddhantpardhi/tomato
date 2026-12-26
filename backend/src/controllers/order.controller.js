import { isDeepStrictEqual } from "node:util";
import { findCustomerById } from "../models/customer.model.js";
import { createOrder, findOrderById, findOrderByKey } from "../models/order.model.js";
import { findRestaurantById } from "../models/restaurant.model.js";
import {
    IdempotencyKeyReusedError,
    InvalidPermissionsError,
    NotFoundError,
    UnauthorizedError,
} from "../utils/errors.js";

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

        const { id, role } = req.user;
        const canSee = role === "admin" || [order.customer_id, order.restaurant_id, order.rider_id].includes(id);
        if (!canSee) throw new InvalidPermissionsError("You can't see this order");

        res.status(200).json(order);
    } catch (error) {
        console.error("[ORDER CONTROLLER - getOrder]", error);
        throw error;
    }
};
