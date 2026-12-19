import { Router } from "express";
import { getDb } from "../config/db.js";
import { requireRole, verifyJWT } from "../middleware/auth.js";
import { HttpError, asyncHandler, monthlyRevenuePipeline, notify, oid, popularPackagesPipeline, statusDistributionPipeline } from "../utils/helpers.js";
import { validateBusinessInput, validatePackageInput } from "../utils/validate.js";
import { removeOrArchivePackage } from "../services/packages.js";

const router = Router();
router.use("/api/manager", verifyJWT, requireRole("manager"));

const NEXT_STAGE = { confirmed: "preparation", preparation: "in_progress", in_progress: "completed" };

async function assertCategory(db, name) {
  if (!(await db.collection("categories").findOne({ name }))) throw new HttpError(400, "Unknown category. Choose one from the list.");
}

// ---------- Dashboard statistics (aggregation pipelines) ----------
router.get("/api/manager/stats", asyncHandler(async (req, res) => {
  const db = await getDb();
  const managerId = req.user.id;
  const [totalPackages, statusDistribution, monthly, popularPackages, paid, awaiting] = await Promise.all([
    db.collection("packages").countDocuments({ managerId }),
    db.collection("bookings").aggregate(statusDistributionPipeline({ managerId })).toArray(),
    db.collection("transactions").aggregate(monthlyRevenuePipeline({ managerId })).toArray(),
    db.collection("bookings").aggregate(popularPackagesPipeline({ managerId })).toArray(),
    db.collection("transactions").aggregate([{ $match: { managerId, status: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]).toArray(),
    db.collection("bookings").aggregate([{ $match: { managerId, status: "completed", paymentStatus: { $ne: "paid" } } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: "$totalAmount" } } }]).toArray(),
  ]);
  const c = Object.fromEntries(statusDistribution.map((s) => [s.status, s.count]));
  res.json({
    totalPackages,
    totalRequests: Object.values(c).reduce((a, b) => a + b, 0),
    confirmed: (c.confirmed || 0) + (c.preparation || 0) + (c.in_progress || 0),
    completed: c.completed || 0,
    totalRevenue: paid[0]?.total || 0,
    successfulTransactions: paid[0]?.count || 0,
    awaitingPayment: { count: awaiting[0]?.count || 0, amount: awaiting[0]?.amount || 0 },
    monthlyRevenue: monthly.slice(-12),
    statusDistribution,
    popularPackages,
  });
}));

// ---------- Packages (CRUD, own packages only) ----------
router.get("/api/manager/packages", asyncHandler(async (req, res) => {
  const db = await getDb();
  res.json(await db.collection("packages").find({ managerId: req.user.id }).sort({ createdAt: -1 }).toArray());
}));

router.post("/api/manager/packages", asyncHandler(async (req, res) => {
  const db = await getDb();
  const data = validatePackageInput(req.body || {});
  await assertCategory(db, data.category);
  const now = new Date();
  const doc = { ...data, status: "published", managerId: req.user.id, managerActive: true, createdAt: now, updatedAt: now };
  const { insertedId } = await db.collection("packages").insertOne(doc);
  res.status(201).json({ ...doc, _id: String(insertedId) });
}));

router.put("/api/manager/packages/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const _id = oid(req.params.id, "Package not found");
  const existing = await db.collection("packages").findOne({ _id, managerId: req.user.id });
  if (!existing) throw new HttpError(404, "Package not found.");
  const data = validatePackageInput(req.body || {});
  if (data.category !== existing.category) await assertCategory(db, data.category);
  await db.collection("packages").updateOne({ _id }, { $set: { ...data, updatedAt: new Date() } }); // visibility is controlled by admin only
  res.json({ ...existing, ...data });
}));

router.delete("/api/manager/packages/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const pkg = await db.collection("packages").findOne({ _id: oid(req.params.id, "Package not found"), managerId: req.user.id });
  if (!pkg) throw new HttpError(404, "Package not found.");
  res.json(await removeOrArchivePackage(db, pkg));
}));

// ---------- Booking requests ----------
router.get("/api/manager/bookings", asyncHandler(async (req, res) => {
  const db = await getDb();
  res.json(await db.collection("bookings").find({ managerId: req.user.id }).sort({ createdAt: -1 }).toArray());
}));

router.patch("/api/manager/bookings/:id/respond", asyncHandler(async (req, res) => {
  const action = req.body?.action;
  if (!["accept", "reject"].includes(action)) throw new HttpError(400, "Action must be accept or reject.");
  const db = await getDb();
  const booking = await db.collection("bookings").findOneAndUpdate(
    { _id: oid(req.params.id, "Booking not found"), managerId: req.user.id, status: "pending" },
    { $set: { status: action === "accept" ? "confirmed" : "rejected", respondedAt: new Date(), updatedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!booking) throw new HttpError(400, "Only your pending requests can be accepted or rejected.");
  await notify(booking.customerId, action === "accept" ? `Your booking for ${booking.packageName} was accepted and is now Confirmed.` : `Your booking request for ${booking.packageName} was rejected.`, `/dashboard/customer/bookings/${booking._id}`);
  res.json(booking);
}));

// ---------- Confirmed events + progress workflow ----------
router.get("/api/manager/events", asyncHandler(async (req, res) => {
  const db = await getDb();
  res.json(await db.collection("bookings").find({ managerId: req.user.id, status: { $in: ["confirmed", "preparation", "in_progress", "completed"] } }).sort({ eventDate: 1 }).toArray());
}));

router.patch("/api/manager/bookings/:id/progress", asyncHandler(async (req, res) => {
  const target = req.body?.status;
  if (target === "paid" || req.body?.paymentStatus) throw new HttpError(403, "Payment status can only change after verified payment.");
  const db = await getDb();
  const _id = oid(req.params.id, "Booking not found");
  const current = await db.collection("bookings").findOne({ _id, managerId: req.user.id });
  if (!current) throw new HttpError(404, "Booking not found.");
  if (NEXT_STAGE[current.status] !== target) throw new HttpError(400, `This booking is "${current.status}" and cannot move to "${target}".`);
  const set = { status: target, updatedAt: new Date() };
  if (target === "completed") set.completedAt = new Date();
  const updated = await db.collection("bookings").findOneAndUpdate({ _id, managerId: req.user.id, status: current.status }, { $set: set }, { returnDocument: "after" });
  if (!updated) throw new HttpError(409, "The booking was updated by someone else. Refresh and try again.");
  const msg = target === "completed"
    ? `Your event for ${updated.packageName} is completed. You can now pay ৳${updated.totalAmount.toLocaleString("en-BD")}.`
    : `Your event for ${updated.packageName} moved to ${target.replace("_", " ")}.`;
  await notify(updated.customerId, msg, `/dashboard/customer/bookings/${updated._id}`);
  res.json(updated);
}));

// ---------- Payments ----------
router.get("/api/manager/payments", asyncHandler(async (req, res) => {
  const db = await getDb();
  const managerId = req.user.id;
  const [transactions, awaiting, paid] = await Promise.all([
    db.collection("transactions").find({ managerId }).sort({ createdAt: -1 }).toArray(),
    db.collection("bookings").find({ managerId, status: "completed", paymentStatus: { $ne: "paid" } }).sort({ eventDate: -1 }).toArray(),
    db.collection("transactions").aggregate([{ $match: { managerId, status: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]).toArray(),
  ]);
  res.json({
    totalReceived: paid[0]?.total || 0,
    successfulTransactions: paid[0]?.count || 0,
    pendingAmount: awaiting.reduce((s, b) => s + b.totalAmount, 0),
    transactions,
    awaiting,
  });
}));

// ---------- Business profile ----------
router.get("/api/manager/business", asyncHandler(async (req, res) => {
  const db = await getDb();
  const biz = await db.collection("businesses").findOne({ userId: req.user.id });
  res.json(biz || { businessName: req.user.name, description: "", phone: "", address: "", businessImage: "" });
}));

router.put("/api/manager/business", asyncHandler(async (req, res) => {
  const db = await getDb();
  const data = validateBusinessInput(req.body || {});
  await db.collection("businesses").updateOne({ userId: req.user.id }, { $set: { ...data, updatedAt: new Date() }, $setOnInsert: { userId: req.user.id, createdAt: new Date() } }, { upsert: true });
  res.json({ ...data });
}));

export default router;
