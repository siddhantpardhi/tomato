import express from "express";
import { acceptRiderOffer, getOffers, saveLocation } from "../controllers/rider.controller.js";
import { authenticate, requireOwnId, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { locationBody, offerParams } from "../schemas/rider.schema.js";

const router = express.Router();

router.post("/:id/location", authenticate, requireRole("rider"), requireOwnId, validate(locationBody), saveLocation);
router.get("/:id/offers", authenticate, requireRole("rider"), requireOwnId, getOffers);
router.post(
    "/:id/offers/:offerId/accept",
    authenticate,
    requireRole("rider"),
    requireOwnId,
    validate(offerParams, "params"),
    acceptRiderOffer
);

export default router;
