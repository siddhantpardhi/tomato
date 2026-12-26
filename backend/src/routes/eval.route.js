import express from "express";
import { createActors } from "../controllers/eval.controller.js";
import { validate } from "../middlewares/validate.middleware.js";
import { actorsBody } from "../schemas/eval.schema.js";

const router = express.Router();

router.post("/actors", validate(actorsBody), createActors);

export default router;
