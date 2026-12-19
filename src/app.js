import "dotenv/config";
import express from "express";
import cors from "cors";
import publicRoutes from "./routes/public.js";
import commonRoutes from "./routes/common.js";
import bookingRoutes from "./routes/bookings.js";
import paymentRoutes, { webhookHandler } from "./routes/payments.js";
import managerRoutes from "./routes/manager.js";
import adminRoutes from "./routes/admin.js";
import chatRoutes from "./routes/chat.js";
import { errorHandler, notFound } from "./middleware/auth.js";

const app = express();
app.set("trust proxy", 1);

const origins = (process.env.CLIENT_URL || "http://localhost:3000").split(",").map((s) => s.trim().replace(/\/$/, ""));
app.use(cors({
  origin: (origin, cb) => cb(null, !origin || origins.includes(origin)),
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 86400,
}));

// Stripe needs the raw body to verify webhook signatures, so this comes before express.json().
app.post("/api/payments/webhook", express.raw({ type: "application/json" }), webhookHandler);
app.use(express.json({ limit: "200kb" }));

app.use(publicRoutes);
app.use(commonRoutes);
app.use(bookingRoutes);
app.use(paymentRoutes);
app.use(managerRoutes);
app.use(adminRoutes);
app.use(chatRoutes);

app.use(notFound);
app.use(errorHandler);

export default app;
