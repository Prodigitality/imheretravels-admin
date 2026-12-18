import { describe, expect, it } from "vitest";
import { buildSaleReport, salePhase, type SaleReportInput } from "./sale-report-build";

const NOW = Date.parse("2026-12-19T10:00:00Z");
const START = Date.parse("2026-12-19T09:00:00Z");
const END = Date.parse("2026-12-21T09:00:00Z");

function input(): SaleReportInput {
  return {
    nowMs: NOW,
    sale: {
      id: "sale1",
      startMs: START,
      endMs: END,
      data: {
        name: "Christmas Sale 2026",
        slug: "christmas-sale-2026",
        status: "live",
        discountModel: { type: "percent", percent: 50 },
        paymentTerms: { depositGBP: 500, balanceDueDate: "2027-01-22" },
        tours: [
          { tourPackageId: "sunrise", displayName: "Philippine Sunrise" },
          { tourPackageId: "peru", displayName: "Peru Expedition" },
        ],
      },
    },
    inventory: [
      {
        tourPackageId: "peru",
        slots: [
          { index: 1, status: "held", heldUntilMs: NOW + 60_000 },
          { index: 2, status: "paying", heldUntilMs: NOW - 1 }, // ran out → free
          { index: 3, status: "available" },
        ],
      },
      {
        tourPackageId: "sunrise",
        slots: [
          { index: 1, status: "sold", salePrice: 649.5 },
          { index: 2, status: "sold", salePrice: 649.5 },
          { index: 3, status: "available" },
        ],
      },
    ],
    holds: [
      {
        id: "paid",
        createdMs: NOW - 20 * 60_000,
        expiresMs: NOW - 5 * 60_000,
        convertedMs: NOW - 10 * 60_000,
        data: {
          status: "converted",
          tourPackageId: "sunrise",
          partySize: 2,
          email: "jane@example.com",
          paymentDocId: "pay1",
          utm: { utm_source: "instagram", utm_campaign: "christmas" },
        },
      },
      { id: "live", createdMs: NOW - 60_000, expiresMs: NOW + 60_000, convertedMs: null, data: { status: "active", tourPackageId: "peru", partySize: 1, email: "a@x.com" } },
      { id: "gone", createdMs: NOW - 30 * 60_000, expiresMs: NOW - 1, convertedMs: null, data: { status: "active", tourPackageId: "peru", partySize: 1, email: "b@x.com", paymentDocId: "p", payingAt: 1 } },
      { id: "let", createdMs: NOW - 40 * 60_000, expiresMs: NOW + 1e6, convertedMs: null, data: { status: "released", releasedReason: "customer_release", tourPackageId: "peru", partySize: 1, email: "c@x.com" } },
      { id: "swap", createdMs: NOW - 50 * 60_000, expiresMs: NOW, convertedMs: null, data: { status: "released", releasedReason: "new_claim_by_holder", tourPackageId: "peru", partySize: 1, email: "a@x.com" } },
      { id: "late", createdMs: NOW - 60 * 60_000, expiresMs: NOW - 1, convertedMs: null, data: { status: "conflict", tourPackageId: "peru", partySize: 1, email: "d@x.com" } },
    ],
    payments: new Map([
      [
        "pay1",
        {
          customer: { firstName: "Jane", lastName: "Doe", email: "jane@example.com", whatsAppNumber: "+447911123456" },
          booking: { guestDetails: [{ firstName: "John", lastName: "Doe" }] },
          bookingDocumentIds: ["b1", "b2"],
          tour: { packageName: "Philippine Sunrise", date: "2027-06-20" },
          payment: { amount: 1000 },
          sale: {
            paymentTerms: { depositGBP: 500, balanceDueDate: "2027-01-22" },
            slots: [
              { index: 1, salePrice: 649.5, originalPrice: 1299, deposit: 500 },
              { index: 2, salePrice: 649.5, originalPrice: 1299, deposit: 500 },
            ],
          },
        },
      ],
    ]),
    bookings: new Map([
      ["b1", { bookingId: "DB-PHSR-JD001", bookingStatus: "Installment 0/1", paymentPlan: "P1", enablePaymentReminder: true, bookingStatusEmailSent: true }],
      ["b2", { bookingId: "DB-PHSR-JD002", paymentPlan: null, enablePaymentReminder: false }],
    ]),
  };
}

describe("buildSaleReport", () => {
  it("knows the sale's phase", () => {
    expect(salePhase("live", START, END, START - 1)).toBe("scheduled");
    expect(salePhase("live", START, END, START)).toBe("live");
    expect(salePhase("live", START, END, END)).toBe("closed");
    expect(salePhase("draft", START, END, NOW)).toBe("draft");
  });

  it("adds up reservations, money and slots", () => {
    const r = buildSaleReport(input());
    expect(r.sale).toMatchObject({ name: "Christmas Sale 2026", phase: "live", percentOff: 50, depositGBP: 500, balanceDueDate: "2027-01-22" });
    expect(r.totals).toEqual({
      reservations: 1,
      travellers: 2,
      slotsTotal: 6,
      slotsSold: 2,
      slotsHeld: 1,
      slotsFree: 3,
      depositsGBP: 1000,
      balancesGBP: 299,
      saleValueGBP: 1299,
      originalValueGBP: 2598,
      activeHolds: 1,
      unpaidHolds: 2,
      conflicts: 1,
    });
    // Sale order, not inventory order.
    expect(r.tours.map((t) => [t.name, t.sold, t.held, t.free, t.depositsGBP, t.saleValueGBP])).toEqual([
      ["Philippine Sunrise", 2, 0, 1, 1000, 1299],
      ["Peru Expedition", 0, 1, 2, 0, 0],
    ]);
  });

  it("lists the reservation with its bookings' state", () => {
    const [res] = buildSaleReport(input()).reservations;
    expect(res).toMatchObject({
      names: ["Jane Doe", "John Doe"],
      email: "jane@example.com",
      whatsApp: "+447911123456",
      tourDate: "2027-06-20",
      travellers: 2,
      paidTodayGBP: 1000,
      balanceGBP: 299,
      balanceDueDate: "2027-01-22",
      source: "instagram / christmas",
    });
    expect(res.bookings).toEqual([
      { docId: "b1", bookingId: "DB-PHSR-JD001", status: "Installment 0/1", plan: "P1", remindersOn: true, confirmationSent: true },
      { docId: "b2", bookingId: "DB-PHSR-JD002", status: null, plan: null, remindersOn: false, confirmationSent: false },
    ]);
  });

  it("classifies holds and skips replaced ones", () => {
    const holds = buildSaleReport(input()).holds;
    expect(holds.map((h) => [h.holdId, h.state, h.stage, h.endedHow])).toEqual([
      ["live", "on_hold", "form", null],
      ["gone", "unpaid", "pressed_pay", "ran_out"],
      ["let", "unpaid", "form", "let_go"],
      ["late", "refunded", "form", null],
    ]);
  });
  it("without fixed terms, the balance is sale price minus the reservation fee", () => {
    const i = input();
    delete i.sale.data.paymentTerms;
    const pay = i.payments.get("pay1")!;
    pay.payment.amount = 400; // 2 × £200 reservation fee
    delete pay.sale.paymentTerms;
    pay.sale.slots = pay.sale.slots.map((s: Record<string, unknown>) => ({ ...s, deposit: undefined }));
    const r = buildSaleReport(i);
    expect(r.reservations[0]).toMatchObject({ paidTodayGBP: 400, balanceGBP: 899, balanceDueDate: null });
    expect(r.totals).toMatchObject({ depositsGBP: 400, balancesGBP: 899, saleValueGBP: 1299 });
    expect(r.tours[0]).toMatchObject({ depositsGBP: 400, saleValueGBP: 1299 });
  });
});
