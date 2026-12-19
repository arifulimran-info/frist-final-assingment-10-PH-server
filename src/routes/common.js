import { Router } from "express";
import { getDb } from "../config/db.js";
import { verifyJWT } from "../middleware/auth.js";
import { asyncHandler } from "../utils/helpers.js";

const router = Router();

router.get("/api/notifications", verifyJWT, asyncHandler(async (req, res) => {
  const db = await getDb();
  res.json(await db.collection("notifications").find({ userId: req.user.id }).sort({ createdAt: -1 }).limit(30).toArray());
}));

router.patch("/api/notifications/read", verifyJWT, asyncHandler(async (req, res) => {
  const db = await getDb();
  await db.collection("notifications").updateMany({ userId: req.user.id, read: false }, { $set: { read: true } });
  res.json({ ok: true });
}));

export default router;
