import { createRemoteJWKSet, jwtVerify } from "jose";
import { getDb } from "../config/db.js";
import { HttpError, asyncHandler, toId, userFilter } from "../utils/helpers.js";

let jwks = null;
const authUrl = () => (process.env.AUTH_URL || "http://localhost:3000").replace(/\/$/, "");

function getJwks() {
  if (!jwks) jwks = createRemoteJWKSet(new URL(`${authUrl()}/api/auth/jwks`));
  return jwks;
}

/**
 * Verifies the BetterAuth JWT (signature via the client's JWKS endpoint, issuer, audience, expiry),
 * then loads the user from the database so roles and deactivation are always up to date.
 */
export const verifyJWT = asyncHandler(async (req, _res, next) => {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) throw new HttpError(401, "Authentication required.");

  let payload;
  try {
    ({ payload } = await jwtVerify(header.slice(7), getJwks(), { issuer: authUrl(), audience: authUrl() }));
  } catch (e) {
    if (process.env.NODE_ENV !== "production") console.warn("JWT verification failed:", e.message);
    throw new HttpError(401, "Your session is invalid or expired. Please log in again.");
  }

  const userId = String(payload.id || payload.sub || "");
  const db = await getDb();
  const user = userId ? await db.collection("user").findOne(userFilter(userId)) : null;
  if (!user) throw new HttpError(401, "Account not found.");
  if (user.isActive === false) throw new HttpError(403, "Your account has been deactivated.");

  req.user = { id: toId(user), name: user.name, email: user.email, image: user.image || "", role: user.role || "customer" };
  next();
});

export const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user || !roles.includes(req.user.role)) return next(new HttpError(403, "You don't have permission to do this."));
  next();
};

export function notFound(_req, _res, next) {
  next(new HttpError(404, "Route not found."));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  if (err?.code === 11000) return res.status(409).json({ message: "That record already exists." });
  if (err?.type === "entity.parse.failed") return res.status(400).json({ message: "Invalid JSON body." });
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ message: status >= 500 ? "Something went wrong on the server." : err.message });
}
