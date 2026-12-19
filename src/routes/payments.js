import { Router } from "express";
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";
import { requireRole, verifyJWT } from "../middleware/auth.js";
import { HttpError, asyncHandler, oid } from "../utils/helpers.js";
import { chargeMinorUnits, currency, finalizePayment, markFailed, markRefunded, newTransactionId, stripe } from "../services/payment.js";

const router = Router();
const clientUrl = () => (process.env.CLIENT_URL || "http://localhost:3000").split(",")[0].trim().replace(/\/$/, "");

// Start checkout: only the booking owner, only after the manager marked it Completed, only if not yet paid.
router.post("/api/payments/checkout", verifyJWT, requireRole("customer"), asyncHandler(async (req, res) => {
  const db = await getDb();
  const booking = await db.collection("bookings").findOne({ _id: oid(req.body?.bookingId, "Booking not found"), customerId: req.user.id });
  if (!booking) throw new HttpError(404, "Booking not found.");
  if (booking.status !== "completed") throw new HttpError(400, "Payment opens only after the catering service is completed.");
  if (booking.paymentStatus === "paid") throw new HttpError(409, "This booking is already paid.");

  const bookingId = String(booking._id);
  const paid = await db.collection("transactions").findOne({ bookingId, status: "paid" });
  if (paid) throw new HttpError(409, "This booking is already paid.");

  // Reuse a still-open checkout session instead of creating duplicates.
  const pending = await db.collection("transactions").findOne({ bookingId, status: "pending" });
  if (pending) {
    const existing = await stripe().checkout.sessions.retrieve(pending.stripeSessionId);
    if (existing.status === "open" && existing.url) return res.json({ url: existing.url });
    if (existing.payment_status === "paid") {
      await finalizePayment(existing);
      throw new HttpError(409, "This booking is already paid.");
    }
    await markFailed(db, pending, "session_replaced");
  }

  const transactionId = newTransactionId();
  const minor = chargeMinorUnits(booking.totalAmount); // price comes from the stored booking, never from the request
  const base = `${clientUrl()}/dashboard/customer/bookings/${bookingId}`;
  const session = await stripe().checkout.sessions.create({
    mode: "payment",
    customer_email: req.user.email,
    line_items: [{ quantity: 1, price_data: { currency: currency(), unit_amount: minor, product_data: { name: `${booking.packageName} – ${booking.guestCount} guests`, description: `Catering on ${booking.eventDate}` } } }],
    metadata: { bookingId, transactionId },
    success_url: `${base}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: base,
  });

  const now = new Date();
  await db.collection("transactions").insertOne({
    transactionId, bookingId, stripeSessionId: session.id, packageName: booking.packageName,
    customerId: booking.customerId, customerName: booking.customerName, customerEmail: booking.customerEmail,
    managerId: booking.managerId, managerName: booking.managerName,
    amount: booking.totalAmount, chargeMinorUnits: minor, currency: currency(), method: "card", status: "pending", createdAt: now, updatedAt: now,
  });
  await db.collection("bookings").updateOne({ _id: booking._id }, { $set: { paymentStatus: "pending" } });
  res.json({ url: session.url });
}));

// The client returns from Stripe and asks the server to verify. The server asks Stripe directly.
router.post("/api/payments/verify", verifyJWT, requireRole("customer"), asyncHandler(async (req, res) => {
  const { sessionId, bookingId } = req.body || {};
  if (typeof sessionId !== "string" || !sessionId.startsWith("cs_")) throw new HttpError(400, "Invalid payment session.");
  const db = await getDb();
  const txn = await db.collection("transactions").findOne({ stripeSessionId: sessionId, customerId: req.user.id });
  if (!txn || (bookingId && txn.bookingId !== bookingId)) throw new HttpError(404, "Payment not found.");
  const session = await stripe().checkout.sessions.retrieve(sessionId);
  res.json(await finalizePayment(session));
}));

router.get("/api/payments/my", verifyJWT, requireRole("customer"), asyncHandler(async (req, res) => {
  const db = await getDb();
  res.json(await db.collection("transactions").find({ customerId: req.user.id }).sort({ createdAt: -1 }).toArray());
}));

// Stripe webhook (raw body is mounted in app.js). Optional but recommended in production.
export const webhookHandler = asyncHandler(async (req, res) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return res.status(200).json({ received: true, ignored: "webhook secret not configured" });
  let event;
  try {
    event = stripe().webhooks.constructEvent(req.body, req.headers["stripe-signature"], secret);
  } catch {
    return res.status(400).json({ message: "Invalid webhook signature." });
  }
  const obj = event.data.object;
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") await finalizePayment(obj);
  else if (event.type === "checkout.session.expired") await finalizePayment({ ...obj, status: "expired" });
  else if (event.type === "charge.refunded" && obj.payment_intent) await markRefunded(obj.payment_intent);
  res.json({ received: true });
});

export default router;
