import express from "express";
import { changeOrderStatus, getOrder, placeOrder, trackOrder } from "../controllers/order.controller.js";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { orderBody, orderHeaders, orderParams, statusBody } from "../schemas/order.schema.js";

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
router.get("/:id/track", authenticate, validate(orderParams, "params"), trackOrder);
router.post("/:id/status", authenticate, validate(orderParams, "params"), validate(statusBody), changeOrderStatus);

export default router;
