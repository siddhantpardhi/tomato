import express from "express";
import { askSupport, getDelays } from "../controllers/support.controller.js";
import { authenticate, requireRole } from "../middlewares/auth.middleware.js";
import { limitQuestions } from "../middlewares/rateLimit.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { questionBody } from "../schemas/support.schema.js";

const router = express.Router();

router.post("/ask", authenticate, requireRole("customer"), limitQuestions, validate(questionBody), askSupport);
router.get("/delays", authenticate, requireRole("admin"), getDelays);

export default router;
