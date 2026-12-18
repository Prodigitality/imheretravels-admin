/**
 * Christmas Sale 2026 (Instagram-only, link-only): creates or updates the sale.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/setup-christmas-sale-2026.ts --dev|--prod [--write] [--status=draft|live]
 *
 * Without --write it only reads: it prints how each tour and date on Bella's
 * list matches a tour package, with prices, the 50% sale price and the deposit.
 * With --write it saves the sale through saveSale (same validation and slot
 * inventory as the admin editor). New sales start as draft; an existing sale
 * keeps its status unless --status is given.
 *
 * Terms (agreed with Bella 2026-12-17/18): 50% off each date's price, link
 * only, £500 deposit per traveller, balance due Fri 22 Jan 2027 (P1), 3 slots
 * per tour (4 for India w/ Erin & Danielle), open Sat 19 Dec 2026 09:00 to
 * Mon 21 Dec 2026 09:00 UK time (GMT in December).
 */
import { loadCredentials, targetFromArgv } from "./lib/firebase-target";

const SLUG = "christmas-sale-2026";
const NAME = "Christmas Sale 2026";
const START_AT = "2026-12-19T09:00:00.000Z";
const END_AT = "2026-12-21T09:00:00.000Z";
const PAYMENT_TERMS = { depositGBP: 500, balanceDueDate: "2027-01-22" };
const PERCENT = 50;

/** Tour package id → slots and the departure dates in the sale (as Bella listed them). */
const TOURS: { label: string; id: string; slots: number; dates: string[] }[] = [
  { label: "Mexico", id: "jhQYGleXjiW5TWg3N5dD", slots: 3, dates: ["2027-03-07"] },
  { label: "Maldives w Dev", id: "rGcT1WKEMdshATa1BW5b", slots: 3, dates: ["2027-03-10"] },
  { label: "India w Dev", id: "jSrh8ZNzbaVq0VaHhEvv", slots: 3, dates: ["2027-03-19"] },
  { label: "China", id: "BNrtjUUJgAeTYVTc2ECC", slots: 3, dates: ["2027-04-18"] },
  // Includes "PH Sunrise w Miky" (Apr 19): it is a date of this tour, not its own tour, so it shares these slots.
  {
    label: "PH Sunrise",
    id: "rvFdmGMSRh9ERBUqa4N3",
    slots: 3,
    dates: ["2027-04-19", "2027-06-20", "2027-07-09", "2027-07-29", "2027-08-26", "2027-09-12"],
  },
  { label: "PH Sunrise w Cleo", id: "dStsXn8GsneQKYHsMmN5", slots: 3, dates: ["2027-05-06"] },
  { label: "Portugal", id: "wEhHOxTewl9wkakJdZPZ", slots: 3, dates: ["2027-05-29"] },
  { label: "PH Sunset", id: "mZsWqyIe3sR1PIfrXKut", slots: 3, dates: ["2027-06-04", "2027-10-25", "2027-11-22"] },
  { label: "Tanzania", id: "cM62r2g8hgnYSaDxRVpr", slots: 3, dates: ["2027-06-18"] },
  { label: "Sri Lanka w Olivia & Jace", id: "g9CD1WE9UvyNw958nqSy", slots: 3, dates: ["2027-07-14"] },
  { label: "Vietnam", id: "yLA6kStX6XrIIj0FViUw", slots: 3, dates: ["2027-07-21"] },
  { label: "Japan Summer", id: "agD7Q7PMvPZAFywNWcs8", slots: 3, dates: ["2027-07-23"] },
  { label: "Kazakhstan", id: "vNGXlX1Eg6EBgEoA8zpF", slots: 3, dates: ["2027-08-22"] },
  { label: "India w Erin & Danielle", id: "O90BpOZ1cWuupTAWfmPw", slots: 4, dates: ["2027-10-03"] },
  { label: "Argentina", id: "8Qz6WIMkBlvky3CLcnKK", slots: 3, dates: ["2027-10-04"] },
  { label: "Peru", id: "NnJ1J7dTUXlXtQxw3Mu2", slots: 3, dates: ["2027-10-19"] },
  { label: "Japan Winter", id: "ehPwLMq0SOsg6Rwx8IYH", slots: 3, dates: ["2027-12-17"] },
];

const DAY = 86_400_000;
const keyOf = (startDate: any): string | null => {
  const ms =
    startDate?.toMillis?.() ??
    (typeof startDate?._seconds === "number" ? startDate._seconds * 1000 : undefined) ??
    (typeof startDate?.seconds === "number" ? startDate.seconds * 1000 : undefined);
  return typeof ms === "number" ? new Date(ms).toISOString().slice(0, 10) : null;
};
const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= DAY;
const gbp = (n: number) => `£${n.toFixed(2).replace(/\.00$/, "")}`;

async function main() {
  const target = targetFromArgv();
  const write = process.argv.includes("--write");
  const statusArg = process.argv.find((a) => a.startsWith("--status="))?.split("=")[1];
  if (statusArg && !["draft", "live"].includes(statusArg)) throw new Error("--status must be draft or live");

  // saveSale uses lib/firebase-admin-db, which reads these.
  const creds = loadCredentials(target);
  process.env.FIREBASE_PROJECT_ID = creds.projectId;
  process.env.FIREBASE_CLIENT_EMAIL = creds.clientEmail;
  process.env.FIREBASE_PRIVATE_KEY = creds.privateKey;
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = creds.projectId;
  console.log(`TARGET: ${target.toUpperCase()} (${creds.projectId})${write ? "  — WRITE" : "  — read only"}\n`);

  const { adminDb } = await import("@/lib/firebase-admin-db");
  const { getSale, getSaleIdBySlug, saveSale } = await import("@/lib/sale/sales");
  const { saleDepositFor, slotSalePrice } = await import("@/lib/sale/slots");

  const problems: string[] = [];
  const tours = [];
  for (const [order, t] of TOURS.entries()) {
    const snap = await adminDb().collection("tourPackages").doc(t.id).get();
    if (!snap.exists) {
      problems.push(`${t.label}: tour ${t.id} not found`);
      continue;
    }
    const base = Number(snap.get("pricing.original")) || 0;
    const dates = ((snap.get("travelDates") ?? []) as any[]).map((d) => ({
      key: keyOf(d.startDate),
      available: d.isAvailable !== false,
      price: typeof d.customOriginal === "number" && d.customOriginal > 0 ? d.customOriginal : base,
    }));
    const included = new Set<string>();
    console.log(`${t.label} → ${snap.get("name")} [${t.id}] ${snap.get("status")}${snap.get("isHosted") ? " HOSTED" : ""} · ${t.slots} slots`);
    for (const want of t.dates) {
      const match = dates.find((d) => d.key && near(d.key, want));
      if (!match?.key) {
        problems.push(`${t.label}: no departure near ${want}`);
        console.log(`   ✗ ${want}: NOT FOUND`);
        continue;
      }
      if (!match.available) problems.push(`${t.label}: ${match.key} is marked unavailable`);
      included.add(match.key);
      const sale = slotSalePrice(match.price, { discountGBP: 0, discountPct: PERCENT });
      const deposit = saleDepositFor(sale, PAYMENT_TERMS);
      console.log(
        `   ✓ ${want} (date key ${match.key})${match.available ? "" : " UNAVAILABLE"}: ${gbp(match.price)} → ${gbp(sale)}; ${gbp(deposit)} today, ${gbp(Math.round((sale - deposit) * 100) / 100)} by ${PAYMENT_TERMS.balanceDueDate}`,
      );
    }
    const excludedDates = [...new Set(dates.map((d) => d.key).filter((k): k is string => !!k && !included.has(k)))].sort();
    tours.push({ tourPackageId: t.id, order, slots: t.slots, excludedDates });
  }

  console.log(`\n${tours.length} tours, ${TOURS.reduce((n, t) => n + t.slots, 0)} slots in all.`);
  if (problems.length) {
    console.log(`\nProblems:\n - ${problems.join("\n - ")}`);
    if (write) throw new Error("Not writing: fix the problems above first.");
  }
  if (!write) return;

  const existingId = await getSaleIdBySlug(SLUG);
  const existing = existingId ? await getSale(existingId) : null;
  const id = await saveSale(
    existingId,
    {
      slug: SLUG,
      name: NAME,
      status: (statusArg as "draft" | "live" | undefined) ?? existing?.status ?? "draft",
      startAt: START_AT,
      endAt: END_AT,
      holdMinutes: existing?.holdMinutes ?? 15,
      checkoutMode: "auto",
      hero: {
        title: existing?.hero.title || "Christmas Sale",
        subtitle:
          existing?.hero.subtitle ||
          "50% off selected 2027 departures, a few places per tour. Pay a £500 deposit today and the rest by Fri 22 Jan 2027. The deposit is non-refundable but can be moved to another sale date.",
        ...(existing?.hero.bannerUrl ? { bannerUrl: existing.hero.bannerUrl } : {}),
        ...(existing?.hero.mobileBannerUrl ? { mobileBannerUrl: existing.hero.mobileBannerUrl } : {}),
      },
      seo: existing?.seo ?? {},
      redirectSlugs: existing?.redirectSlugs ?? [],
      fallbackUrl: existing?.fallbackUrl ?? "",
      discountModel: { type: "percent", percent: PERCENT },
      visibility: "private",
      paymentTerms: PAYMENT_TERMS,
      tours,
    },
    "script:setup-christmas-sale-2026",
  );
  console.log(`\nSaved ${NAME} (${id}), status ${(await getSale(id))?.status}. Page: https://www.imheretravels.com/${SLUG}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
