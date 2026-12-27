import { z } from "zod";
import { location, name } from "./common.schema.js";

const account = {
    name,
    email: z.email("must be a valid email address").max(254, "must be at most 254 characters").toLowerCase(),
    password: z.string().min(8, "must be at least 8 characters").max(72, "must be at most 72 characters"),
};

export const registerBody = z.discriminatedUnion(
    "role",
    [
        z.object({ role: z.literal("customer"), ...account, ...location }),
        z.object({ role: z.literal("rider"), ...account }),
        z.object({
            role: z.literal("restaurant"),
            ...account,
            ...location,
            dish_price: z.number().int().min(1).max(10000).default(100),
        }),
    ],
    { error: "must be customer, rider or restaurant" }
);

export const loginBody = z.object({
    email: account.email,
    password: z.string(),
});
