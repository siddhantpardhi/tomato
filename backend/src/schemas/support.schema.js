import { z } from "zod";

export const questionBody = z
    .object({
        question: z.string().trim().min(1, "can't be empty").max(500, "must be at most 500 characters"),
        order_id: z.uuid("must be a valid id").optional(),
    })
    .meta({ example: { question: "Where is my order?", order_id: "3fa85f64-5717-4562-b3fc-2c963f66afa6" } });
