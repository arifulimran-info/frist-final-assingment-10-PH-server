import { Router } from "express";
import { getDb } from "../config/db.js";
import { requireRole, verifyJWT } from "../middleware/auth.js";
import { HttpError, asyncHandler, managerLabel, notify, oid } from "../utils/helpers.js";
import { validateBookingInput } from "../utils/validate.js";

const router = Router();
router.use("/api/bookings", verifyJWT);

// Customer creates a booking. Price and total are ALWAYS computed here from the database.
router.post("/api/bookings", requireRole("customer"), asyncHandler(async (req, res) => {
  const db = await getDb();
  const pkg = await db.collection("packages").findOne({ _id: oid(req.body?.packageId, "Invalid package"), status: "published", managerActive: { $ne: false } });
  if (!pkg) throw new HttpError(404, "This package is not available.");
  const input = validateBookingInput(req.body || {}, pkg);
  const { name: managerName } = await managerLabel(db, pkg.managerId);

  const now = new Date();
  const doc = {
    packageId: String(pkg._id),
    packageName: pkg.name,
    packageImage: pkg.image,
    category: pkg.category,
    menuItems: pkg.menuItems,
    customerId: req.user.id,
    customerName: req.user.name,
    customerEmail: req.user.email,
    managerId: pkg.managerId,
    managerName,
    ...input,
    pricePerPerson: pkg.pricePerPerson,
    totalAmount: pkg.pricePerPerson * input.guestCount,
    status: "pending",
    paymentStatus: "unpaid",
    flagged: false,
    reviewed: false,
    createdAt: now,
    updatedAt: now,
  };
  const { insertedId } = await db.collection("bookings").insertOne(doc);
  await notify(pkg.managerId, `New booking request from ${req.user.name} for ${pkg.name}.`, "/dashboard/manager/bookings");
  res.status(201).json({ ...doc, _id: String(insertedId) });
}));

router.get("/api/bookings/my", requireRole("customer"), asyncHandler(async (req, res) => {
  const db = await getDb();
  res.json(await db.collection("bookings").find({ customerId: req.user.id }).sort({ createdAt: -1 }).toArray());
}));

router.get("/api/bookings/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const booking = await db.collection("bookings").findOne({ _id: oid(req.params.id, "Booking not found") });
  const { role, id } = req.user;
  const allowed = booking && (role === "admin" || (role === "customer" && booking.customerId === id) || (role === "manager" && booking.managerId === id));
  if (!allowed) throw new HttpError(404, "Booking not found.");
  const transaction = await db.collection("transactions").find({ bookingId: String(booking._id) }).sort({ createdAt: -1 }).limit(1).next();
  res.json({ ...booking, transaction });
}));

router.patch("/api/bookings/:id/cancel", requireRole("customer"), asyncHandler(async (req, res) => {
  const db = await getDb();
  const booking = await db.collection("bookings").findOneAndUpdate(
    { _id: oid(req.params.id, "Booking not found"), customerId: req.user.id, status: "pending" },
    { $set: { status: "cancelled", updatedAt: new Date() } },
    { returnDocument: "after" }
  );
  if (!booking) throw new HttpError(400, "Only your own pending requests can be cancelled.");
  await notify(booking.managerId, `${req.user.name} cancelled the request for ${booking.packageName}.`, "/dashboard/manager/bookings");
  res.json(booking);
}));

router.post("/api/reviews", verifyJWT, requireRole("customer"), asyncHandler(async (req, res) => {
  const db = await getDb();
  const rating = Number(req.body?.rating);
  const comment = String(req.body?.comment || "").trim();
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, "Choose a rating from 1 to 5.");
  if (comment.length < 10 || comment.length > 500) throw new HttpError(400, "Write a review of 10–500 characters.");
  const booking = await db.collection("bookings").findOne({ _id: oid(req.body?.bookingId, "Booking not found"), customerId: req.user.id });
  if (!booking) throw new HttpError(404, "Booking not found.");
  if (booking.status !== "completed" || booking.paymentStatus !== "paid") throw new HttpError(400, "You can review a booking after it is completed and paid.");
  if (booking.reviewed) throw new HttpError(409, "You already reviewed this booking.");
  await db.collection("reviews").insertOne({
    bookingId: String(booking._id), packageId: booking.packageId, packageName: booking.packageName, managerId: booking.managerId,
    customerId: req.user.id, customerName: req.user.name, customerImage: req.user.image, rating, comment, createdAt: new Date(),
  });
  await db.collection("bookings").updateOne({ _id: booking._id }, { $set: { reviewed: true } });
  res.status(201).json({ ok: true });
}));

// Customer dashboard statistics (aggregation)
router.get("/api/customer/stats", verifyJWT, requireRole("customer"), asyncHandler(async (req, res) => {
  const db = await getDb();
  const [byStatus, paid, recent] = await Promise.all([
    db.collection("bookings").aggregate([{ $match: { customerId: req.user.id } }, { $group: { _id: "$status", count: { $sum: 1 } } }]).toArray(),
    db.collection("transactions").aggregate([{ $match: { customerId: req.user.id, status: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]).toArray(),
    db.collection("bookings").find({ customerId: req.user.id }).sort({ createdAt: -1 }).limit(5).toArray(),
  ]);
  const c = Object.fromEntries(byStatus.map((s) => [s._id, s.count]));
  const sum = (...k) => k.reduce((a, x) => a + (c[x] || 0), 0);
  res.json({
    totalBookings: sum(...Object.keys(c)),
    pending: sum("pending"),
    confirmed: sum("confirmed", "preparation", "in_progress"),
    completed: sum("completed"),
    totalPaid: paid[0]?.total || 0,
    recent,
  });
}));

export default router;
