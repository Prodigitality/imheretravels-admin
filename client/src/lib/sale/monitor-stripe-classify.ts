// Pure part of the Stripe watcher (see monitor-stripe-check.ts): given the
// stripePayments record a successful Stripe payment matched (or null), is
// there anything to tell the team?

export interface StripeCheckResult {
  /** admin has a stripePayments record for this payment */
  known: boolean;
  recordId?: string;
  /** set when there is something to look at; plain text, not HTML */
  problem?: string;
}

const linked = (v: unknown) => typeof v === "string" && v !== "" && v !== "PENDING";

export function classifyStripePayment(
  record: { id: string; data: Record<string, any> } | null,
): StripeCheckResult {
  if (!record) {
    return {
      known: false,
      problem: "No record in admin for this payment (a Payment Link, a Dashboard charge, or the payment webhook failed).",
    };
  }
  const d = record.data;
  const isReservation = d.payment?.type === "reservationFee";
  const bookingLinked =
    linked(d.booking?.documentId) ||
    (Array.isArray(d.bookingDocumentIds) && d.bookingDocumentIds.some(linked));
  // Sale payments are covered by the sale feed's own alerts (and a sale
  // conflict is refunded on purpose), so only flag the rest here.
  if (isReservation && !bookingLinked && !d.sale?.holdId && !d.sale?.conflict) {
    const err = typeof d.booking?.creationError === "string" ? ` Last error: ${d.booking.creationError}` : "";
    return {
      known: true,
      recordId: record.id,
      problem: `Paid reservation, but no booking was created.${err}`.slice(0, 400),
    };
  }
  return { known: true, recordId: record.id };
}
