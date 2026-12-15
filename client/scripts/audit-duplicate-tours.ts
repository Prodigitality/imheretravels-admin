#!/usr/bin/env tsx
/**
 * READ-ONLY. Before merging duplicate tours, list everything that points at
 * each one, so nothing breaks when the extras are archived.
 *
 * Finds tourPackages whose name matches --match (case-insensitive regex) and,
 * for each, every doc in the collections below that mentions its doc ID, slug
 * (or a previous slug) or exact name anywhere in its data:
 *   bookings, stripePayments, confirmedBookings, guestInvitations,
 *   tourReviews, residentHost, saleEvents, preDeparturePack, enquiries,
 *   scheduledEmails
 *
 *   npx tsx scripts/audit-duplicate-tours.ts --prod --match "erin|danielle"
 *
 * Writes nothing.
 */

import { initFirestore, targetFromArgv } from "./lib/firebase-target";

const COLLECTIONS = [
  "bookings",
  "stripePayments",
  "confirmedBookings",
  "guestInvitations",
  "tourReviews",
  "residentHost",
  "saleEvents",
  "preDeparturePack",
  "enquiries",
  "scheduledEmails",
];

const matchArg = process.argv[process.argv.indexOf("--match") + 1];
if (!process.argv.includes("--match") || !matchArg) {
  throw new Error('Pass --match "<regex on tour name>"');
}
const nameRe = new RegExp(matchArg, "i");

const { db, projectId } = initFirestore(targetFromArgv());

/** Where in a doc a needle string appears (field paths). */
function findPaths(value: unknown, needle: string, path = ""): string[] {
  if (typeof value === "string") {
    return value === needle || value.includes(needle) ? [path || "(root)"] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((v, i) => findPaths(v, needle, `${path}[${i}]`));
  }
  if (value && typeof value === "object") {
    // Timestamps and other class instances: skip
    if (Object.getPrototypeOf(value) !== Object.prototype) return [];
    return Object.entries(value).flatMap(([k, v]) =>
      findPaths(v, needle, path ? `${path}.${k}` : k),
    );
  }
  return [];
}

async function main() {
  console.log(`Project: ${projectId}  (read-only)\n`);

  const tourSnap = await db.collection("tourPackages").get();
  const tours = tourSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Record<string, any>) }))
    .filter((t) => nameRe.test(String(t.name ?? "")));

  if (tours.length === 0) {
    console.log("No tours match.");
    return;
  }

  for (const t of tours) {
    const prev = Array.isArray(t.previousSlugs)
      ? t.previousSlugs.map((p: any) => `${p?.slug}${p?.redirect === false ? " (no redirect)" : ""}`)
      : [];
    const dates = Array.isArray(t.travelDates) ? t.travelDates.length : "?";
    console.log(`■ ${t.name}`);
    console.log(`   id=${t.id}  status=${t.status}  isHosted=${t.isHosted === true}`);
    console.log(`   slug=${t.slug}  bookingSlug=${t.bookingSlug || "—"}  tourCode=${t.tourCode || "—"}`);
    console.log(`   previousSlugs=${prev.length ? prev.join(", ") : "—"}  travelDates=${dates}`);
  }

  // Needles per tour: id, slugs, exact name. Names shared by several of the
  // tours are reported once under "shared name" so they aren't misattributed.
  const nameCount = new Map<string, number>();
  for (const t of tours) nameCount.set(t.name, (nameCount.get(t.name) ?? 0) + 1);

  console.log("\nReferences:");
  for (const col of COLLECTIONS) {
    let snap;
    try {
      snap = await db.collection(col).get();
    } catch (e) {
      console.log(`  ${col}: could not read (${(e as Error).message})`);
      continue;
    }
    for (const doc of snap.docs) {
      const data = doc.data();
      for (const t of tours) {
        const needles: Array<[string, string]> = [["id", t.id]];
        if (t.slug) needles.push(["slug", t.slug]);
        if (t.bookingSlug) needles.push(["bookingSlug", t.bookingSlug]);
        if (t.name) needles.push([nameCount.get(t.name)! > 1 ? "shared name" : "name", t.name]);
        const hits = needles.flatMap(([kind, n]) =>
          findPaths(data, n).map((p) => `${kind} @ ${p}`),
        );
        // A slug that is a prefix of another (india-discovery-tour) would
        // match everything: only count exact-field slug hits then.
        const filtered = hits.filter((h) => {
          if (!h.startsWith("slug")) return true;
          const p = h.split(" @ ")[1];
          const v = p.split(/\.|\[/).reduce<any>(
            (o, k) => (o == null ? o : o[k.replace("]", "")]),
            data,
          );
          return v === t.slug || (typeof v === "string" && v.includes(`/${t.slug}`));
        });
        if (filtered.length) {
          const label =
            data.bookingId || data.reservationId || data.name || data.title || "";
          console.log(`  ${col}/${doc.id} ${label ? `(${label}) ` : ""}→ ${t.id}: ${filtered.join(", ")}`);
        }
      }
    }
  }
  console.log("\nDone. Nothing was written.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
