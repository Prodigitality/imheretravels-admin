// Pure part of the sale report: raw sale, inventory, hold, payment and booking
// data in, SaleReport out. lib/sale/sale-report.ts reads Firestore and calls it.

import type {
  SalePhase,
  SaleReport,
  SaleReportHold,
  SaleReportReservation,
  SaleReportTour,
} from "@/types/sale-report";
import { effectiveStatus, parsePaymentTerms, type SlotLike } from "./slots";

type Raw = Record<string, any>;

export interface SaleReportInput {
  nowMs: number;
  sale: { id: string; data: Raw; startMs: number | null; endMs: number | null };
  /** One per tour: inventory slots with heldUntil already in ms. */
  inventory: { tourPackageId: string; slots: (SlotLike & { salePrice?: number })[] }[];
  holds: { id: string; data: Raw; createdMs: number | null; expiresMs: number | null; convertedMs: number | null }[];
  payments: Map<string, Raw>;
  bookings: Map<string, Raw>;
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const round2 = (n: number) => Math.round(n * 100) / 100;
const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());

export function salePhase(status: unknown, startMs: number | null, endMs: number | null, nowMs: number): SalePhase {
  if (status !== "live") return "draft";
  if (endMs != null && nowMs >= endMs) return "closed";
  if (startMs != null && nowMs < startMs) return "scheduled";
  return "live";
}

function sourceOf(utm: Raw | null | undefined): string | null {
  if (!utm || typeof utm !== "object") return null;
  const parts = [utm.utm_source, utm.utm_campaign].filter((x) => typeof x === "string" && x);
  return parts.length ? parts.join(" / ") : null;
}

function personName(p: Raw | null | undefined): string {
  return [p?.firstName, p?.lastName].filter((x) => typeof x === "string" && x.trim()).join(" ").trim();
}

export function buildSaleReport(input: SaleReportInput): SaleReport {
  const { nowMs, sale } = input;
  const d = sale.data;
  const terms = parsePaymentTerms(d.paymentTerms);
  const tourNames = new Map<string, string>(
    (Array.isArray(d.tours) ? d.tours : []).map((t: Raw) => [
      String(t.tourPackageId),
      String(t.displayName || t.tourName || t.tourPackageId),
    ]),
  );
  const tourOrder = [...tourNames.keys()];
  const nameOf = (id: string, fallback?: string) => tourNames.get(id) ?? fallback ?? id;

  // ── Tours: live slot counts from the inventory ──
  const tours: SaleReportTour[] = input.inventory.map(({ tourPackageId, slots }) => {
    const t: SaleReportTour = {
      tourPackageId,
      name: nameOf(tourPackageId),
      total: slots.length,
      sold: 0,
      held: 0,
      free: 0,
      depositsGBP: 0,
      saleValueGBP: 0,
    };
    for (const s of slots) {
      const st = effectiveStatus(s, nowMs);
      if (st === "sold") t.sold++;
      else if (st === "held" || st === "paying") t.held++;
      else t.free++;
    }
    return t;
  });
  tours.sort((a, b) => {
    const ia = tourOrder.indexOf(a.tourPackageId);
    const ib = tourOrder.indexOf(b.tourPackageId);
    return (ia < 0 ? 1e9 : ia) - (ib < 0 ? 1e9 : ib);
  });

  // ── Reservations and holds ──
  const reservations: SaleReportReservation[] = [];
  const holds: SaleReportHold[] = [];
  let originalValue = 0;

  for (const h of input.holds) {
    const hd = h.data;
    const tourName = nameOf(String(hd.tourPackageId ?? ""), hd.displayName || hd.tourName);
    const travellers = num(hd.partySize) || (Array.isArray(hd.slotIndexes) ? hd.slotIndexes.length : 1);
    const source = sourceOf(hd.utm);

    if (hd.status === "converted") {
      const pay = (hd.paymentDocId && input.payments.get(hd.paymentDocId)) || {};
      const customer = pay.customer ?? {};
      const guests: Raw[] = Array.isArray(pay.booking?.guestDetails) ? pay.booking.guestDetails : [];
      const names = [customer, ...guests].map(personName).filter(Boolean);
      const slots: Raw[] = Array.isArray(pay.sale?.slots) ? pay.sale.slots : Array.isArray(hd.slots) ? hd.slots : [];
      const holdTerms = parsePaymentTerms(pay.sale?.paymentTerms ?? hd.paymentTerms) ?? terms;
      let value = 0;
      for (const s of slots) {
        value += num(s.salePrice);
        originalValue += num(s.originalPrice);
      }
      const paidToday = round2(num(pay.payment?.amount));
      // Owed = sale price − what checkout took (the fixed deposit, or the tour's reservation fee).
      const balance = Math.max(0, round2(value - paidToday));
      const tour = tours.find((x) => x.tourPackageId === hd.tourPackageId);
      if (tour) {
        tour.depositsGBP = round2(tour.depositsGBP + paidToday);
        tour.saleValueGBP = round2(tour.saleValueGBP + value);
      }
      const docIds: string[] =
        Array.isArray(pay.bookingDocumentIds) && pay.bookingDocumentIds.length
          ? pay.bookingDocumentIds
          : Array.isArray(hd.bookingIds)
            ? hd.bookingIds
            : pay.booking?.documentId
              ? [pay.booking.documentId]
              : [];
      reservations.push({
        holdId: h.id,
        paidAt: iso(h.convertedMs),
        names: names.length ? names : [String(hd.email ?? "")],
        email: String(customer.email || hd.email || ""),
        whatsApp: customer.whatsAppNumber ? String(customer.whatsAppNumber) : null,
        tourName: String(pay.tour?.packageName || tourName),
        tourDate: pay.tour?.date ? String(pay.tour.date) : null,
        travellers: slots.length || travellers,
        paidTodayGBP: paidToday,
        balanceGBP: balance,
        // Without fixed terms the balance follows the booking's own plan.
        balanceDueDate: balance > 0 ? (holdTerms?.balanceDueDate ?? null) : null,
        saleValueGBP: round2(value),
        bookings: docIds.map((id) => {
          const b = input.bookings.get(id) ?? {};
          return {
            docId: id,
            bookingId: String(b.bookingId ?? id),
            status: b.bookingStatus ? String(b.bookingStatus) : null,
            plan: b.paymentPlan ? String(b.paymentPlan) : null,
            remindersOn: b.enablePaymentReminder === true,
            confirmationSent: b.bookingStatusEmailSent === true,
          };
        }),
        source,
      });
      continue;
    }

    // A holder who re-claims gets a new hold; the replaced one isn't a lost sale.
    if (hd.status === "released" && hd.releasedReason === "new_claim_by_holder") continue;

    const stage = hd.payingAt ? "pressed_pay" : hd.paymentDocId ? "payment_step" : "form";
    const base = {
      holdId: h.id,
      createdAt: iso(h.createdMs),
      email: String(hd.email ?? ""),
      tourName,
      travellers,
      stage,
      expiresAt: iso(h.expiresMs),
      source,
    } as const;
    if (hd.status === "conflict") {
      holds.push({ ...base, state: "refunded", endedHow: null });
    } else if (hd.status === "active" && (h.expiresMs ?? 0) > nowMs) {
      holds.push({ ...base, state: "on_hold", endedHow: null });
    } else {
      holds.push({
        ...base,
        state: "unpaid",
        endedHow:
          hd.releasedReason === "customer_release"
            ? "let_go"
            : hd.releasedReason === "admin_release"
              ? "admin_release"
              : "ran_out",
      });
    }
  }

  reservations.sort((a, b) => String(b.paidAt).localeCompare(String(a.paidAt)));
  holds.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  const sum = (xs: number[]) => round2(xs.reduce((a, b) => a + b, 0));
  const pct = d.discountModel?.type === "percent" ? num(d.discountModel.percent) || null : null;

  return {
    generatedAt: new Date(nowMs).toISOString(),
    sale: {
      id: sale.id,
      name: String(d.name || d.slug || "Sale"),
      slug: String(d.slug ?? ""),
      phase: salePhase(d.status, sale.startMs, sale.endMs, nowMs),
      startAt: iso(sale.startMs),
      endAt: iso(sale.endMs),
      percentOff: pct,
      depositGBP: terms?.depositGBP ?? null,
      balanceDueDate: terms?.balanceDueDate ?? null,
    },
    totals: {
      reservations: reservations.length,
      travellers: reservations.reduce((a, r) => a + r.travellers, 0),
      slotsTotal: tours.reduce((a, t) => a + t.total, 0),
      slotsSold: tours.reduce((a, t) => a + t.sold, 0),
      slotsHeld: tours.reduce((a, t) => a + t.held, 0),
      slotsFree: tours.reduce((a, t) => a + t.free, 0),
      depositsGBP: sum(reservations.map((r) => r.paidTodayGBP)),
      balancesGBP: sum(reservations.map((r) => r.balanceGBP)),
      saleValueGBP: sum(reservations.map((r) => r.saleValueGBP)),
      originalValueGBP: round2(originalValue),
      activeHolds: holds.filter((x) => x.state === "on_hold").length,
      unpaidHolds: holds.filter((x) => x.state === "unpaid").length,
      conflicts: holds.filter((x) => x.state === "refunded").length,
    },
    tours,
    reservations,
    holds,
  };
}
