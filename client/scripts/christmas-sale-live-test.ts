/**
 * Real click-through test of a fixed-deposit private sale (Christmas Sale 2026
 * mechanics) with a real card, at a tiny price. Creates, and later removes:
 *
 *  - a DRAFT tour (no public page, not in the tour list or picker), copied from
 *    Philippine Sunrise for its content: £2 per person, one date 20 Mar 2027,
 *    tour code TST;
 *  - a PRIVATE, live sale "christmas-sale-test": 50% off (£1), deposit £0.50
 *    per traveller, balance £0.50 due Fri 22 Jan 2027, 3 slots, open from now
 *    until 19 Dec 08:00 UK (an hour before the real sale opens).
 *
 * Both amounts are above Stripe's £0.30 minimum, so the balance can be paid too.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/christmas-sale-live-test.ts --dev|--prod [--write]
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/christmas-sale-live-test.ts --dev|--prod --cleanup [--write]
 *
 * Without --write it only prints what it would do. --cleanup lists (and with
 * --write deletes) everything the test made: bookings, scheduled emails,
 * notifications, stripePayments, holds, the sale with its inventory, the tour.
 * It does not refund the card payment (do that in Stripe if wanted) and does not
 * remove the Google Calendar invite.
 */
import { loadCredentials, targetFromArgv } from "./lib/firebase-target";

const TOUR_ID = "test-christmas-sale-2026";
const SOURCE_TOUR_ID = "rvFdmGMSRh9ERBUqa4N3"; // Philippine Sunrise
const SALE_SLUG = "christmas-sale-test";
const SALE_NAME = "Christmas Sale 2026 (TEST)";
const END_AT = "2026-12-19T08:00:00.000Z";
const PAYMENT_TERMS = { depositGBP: 0.5, balanceDueDate: "2027-01-22" };
const PRICE = 2;
const TOUR_START = "2027-03-20T00:00:00.000Z";
const TOUR_END = "2027-03-30T00:00:00.000Z";

async function main() {
  const target = targetFromArgv();
  const write = process.argv.includes("--write");
  const cleanup = process.argv.includes("--cleanup");

  const creds = loadCredentials(target);
  process.env.FIREBASE_PROJECT_ID = creds.projectId;
  process.env.FIREBASE_CLIENT_EMAIL = creds.clientEmail;
  process.env.FIREBASE_PRIVATE_KEY = creds.privateKey;
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = creds.projectId;
  console.log(`TARGET: ${target.toUpperCase()} (${creds.projectId})${write ? "  — WRITE" : "  — read only"}\n`);

  const { adminDb } = await import("@/lib/firebase-admin-db");
  const { Timestamp } = await import("firebase-admin/firestore");
  const { getSale, getSaleIdBySlug, saveSale } = await import("@/lib/sale/sales");
  const db = adminDb();
  const tourRef = db.collection("tourPackages").doc(TOUR_ID);
  const saleId = await getSaleIdBySlug(SALE_SLUG);

  if (cleanup) {
    const refs: FirebaseFirestore.DocumentReference[] = [];
    const add = (label: string, docs: FirebaseFirestore.QueryDocumentSnapshot[]) => {
      for (const d of docs) {
        if (refs.some((r) => r.path === d.ref.path)) continue;
        refs.push(d.ref);
        console.log(`  ${label}: ${d.ref.path}`);
      }
    };
    const bookings = [
      ...(await db.collection("bookings").where("tourId", "==", TOUR_ID).get()).docs,
      ...(saleId ? (await db.collection("bookings").where("saleEventId", "==", saleId).get()).docs : []),
    ];
    add("booking", bookings);
    const docIds = [...new Set(bookings.map((b) => b.id))];
    const bookingIds = [...new Set(bookings.map((b) => String(b.get("bookingId") ?? "")).filter(Boolean))];
    for (const ids of [docIds, bookingIds]) {
      for (let i = 0; i < ids.length; i += 10) {
        const chunk = ids.slice(i, i + 10);
        add("scheduled email", (await db.collection("scheduledEmails").where("bookingId", "in", chunk).get()).docs);
        add("notification", (await db.collection("notifications").where("data.bookingId", "in", chunk).get()).docs);
      }
    }
    if (saleId) {
      add("stripe payment", (await db.collection("stripePayments").where("sale.saleId", "==", saleId).get()).docs);
      add("hold", (await db.collection("saleHolds").where("saleId", "==", saleId).get()).docs);
      add("inventory", (await db.collection("saleEvents").doc(saleId).collection("inventory").get()).docs);
    }
    if (saleId) {
      refs.push(db.collection("saleEvents").doc(saleId));
      console.log(`  sale: saleEvents/${saleId}`);
    }
    if ((await tourRef.get()).exists) {
      refs.push(tourRef);
      console.log(`  tour: ${tourRef.path}`);
    }
    console.log(`\n${refs.length} documents.`);
    if (!write) return;
    for (const r of refs) await r.delete();
    console.log("Deleted.");
    return;
  }

  // ---- create ----
  const source = await db.collection("tourPackages").doc(SOURCE_TOUR_ID).get();
  if (!source.exists) throw new Error("Source tour not found");
  const src = source.data()!;
  const now = new Date();
  const tour = {
    ...src,
    id: TOUR_ID,
    tourCode: "TST",
    name: "TEST · Christmas Sale click-through",
    slug: "test-christmas-sale-2026",
    status: "draft",
    url: "",
    brochureLink: "",
    stripePaymentLink: "",
    previousSlugs: [],
    scheduledPublishAt: null,
    tourRadarTourId: "",
    tourRadarWidgetUrl: "",
    tourRadarWidgetId: "",
    seo: { title: "TEST tour (do not book)", description: "Internal test tour." },
    pricing: { ...src.pricing, original: PRICE, discounted: src.pricing?.discounted ? PRICE : src.pricing?.discounted ?? null, deposit: 1 },
    pricingHistory: [],
    currentVersion: 1,
    travelDates: [
      {
        startDate: Timestamp.fromDate(new Date(TOUR_START)),
        endDate: Timestamp.fromDate(new Date(TOUR_END)),
        tourDays: 11,
        isAvailable: true,
        hasCustomPricing: false,
        hasCustomOriginal: false,
        hasCustomDiscounted: false,
        hasCustomDeposit: false,
      },
    ],
    metadata: {
      createdBy: "script:christmas-sale-live-test",
      createdAt: Timestamp.fromDate(now),
      updatedBy: "script:christmas-sale-live-test",
      updatedAt: Timestamp.fromDate(now),
      bookingsCount: 0,
    },
  };
  for (const k of ["mergedInto", "mergedTours", "statusBefore"]) delete (tour as Record<string, unknown>)[k];

  const startAt = new Date(now.getTime() - 60_000).toISOString();
  console.log(`Tour ${TOUR_ID}: "${tour.name}", ${tour.status}, code ${tour.tourCode}, £${PRICE}/person, ${TOUR_START.slice(0, 10)}`);
  console.log(`Sale ${SALE_SLUG}: "${SALE_NAME}", private, live ${startAt} → ${END_AT}`);
  console.log(`  50% → £${PRICE / 2}; deposit £${PAYMENT_TERMS.depositGBP} each, balance £${PRICE / 2 - PAYMENT_TERMS.depositGBP} by ${PAYMENT_TERMS.balanceDueDate}; 3 slots`);
  console.log(`  ${saleId ? `updates existing sale ${saleId}` : "new sale"}; tour ${(await tourRef.get()).exists ? "exists (overwritten)" : "new"}`);
  if (!write) return;

  await tourRef.set(tour);
  const id = await saveSale(
    saleId,
    {
      slug: SALE_SLUG,
      name: SALE_NAME,
      status: "live",
      startAt,
      endAt: END_AT,
      holdMinutes: 15,
      checkoutMode: "auto",
      hero: {
        title: "Christmas Sale (TEST)",
        subtitle: `Internal test. Pay a £${PAYMENT_TERMS.depositGBP.toFixed(2)} deposit today and the rest by Fri 22 Jan 2027.`,
      },
      seo: {},
      redirectSlugs: [],
      fallbackUrl: "",
      discountModel: { type: "percent", percent: 50 },
      visibility: "private",
      paymentTerms: PAYMENT_TERMS,
      tours: [{ tourPackageId: TOUR_ID, order: 0, slots: 3, excludedDates: [] }],
    },
    "script:christmas-sale-live-test",
  );
  console.log(`\nSaved sale ${id} (${(await getSale(id))?.status}). Page: https://www.imheretravels.com/${SALE_SLUG}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
