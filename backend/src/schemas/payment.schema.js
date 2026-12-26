import { z } from "zod";

export const paymentEventBody = z
    .object({
        id: z.string().min(1, "can't be empty").max(255, "must be at most 255 characters"),
        type: z.string(),
        data: z.object({
            order_id: z.uuid("must be a valid id"),
            amount: z.number(),
        }),
    })
    .meta({
        example: {
            id: "evt_1",
            type: "payment.succeeded",
            data: { order_id: "3fa85f64-5717-4562-b3fc-2c963f66afa6", amount: 200 },
        },
    });
