import { Router } from "express";
import { getDb } from "../config/db.js";
import { HttpError, asyncHandler } from "../utils/helpers.js";

const router = Router();

// Small in-memory limiter to protect the AI key (per IP, per minute).
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 15;
}

const FAQ = `Booking and payment facts about CaterPro:
- Customers choose a package, then submit event date, location, guest count and special requirements.
- Total price = package price per person x guest count. It is calculated by the server. There is no negotiation, quotation, advance or partial payment.
- The caterer accepts or rejects the request. Accepted bookings become Confirmed and need no payment.
- The caterer then updates progress: Preparation, In Progress, Completed.
- After the event is marked Completed, the customer pays the full amount once through Stripe. Payment is marked Paid only after server-side verification.
- Customers can cancel a booking only while it is Pending. After payment they can leave a review.
- Guest count must be at least the package's minimum guests.`;

router.post("/api/chat", asyncHandler(async (req, res) => {
  if (limited(req.ip)) throw new HttpError(429, "You're sending messages too fast. Please wait a moment.");
  if (!process.env.GEMINI_API_KEY) throw new HttpError(503, "The assistant is not configured yet.");

  let messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
  messages = messages
    .filter((m) => m && ["user", "assistant"].includes(m.role) && typeof m.content === "string" && m.content.trim())
    .slice(-10)
    .map((m) => ({ role: m.role, content: m.content.trim().slice(0, 500) }));
  while (messages.length && messages[0].role !== "user") messages.shift(); // Gemini needs the first turn from the user
  if (!messages.length || messages[messages.length - 1].role !== "user") throw new HttpError(400, "Send a message to start the chat.");

  const db = await getDb();
  const packages = await db.collection("packages").find({ status: "published", managerActive: { $ne: false } }).sort({ createdAt: -1 }).limit(60).toArray();
  const catalog = packages.map((p) => ({
    id: String(p._id), name: p.name, category: p.category, pricePerPerson: p.pricePerPerson, minGuests: p.minGuests,
    minTotal: p.pricePerPerson * p.minGuests, description: p.description.slice(0, 160),
    menu: p.menuItems.map((m) => `${m.name} (${m.category})`).join(", "),
  }));

  const system = `You are CaterPro Assistant, a friendly helper on a catering marketplace in Bangladesh. Prices are in BDT (৳).
RULES:
- Recommend ONLY packages from the AVAILABLE PACKAGES JSON below. Never invent packages, prices, menu items or availability.
- Compute totals as pricePerPerson x guests. A package fits a budget only if pricePerPerson x guests <= budget and guests >= minGuests. Show the arithmetic.
- When recommending, mention the package name and its link path /packages/<id>.
- If nothing fits, say so honestly and suggest the closest options or ask about adjusting guests or budget.
- Suggest menu combinations only from the menu items of listed packages.
- Answer booking/payment questions using the FACTS section. If you don't know, say you don't know.
- Keep answers short (under 150 words), plain text, no markdown tables. Reply in the user's language (Bangla or English).
${FAQ}
AVAILABLE PACKAGES JSON:
${JSON.stringify(catalog)}`;

  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  let r;
  try {
    r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        generationConfig: { temperature: 0.4, maxOutputTokens: 600 },
      }),
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    throw new HttpError(504, "The assistant took too long to respond. Please try again.");
  }
  if (!r.ok) {
    console.error("Gemini error", r.status, (await r.text()).slice(0, 300));
    throw new HttpError(502, "The assistant is unavailable right now. Please try again shortly.");
  }
  const data = await r.json();
  const reply = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("").trim();
  if (!reply) throw new HttpError(502, "I couldn't produce an answer. Please rephrase your question.");
  res.json({ reply });
}));

export default router;
