import { createTestUsers } from "../models/user.model.js";
import { createToken } from "../utils/token.js";

export const createActors = async (req, res) => {
    try {
        const { riders, restaurants, customers, near, rider_capacity: capacity } = req.body;
        const ids = await createTestUsers({ riders, restaurants, customers, near, capacity });

        res.status(201).json({
            riders: ids.riders.map((id) => ({ id, token: createToken({ id, role: "rider" }), capacity })),
            restaurants: ids.restaurants.map((id) => ({ id, token: createToken({ id, role: "restaurant" }) })),
            customers: ids.customers.map((id) => ({ id, token: createToken({ id, role: "customer" }) })),
        });
    } catch (error) {
        console.error("[EVAL CONTROLLER - createActors]", error);
        throw error;
    }
};
