import { z } from "zod";

const canBeSaved = (text) => text.isWellFormed() && !text.includes("\0");

export const name = z
    .string()
    .trim()
    .min(1, "can't be empty")
    .max(100, "must be at most 100 characters")
    .refine(canBeSaved, "contains a character we can't save");

export const location = {
    lat: z.number().min(-85).max(85),
    lng: z.number().min(-180).max(180),
};
