// Shared core of choosing a payment plan for a booking: used by the
// select-plan route (the guest picks in the form or on the booking-status
// page) and by booking creation (a fixed-deposit sale has only P1, so the
// server sets it straight after payment).
import { db, doc, getDoc, updateDoc, serverTimestamp } from "@/lib/server-firestore";
import {
  calculatePaymentPlanUpdate,
  getAvailablePaymentTerms,
  getDaysBetweenDates,
  getEligible2ndOfMonths,
  getPaymentCondition,
  type PaymentPlanUpdateInput,
} from "@/lib/booking-calculations";
import { isPaidInFull } from "@/lib/finance/booking-finance";

type BookingData = Record<string, any>;

export interface PlanContext {
  reservationDate: unknown;
  daysBetween: ReturnType<typeof getDaysBetweenDates>;
  eligibleLastFridays: ReturnType<typeof getEligible2ndOfMonths>;
  paymentCondition: string;
  availableTerms: string;
  isLastMinute: boolean;
}

/** The booking's payment condition and the plans it allows, as of now. */
export function computePlanContext(bookingData: BookingData): PlanContext {
  const reservationDate = bookingData.reservationDate || bookingData.createdAt;
  const daysBetween = getDaysBetweenDates(reservationDate, bookingData.tourDate);
  // A booking's approved date override (e.g. a fixed-deposit sale's balance
  // date) replaces the rule, as it does in the grid columns.
  const eligibleLastFridays = getEligible2ndOfMonths(
    reservationDate,
    bookingData.tourDate,
    bookingData.installmentDatesOverride,
  );
  const paymentCondition = getPaymentCondition(
    bookingData.tourDate,
    eligibleLastFridays,
    daysBetween,
  );
  const availableTerms = getAvailablePaymentTerms(
    paymentCondition,
    !!bookingData.reasonForCancellation,
  );
  return {
    reservationDate,
    daysBetween,
    eligibleLastFridays,
    paymentCondition,
    availableTerms,
    isLastMinute: paymentCondition === "Last Minute Booking",
  };
}

/**
 * Write the chosen plan (dates, amounts, reminders on) to the booking and
 * notify the team. The caller has checked the booking has no plan yet and is
 * not paid in full. Returns the plan name written.
 */
export async function writePaymentPlan(
  bookingDocumentId: string,
  bookingData: BookingData,
  paymentPlan: string,
  ctx: PlanContext,
  opts: { auto?: boolean; label?: string; autoReason?: string } = {},
): Promise<string> {
  const updateInput: PaymentPlanUpdateInput = {
    paymentPlan,
    reservationDate: ctx.reservationDate as PaymentPlanUpdateInput["reservationDate"],
    tourDate: bookingData.tourDate,
    paymentCondition: ctx.paymentCondition || bookingData.paymentCondition || "",
    originalTourCost: bookingData.originalTourCost || 0,
    discountedTourCost: bookingData.discountedTourCost || null,
    reservationFee: bookingData.reservationFee || 250,
    // Sale bookings price each traveller from their own slot.
    isMainBooker: bookingData.isMainBooking !== false || !!bookingData.saleEventId,
    creditAmount: bookingData.manualCredit || 0,
    creditFrom: bookingData.creditFrom || "",
    reminderDaysBefore: 7, // 7 days before due date
    p1Amount: bookingData.p1Amount ?? null,
    p2Amount: bookingData.p2Amount ?? null,
    p3Amount: bookingData.p3Amount ?? null,
    p4Amount: bookingData.p4Amount ?? null,
    p1DatePaid: bookingData.p1DatePaid,
    p2DatePaid: bookingData.p2DatePaid,
    p3DatePaid: bookingData.p3DatePaid,
    p4DatePaid: bookingData.p4DatePaid,
    // Per-slot cash model (present on migrated / Stripe-paid bookings)
    reservationAmountPaid: bookingData.reservationAmountPaid ?? null,
    p1AmountPaid: bookingData.p1AmountPaid ?? null,
    p2AmountPaid: bookingData.p2AmountPaid ?? null,
    p3AmountPaid: bookingData.p3AmountPaid ?? null,
    p4AmountPaid: bookingData.p4AmountPaid ?? null,
    installmentDatesOverride: bookingData.installmentDatesOverride,
  };

  const paymentUpdate = calculatePaymentPlanUpdate(updateInput);

  console.log("📅 Payment plan calculated:", {
    bookingId: bookingDocumentId,
    paymentPlan: paymentUpdate.paymentPlan,
    fullPaymentDueDate: paymentUpdate.fullPaymentDueDate,
    p1DueDate: paymentUpdate.p1DueDate,
    p2DueDate: paymentUpdate.p2DueDate,
  });

  await updateDoc(doc(db, "bookings", bookingDocumentId), {
    ...paymentUpdate,
    daysBetweenBookingAndTourDate: ctx.daysBetween,
    eligible2ndofmonths: ctx.eligibleLastFridays,
    paymentCondition: ctx.paymentCondition || bookingData.paymentCondition || "",
    availablePaymentTerms: ctx.availableTerms || bookingData.availablePaymentTerms || "",
    paidTerms: 0,
    enablePaymentReminder: true,
    selectedPlanAt: serverTimestamp(),
    ...(opts.auto && { planAutoSelected: true }),
    updatedAt: serverTimestamp(),
    ...(!bookingData.paymentMethod && { paymentMethod: "Stripe" }),
  });

  console.log(`✅ Booking ${bookingDocumentId} updated with payment plan`);

  // Notify the team (never blocks the plan).
  try {
    const { createNotification } = await import("@/lib/notification-server");
    const travelerName =
      `${bookingData.firstName || ""} ${bookingData.lastName || ""}`.trim();
    const tourPackageName = bookingData.tourPackageName || "Tour";
    const paymentPlanLabel =
      (opts.label || paymentUpdate.paymentPlan || "Payment Plan") +
      (opts.auto ? ` (auto-selected, ${opts.autoReason || "only option"})` : "");
    await createNotification({
      type: "payment_plan_selected",
      title: "Payment Plan Selected",
      body: `${travelerName} selected ${paymentPlanLabel} for ${tourPackageName}`,
      data: {
        bookingId: bookingData.bookingId,
        bookingDocumentId,
        travelerName,
        tourPackageName,
        paymentPlan: paymentPlanLabel,
      },
    });
  } catch (notificationError) {
    console.error("❌ Failed to create notification:", notificationError);
  }

  return paymentUpdate.paymentPlan;
}

/**
 * Fixed-deposit sale: P1 on the sale's balance date is the only plan, so set
 * it as soon as the booking exists. Reminders and the calendar invite then
 * start even if the guest closes the page before step 3. Skips (returns
 * false) a booking that already has a plan, owes nothing, or whose dates
 * don't give P1; the guest then chooses in the form as usual.
 */
export async function autoSelectSaleP1(bookingDocumentId: string): Promise<boolean> {
  const snap = await getDoc(doc(db, "bookings", bookingDocumentId));
  if (!snap.exists()) return false;
  const bookingData = snap.data() as BookingData;
  if (
    bookingData.paymentPlan ||
    !bookingData.saleEventId ||
    !bookingData.salePaymentTerms ||
    !bookingData.installmentDatesOverride ||
    bookingData.reasonForCancellation ||
    isPaidInFull(bookingData)
  ) {
    return false;
  }
  const ctx = computePlanContext(bookingData);
  if (ctx.availableTerms !== "P1") return false;
  await writePaymentPlan(bookingDocumentId, bookingData, "P1", ctx, {
    auto: true,
    autoReason: "sale",
  });
  return true;
}
