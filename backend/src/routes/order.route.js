import express from "express";
import { getOrder, placeOrder } from "../controllers/order.controller.js";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { orderBody, orderHeaders, orderParams } from "../schemas/order.schema.js";

const router = express.Router();

router.post(
    "/",
    authenticate,
    requireRole("customer"),
    validate(orderHeaders, "headers"),
    validate(orderBody),
    placeOrder
);
router.get("/:id", authenticate, validate(orderParams, "params"), getOrder);

export default router;
