import { z } from "zod";

const account = {
    name: z.string().trim().min(1, "can't be empty"),
    email: z.email("must be a valid email address").max(254, "must be at most 254 characters").toLowerCase(),
    password: z.string().min(8, "must be at least 8 characters").max(72, "must be at most 72 characters"),
};

export const registerBody = z.discriminatedUnion(
    "role",
    [
        z.object({ role: z.literal("customer"), ...account }),
        z.object({ role: z.literal("rider"), ...account }),
        z.object({
            role: z.literal("restaurant"),
            ...account,
            lat: z.number().min(-90).max(90),
            lng: z.number().min(-180).max(180),
        }),
    ],
    { error: "must be customer, rider or restaurant" }
);

export const loginBody = z.object({
    email: account.email,
    password: z.string(),
});
