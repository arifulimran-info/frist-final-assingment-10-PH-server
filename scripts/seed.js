/**
 * Seeds categories and (optionally) promotes registered accounts.
 *
 *  1. Register two accounts on the website (one for admin, one for a catering manager).
 *  2. Put their emails in .env as ADMIN_EMAIL and SEED_MANAGER_EMAIL.
 *  3. Run: npm run seed
 *
 * Safe to run more than once.
 */
import "dotenv/config";
import { MongoClient } from "mongodb";

const img = (id) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=900&q=80`;

const CATEGORIES = [
  { name: "Wedding Catering", description: "Multi-course feasts and live stations for the biggest day of your life.", image: img("photo-1519167758481-83f550bb49b3") },
  { name: "Corporate Catering", description: "Reliable lunches, snacks and refreshments for meetings and conferences.", image: img("photo-1540189549336-e6e99c3679fe") },
  { name: "Birthday Party Catering", description: "Fun, crowd-pleasing menus for birthday parties of every size.", image: img("photo-1530103862676-de8c9debad1d") },
  { name: "Outdoor Event Catering", description: "Grills, buffets and picnic-style menus for outdoor gatherings.", image: img("photo-1555939594-58d7cb561ad1") },
  { name: "Family Gathering Catering", description: "Home-style dishes to feed the whole family together.", image: img("photo-1504674900247-0877df9cc836") },
];

const item = (name, category, description) => ({ id: Math.random().toString(36).slice(2, 10), name, category, description });

const PACKAGES = [
  { name: "Royal Wedding Feast", category: "Wedding Catering", image: img("photo-1555244162-803834f70033"), pricePerPerson: 950, minGuests: 100,
    description: "A full traditional Bengali wedding spread with kacchi biryani, roast and live dessert counter.",
    additionalInfo: "Includes serving staff and table setup. Decoration is not included.",
    menuItems: [item("Kacchi Biryani", "Main Course", "Aromatic mutton biryani cooked in dum."), item("Chicken Roast", "Main Course", "Slow-cooked rich chicken roast."), item("Beef Rezala", "Main Course", "Creamy white beef curry."), item("Mixed Vegetable", "Side Dish", "Seasonal vegetables, lightly spiced."), item("Borhani", "Beverage", "Spiced yogurt drink to finish the meal."), item("Firni", "Dessert", "Chilled rice pudding with pistachio.")] },
  { name: "Executive Lunch Box", category: "Corporate Catering", image: img("photo-1546069901-ba9599a7e63c"), pricePerPerson: 380, minGuests: 20,
    description: "Neatly packed lunch boxes for meetings, trainings and office events, delivered on time.",
    additionalInfo: "Delivered in individual compostable boxes. Order at least 24 hours ahead.",
    menuItems: [item("Chicken Fried Rice", "Main Course", "Wok-fried rice with vegetables."), item("Chicken Chilli Dry", "Main Course", "Crispy chicken tossed in chilli sauce."), item("Green Salad", "Side Dish", "Fresh cucumber, tomato and carrot."), item("Soft Drink", "Beverage", "250ml bottle."), item("Brownie", "Dessert", "Chocolate brownie square.")] },
  { name: "Birthday Bash Buffet", category: "Birthday Party Catering", image: img("photo-1565299624946-b28f40a0ae38"), pricePerPerson: 520, minGuests: 40,
    description: "A colourful buffet with kids' favourites and grown-up classics, perfect for birthday parties.",
    additionalInfo: "Cake not included. Add a custom cake request in the special instructions.",
    menuItems: [item("Chicken Nuggets", "Appetizer", "Crispy golden nuggets with dip."), item("Mini Pizza", "Main Course", "Cheesy mini pizzas, assorted toppings."), item("Beef Burger Sliders", "Main Course", "Juicy mini burgers."), item("French Fries", "Side Dish", "Crispy salted fries."), item("Fruit Punch", "Beverage", "Fresh fruit punch."), item("Ice Cream Cups", "Dessert", "Vanilla and chocolate scoops.")] },
  { name: "Garden Grill Party", category: "Outdoor Event Catering", image: img("photo-1555939594-58d7cb561ad1"), pricePerPerson: 720, minGuests: 30,
    description: "Live BBQ grills, skewers and cold sides for picnics, rooftop parties and lawn events.",
    additionalInfo: "Grill stations and chefs are included. Venue must allow open flame.",
    menuItems: [item("Chicken Tikka Skewers", "Appetizer", "Marinated chicken grilled over charcoal."), item("Beef Seekh Kebab", "Main Course", "Spiced minced beef kebabs."), item("Grilled Fish", "Main Course", "Lemon-herb grilled fish fillet."), item("Coleslaw", "Side Dish", "Creamy cabbage and carrot slaw."), item("Lemon Mint Cooler", "Beverage", "Fresh and chilled."), item("Grilled Pineapple", "Dessert", "Caramelised pineapple rings.")] },
  { name: "Family Table Special", category: "Family Gathering Catering", image: img("photo-1504674900247-0877df9cc836"), pricePerPerson: 450, minGuests: 15,
    description: "Comforting home-style dishes served family style for reunions and weekend get-togethers.",
    additionalInfo: "Served in large dishes for sharing. Serving staff optional on request.",
    menuItems: [item("Plain Polao", "Main Course", "Fragrant rice cooked with ghee."), item("Chicken Curry", "Main Course", "Home-style chicken curry."), item("Dal", "Side Dish", "Lentils tempered with garlic."), item("Fried Vegetables", "Side Dish", "Seasonal vegetable fry."), item("Mishti Doi", "Dessert", "Sweet set yogurt.")] },
  { name: "Conference Refreshments", category: "Corporate Catering", image: img("photo-1414235077428-338989a2e8c0"), pricePerPerson: 250, minGuests: 30,
    description: "Tea, coffee and light snacks served through the day for conferences and workshops.",
    additionalInfo: "Includes counter setup and a dedicated attendant for the full session.",
    menuItems: [item("Samosa", "Appetizer", "Crisp pastry with spiced filling."), item("Club Sandwich", "Appetizer", "Triple-layer sandwich."), item("Tea and Coffee", "Beverage", "Unlimited during the session."), item("Cookies", "Dessert", "Assorted butter cookies.")] },
];

const client = new MongoClient(process.env.MONGODB_URI);
try {
  await client.connect();
  const db = client.db(process.env.MONGODB_DB || "caterpro");
  await db.collection("categories").createIndex({ name: 1 }, { unique: true });

  for (const c of CATEGORIES) {
    await db.collection("categories").updateOne({ name: c.name }, { $setOnInsert: { ...c, createdAt: new Date() } }, { upsert: true });
  }
  console.log(`✔ ${CATEGORIES.length} categories ready`);

  const promote = async (email, role) => {
    if (!email) return null;
    const user = await db.collection("user").findOne({ email: email.trim().toLowerCase() });
    if (!user) { console.log(`✖ No registered user with email ${email}. Register on the website first, then re-run.`); return null; }
    await db.collection("user").updateOne({ _id: user._id }, { $set: { role, isActive: true, updatedAt: new Date() } });
    console.log(`✔ ${email} is now ${role}`);
    return user;
  };

  await promote(process.env.ADMIN_EMAIL, "admin");
  const manager = await promote(process.env.SEED_MANAGER_EMAIL, "manager");

  if (manager) {
    const managerId = String(manager._id);
    await db.collection("businesses").updateOne({ userId: managerId }, { $setOnInsert: { userId: managerId, businessName: "Spice & Plate Catering", description: "Dhaka-based caterer serving weddings, offices and family events since 2014.", phone: "01711000000", address: "Road 11, Banani, Dhaka", businessImage: img("photo-1414235077428-338989a2e8c0"), createdAt: new Date() } }, { upsert: true });
    if ((await db.collection("packages").countDocuments({ managerId })) === 0) {
      const now = new Date();
      await db.collection("packages").insertMany(PACKAGES.map((p, i) => ({ ...p, status: "published", managerId, managerActive: true, createdAt: new Date(now.getTime() - i * 1000), updatedAt: now })));
      console.log(`✔ ${PACKAGES.length} sample packages created`);
    } else console.log("• Manager already has packages, skipped sample packages");
  }
} finally {
  await client.close();
}
