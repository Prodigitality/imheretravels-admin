// Telegram texts for the sale monitor feed (lib/sale/monitor-feed.ts). Pure, no
// Firestore: the feed gathers the data, these turn it into HTML messages that
// the iht-monitor Cloudflare Worker (www/monitor) sends as they are.

import { effectiveStatus, type SlotLike } from "./slots";

const ADMIN = "https://admin.imheretravels.com";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const gbp = (n: number) =>
  `£${n.toLocaleString("en-GB", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

function londonParts(d: Date, withTime: boolean): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit", hourCycle: "h23" as const } : {}),
  }).formatToParts(d);
  return Object.fromEntries(parts.map((p) => [p.type, p.value]));
}

/** "Sat 19 Dec, 09:14 UK" */
export function ukTime(ms: number): string {
  const p = londonParts(new Date(ms), true);
  return `${p.weekday} ${p.day} ${p.month}, ${p.hour}:${p.minute} UK`;
}

/** "2027-03-20" (or an ISO time) → "Sat 20 Mar 2027" */
export function longDate(isoDate: string | null | undefined): string {
  if (!isoDate) return "date not set";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(isoDate) ? `${isoDate}T12:00:00Z` : isoDate);
  if (Number.isNaN(d.getTime())) return isoDate;
  const p = londonParts(d, false);
  return `${p.weekday} ${p.day} ${p.month} ${p.year}`;
}

const travellers = (n: number) => `${n} traveller${n === 1 ? "" : "s"}`;

export interface SlotCounts {
  total: number;
  sold: number;
  held: number;
  free: number;
}

export function slotCounts(slots: SlotLike[], nowMs: number): SlotCounts {
  const c: SlotCounts = { total: slots.length, sold: 0, held: 0, free: 0 };
  for (const s of slots) {
    const st = effectiveStatus(s, nowMs);
    if (st === "sold") c.sold++;
    else if (st === "held" || st === "paying") c.held++;
    else c.free++;
  }
  return c;
}

const slotLine = (c: SlotCounts | null) =>
  c ? `\nSlots now: ${c.sold} sold · ${c.held} on hold · ${c.free} free (of ${c.total})` : "";

export interface HoldInfo {
  id: string;
  saleName: string;
  tourName: string;
  partySize: number;
  email: string;
  expiresAtMs: number;
}

export function holdText(h: HoldInfo, slots: SlotCounts | null): string {
  return (
    `🟡 <b>Slot hold</b> · ${esc(h.saleName)}\n` +
    `${esc(h.tourName)} · ${travellers(h.partySize)}\n` +
    `${esc(h.email)}\n` +
    `Held until ${ukTime(h.expiresAtMs)}` +
    slotLine(slots)
  );
}

export interface ReservedInfo {
  saleName: string;
  tourName: string;
  tourDate: string | null;
  names: string[];
  email: string;
  whatsApp: string | null;
  paidToday: number;
  balance: number;
  balanceDueDate: string | null;
  bookingIds: string[];
  bookingDocIds: string[];
}

export function reservedText(r: ReservedInfo, slots: SlotCounts | null): string {
  const who = r.names.length ? r.names.map(esc).join(" + ") : "(no name)";
  const balance =
    r.balance > 0
      ? ` · balance ${gbp(r.balance)} due ${esc(longDate(r.balanceDueDate))}`
      : " · paid in full";
  const link = r.bookingDocIds[0]
    ? `\n<a href="${ADMIN}/bookings?tab=bookings&bookingId=${encodeURIComponent(r.bookingDocIds[0])}">Open in admin</a>`
    : "";
  return (
    `✅ <b>Reserved</b> · ${esc(r.saleName)}\n` +
    `${who} (${travellers(Math.max(1, r.names.length))})\n` +
    `${esc(r.email)}${r.whatsApp ? ` · ${esc(r.whatsApp)}` : ""}\n` +
    `${esc(r.tourName)} · ${esc(longDate(r.tourDate))}\n` +
    `Paid ${gbp(r.paidToday)} today${balance}\n` +
    `Bookings: ${r.bookingIds.map(esc).join(", ") || "—"}` +
    slotLine(slots) +
    link
  );
}

/** How far a hold that ended unpaid got. */
export type HoldStage = "pressed_pay" | "payment_step" | "form";

export function endedText(
  h: HoldInfo & { stage: HoldStage; stripeStatus?: string | null; releasedReason?: string | null },
  slots: SlotCounts | null,
): string {
  const how =
    h.releasedReason === "customer_release"
      ? "Let the hold go themselves"
      : h.releasedReason === "admin_release"
        ? "Released by admin"
        : "Hold ran out";
  const stage =
    h.stage === "pressed_pay"
      ? `Pressed Pay, payment not completed${h.stripeStatus ? ` (Stripe: ${esc(h.stripeStatus)})` : ""}`
      : h.stage === "payment_step"
        ? "Reached the payment step, didn't pay"
        : "Didn't reach the payment step";
  return (
    `⚪ <b>Hold ended, not paid</b> · ${esc(h.saleName)}\n` +
    `${esc(h.tourName)} · ${travellers(h.partySize)}\n` +
    `${esc(h.email)}\n` +
    `${how}. ${stage}.` +
    slotLine(slots)
  );
}

export function soldOutText(saleName: string, tourName: string, total: number): string {
  return `🔥 <b>Sold out</b> · ${esc(tourName)} (${total}/${total}) · ${esc(saleName)}`;
}

export function issueText(title: string, lines: string[]): string {
  return `🚨 <b>${esc(title)}</b>\n${lines.join("\n")}`;
}

export function openText(saleName: string, tours: number, endAtMs: number | null): string {
  return (
    `🎄 <b>${esc(saleName)} is open</b>\n${tours} tours` +
    (endAtMs ? ` · closes ${ukTime(endAtMs)}` : "") +
    `\nAlerts on: every hold, every reservation, holds that end unpaid, and problems.`
  );
}

export interface CloseSummary {
  saleName: string;
  reservations: number;
  travellersSold: number;
  depositsGBP: number;
  balancesGBP: number;
  balanceDueDate: string | null;
  unpaidHolds: number;
  byTour: { name: string; sold: number; total: number }[];
}

export function closeText(s: CloseSummary): string {
  const sold = s.byTour.filter((t) => t.sold > 0).sort((a, b) => b.sold - a.sold);
  const none = s.byTour.length - sold.length;
  return (
    `🏁 <b>${esc(s.saleName)} has closed</b>\n` +
    `Reservations: ${s.reservations} (${travellers(s.travellersSold)})\n` +
    `Deposits taken: ${gbp(s.depositsGBP)}` +
    (s.balancesGBP > 0 ? ` · balances ${gbp(s.balancesGBP)} due ${esc(longDate(s.balanceDueDate))}` : "") +
    `\nHolds not paid: ${s.unpaidHolds}` +
    (sold.length ? `\n\n${sold.map((t) => `${esc(t.name)}: ${t.sold}/${t.total}`).join("\n")}` : "") +
    (none ? `\n${none} tour${none === 1 ? "" : "s"} with no sales` : "")
  );
}
