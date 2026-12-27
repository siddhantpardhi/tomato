import { z } from "zod";
import { location } from "./common.schema.js";

const count = z.number().int().min(0).max(500);

export const actorsBody = z
    .object({
        riders: count,
        restaurants: count,
        customers: count,
        near: z.object(location),
        rider_capacity: z.number().int().min(1).max(100).default(2),
    })
    .meta({
        example: { riders: 2, restaurants: 1, customers: 1, near: { lat: 12.97, lng: 77.59 }, rider_capacity: 2 },
    });
