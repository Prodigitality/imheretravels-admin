import "server-only";

// Sale monitor feed: what happened in sales over the last LOOKBACK_MS, as
// ready-to-send Telegram messages with stable keys. The iht-monitor Cloudflare
// Worker (www/monitor) polls GET /api/monitor/sale-feed every minute and sends
// each key once. Read-only: this never writes to Firestore.
//
// Items: a slot hold, a reservation (paid, bookings created), a hold that ended
// unpaid, a tour selling out, a sale opening/closing, and problems:
//  - paid but no bookings a few minutes later (webhook/booking creation failed),
//  - Stripe says paid but the hold was never converted (webhook never arrived),
//  - paid after the slots were taken (auto-refunded; worth a personal message),
//  - bookings missing their plan, reminders or Reservation Confirmed email.

import Stripe from "stripe";
import { Timestamp, type DocumentData, type QueryDocumentSnapshot } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin-db";
import { SALE_COL, storedSlotsWithMs, toMs, type StoredSlot } from "./store";
import { parsePaymentTerms, saleDepositFor } from "./slots";
import {
  closeText,
  endedText,
  holdText,
  issueText,
  openText,
  reservedText,
  slotCounts,
  soldOutText,
  esc,
  type HoldInfo,
  type HoldStage,
  type SlotCounts,
} from "./monitor-format";

/** Items stay in the feed this long; the worker remembers keys a bit longer. */
export const LOOKBACK_MS = 2 * 60 * 60_000;
/** Paid → bookings normally exist within seconds. */
const BOOKINGS_DUE_MS = 3 * 60_000;
/** Plan, reminders and the confirmation email follow within a minute or two. */
const FOLLOWUPS_DUE_MS = 10 * 60_000;
/** A hold that ended while paying: give a late webhook this long first. */
const LATE_WEBHOOK_MS = 2 * 60_000;
const MAX_STRIPE_LOOKUPS = 10;

export interface FeedItem {
  key: string;
  text: string;
  /** Problem items about a Stripe payment: the worker looks it up with its
   * read-only Stripe key and appends amount, status, card, decline/refund. */
  stripeIntentId?: string;
}

export interface SaleFeed {
  now: string;
  items: FeedItem[];
  /** URLs the worker should check while a sale is open (down/recover alerts). */
  probes: { id: string; url: string }[];
}

type Hold = DocumentData & { id: string };

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

export async function buildSaleMonitorFeed(nowMs: number): Promise<SaleFeed> {
  const db = adminDb();
  const holds = db.collection(SALE_COL.holds);
  const since = Timestamp.fromMillis(nowMs - LOOKBACK_MS);
  const now = Timestamp.fromMillis(nowMs);

  const [created, converted, conflicts, expiring, released, liveSales] = await Promise.all([
    holds.where("createdAt", ">=", since).get(),
    holds.where("convertedAt", ">=", since).get(),
    holds.where("conflictAt", ">=", since).get(),
    holds.where("expiresAt", ">=", since).where("expiresAt", "<=", now).get(),
    holds.where("releasedAt", ">=", since).get(),
    db.collection(SALE_COL.events).where("status", "==", "live").get(),
  ]);
  const asHold = (d: QueryDocumentSnapshot): Hold => ({ ...d.data(), id: d.id });

  const invCache = new Map<string, Promise<StoredSlot[] | null>>();
  const inventory = (saleId: string, tourId: string) => {
    const k = `${saleId}/${tourId}`;
    if (!invCache.has(k)) {
      invCache.set(
        k,
        db
          .collection(SALE_COL.events)
          .doc(saleId)
          .collection(SALE_COL.inventory)
          .doc(tourId)
          .get()
          .then((s) => (s.exists ? ((s.get("slots") as StoredSlot[]) ?? []) : null))
          .catch(() => null),
      );
    }
    return invCache.get(k)!;
  };
  const countsFor = async (h: Hold): Promise<SlotCounts | null> => {
    const slots = await inventory(h.saleId, h.tourPackageId);
    return slots ? slotCounts(storedSlotsWithMs(slots), nowMs) : null;
  };
  const info = (h: Hold): HoldInfo => ({
    id: h.id,
    saleName: h.saleName || h.saleSlug || "Sale",
    tourName: h.displayName || h.tourName || h.tourPackageId,
    partySize: num(h.partySize) || (h.slotIndexes?.length ?? 1),
    email: h.email || "(no email)",
    expiresAtMs: toMs(h.expiresAt) ?? nowMs,
  });

  const items: FeedItem[] = [];

  // ── New holds ──────────────────────────────────────────────────────────
  for (const d of created.docs) {
    const h = asHold(d);
    items.push({ key: `hold:${h.id}`, text: holdText(info(h), await countsFor(h)) });
  }

  // ── Reservations (and their follow-up checks) ─────────────────────────
  const soldOutSeen = new Set<string>();
  for (const d of converted.docs) {
    const h = asHold(d);
    if (h.status !== "converted") continue;
    const convertedMs = toMs(h.convertedAt) ?? nowMs;
    const paySnap = h.paymentDocId ? await db.collection("stripePayments").doc(h.paymentDocId).get() : null;
    const pay = paySnap?.data() ?? {};
    const docIds: string[] =
      (Array.isArray(pay.bookingDocumentIds) && pay.bookingDocumentIds.length
        ? pay.bookingDocumentIds
        : Array.isArray(h.bookingIds)
          ? h.bookingIds
          : pay.booking?.documentId
            ? [pay.booking.documentId]
            : []) ?? [];

    if (!docIds.length) {
      if (nowMs - convertedMs >= BOOKINGS_DUE_MS) {
        items.push({
          key: `issue:nobooking:${h.id}`,
          stripeIntentId: h.stripeIntentId || undefined,
          text: issueText("Paid, but no booking was created", [
            `${esc(info(h).tourName)} · ${esc(h.email)} · ${esc(h.saleName)}`,
            `Paid at ${esc(new Date(convertedMs).toISOString().slice(11, 16))} UTC, ${Math.round((nowMs - convertedMs) / 60000)} min ago.`,
            `Payment doc: ${esc(h.paymentDocId ?? "—")}`,
            h.stripeIntentId ? `<a href="https://dashboard.stripe.com/payments/${esc(h.stripeIntentId)}">Open in Stripe</a>` : "",
          ].filter(Boolean)),
        });
      }
      continue; // the reservation message waits until the bookings exist
    }

    const customer = pay.customer ?? {};
    const guests: { firstName?: string; lastName?: string }[] = Array.isArray(pay.booking?.guestDetails)
      ? pay.booking.guestDetails
      : [];
    const names = [customer, ...guests]
      .map((p) => [p?.firstName, p?.lastName].filter(Boolean).join(" ").trim())
      .filter(Boolean);
    const saleSlots: { salePrice?: number; deposit?: number }[] = pay.sale?.slots ?? h.slots ?? [];
    const terms = parsePaymentTerms(pay.sale?.paymentTerms ?? h.paymentTerms);
    const balance = terms
      ? round2(saleSlots.reduce((sum, s) => sum + Math.max(0, num(s.salePrice) - (typeof s.deposit === "number" ? s.deposit : saleDepositFor(num(s.salePrice), terms))), 0))
      : 0;
    const counts = await countsFor(h);

    items.push({
      key: `reserved:${h.id}`,
      text: reservedText(
        {
          saleName: info(h).saleName,
          tourName: pay.tour?.packageName || info(h).tourName,
          tourDate: pay.tour?.date ?? null,
          names: names.length ? names : [h.email],
          email: customer.email || h.email || "",
          whatsApp: customer.whatsAppNumber || null,
          paidToday: num(pay.payment?.amount),
          balance,
          balanceDueDate: terms?.balanceDueDate ?? null,
          bookingIds: Array.isArray(pay.bookingIds) ? pay.bookingIds : pay.booking?.id ? [pay.booking.id] : [],
          bookingDocIds: docIds,
        },
        counts,
      ),
    });

    const soldKey = `${h.saleId}:${h.tourPackageId}`;
    if (counts && counts.total > 0 && counts.sold === counts.total && !soldOutSeen.has(soldKey)) {
      soldOutSeen.add(soldKey);
      items.push({ key: `soldout:${soldKey}`, text: soldOutText(info(h).saleName, info(h).tourName, counts.total) });
    }

    if (nowMs - convertedMs >= FOLLOWUPS_DUE_MS) {
      const snaps = await db.getAll(...docIds.map((id) => db.collection("bookings").doc(id)));
      const problems: string[] = [];
      for (const s of snaps) {
        if (!s.exists) {
          problems.push(`${esc(s.id)}: booking doc missing`);
          continue;
        }
        const b = s.data() ?? {};
        const label = esc(b.bookingId || s.id);
        const owes = num(b.remainingBalance) > 0 || !!b.installmentDatesOverride;
        if (b.salePaymentTerms && owes && !b.paymentPlan) problems.push(`${label}: no payment plan set`);
        if (b.paymentPlan && b.enablePaymentReminder !== true) problems.push(`${label}: payment reminders off`);
        if (b.bookingStatusEmailSent !== true) problems.push(`${label}: Reservation Confirmed email not sent`);
      }
      if (problems.length) {
        items.push({
          key: `issue:followup:${h.id}:${problems.length}`,
          text: issueText("Reservation needs a look", [
            `${esc(info(h).tourName)} · ${esc(customer.email || h.email)}`,
            ...problems,
            `<a href="https://admin.imheretravels.com/bookings?tab=bookings&bookingId=${encodeURIComponent(docIds[0])}">Open in admin</a>`,
          ]),
        });
      }
    }
  }

  // ── Paid after the slots were taken (auto-refunded) ───────────────────
  for (const d of conflicts.docs) {
    const h = asHold(d);
    items.push({
      key: `issue:conflict:${h.id}`,
      stripeIntentId: h.stripeIntentId || undefined,
      text: issueText("Paid after the slots were taken: refunded automatically", [
        `${esc(info(h).tourName)} · ${travellerWord(info(h).partySize)} · ${esc(h.email)}`,
        `Their hold ran out and someone else got the slots before the payment landed. Check the refund in Stripe and message them.`,
        h.stripeIntentId ? `<a href="https://dashboard.stripe.com/payments/${esc(h.stripeIntentId)}">Open in Stripe</a>` : "",
      ].filter(Boolean)),
    });
  }

  // ── Holds that ended unpaid ───────────────────────────────────────────
  const ended = new Map<string, Hold>();
  for (const d of [...expiring.docs, ...released.docs]) ended.set(d.id, asHold(d));
  let stripeLookups = 0;
  const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
  for (const h of ended.values()) {
    if (h.status === "converted" || h.status === "conflict") continue;
    if (h.status === "released" && h.releasedReason === "new_claim_by_holder") continue; // same person, new hold
    const isOver = h.status === "released" || h.status === "expired" || (toMs(h.expiresAt) ?? 0) <= nowMs;
    if (!isOver) continue;

    const stage: HoldStage = h.payingAt ? "pressed_pay" : h.paymentDocId ? "payment_step" : "form";
    let stripeStatus: string | null = null;
    if (stage === "pressed_pay" && h.stripeIntentId && stripe) {
      const endedMs = toMs(h.releasedAt) ?? toMs(h.expiredAt) ?? toMs(h.expiresAt) ?? nowMs;
      if (nowMs - endedMs < LATE_WEBHOOK_MS) continue; // a late webhook may still convert it
      if (stripeLookups++ < MAX_STRIPE_LOOKUPS) {
        try {
          stripeStatus = (await stripe.paymentIntents.retrieve(h.stripeIntentId)).status;
        } catch (e) {
          stripeStatus = `lookup failed: ${(e as Error).message}`.slice(0, 80);
        }
      }
      if (stripeStatus === "succeeded") {
        items.push({
          key: `issue:paid-not-booked:${h.id}`,
          stripeIntentId: h.stripeIntentId,
          text: issueText("Stripe took the payment, but no booking was made", [
            `${esc(info(h).tourName)} · ${travellerWord(info(h).partySize)} · ${esc(h.email)} · ${esc(h.saleName)}`,
            `The payment webhook didn't complete. The slots are not marked sold.`,
            `Payment doc: ${esc(h.paymentDocId ?? "—")}`,
            `<a href="https://dashboard.stripe.com/payments/${esc(h.stripeIntentId)}">Open in Stripe</a>`,
          ]),
        });
        continue;
      }
    }
    items.push({
      key: `ended:${h.id}`,
      // Pressed Pay but didn't pay: Stripe says why (declined, 3-D Secure…).
      stripeIntentId: stage === "pressed_pay" && h.stripeIntentId ? h.stripeIntentId : undefined,
      text: endedText({ ...info(h), stage, stripeStatus, releasedReason: h.releasedReason ?? null }, await countsFor(h)),
    });
  }

  // ── Sales opening and closing; probes while open ──────────────────────
  const probes: SaleFeed["probes"] = [];
  for (const s of liveSales.docs) {
    const sale = s.data();
    const startMs = toMs(sale.startAt);
    const endMs = toMs(sale.endAt);
    const name = sale.name || sale.slug || "Sale";
    const tours = Array.isArray(sale.tours) ? sale.tours.length : 0;
    if (startMs && startMs <= nowMs && nowMs - startMs < LOOKBACK_MS && (!endMs || nowMs < endMs)) {
      items.push({ key: `open:${s.id}`, text: openText(name, tours, endMs) });
    }
    if ((!startMs || startMs - 60 * 60_000 <= nowMs) && (!endMs || nowMs <= endMs) && sale.slug) {
      probes.push({ id: `www-sale-page:${sale.slug}`, url: `https://www.imheretravels.com/${sale.slug}` });
    }
    if (endMs && endMs <= nowMs && nowMs - endMs < LOOKBACK_MS) {
      items.push({ key: `close:${s.id}`, text: closeText(await closeSummary(s.id, name, sale, nowMs)) });
    }
  }
  if (probes.length) {
    probes.push(
      { id: "admin-booking-form", url: "https://admin.imheretravels.com/reservation-booking-form" },
      { id: "admin-booking-catalog", url: "https://admin.imheretravels.com/api/public/catalog" },
    );
  }

  return { now: new Date(nowMs).toISOString(), items, probes };
}

const travellerWord = (n: number) => `${n} traveller${n === 1 ? "" : "s"}`;

async function closeSummary(saleId: string, name: string, sale: DocumentData, nowMs: number) {
  const db = adminDb();
  const [inv, saleHolds] = await Promise.all([
    db.collection(SALE_COL.events).doc(saleId).collection(SALE_COL.inventory).get(),
    db.collection(SALE_COL.holds).where("saleId", "==", saleId).get(),
  ]);
  const terms = parsePaymentTerms(sale.paymentTerms);
  const tourNames = new Map<string, string>(
    (Array.isArray(sale.tours) ? sale.tours : []).map((t: DocumentData) => [
      t.tourPackageId,
      t.displayName || t.tourName || t.tourPackageId,
    ]),
  );
  let deposits = 0;
  let balances = 0;
  let travellersSold = 0;
  const byTour = inv.docs.map((d) => {
    const slots = storedSlotsWithMs((d.get("slots") as StoredSlot[]) ?? []);
    const sold = slots.filter((s) => s.status === "sold");
    for (const s of sold) {
      const price = num(s.salePrice);
      const dep = terms ? saleDepositFor(price, terms) : price;
      deposits += dep;
      balances += Math.max(0, price - dep);
    }
    travellersSold += sold.length;
    return { name: tourNames.get(d.id) ?? d.id, sold: sold.length, total: slotCounts(slots, nowMs).total };
  });
  // A holder who re-claims gets a new hold; the replaced one isn't an unpaid hold.
  const statuses = saleHolds.docs
    .filter((d) => d.get("releasedReason") !== "new_claim_by_holder")
    .map((d) => d.get("status") as string);
  return {
    saleName: name,
    reservations: statuses.filter((s) => s === "converted").length,
    travellersSold,
    depositsGBP: round2(deposits),
    balancesGBP: round2(balances),
    balanceDueDate: terms?.balanceDueDate ?? null,
    unpaidHolds: statuses.filter((s) => s !== "converted" && s !== "conflict").length,
    byTour,
  };
}
