const ACTIVE = ["pending", "confirmed", "preparation", "in_progress"];

/**
 * Deleting a package never touches booking history: bookings keep their own snapshot of the package.
 * If the package still has active bookings it is hidden instead of deleted.
 */
export async function removeOrArchivePackage(db, pkg) {
  const active = await db.collection("bookings").countDocuments({ packageId: String(pkg._id), status: { $in: ACTIVE } });
  if (active > 0) {
    await db.collection("packages").updateOne({ _id: pkg._id }, { $set: { status: "hidden", updatedAt: new Date() } });
    return { message: "This package has active bookings, so it was hidden instead of deleted.", archived: true };
  }
  await db.collection("packages").deleteOne({ _id: pkg._id });
  return { message: "Package deleted.", archived: false };
}
