import { Router } from "express";
import { getDb } from "../config/db.js";
import { requireRole, verifyJWT } from "../middleware/auth.js";
import { HttpError, asyncHandler, attachManagers, escapeRegex, isOid, monthlyRevenuePipeline, notify, oid, popularPackagesPipeline, publicUser, statusDistributionPipeline, userFilter } from "../utils/helpers.js";
import { validateCategoryInput, validatePackageInput } from "../utils/validate.js";
import { removeOrArchivePackage } from "../services/packages.js";

const router = Router();
router.use("/api/admin", verifyJWT, requireRole("admin"));

const USER_PROJECTION = { name: 1, email: 1, image: 1, phone: 1, role: 1, isActive: 1, createdAt: 1 };

// ---------- Platform statistics (aggregation pipelines) ----------
router.get("/api/admin/stats", asyncHandler(async (_req, res) => {
  const db = await getDb();
  const [customers, managers, packages, statusDistribution, monthly, popularPackages, bookingsPerManager, revenue, awaitingPayment] = await Promise.all([
    db.collection("user").countDocuments({ role: { $nin: ["admin", "manager"] } }),
    db.collection("user").countDocuments({ role: "manager" }),
    db.collection("packages").countDocuments(),
    db.collection("bookings").aggregate(statusDistributionPipeline()).toArray(),
    db.collection("transactions").aggregate(monthlyRevenuePipeline()).toArray(),
    db.collection("bookings").aggregate(popularPackagesPipeline()).toArray(),
    db.collection("bookings").aggregate([{ $group: { _id: "$managerId", name: { $first: "$managerName" }, count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 8 }, { $project: { _id: 0, name: 1, count: 1 } }]).toArray(),
    db.collection("transactions").aggregate([{ $match: { status: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]).toArray(),
    db.collection("bookings").find({ status: "completed", paymentStatus: { $ne: "paid" } }).sort({ completedAt: -1 }).limit(20).toArray(),
  ]);
  const c = Object.fromEntries(statusDistribution.map((s) => [s.status, s.count]));
  res.json({
    customers, managers, packages,
    bookings: Object.values(c).reduce((a, b) => a + b, 0),
    completed: c.completed || 0,
    revenue: revenue[0]?.total || 0,
    monthlyRevenue: monthly.slice(-12),
    statusDistribution, popularPackages, bookingsPerManager, awaitingPayment,
  });
}));

// ---------- Catering managers ----------
router.get("/api/admin/managers", asyncHandler(async (_req, res) => {
  const db = await getDb();
  const users = await db.collection("user").find({ role: "manager" }, { projection: USER_PROJECTION }).sort({ createdAt: -1 }).toArray();
  const ids = users.map((u) => String(u._id));
  const [biz, pkgCounts, bookingCounts] = await Promise.all([
    db.collection("businesses").find({ userId: { $in: ids } }).toArray(),
    db.collection("packages").aggregate([{ $match: { managerId: { $in: ids } } }, { $group: { _id: "$managerId", n: { $sum: 1 } } }]).toArray(),
    db.collection("bookings").aggregate([{ $match: { managerId: { $in: ids } } }, { $group: { _id: "$managerId", n: { $sum: 1 } } }]).toArray(),
  ]);
  const b = Object.fromEntries(biz.map((x) => [x.userId, x]));
  const p = Object.fromEntries(pkgCounts.map((x) => [x._id, x.n]));
  const k = Object.fromEntries(bookingCounts.map((x) => [x._id, x.n]));
  res.json(users.map((u) => ({ ...publicUser(u), businessName: b[String(u._id)]?.businessName, packagesCount: p[String(u._id)] || 0, bookingsCount: k[String(u._id)] || 0 })));
}));

router.post("/api/admin/managers", asyncHandler(async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new HttpError(400, "Enter a valid email address.");
  const db = await getDb();
  const user = await db.collection("user").findOne({ email });
  if (!user) throw new HttpError(404, "No registered user has this email. Ask them to register first.");
  if (user.role === "admin") throw new HttpError(400, "This user is an admin.");
  if (user.role === "manager") throw new HttpError(409, "This user is already a catering manager.");
  await db.collection("user").updateOne({ _id: user._id }, { $set: { role: "manager", isActive: true, updatedAt: new Date() } });
  await db.collection("businesses").updateOne({ userId: String(user._id) }, { $setOnInsert: { userId: String(user._id), businessName: user.name, description: "", phone: user.phone || "", address: "", businessImage: "", createdAt: new Date() } }, { upsert: true });
  await notify(String(user._id), "You are now a CaterPro catering manager. Complete your business profile to start.", "/dashboard/manager/profile");
  res.status(201).json({ ok: true });
}));

router.get("/api/admin/managers/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const id = req.params.id;
  const user = await db.collection("user").findOne({ ...userFilter(id), role: "manager" }, { projection: USER_PROJECTION });
  if (!user) throw new HttpError(404, "Manager not found.");
  const [biz, packages, bookings] = await Promise.all([
    db.collection("businesses").findOne({ userId: String(user._id) }),
    db.collection("packages").find({ managerId: String(user._id) }).sort({ createdAt: -1 }).toArray(),
    db.collection("bookings").find({ managerId: String(user._id) }).sort({ createdAt: -1 }).limit(50).toArray(),
  ]);
  res.json({ manager: { ...publicUser(user), businessName: biz?.businessName, address: biz?.address, description: biz?.description, phone: user.phone || biz?.phone }, packages, bookings });
}));

router.patch("/api/admin/managers/:id/status", asyncHandler(async (req, res) => {
  if (typeof req.body?.isActive !== "boolean") throw new HttpError(400, "isActive must be true or false.");
  const db = await getDb();
  const user = await db.collection("user").findOne({ ...userFilter(req.params.id), role: "manager" });
  if (!user) throw new HttpError(404, "Manager not found.");
  const isActive = req.body.isActive;
  await db.collection("user").updateOne({ _id: user._id }, { $set: { isActive, updatedAt: new Date() } });
  await db.collection("packages").updateMany({ managerId: String(user._id) }, { $set: { managerActive: isActive } });
  res.json({ ok: true, isActive });
}));

// ---------- Customers & roles ----------
router.get("/api/admin/customers", asyncHandler(async (req, res) => {
  const db = await getDb();
  const filter = { role: { $nin: ["admin", "manager"] } };
  const search = String(req.query.search || "").trim().slice(0, 60);
  if (search) filter.$or = [{ name: { $regex: escapeRegex(search), $options: "i" } }, { email: { $regex: escapeRegex(search), $options: "i" } }];
  const users = await db.collection("user").find(filter, { projection: USER_PROJECTION }).sort({ createdAt: -1 }).limit(200).toArray();
  res.json(users.map(publicUser));
}));

router.patch("/api/admin/users/:id/role", asyncHandler(async (req, res) => {
  const role = req.body?.role;
  if (!["admin", "manager"].includes(role)) throw new HttpError(400, "Role must be admin or manager.");
  const db = await getDb();
  const user = await db.collection("user").findOne(userFilter(req.params.id));
  if (!user) throw new HttpError(404, "User not found.");
  if (String(user._id) === req.user.id) throw new HttpError(400, "You can't change your own role.");
  await db.collection("user").updateOne({ _id: user._id }, { $set: { role, isActive: true, updatedAt: new Date() } });
  if (role === "manager") {
    await db.collection("businesses").updateOne({ userId: String(user._id) }, { $setOnInsert: { userId: String(user._id), businessName: user.name, description: "", phone: user.phone || "", address: "", businessImage: "", createdAt: new Date() } }, { upsert: true });
  }
  await notify(String(user._id), `Your account role was changed to ${role}.`, "/dashboard");
  res.json({ ok: true, role });
}));

// ---------- Packages ----------
router.get("/api/admin/packages", asyncHandler(async (req, res) => {
  const db = await getDb();
  const filter = {};
  const search = String(req.query.search || "").trim().slice(0, 80);
  if (search) filter.name = { $regex: escapeRegex(search), $options: "i" };
  if (req.query.category) filter.category = String(req.query.category);
  const packages = await db.collection("packages").find(filter).sort({ createdAt: -1 }).limit(300).toArray();
  res.json(await attachManagers(db, packages));
}));

router.put("/api/admin/packages/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const _id = oid(req.params.id, "Package not found");
  const existing = await db.collection("packages").findOne({ _id });
  if (!existing) throw new HttpError(404, "Package not found.");
  const data = validatePackageInput(req.body || {});
  const status = ["published", "hidden"].includes(req.body?.status) ? req.body.status : existing.status;
  await db.collection("packages").updateOne({ _id }, { $set: { ...data, status, updatedAt: new Date() } });
  res.json({ ...existing, ...data, status });
}));

router.patch("/api/admin/packages/:id/visibility", asyncHandler(async (req, res) => {
  const status = req.body?.status;
  if (!["published", "hidden"].includes(status)) throw new HttpError(400, "Status must be published or hidden.");
  const db = await getDb();
  const r = await db.collection("packages").updateOne({ _id: oid(req.params.id, "Package not found") }, { $set: { status, updatedAt: new Date() } });
  if (!r.matchedCount) throw new HttpError(404, "Package not found.");
  res.json({ ok: true, status });
}));

router.delete("/api/admin/packages/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const pkg = await db.collection("packages").findOne({ _id: oid(req.params.id, "Package not found") });
  if (!pkg) throw new HttpError(404, "Package not found.");
  res.json(await removeOrArchivePackage(db, pkg));
}));

// ---------- Categories ----------
router.post("/api/admin/categories", asyncHandler(async (req, res) => {
  const db = await getDb();
  const data = validateCategoryInput(req.body || {});
  const doc = { ...data, createdAt: new Date() };
  const { insertedId } = await db.collection("categories").insertOne(doc);
  res.status(201).json({ ...doc, _id: String(insertedId) });
}));

router.put("/api/admin/categories/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const _id = oid(req.params.id, "Category not found");
  const existing = await db.collection("categories").findOne({ _id });
  if (!existing) throw new HttpError(404, "Category not found.");
  const data = validateCategoryInput(req.body || {});
  await db.collection("categories").updateOne({ _id }, { $set: { ...data, updatedAt: new Date() } });
  if (existing.name !== data.name) await db.collection("packages").updateMany({ category: existing.name }, { $set: { category: data.name } });
  res.json({ ...existing, ...data });
}));

router.delete("/api/admin/categories/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const r = await db.collection("categories").deleteOne({ _id: oid(req.params.id, "Category not found") });
  if (!r.deletedCount) throw new HttpError(404, "Category not found.");
  res.json({ ok: true });
}));

// ---------- Bookings ----------
router.get("/api/admin/bookings", asyncHandler(async (req, res) => {
  const db = await getDb();
  const { search, manager, status, paymentStatus, date } = req.query;
  const filter = {};
  if (search) filter.customerName = { $regex: escapeRegex(String(search).slice(0, 60)), $options: "i" };
  if (manager && isOid(String(manager))) filter.managerId = String(manager);
  if (status) filter.status = String(status);
  if (paymentStatus) filter.paymentStatus = String(paymentStatus);
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(String(date))) filter.eventDate = String(date);
  res.json(await db.collection("bookings").find(filter).sort({ createdAt: -1 }).limit(300).toArray());
}));

router.patch("/api/admin/bookings/:id/flag", asyncHandler(async (req, res) => {
  const flagged = !!req.body?.flagged;
  const note = String(req.body?.note || "").trim().slice(0, 400);
  const db = await getDb();
  const r = await db.collection("bookings").updateOne({ _id: oid(req.params.id, "Booking not found") }, { $set: { flagged, flagNote: flagged ? note : "", updatedAt: new Date() } });
  if (!r.matchedCount) throw new HttpError(404, "Booking not found.");
  res.json({ ok: true });
}));

// ---------- Transactions ----------
router.get("/api/admin/transactions", asyncHandler(async (req, res) => {
  const db = await getDb();
  const filter = {};
  if (["pending", "paid", "failed", "refunded"].includes(req.query.status)) filter.status = req.query.status;
  const [transactions, awaiting, revenue] = await Promise.all([
    db.collection("transactions").find(filter).sort({ createdAt: -1 }).limit(300).toArray(),
    db.collection("bookings").find({ status: "completed", paymentStatus: { $ne: "paid" } }).sort({ completedAt: -1 }).toArray(),
    db.collection("transactions").aggregate([{ $match: { status: "paid" } }, { $group: { _id: null, total: { $sum: "$amount" } } }]).toArray(),
  ]);
  res.json({ totalRevenue: revenue[0]?.total || 0, transactions, awaiting });
}));

export default router;
