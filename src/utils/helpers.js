import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const isOid = (s) => typeof s === "string" && /^[a-f\d]{24}$/i.test(s);

export function oid(s, message = "Invalid id") {
  if (!isOid(s)) throw new HttpError(400, message);
  return new ObjectId(s);
}

/** BetterAuth stores users with an ObjectId _id; match string ids defensively as well. */
export function userFilter(id) {
  const clauses = [{ id }, { _id: id }];
  if (isOid(id)) clauses.unshift({ _id: new ObjectId(id) });
  return { $or: clauses };
}

export const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const toId = (doc) => (doc ? String(doc._id) : "");

export function page(query, defLimit = 9, maxLimit = 50) {
  const limit = Math.min(Math.max(parseInt(query.limit) || defLimit, 1), maxLimit);
  const pageNo = Math.max(parseInt(query.page) || 1, 1);
  return { limit, page: pageNo, skip: (pageNo - 1) * limit };
}

export async function notify(userId, message, link) {
  try {
    const db = await getDb();
    await db.collection("notifications").insertOne({ userId: String(userId), message, link: link || "", read: false, createdAt: new Date() });
  } catch (e) {
    console.warn("notify failed:", e.message);
  }
}

export function publicUser(u) {
  if (!u) return null;
  return {
    _id: String(u._id),
    name: u.name,
    email: u.email,
    image: u.image || "",
    phone: u.phone || "",
    role: u.role || "customer",
    isActive: u.isActive !== false,
    createdAt: u.createdAt,
  };
}

export async function managerLabel(db, managerId) {
  const [biz, user] = await Promise.all([
    db.collection("businesses").findOne({ userId: managerId }),
    db.collection("user").findOne(userFilter(managerId), { projection: { name: 1, image: 1 } }),
  ]);
  return { name: biz?.businessName || user?.name || "Catering partner", biz, user };
}

/** Attach manager/business info to a list of packages with two batched queries. */
export async function attachManagers(db, packages) {
  const ids = [...new Set(packages.map((p) => p.managerId))];
  if (!ids.length) return packages;
  const [bizList, users] = await Promise.all([
    db.collection("businesses").find({ userId: { $in: ids } }).toArray(),
    db.collection("user").find({ $or: [{ _id: { $in: ids.filter(isOid).map((i) => new ObjectId(i)) } }, { id: { $in: ids } }] }, { projection: { name: 1 } }).toArray(),
  ]);
  const bizMap = Object.fromEntries(bizList.map((b) => [b.userId, b]));
  const userMap = Object.fromEntries(users.map((u) => [String(u._id), u]));
  return packages.map((p) => {
    const b = bizMap[p.managerId];
    const u = userMap[p.managerId];
    return {
      ...p,
      manager: {
        name: u?.name,
        businessName: b?.businessName,
        businessImage: b?.businessImage,
        description: b?.description,
        phone: b?.phone,
        address: b?.address,
      },
    };
  });
}

export function monthlyRevenuePipeline(match = {}) {
  return [
    { $match: { status: "paid", ...match } },
    { $group: { _id: { $dateToString: { format: "%Y-%m", date: "$paidAt" } }, revenue: { $sum: "$amount" } } },
    { $sort: { _id: 1 } },
    { $project: { _id: 0, month: "$_id", revenue: 1 } },
  ];
}

export const statusDistributionPipeline = (match = {}) => [
  { $match: match },
  { $group: { _id: "$status", count: { $sum: 1 } } },
  { $project: { _id: 0, status: "$_id", count: 1 } },
];

export const popularPackagesPipeline = (match = {}) => [
  { $match: { ...match, status: { $nin: ["rejected", "cancelled"] } } },
  { $group: { _id: "$packageId", name: { $first: "$packageName" }, bookings: { $sum: 1 } } },
  { $sort: { bookings: -1 } },
  { $limit: 5 },
  { $project: { _id: 0, name: 1, bookings: 1 } },
];
