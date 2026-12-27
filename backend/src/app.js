import express from "express";
import config from "./config.js";
import authRoutes from "./routes/auth.route.js";
import docsRoutes from "./routes/docs.route.js";
import evalRoutes from "./routes/eval.route.js";
import healthRoutes from "./routes/health.route.js";
import orderRoutes from "./routes/order.route.js";
import paymentRoutes from "./routes/payment.route.js";
import riderRoutes from "./routes/rider.route.js";
import supportRoutes from "./routes/support.route.js";
import { errorHandler, notFound, refuseBrokenRequests } from "./middlewares/error.middleware.js";
import { limitEverything } from "./middlewares/rateLimit.middleware.js";

const app = express();

app.disable("x-powered-by");

app.use("/api/payments", paymentRoutes);
app.use(limitEverything);
app.use(express.json());

app.use("/health", healthRoutes);
app.use("/docs", docsRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/orders", orderRoutes);
app.use("/api/riders", riderRoutes);
app.use("/api/support", supportRoutes);
if (config.evalHooksEnabled) app.use("/api/eval", evalRoutes);

app.use(notFound);
app.use(refuseBrokenRequests);
app.use(errorHandler);

export { app };
