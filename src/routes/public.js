import { Router } from "express";
import { getDb } from "../config/db.js";
import { HttpError, asyncHandler, attachManagers, escapeRegex, oid, page } from "../utils/helpers.js";

const router = Router();
const LIVE = { status: "published", managerActive: { $ne: false } };

router.get("/", (_req, res) => res.json({ name: "CaterPro API", status: "ok" }));

router.get("/api/categories", asyncHandler(async (_req, res) => {
  const db = await getDb();
  res.json(await db.collection("categories").find().sort({ name: 1 }).toArray());
}));

// Challenge 1: search, filter, sort and pagination all run in MongoDB.
router.get("/api/packages", asyncHandler(async (req, res) => {
  const db = await getDb();
  const { search, category, minPrice, maxPrice, sort } = req.query;
  const { limit, page: pageNo, skip } = page(req.query, 9, 30);

  const filter = { ...LIVE };
  if (search) filter.name = { $regex: escapeRegex(String(search).slice(0, 80)), $options: "i" };
  if (category) filter.category = String(category);
  const price = {};
  if (minPrice !== undefined && minPrice !== "" && Number(minPrice) >= 0) price.$gte = Number(minPrice);
  if (maxPrice !== undefined && maxPrice !== "" && Number(maxPrice) >= 0) price.$lte = Number(maxPrice);
  if (Object.keys(price).length) filter.pricePerPerson = price;

  const sortBy = sort === "price_asc" ? { pricePerPerson: 1, _id: 1 } : sort === "price_desc" ? { pricePerPerson: -1, _id: 1 } : { createdAt: -1, _id: 1 };
  const [items, total] = await Promise.all([
    db.collection("packages").find(filter).sort(sortBy).skip(skip).limit(limit).toArray(),
    db.collection("packages").countDocuments(filter),
  ]);
  res.json({ items, total, page: pageNo, totalPages: Math.max(Math.ceil(total / limit), 1) });
}));

router.get("/api/packages/featured", asyncHandler(async (_req, res) => {
  const db = await getDb();
  res.json(await db.collection("packages").find(LIVE).sort({ createdAt: -1 }).limit(6).toArray());
}));

router.get("/api/packages/:id", asyncHandler(async (req, res) => {
  const db = await getDb();
  const pkg = await db.collection("packages").findOne({ _id: oid(req.params.id, "Package not found"), ...LIVE });
  if (!pkg) throw new HttpError(404, "Package not found.");
  const [withManager] = await attachManagers(db, [pkg]);
  res.json(withManager);
}));

router.get("/api/testimonials", asyncHandler(async (_req, res) => {
  const db = await getDb();
  res.json(await db.collection("reviews").find({ rating: { $gte: 4 } }).sort({ createdAt: -1 }).limit(6).toArray());
}));

export default router;
