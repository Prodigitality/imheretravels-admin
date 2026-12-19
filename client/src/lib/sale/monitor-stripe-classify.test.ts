import { describe, expect, it } from "vitest";
import { classifyStripePayment } from "./monitor-stripe-classify";

describe("classifyStripePayment", () => {
  it("flags a payment admin has no record of", () => {
    const r = classifyStripePayment(null);
    expect(r.known).toBe(false);
    expect(r.problem).toMatch(/No record in admin/);
  });

  it("is quiet for a reservation with its booking", () => {
    const r = classifyStripePayment({
      id: "p1",
      data: { payment: { type: "reservationFee" }, booking: { documentId: "b1" } },
    });
    expect(r).toEqual({ known: true, recordId: "p1" });
  });

  it("accepts bookingDocumentIds as the link", () => {
    const r = classifyStripePayment({
      id: "p1",
      data: { payment: { type: "reservationFee" }, booking: { documentId: "PENDING" }, bookingDocumentIds: ["b1"] },
    });
    expect(r.problem).toBeUndefined();
  });

  it("flags a paid reservation with no booking, with the recorded error", () => {
    const r = classifyStripePayment({
      id: "p2",
      data: { payment: { type: "reservationFee" }, booking: { documentId: "PENDING", creationError: "boom" } },
    });
    expect(r.known).toBe(true);
    expect(r.problem).toBe("Paid reservation, but no booking was created. Last error: boom");
  });

  it("leaves sale payments to the sale feed", () => {
    const r = classifyStripePayment({
      id: "p3",
      data: { payment: { type: "reservationFee" }, booking: {}, sale: { holdId: "h1" } },
    });
    expect(r.problem).toBeUndefined();
  });

  it("is quiet for installment records", () => {
    const r = classifyStripePayment({ id: "p4", data: { payment: { type: "installment" } } });
    expect(r).toEqual({ known: true, recordId: "p4" });
  });
});
