import express from "express";
import { getMe, login, register } from "../controllers/auth.controller.js";
import { authenticate } from "../middlewares/auth.middleware.js";
import { limitLogins } from "../middlewares/rateLimit.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { loginBody, registerBody } from "../schemas/auth.schema.js";

const router = express.Router();

router.post("/register", limitLogins, validate(registerBody), register);
router.post("/login", limitLogins, validate(loginBody), login);
router.get("/me", authenticate, getMe);

export default router;
