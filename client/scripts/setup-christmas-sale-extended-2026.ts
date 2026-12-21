/**
 * Christmas Sale 2026 — Extended (link-only): Argentina, Mexico, Maldives and China.
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/setup-christmas-sale-extended-2026.ts --dev|--prod [--write] [--status=draft|live]
 *
 * Bella, 2026-12-21: extend the Christmas Sale for these four destinations from
 * Mon 21 Dec 09:00 (when the Christmas Sale closed) to Thu 24 Dec 21:00 UK time.
 * Same terms as the Christmas Sale (50% off, £500 deposit per traveller, balance
 * Fri 22 Jan 2027, same departure dates). 3 fresh places per tour (Bella/user
 * 2026-12-21). A separate sale event, so its bookings report on their own.
 *
 * With --write it also points the ended Christmas Sale page at this one
 * (fallbackUrl), so the old link forwards here.
 */
import { loadCredentials, targetFromArgv } from "./lib/firebase-target";

const SLUG = "christmas-sale-extended-2026";
const NAME = "Christmas Sale Extended 2026";
const PARENT_SLUG = "christmas-sale-2026";
const START_AT = "2026-12-21T09:00:00.000Z";
const END_AT = "2026-12-24T21:00:00.000Z";
const PAYMENT_TERMS = { depositGBP: 500, balanceDueDate: "2027-01-22" };
const PERCENT = 50;
const SLOTS = 3;

const TOURS: { label: string; id: string; dates: string[] }[] = [
  { label: "Argentina", id: "8Qz6WIMkBlvky3CLcnKK", dates: ["2027-10-04"] },
  { label: "Mexico", id: "jhQYGleXjiW5TWg3N5dD", dates: ["2027-03-07"] },
  { label: "Maldives w Dev", id: "rGcT1WKEMdshATa1BW5b", dates: ["2027-03-10"] },
  { label: "China", id: "BNrtjUUJgAeTYVTc2ECC", dates: ["2027-04-18"] },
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

  const creds = loadCredentials(target);
  process.env.FIREBASE_PROJECT_ID = creds.projectId;
  process.env.FIREBASE_CLIENT_EMAIL = creds.clientEmail;
  process.env.FIREBASE_PRIVATE_KEY = creds.privateKey;
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = creds.projectId;
  console.log(`TARGET: ${target.toUpperCase()} (${creds.projectId})${write ? "  — WRITE" : "  — read only"}\n`);

  const { adminDb } = await import("@/lib/firebase-admin-db");
  const { getSale, getSaleIdBySlug, saveSale } = await import("@/lib/sale/sales");
  const { saleDepositFor, slotSalePrice } = await import("@/lib/sale/slots");

  const parentId = await getSaleIdBySlug(PARENT_SLUG);
  const parent: any = parentId ? await getSale(parentId) : null;
  if (!parent) throw new Error(`${PARENT_SLUG} not found`);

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
    console.log(`${t.label} → ${snap.get("name")} [${t.id}] · ${SLOTS} places`);
    for (const want of t.dates) {
      const match = dates.find((d) => d.key && near(d.key, want));
      if (!match?.key) {
        problems.push(`${t.label}: no departure near ${want}`);
        continue;
      }
      if (!match.available) problems.push(`${t.label}: ${match.key} is marked unavailable`);
      included.add(match.key);
      const sale = slotSalePrice(match.price, { discountGBP: 0, discountPct: PERCENT });
      const deposit = saleDepositFor(sale, PAYMENT_TERMS);
      console.log(`   ✓ ${match.key}: ${gbp(match.price)} → ${gbp(sale)}; ${gbp(deposit)} today, rest by ${PAYMENT_TERMS.balanceDueDate}`);
    }
    const excludedDates = [...new Set(dates.map((d) => d.key).filter((k): k is string => !!k && !included.has(k)))].sort();
    tours.push({ tourPackageId: t.id, order, slots: SLOTS, excludedDates });
  }

  console.log(`\n${tours.length} tours, ${tours.reduce((n, t) => n + t.slots, 0)} places in all. ${START_AT} → ${END_AT}`);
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
      holdMinutes: existing?.holdMinutes ?? parent.holdMinutes ?? 15,
      checkoutMode: "auto",
      hero: {
        title: existing?.hero.title || "Christmas Sale Extended",
        subtitle:
          existing?.hero.subtitle ||
          "50% off Argentina, Mexico, Maldives and China until Thu 24 Dec, 9pm UK time. Only a few places per tour. Pay a £500 deposit today and the rest by Fri 22 Jan 2027. The deposit is non-refundable but can be moved to another sale date.",
        ...((existing ?? parent).hero.bannerUrl ? { bannerUrl: (existing ?? parent).hero.bannerUrl } : {}),
        ...((existing ?? parent).hero.mobileBannerUrl ? { mobileBannerUrl: (existing ?? parent).hero.mobileBannerUrl } : {}),
      },
      seo: existing?.seo ?? parent.seo ?? {},
      redirectSlugs: existing?.redirectSlugs ?? [],
      fallbackUrl: existing?.fallbackUrl ?? "",
      discountModel: { type: "percent", percent: PERCENT },
      visibility: "private",
      paymentTerms: PAYMENT_TERMS,
      tours,
    },
    "script:setup-christmas-sale-extended-2026",
  );
  console.log(`\nSaved ${NAME} (${id}), status ${(await getSale(id))?.status}. Page: https://www.imheretravels.com/${SLUG}`);

  // The ended Christmas Sale page forwards to the extension.
  await adminDb().collection("saleEvents").doc(parentId!).update({ fallbackUrl: `/${SLUG}` });
  console.log(`${PARENT_SLUG} fallbackUrl → /${SLUG}`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
