import { describe, expect, it } from "vitest";

import {
  LATE_FEE_GRACE_DAYS,
  LATE_FEE_GRACE_POLICY_DATE,
  LEGACY_LATE_FEE_GRACE_DAYS,
  SECOND_LATE_FEE_DAYS,
  getLateFeeGraceDays,
  isLateFeeExempt,
  isSecondLateFeeDue,
  toFeeAmount,
  usesSecondLateFee,
  usesShortLateFeeGrace,
} from "./late-fee-policy";

describe("late-fee grace policy", () => {
  it("goes live at 24 Sep 2026 00:00 Manila", () => {
    expect(LATE_FEE_GRACE_POLICY_DATE.toISOString()).toBe(
      "2026-09-23T16:00:00.000Z",
    );
  });

  it("keeps existing bookings on the legacy grace", () => {
    const lastMinuteBefore = new Date("2026-09-23T23:59:59+08:00");
    expect(usesShortLateFeeGrace(lastMinuteBefore)).toBe(false);
    expect(getLateFeeGraceDays(lastMinuteBefore)).toBe(
      LEGACY_LATE_FEE_GRACE_DAYS,
    );
    expect(getLateFeeGraceDays(new Date("2026-06-01"))).toBe(3);
  });

  it("uses the 2-day grace from the policy date on", () => {
    expect(getLateFeeGraceDays(LATE_FEE_GRACE_POLICY_DATE)).toBe(
      LATE_FEE_GRACE_DAYS,
    );
    expect(getLateFeeGraceDays(new Date("2026-10-05"))).toBe(2);
  });

  it("accepts Firestore timestamp shapes", () => {
    const seconds = Math.floor(
      new Date("2026-10-01T00:00:00Z").getTime() / 1000,
    );
    expect(getLateFeeGraceDays({ seconds })).toBe(2);
    expect(getLateFeeGraceDays({ _seconds: seconds })).toBe(2);
    expect(
      getLateFeeGraceDays({ toDate: () => new Date("2026-01-01") }),
    ).toBe(3);
  });

  it("applies config graceDays to legacy bookings only", () => {
    expect(getLateFeeGraceDays(new Date("2026-07-01"), 5)).toBe(5);
    expect(getLateFeeGraceDays(new Date("2026-10-01"), 5)).toBe(2);
  });

  it("treats a missing reservation date as legacy", () => {
    expect(getLateFeeGraceDays(undefined)).toBe(3);
    expect(getLateFeeGraceDays("not a date")).toBe(3);
  });
});

describe("second late fee", () => {
  const from = new Date("2027-01-05T00:00:00+08:00");
  const due = new Date("2027-02-01T00:00:00+08:00");
  const day = 86_400_000;
  const base = {
    reservationDate: new Date("2027-01-10T12:00:00+08:00"),
    secondLateFeeFrom: from,
    chargeDueFrom: undefined as unknown,
    dueDate: due as Date | null,
    datePaid: null as unknown,
    termAmount: 500,
    firstPenalty: 15,
    firstAppliedAt: new Date("2027-02-03T02:00:00+08:00") as unknown,
    secondAppliedAt: null as unknown,
    waivedAt: null as unknown,
    now: new Date(due.getTime() + SECOND_LATE_FEE_DAYS * day),
  };

  it("is off when secondLateFeeFrom is unset", () => {
    expect(usesSecondLateFee(base.reservationDate, undefined)).toBe(false);
    expect(usesSecondLateFee(base.reservationDate, null)).toBe(false);
    expect(isSecondLateFeeDue({ ...base, secondLateFeeFrom: null })).toBe(false);
  });

  it("applies only to bookings reserved on/after the cutoff", () => {
    expect(usesSecondLateFee(from, from)).toBe(true);
    expect(usesSecondLateFee(new Date(from.getTime() - 1), from)).toBe(false);
    expect(usesSecondLateFee(undefined, from)).toBe(false);
  });

  it("is due exactly 14 days after the due date, not before", () => {
    expect(SECOND_LATE_FEE_DAYS).toBe(14);
    expect(isSecondLateFeeDue(base)).toBe(true);
    expect(
      isSecondLateFeeDue({ ...base, now: new Date(base.now.getTime() - 1) }),
    ).toBe(false);
  });

  it("needs the first fee on the term", () => {
    expect(isSecondLateFeeDue({ ...base, firstPenalty: 0 })).toBe(false);
    expect(isSecondLateFeeDue({ ...base, firstAppliedAt: null })).toBe(false);
    // Hand-entered string penalties still count.
    expect(isSecondLateFeeDue({ ...base, firstPenalty: "£15.00" })).toBe(true);
  });

  it("is charged at most once, never on a paid or waived term", () => {
    expect(isSecondLateFeeDue({ ...base, secondAppliedAt: new Date() })).toBe(false);
    expect(isSecondLateFeeDue({ ...base, datePaid: new Date() })).toBe(false);
    expect(isSecondLateFeeDue({ ...base, waivedAt: new Date() })).toBe(false);
    expect(isSecondLateFeeDue({ ...base, termAmount: 0 })).toBe(false);
    expect(isSecondLateFeeDue({ ...base, dueDate: null })).toBe(false);
  });

  it("respects the chargeDueFrom restart gate", () => {
    expect(
      isSecondLateFeeDue({
        ...base,
        chargeDueFrom: new Date(due.getTime() + day),
      }),
    ).toBe(false);
  });

  it("parses stored amounts", () => {
    expect(toFeeAmount(12.5)).toBe(12.5);
    expect(toFeeAmount("£9.99")).toBe(9.99);
    expect(toFeeAmount(undefined)).toBe(0);
    expect(toFeeAmount("abc")).toBe(0);
  });
});

describe("late-fee exemptions", () => {
  it("skips on-hold, elapsed and cancelled bookings", () => {
    expect(isLateFeeExempt({ onHold: true })).toBe(true);
    expect(isLateFeeExempt({ bookingStatus: "On Hold" })).toBe(true);
    expect(isLateFeeExempt({ bookingStatus: "Elapsed" })).toBe(true);
    expect(isLateFeeExempt({ bookingStatus: "Cancelled - Refunded" })).toBe(true);
    expect(isLateFeeExempt({ reasonForCancellation: "Guest request" })).toBe(true);
    expect(isLateFeeExempt({ bookingStatus: "Installment 2/4" })).toBe(false);
  });
});
