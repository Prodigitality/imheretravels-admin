import { describe, expect, it } from "vitest";
import {
  closeText,
  endedText,
  holdText,
  longDate,
  reservedText,
  slotCounts,
  ukTime,
} from "./monitor-format";

const NOW = Date.parse("2026-12-19T09:14:00Z");

describe("sale monitor texts", () => {
  it("formats UK times and dates", () => {
    expect(ukTime(NOW)).toBe("Sat 19 Dec, 09:14 UK");
    expect(ukTime(Date.parse("2027-06-01T08:00:00Z"))).toBe("Tue 1 Jun, 09:00 UK"); // BST
    expect(longDate("2027-01-22")).toBe("Fri 22 Jan 2027");
    expect(longDate(null)).toBe("date not set");
  });

  it("counts slots with lazy expiry", () => {
    const c = slotCounts(
      [
        { index: 1, status: "sold" },
        { index: 2, status: "held", heldUntilMs: NOW + 60_000 },
        { index: 3, status: "paying", heldUntilMs: NOW - 1 }, // ran out → free
        { index: 4, status: "available" },
      ],
      NOW,
    );
    expect(c).toEqual({ total: 4, sold: 1, held: 1, free: 2 });
  });

  it("escapes customer-supplied text", () => {
    const t = holdText(
      { id: "h", saleName: "Xmas", tourName: "Peru", partySize: 1, email: "<b>x</b>@y.com", expiresAtMs: NOW },
      null,
    );
    expect(t).toContain("&lt;b&gt;x&lt;/b&gt;@y.com");
    expect(t).toContain("1 traveller\n");
  });

  it("shows deposit, balance and bookings on a reservation", () => {
    const t = reservedText(
      {
        saleName: "Christmas Sale 2026",
        tourName: "Philippine Sunrise",
        tourDate: "2027-06-20",
        names: ["Jane Doe", "John Doe"],
        email: "jane@example.com",
        whatsApp: "+447911123456",
        paidToday: 1000,
        balance: 299,
        balanceDueDate: "2027-01-22",
        bookingIds: ["DB-PHSR-1", "DB-PHSR-2"],
        bookingDocIds: ["doc1", "doc2"],
      },
      { total: 3, sold: 2, held: 0, free: 1 },
    );
    expect(t).toContain("Jane Doe + John Doe (2 travellers)");
    expect(t).toContain("Sun 20 Jun 2027");
    expect(t).toContain("Paid £1,000 today · balance £299 due Fri 22 Jan 2027");
    expect(t).toContain("Bookings: DB-PHSR-1, DB-PHSR-2");
    expect(t).toContain("Slots now: 2 sold · 0 on hold · 1 free (of 3)");
    expect(t).toContain("bookingId=doc1");
  });

  it("says how far an unpaid hold got", () => {
    const base = { id: "h", saleName: "S", tourName: "T", partySize: 2, email: "a@b.c", expiresAtMs: NOW };
    expect(endedText({ ...base, stage: "form" }, null)).toContain("Hold ran out. Didn't reach the payment step.");
    expect(
      endedText({ ...base, stage: "pressed_pay", stripeStatus: "requires_payment_method", releasedReason: "customer_release" }, null),
    ).toContain("Let the hold go themselves. Pressed Pay, payment not completed (Stripe: requires_payment_method).");
  });

  it("summarises a closed sale", () => {
    const t = closeText({
      saleName: "Christmas Sale 2026",
      reservations: 2,
      travellersSold: 3,
      depositsGBP: 1500,
      balancesGBP: 448.5,
      balanceDueDate: "2027-01-22",
      unpaidHolds: 4,
      byTour: [
        { name: "Peru", sold: 1, total: 3 },
        { name: "Sunrise", sold: 2, total: 3 },
        { name: "Mexico", sold: 0, total: 3 },
      ],
    });
    expect(t).toContain("Reservations: 2 (3 travellers)");
    expect(t).toContain("Deposits taken: £1,500 · balances £448.50 due Fri 22 Jan 2027");
    expect(t).toContain("Sunrise: 2/3\nPeru: 1/3");
    expect(t).toContain("1 tour with no sales");
  });
});
