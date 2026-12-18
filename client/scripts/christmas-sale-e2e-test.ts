/**
 * End-to-end check of a fixed-deposit, link-only sale (Christmas Sale 2026)
 * against DEV Firestore and Stripe TEST mode, without a browser:
 *   temp private 50% sale with £500 deposit / balance 2027-01-22 →
 *   claim a duo → draft payment doc → init sale payment (server-priced
 *   deposits) → test card → booking creation (the webhook's path) →
 *   select-plan route for both travellers (what the form's Confirm does) →
 *   checks → cleanup (refund, delete docs, delete the temp sale).
 *
 *   NODE_OPTIONS=--conditions=react-server npx tsx --env-file=.env.local scripts/christmas-sale-e2e-test.ts
 */
import Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";
import { NextRequest } from "next/server";
import { adminDb } from "@/lib/firebase-admin-db";
import { adminUpdateSlot, claimSlots, markPaying } from "@/lib/sale/holds";
import { initSaleReservationPayment } from "@/lib/sale/payment";
import { deleteSale, findSaleOffer, saveSale } from "@/lib/sale/sales";
import { SALE_COL, toMs } from "@/lib/sale/store";
import { createBookingsForReservationPayment } from "@/lib/create-bookings-from-payment";

let failures = 0;
const check = (ok: boolean, msg: string) => {
  console.log(`${ok ? "PASS" : "FAIL"} ${msg}`);
  if (!ok) failures++;
};
const near = (a: number, b: number) => Math.abs(a - b) < 0.005;

async function main() {
  if (process.env.FIREBASE_PROJECT_ID !== "imheretravels-dev") throw new Error("dev only");
  if (!process.env.STRIPE_SECRET_KEY?.startsWith("sk_test_")) throw new Error("Stripe test mode only");
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
  const db = adminDb();
  const terms = { depositGBP: 500, balanceDueDate: "2027-01-22" };

  // A dev tour with a departure from March 2027 (the sale's earliest month) at £1,000+.
  const tours = await db.collection("tourPackages").where("status", "==", "active").get();
  let pick: { id: string; name: string; dateKey: string; price: number } | null = null;
  for (const t of tours.docs) {
    if (t.get("mergedInto")) continue;
    const base = Number(t.get("pricing.original")) || 0;
    for (const d of (t.get("travelDates") ?? []) as { startDate: unknown; isAvailable?: boolean; customOriginal?: number }[]) {
      const ms = toMs(d.startDate);
      if (d.isAvailable === false || !ms || ms < Date.parse("2027-03-01")) continue;
      const price = typeof d.customOriginal === "number" && d.customOriginal > 0 ? d.customOriginal : base;
      if (price >= 1001) {
        pick = { id: t.id, name: t.get("name"), dateKey: new Date(ms).toISOString().slice(0, 10), price };
        break;
      }
    }
    if (pick) break;
  }
  if (!pick) throw new Error("No dev tour with a March 2027+ departure at £1,001+");
  const salePrice = Math.round(pick.price * 50) / 100;
  console.log(`tour ${pick.name} ${pick.dateKey} £${pick.price} → £${salePrice}`);

  const runId = Date.now();
  const email = `juancarlosjosegan+xmas-${runId}@gmail.com`;
  const guestEmail = `juancarlosjosegan+xmas-guest-${runId}@gmail.com`;
  const created: { saleId?: string; payDoc?: string; holdId?: string; intent?: string; bookings: string[]; slots: number[] } = {
    bookings: [],
    slots: [],
  };

  try {
    created.saleId = await saveSale(
      null,
      {
        slug: `xmas-e2e-${runId}`,
        name: "Christmas Sale E2E",
        status: "live",
        startAt: new Date(Date.now() - 60_000).toISOString(),
        endAt: new Date(Date.now() + 3_600_000).toISOString(),
        holdMinutes: 15,
        checkoutMode: "auto",
        hero: { title: "Christmas Sale E2E", subtitle: "" },
        seo: {},
        redirectSlugs: [],
        fallbackUrl: "",
        discountModel: { type: "percent", percent: 50 },
        visibility: "private",
        paymentTerms: terms,
        tours: [{ tourPackageId: pick.id, order: 0, slots: 3, excludedDates: [] }],
      },
      "script:christmas-sale-e2e",
    );

    // A private sale is never offered to regular-price customers.
    const offer = await findSaleOffer(pick.id, pick.dateKey);
    check(offer?.saleSlug !== `xmas-e2e-${runId}`, "private sale is not offered on the regular reservation form");

    // 1. Claim a duo; the hold carries the sale's terms.
    const hold = await claimSlots({ saleId: created.saleId, tourPackageId: pick.id, partySize: 2, email });
    created.holdId = hold.holdId;
    created.slots = hold.slots.map((s) => s.index);
    check(JSON.stringify(hold.paymentTerms) === JSON.stringify(terms), "hold snapshots the deposit terms");

    // 2. The form's draft payment doc, with a tampered amount.
    const payRef = db.collection("stripePayments").doc();
    created.payDoc = payRef.id;
    await payRef.set({
      id: payRef.id,
      customer: { email, firstName: "Xmas", lastName: "Lead", birthdate: "1990-01-01", nationality: "GB", whatsAppNumber: "" },
      booking: {
        type: "Duo Booking",
        groupSize: 2,
        guestDetails: [{ email: guestEmail, firstName: "Xmas", lastName: "Guest", birthdate: "1990-01-01", nationality: "GB", whatsAppNumber: "" }],
        id: "PENDING",
        documentId: "",
      },
      tour: { packageId: pick.id, packageName: pick.name, date: pick.dateKey },
      payment: { amount: 1, currency: "GBP", status: "reserve_pending", type: "reservationFee" },
      timestamps: { createdAt: FieldValue.serverTimestamp() },
    });

    // 3. Server-priced: £500 per traveller, not the tour's reservation fee.
    const init = await initSaleReservationPayment({ holdParam: `${hold.holdId}.${hold.token}`, paymentDocId: payRef.id, email });
    const intentId = init.clientSecret.split("_secret_")[0];
    created.intent = intentId;
    check(init.amountGBP === 1000, `charge is the deposits: £${init.amountGBP} = £500 × 2 (client sent £1)`);
    const pi = await stripe.paymentIntents.retrieve(intentId);
    check(pi.amount === 100000 && pi.metadata.saleName === "Christmas Sale E2E", `intent £${pi.amount / 100}, tagged "${pi.metadata.saleName}"`);
    check(pi.description?.startsWith("Deposit · Christmas Sale E2E") === true, `intent description "${pi.description}"`);

    // 4. Pay.
    await markPaying(hold.holdId, hold.token);
    const confirmed = await stripe.paymentIntents.confirm(intentId, { payment_method: "pm_card_visa", return_url: "https://example.com" });
    check(confirmed.status === "succeeded", `test card payment ${confirmed.status}`);

    // 5. Webhook path.
    await payRef.update({ "payment.status": "reserve_paid" });
    const result = await createBookingsForReservationPayment({ paymentDocId: payRef.id, creationLock: "webhook" });
    if (!result.alreadyExists) created.bookings = result.bookingDocumentIds;
    check(created.bookings.length === 2, `${created.bookings.length} bookings created`);

    // 6. The form's Confirm: P1 for every traveller through the real route.
    const p1Term = (await db.collection("paymentTerms").get()).docs.find((d) => d.get("monthsRequired") === 1 && d.get("isActive") !== false);
    if (!p1Term) throw new Error("No P1 payment term on dev");
    const { POST } = await import("@/app/api/stripe-payments/select-plan/route");
    for (const id of created.bookings) {
      const res = await POST(
        new NextRequest("http://localhost/api/stripe-payments/select-plan", {
          method: "POST",
          body: JSON.stringify({ bookingDocumentId: id, paymentDocId: payRef.id, paymentPlanId: p1Term.id }),
        }),
      );
      check(res.status === 200, `select-plan P1 for ${id}: HTTP ${res.status}`);
    }
    // A repeat (a half-failed confirm retried) is a no-op success.
    const again = await POST(
      new NextRequest("http://localhost/api/stripe-payments/select-plan", {
        method: "POST",
        body: JSON.stringify({ bookingDocumentId: created.bookings[0], paymentDocId: payRef.id, paymentPlanId: p1Term.id }),
      }),
    );
    check(again.status === 200, `repeat select-plan is a no-op: HTTP ${again.status}`);

    const bookings = await Promise.all(created.bookings.map((id) => db.collection("bookings").doc(id).get()));
    for (const [i, b] of bookings.entries()) {
      const who = i === 0 ? "lead" : "guest";
      check(b.get("saleName") === "Christmas Sale E2E" && b.get("saleEventId") === created.saleId, `${who}: tagged with the sale`);
      check(near(b.get("discountedTourCost"), salePrice), `${who}: cost £${b.get("discountedTourCost")}`);
      check(b.get("reservationFee") === 500 && b.get("paid") === 500, `${who}: reservation fee £${b.get("reservationFee")}, paid £${b.get("paid")}`);
      check(b.get("installmentDatesOverride") === "2027-01-22", `${who}: balance date override ${b.get("installmentDatesOverride")}`);
      check(b.get("paymentPlan") === "P1" && b.get("paymentCondition") === "Standard Booking, P1", `${who}: plan ${b.get("paymentPlan")} (${b.get("paymentCondition")})`);
      check(b.get("p1DueDate") === "Jan 22, 2027", `${who}: P1 due ${b.get("p1DueDate")}`);
      check(near(Number(b.get("p1Amount")), salePrice - 500), `${who}: P1 £${b.get("p1Amount")} (expected £${salePrice - 500})`);
      check(b.get("enablePaymentReminder") === true, `${who}: payment reminders on`);
      check(b.get("bookingStatus") === "Installment 0/1", `${who}: status ${b.get("bookingStatus")}`);
    }
  } finally {
    if (created.intent) {
      await stripe.refunds.create({ payment_intent: created.intent }).catch(() => {});
      await stripe.paymentIntents.cancel(created.intent).catch(() => {});
    }
    for (const id of created.bookings) await db.collection("bookings").doc(id).delete();
    if (created.payDoc) await db.collection("stripePayments").doc(created.payDoc).delete();
    if (created.saleId) {
      for (const idx of created.slots) await adminUpdateSlot(created.saleId, pick!.id, idx, { action: "reopen" }).catch(() => {});
      if (created.holdId) await db.collection(SALE_COL.holds).doc(created.holdId).delete();
      await deleteSale(created.saleId).catch((e) => console.error("could not delete temp sale", created.saleId, e));
    }
    console.log(`cleanup done (bookings ${created.bookings.join(", ") || "none"})`);
  }
  if (failures) {
    console.error(`${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("Christmas sale E2E checks passed");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
