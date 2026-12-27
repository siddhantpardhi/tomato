import { z } from "zod";
import { ORDER_STATUSES } from "../utils/orderStatus.js";
import { name } from "./common.schema.js";

const item = z.object({ name, qty: z.number().int().min(1).max(100) });

export const orderBody = z
    .object({
        restaurant_id: z.uuid("must be a valid id"),
        items: z.array(item).min(1, "must have at least 1 item").max(50, "must have at most 50 items"),
    })
    .meta({
        example: {
            restaurant_id: "3fa85f64-5717-4562-b3fc-2c963f66afa6",
            items: [{ name: "Dosa", qty: 2 }],
        },
    });

export const orderHeaders = z.looseObject({
    "idempotency-key": z.string().min(1, "can't be empty").max(255, "must be at most 255 characters"),
});

export const orderParams = z.object({ id: z.uuid("must be a valid id") });

export const statusBody = z
    .object({ status: z.enum(ORDER_STATUSES, `must be one of ${ORDER_STATUSES.join(", ")}`) })
    .meta({ example: { status: "READY" } });
