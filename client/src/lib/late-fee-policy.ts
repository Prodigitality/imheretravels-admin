/**
 * Late-fee grace-period policy.
 *
 * A late fee applies to an unpaid term once `now >= dueDate + graceDays`.
 * The grace period depends on when the booking was reserved:
 *  - reserved before LATE_FEE_GRACE_POLICY_DATE: config/late-fees graceDays,
 *    falling back to LEGACY_LATE_FEE_GRACE_DAYS (3) — unchanged behaviour.
 *  - reserved on/after LATE_FEE_GRACE_POLICY_DATE: LATE_FEE_GRACE_DAYS (2).
 *
 * The reservation-date gate means existing bookings keep the grace period they
 * were sold under. A booking with no parseable reservationDate is treated as
 * existing (legacy grace).
 *
 * MIRRORED in functions/src/late-fee-policy.ts (the Cloud Functions package
 * cannot import from src/) — keep the two in sync.
 */

/** Go-live: reservations from 24 Sep 2026, 00:00 Asia/Manila. */
export const LATE_FEE_GRACE_POLICY_DATE = new Date("2026-09-24T00:00:00+08:00");

/** Grace period for bookings reserved on/after the policy date. */
export const LATE_FEE_GRACE_DAYS = 2;

/** Code default for bookings reserved before the policy date. */
export const LEGACY_LATE_FEE_GRACE_DAYS = 3;

function toDateValue(value: unknown): Date | null {
  if (value == null) return null;
  if (value instanceof Date) return isNaN(value.getTime()) ? null : value;

  if (typeof value === "object") {
    const v = value as {
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };
    if (typeof v.toDate === "function") {
      const d = v.toDate();
      return d instanceof Date && !isNaN(d.getTime()) ? d : null;
    }
    if (typeof v.seconds === "number") return new Date(v.seconds * 1000);
    if (typeof v._seconds === "number") return new Date(v._seconds * 1000);
    return null;
  }

  if (typeof value === "string" || typeof value === "number") {
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }

  return null;
}

/** Whether a booking falls under the 2-day grace policy. */
export function usesShortLateFeeGrace(reservationDate: unknown): boolean {
  const res = toDateValue(reservationDate);
  return !!res && res.getTime() >= LATE_FEE_GRACE_POLICY_DATE.getTime();
}

/**
 * Grace days for a booking. `configGraceDays` is config/late-fees graceDays and
 * only affects bookings reserved before the policy date.
 */
export function getLateFeeGraceDays(
  reservationDate: unknown,
  configGraceDays?: unknown,
): number {
  if (usesShortLateFeeGrace(reservationDate)) return LATE_FEE_GRACE_DAYS;
  const configured = Number(configGraceDays ?? LEGACY_LATE_FEE_GRACE_DAYS);
  return Number.isFinite(configured) ? configured : LEGACY_LATE_FEE_GRACE_DAYS;
}

/**
 * Automation restart gate. When config/late-fees `chargeDueFrom` is set, the
 * nightly checker and Process Now only charge terms due on/after it, so turning
 * automation back on never back-charges terms that fell due while it was off.
 * Send Notice (a staff action on one term) ignores it. Unset → no gate.
 */
export function isDueDateChargeable(
  dueDate: Date,
  chargeDueFrom: unknown,
): boolean {
  const from = toDateValue(chargeDueFrom);
  return !from || dueDate.getTime() >= from.getTime();
}

// ─── Second late fee (T&C §9, approved Dec 2026) ──────────────────────────────
//
// For bookings reserved on/after config/late-fees `secondLateFeeFrom` (the day
// the T&C update went live), an instalment still unpaid SECOND_LATE_FEE_DAYS
// after its due date gets one more fee of penaltyPercent% of the instalment —
// at most two fees per instalment. The booking may then be cancelled
// SECOND_NOTICE_CANCEL_DAYS after the second notice; that is a staff decision,
// never automatic.
//
// `secondLateFeeFrom` unset → the second fee is off for everyone. Bookings
// reserved before it keep the one-time fee they were sold under.
//
// Storage: `{term}LateFeesPenalty` stays the term's TOTAL late fees (first +
// second), so balances, totals and refunds need no changes. The second fee is
// recorded in `{term}SecondLateFeeAmount` / `{term}SecondLateFeeAppliedAt`.

/** An unpaid instalment gets its second fee this many days after its due date. */
export const SECOND_LATE_FEE_DAYS = 14;

/** Days after the second notice before the booking may be cancelled. */
export const SECOND_NOTICE_CANCEL_DAYS = 3;

/** `emailTemplates` name of the notice sent with the second fee. */
export const SECOND_LATE_FEE_TEMPLATE_NAME = "Second Late Fee Notice";

/** Whether a booking falls under the second-late-fee policy. */
export function usesSecondLateFee(
  reservationDate: unknown,
  secondLateFeeFrom: unknown,
): boolean {
  const from = toDateValue(secondLateFeeFrom);
  const res = toDateValue(reservationDate);
  return !!from && !!res && res.getTime() >= from.getTime();
}

/**
 * Bookings that never get late fees: on hold, elapsed (the tour has run) or
 * cancelled — there is nothing left to nudge the guest towards.
 */
export function isLateFeeExempt(booking: {
  onHold?: unknown;
  bookingStatus?: unknown;
  reasonForCancellation?: unknown;
}): boolean {
  const status = String(booking.bookingStatus ?? "").toLowerCase();
  return (
    booking.onHold === true ||
    status === "on hold" ||
    status === "elapsed" ||
    status.includes("cancelled") ||
    String(booking.reasonForCancellation ?? "").trim() !== ""
  );
}

/** A stored fee or amount as a number; tolerates hand-entered strings ("£9.99"). */
export function toFeeAmount(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string") {
    const n = Number(value.replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/**
 * Whether one instalment is due its second late fee now. Requires the first
 * fee to be on the term (and not waived): the second fee is never the only one.
 */
export function isSecondLateFeeDue(input: {
  reservationDate: unknown;
  secondLateFeeFrom: unknown;
  chargeDueFrom?: unknown;
  dueDate: Date | null;
  datePaid: unknown;
  termAmount: unknown;
  firstPenalty: unknown;
  firstAppliedAt: unknown;
  secondAppliedAt: unknown;
  waivedAt: unknown;
  now: Date;
}): boolean {
  if (!usesSecondLateFee(input.reservationDate, input.secondLateFeeFrom)) {
    return false;
  }
  if (!input.dueDate || toDateValue(input.datePaid)) return false;
  if (toFeeAmount(input.termAmount) <= 0) return false;
  if (!(toFeeAmount(input.firstPenalty) > 0) || !input.firstAppliedAt) return false;
  if (input.secondAppliedAt || input.waivedAt) return false;
  if (!isDueDateChargeable(input.dueDate, input.chargeDueFrom)) return false;

  const cutoff = new Date(input.dueDate.getTime());
  cutoff.setDate(cutoff.getDate() + SECOND_LATE_FEE_DAYS);
  return input.now.getTime() >= cutoff.getTime();
}
