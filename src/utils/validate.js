import { HttpError } from "./helpers.js";

export const EVENT_TYPES = ["Wedding", "Corporate Meeting", "Birthday Party", "Outdoor Event", "Family Gathering", "Other"];
export const FOOD_CATEGORIES = ["Appetizer", "Main Course", "Side Dish", "Dessert", "Beverage"];

const url = (s) => typeof s === "string" && /^https?:\/\/\S+$/.test(s);
const str = (v) => (typeof v === "string" ? v.trim() : "");

export function validateBookingInput(body, pkg) {
  const eventType = str(body.eventType);
  const eventDate = str(body.eventDate);
  const location = str(body.location);
  const specialInstructions = str(body.specialInstructions);
  const guestCount = Number(body.guestCount);

  if (!EVENT_TYPES.includes(eventType)) throw new HttpError(400, "Choose a valid event type.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || Number.isNaN(new Date(`${eventDate}T00:00:00Z`).getTime())) throw new HttpError(400, "Enter a valid event date.");
  const todayUtc = new Date().toISOString().slice(0, 10);
  if (eventDate <= todayUtc) throw new HttpError(400, "Event date must be in the future.");
  if (location.length < 5 || location.length > 200) throw new HttpError(400, "Enter the full event location (5–200 characters).");
  if (!Number.isInteger(guestCount) || guestCount < 1 || guestCount > 5000) throw new HttpError(400, "Enter a valid number of guests.");
  if (guestCount < pkg.minGuests) throw new HttpError(400, `This package needs at least ${pkg.minGuests} guests.`);
  if (specialInstructions.length > 600) throw new HttpError(400, "Special instructions are too long (600 characters max).");
  return { eventType, eventDate, location, guestCount, specialInstructions };
}

export function validatePackageInput(body) {
  const name = str(body.name);
  const description = str(body.description);
  const category = str(body.category);
  const image = str(body.image);
  const additionalInfo = str(body.additionalInfo);
  const pricePerPerson = Number(body.pricePerPerson);
  const minGuests = Number(body.minGuests);

  if (name.length < 3 || name.length > 100) throw new HttpError(400, "Package name must be 3–100 characters.");
  if (description.length < 20 || description.length > 1500) throw new HttpError(400, "Description must be 20–1500 characters.");
  if (!category) throw new HttpError(400, "Choose a category.");
  if (!url(image)) throw new HttpError(400, "Enter a valid package image URL.");
  if (!Number.isFinite(pricePerPerson) || pricePerPerson <= 0 || pricePerPerson > 1_000_000) throw new HttpError(400, "Enter a valid price per person.");
  if (!Number.isInteger(minGuests) || minGuests < 1 || minGuests > 5000) throw new HttpError(400, "Enter a valid minimum guest count.");
  if (additionalInfo.length > 1500) throw new HttpError(400, "Additional information is too long.");

  if (!Array.isArray(body.menuItems) || !body.menuItems.length) throw new HttpError(400, "Add at least one menu item.");
  if (body.menuItems.length > 60) throw new HttpError(400, "Too many menu items (60 max).");
  const menuItems = body.menuItems.map((m, i) => {
    const itemName = str(m?.name);
    const itemDesc = str(m?.description);
    const itemCat = str(m?.category);
    const itemImg = str(m?.image);
    if (!itemName || itemName.length > 80) throw new HttpError(400, `Menu item ${i + 1} needs a name (80 characters max).`);
    if (itemDesc.length < 3 || itemDesc.length > 300) throw new HttpError(400, `Menu item "${itemName}" needs a short description.`);
    if (!FOOD_CATEGORIES.includes(itemCat)) throw new HttpError(400, `Menu item "${itemName}" has an invalid food category.`);
    if (itemImg && !url(itemImg)) throw new HttpError(400, `Menu item "${itemName}" has an invalid image URL.`);
    const out = { id: str(m?.id) || Math.random().toString(36).slice(2, 10), name: itemName, description: itemDesc, category: itemCat };
    if (itemImg) out.image = itemImg;
    return out;
  });

  return { name, description, category, image, pricePerPerson, minGuests, additionalInfo, menuItems };
}

export function validateBusinessInput(body) {
  const businessName = str(body.businessName);
  const description = str(body.description);
  const phone = str(body.phone);
  const address = str(body.address);
  const businessImage = str(body.businessImage);
  if (businessName.length < 2 || businessName.length > 100) throw new HttpError(400, "Enter your business name.");
  if (!/^(\+?88)?01[3-9]\d{8}$/.test(phone.replace(/[\s-]/g, ""))) throw new HttpError(400, "Enter a valid contact number.");
  if (address.length < 5 || address.length > 250) throw new HttpError(400, "Enter your business address.");
  if (description.length > 1000) throw new HttpError(400, "Description is too long.");
  if (businessImage && !url(businessImage)) throw new HttpError(400, "Enter a valid business image URL.");
  return { businessName, description, phone, address, businessImage };
}

export function validateCategoryInput(body) {
  const name = str(body.name);
  const description = str(body.description);
  const image = str(body.image);
  if (name.length < 3 || name.length > 60) throw new HttpError(400, "Category name must be 3–60 characters.");
  if (description.length < 10 || description.length > 300) throw new HttpError(400, "Description must be 10–300 characters.");
  if (!url(image)) throw new HttpError(400, "Enter a valid image URL.");
  return { name, description, image };
}
