import express from "express";
import { handlePaymentEvent } from "../controllers/payment.controller.js";
import { verifySignature } from "../middlewares/signature.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { paymentEventBody } from "../schemas/payment.schema.js";

const router = express.Router();

router.post(
    "/webhook",
    express.raw({ type: () => true }),
    verifySignature,
    validate(paymentEventBody),
    handlePaymentEvent
);

export default router;
