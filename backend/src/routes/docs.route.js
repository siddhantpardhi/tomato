import express from "express";
import swaggerUi from "swagger-ui-express";
import { openApiDocument } from "../docs/openapi.js";

const router = express.Router();

router.get("/openapi.json", (req, res) => res.json(openApiDocument));
router.use(swaggerUi.serve);
router.get("/", swaggerUi.setup(null, { swaggerOptions: { url: "/docs/openapi.json" } }));

export default router;
