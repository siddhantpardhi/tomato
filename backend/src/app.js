import express from "express";
import healthRoutes from "./routes/health.route.js";
import { errorHandler, notFound } from "./middlewares/error.middleware.js";

const app = express();

app.disable("x-powered-by");

app.use(express.json());

app.use("/health", healthRoutes);

app.use(notFound);
app.use(errorHandler);

export { app };
