import "server-only";

// Reports → Sale report: reads one sale's inventory, holds, payments and
// bookings (read-only) and hands them to buildSaleReport.

import { adminDb } from "@/lib/firebase-admin-db";
import type { SaleReport, SaleReportOption } from "@/types/sale-report";
import { buildSaleReport, salePhase } from "./sale-report-build";
import { SALE_COL, storedSlotsWithMs, toMs, type StoredSlot } from "./store";

/** Sales to choose from: newest start first. */
export async function listSalesForReport(nowMs: number): Promise<SaleReportOption[]> {
  const snap = await adminDb().collection(SALE_COL.events).get();
  return snap.docs
    .map((d) => {
      const s = d.data();
      const startMs = toMs(s.startAt);
      const endMs = toMs(s.endAt);
      return {
        id: d.id,
        name: String(s.name || s.slug || d.id),
        phase: salePhase(s.status, startMs, endMs, nowMs),
        startAt: startMs == null ? null : new Date(startMs).toISOString(),
        endAt: endMs == null ? null : new Date(endMs).toISOString(),
      };
    })
    .sort((a, b) => String(b.startAt).localeCompare(String(a.startAt)));
}

/** Default pick: a live sale, else the next scheduled one, else the newest. */
export function defaultSaleId(options: SaleReportOption[]): string | null {
  return (
    options.find((o) => o.phase === "live")?.id ??
    [...options].reverse().find((o) => o.phase === "scheduled")?.id ??
    options[0]?.id ??
    null
  );
}

export async function getSaleReport(saleId: string, nowMs: number): Promise<SaleReport | null> {
  const db = adminDb();
  const saleSnap = await db.collection(SALE_COL.events).doc(saleId).get();
  if (!saleSnap.exists) return null;
  const sale = saleSnap.data() ?? {};

  const [invSnap, holdSnap] = await Promise.all([
    saleSnap.ref.collection(SALE_COL.inventory).get(),
    db.collection(SALE_COL.holds).where("saleId", "==", saleId).get(),
  ]);

  const converted = holdSnap.docs.filter((h) => h.get("status") === "converted");
  const paymentIds = [...new Set(converted.map((h) => h.get("paymentDocId")).filter(Boolean) as string[])];
  const paymentSnaps = paymentIds.length
    ? await db.getAll(...paymentIds.map((id) => db.collection("stripePayments").doc(id)))
    : [];
  const payments = new Map(paymentSnaps.filter((s) => s.exists).map((s) => [s.id, s.data() ?? {}]));

  const bookingIds = new Set<string>();
  for (const h of converted) {
    const pay = payments.get(h.get("paymentDocId")) ?? {};
    const ids: unknown[] = Array.isArray(pay.bookingDocumentIds) && pay.bookingDocumentIds.length
      ? pay.bookingDocumentIds
      : Array.isArray(h.get("bookingIds"))
        ? h.get("bookingIds")
        : pay.booking?.documentId
          ? [pay.booking.documentId]
          : [];
    for (const id of ids) if (typeof id === "string" && id) bookingIds.add(id);
  }
  const bookingSnaps = bookingIds.size
    ? await db.getAll(...[...bookingIds].map((id) => db.collection("bookings").doc(id)))
    : [];
  const bookings = new Map(bookingSnaps.filter((s) => s.exists).map((s) => [s.id, s.data() ?? {}]));

  return buildSaleReport({
    nowMs,
    sale: { id: saleSnap.id, data: sale, startMs: toMs(sale.startAt), endMs: toMs(sale.endAt) },
    inventory: invSnap.docs.map((d) => ({
      tourPackageId: d.id,
      slots: storedSlotsWithMs((d.get("slots") as StoredSlot[]) ?? []),
    })),
    holds: holdSnap.docs.map((d) => ({
      id: d.id,
      data: d.data(),
      createdMs: toMs(d.get("createdAt")),
      expiresMs: toMs(d.get("expiresAt")),
      convertedMs: toMs(d.get("convertedAt")),
    })),
    payments,
    bookings,
  });
}
