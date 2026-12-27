import express from "express";
import { saveLocation } from "../controllers/rider.controller.js";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { locationBody } from "../schemas/rider.schema.js";

const router = express.Router();

router.post("/:id/location", authenticate, requireRole("rider"), validate(locationBody), saveLocation);

export default router;
