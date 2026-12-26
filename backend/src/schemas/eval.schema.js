import { z } from "zod";

const count = z.number().int().min(0).max(500);

export const actorsBody = z
    .object({
        riders: count,
        restaurants: count,
        customers: count,
        near: z.object({
            lat: z.number().min(-90).max(90),
            lng: z.number().min(-180).max(180),
        }),
        rider_capacity: z.number().int().min(1).max(100).default(2),
    })
    .meta({
        example: { riders: 2, restaurants: 1, customers: 1, near: { lat: 12.97, lng: 77.59 }, rider_capacity: 2 },
    });
