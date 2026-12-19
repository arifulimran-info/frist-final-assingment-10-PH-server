import Stripe from "stripe";
import { ObjectId } from "mongodb";
import { getDb } from "../config/db.js";
import { HttpError, notify } from "../utils/helpers.js";

let stripeClient = null;
export function stripe() {
  if (!process.env.STRIPE_SECRET_KEY) throw new HttpError(503, "Online payments are not configured yet.");
  if (!stripeClient) stripeClient = new Stripe(process.env.STRIPE_SECRET_KEY);
  return stripeClient;
}

export const currency = () => (process.env.STRIPE_CURRENCY || "bdt").toLowerCase();

/** Amount in the smallest currency unit, derived ONLY from the stored booking total. */
export function chargeMinorUnits(totalBdt) {
  if (currency() === "bdt") return Math.round(totalBdt * 100);
  const rate = Number(process.env.BDT_PER_UNIT) || 120;
  return Math.max(Math.round((totalBdt / rate) * 100), 50);
}

export const newTransactionId = () => `TXN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

/**
 * Marks a payment as Paid ONLY after server-side verification of the Stripe session.
 * Safe to call many times (verify endpoint + webhook): the status update is atomic.
 */
export async function finalizePayment(session) {
  const db = await getDb();
  const txn = await db.collection("transactions").findOne({ stripeSessionId: session.id });
  if (!txn) return { status: "unknown" };
  if (txn.status === "paid") return { status: "paid" };

  if (session.payment_status !== "paid") {
    if (session.status === "expired") await markFailed(db, txn);
    return { status: session.status === "expired" ? "failed" : "pending" };
  }

  const booking = await db.collection("bookings").findOne({ _id: new ObjectId(txn.bookingId) });
  const valid =
    booking &&
    session.metadata?.bookingId === txn.bookingId &&
    session.amount_total === txn.chargeMinorUnits &&
    txn.amount === booking.totalAmount &&
    booking.status === "completed";
  if (!valid) {
    await markFailed(db, txn, "verification_mismatch");
    return { status: "failed" };
  }

  try {
    const updated = await db.collection("transactions").findOneAndUpdate(
      { _id: txn._id, status: "pending" },
      { $set: { status: "paid", paidAt: new Date(), method: "card", paymentIntentId: session.payment_intent || "" } },
      { returnDocument: "after" }
    );
    if (updated) {
      await db.collection("bookings").updateOne({ _id: booking._id }, { $set: { paymentStatus: "paid", updatedAt: new Date() } });
      await notify(booking.customerId, `Payment of ৳${booking.totalAmount.toLocaleString("en-BD")} received for ${booking.packageName}. Thank you!`, `/dashboard/customer/bookings/${booking._id}`);
      await notify(booking.managerId, `${booking.customerName} paid ৳${booking.totalAmount.toLocaleString("en-BD")} for ${booking.packageName}.`, "/dashboard/manager/payments");
    }
    return { status: "paid" };
  } catch (e) {
    if (e?.code === 11000) {
      // A different session already paid this booking: never record a second successful payment.
      await markFailed(db, txn, "duplicate_payment_needs_refund");
      return { status: "paid" };
    }
    throw e;
  }
}

async function markFailed(db, txn, reason = "") {
  await db.collection("transactions").updateOne({ _id: txn._id, status: "pending" }, { $set: { status: "failed", failureReason: reason, updatedAt: new Date() } });
  await db.collection("bookings").updateOne({ _id: new ObjectId(txn.bookingId), paymentStatus: { $ne: "paid" } }, { $set: { paymentStatus: "unpaid" } });
}

export async function markRefunded(paymentIntentId) {
  const db = await getDb();
  const txn = await db.collection("transactions").findOneAndUpdate({ paymentIntentId, status: "paid" }, { $set: { status: "refunded", updatedAt: new Date() } }, { returnDocument: "after" });
  if (txn) await db.collection("bookings").updateOne({ _id: new ObjectId(txn.bookingId) }, { $set: { paymentStatus: "refunded" } });
}

export { markFailed };
