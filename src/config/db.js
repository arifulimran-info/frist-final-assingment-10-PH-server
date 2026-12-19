import { MongoClient } from "mongodb";

let dbPromise = null;

async function ensureIndexes(db) {
  await Promise.all([
    db.collection("categories").createIndex({ name: 1 }, { unique: true }),
    db.collection("businesses").createIndex({ userId: 1 }, { unique: true }),
    db.collection("reviews").createIndex({ bookingId: 1 }, { unique: true }),
    db.collection("transactions").createIndex({ transactionId: 1 }, { unique: true }),
    db.collection("transactions").createIndex({ stripeSessionId: 1 }),
    // Database-level guard: a booking can only ever have ONE successful payment.
    db.collection("transactions").createIndex({ bookingId: 1 }, { unique: true, partialFilterExpression: { status: "paid" } }),
    db.collection("bookings").createIndex({ customerId: 1, createdAt: -1 }),
    db.collection("bookings").createIndex({ managerId: 1, status: 1 }),
    db.collection("packages").createIndex({ status: 1, managerActive: 1, pricePerPerson: 1 }),
    db.collection("packages").createIndex({ managerId: 1 }),
    db.collection("notifications").createIndex({ userId: 1, createdAt: -1 }),
  ]);
}

export function getDb() {
  if (!dbPromise) {
    if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI is not set");
    const client = new MongoClient(process.env.MONGODB_URI);
    dbPromise = client
      .connect()
      .then(async (c) => {
        const db = c.db(process.env.MONGODB_DB || "caterpro");
        await ensureIndexes(db).catch((e) => console.warn("Index setup warning:", e.message));
        return db;
      })
      .catch((e) => {
        dbPromise = null;
        throw e;
      });
  }
  return dbPromise;
}
