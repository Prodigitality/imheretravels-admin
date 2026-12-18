// /api/stripe-payments/select-plan/route.ts
import { NextRequest, NextResponse } from "next/server";
import { db, doc, getDoc, updateDoc, serverTimestamp } from "@/lib/server-firestore";
import {
  calculatePaymentPlanUpdate,
  getAvailablePaymentTerms,
  getDaysBetweenDates,
  getEligible2ndOfMonths,
  getPaymentCondition,
  type PaymentPlanUpdateInput,
} from "@/lib/booking-calculations";
import { isPaidInFull, toDate } from "@/lib/finance/booking-finance";
import { isManualBooking } from "@/lib/public-booking-view";
import { resolveBookingDocumentIds } from "@/app/reservation-booking-form/utils/step3PaymentPlan";

/**
 * Extract payment plan type from payment term name
 * e.g., "P1 - Single Instalment" → "P1"
 * If no "-" exists, returns the whole name
 */
function extractPaymentPlanType(name: string): string {
  if (!name) return "";
  if (name.includes(" - ")) {
    return name.split(" - ")[0].trim();
  }
  return name.trim();
}

/**
 * The caller must prove they hold this booking, not just know its id:
 * - the booking-status page sends the booking's access_token (its URL), or
 * - the reservation form sends its reservation (stripePayments doc), which
 *   must list this booking among the bookings it created.
 */
async function callerHoldsBooking(
  bookingDocumentId: string,
  bookingData: Record<string, unknown>,
  accessToken: unknown,
  paymentDocId: unknown,
): Promise<boolean> {
  if (typeof accessToken === "string" && accessToken && bookingData.access_token === accessToken) {
    return true;
  }
  if (typeof paymentDocId === "string" && paymentDocId && !paymentDocId.includes("/")) {
    const paymentSnap = await getDoc(doc(db, "stripePayments", paymentDocId));
    if (!paymentSnap.exists()) return false;
    return resolveBookingDocumentIds(paymentSnap.data()).includes(bookingDocumentId);
  }
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const {
      bookingDocumentId,
      paymentPlanId,
      paymentPlanDetails,
      auto,
      access_token,
      paymentDocId,
    } = await req.json();

    // Validate required fields
    if (!bookingDocumentId) {
      return NextResponse.json(
        { error: "Missing required field: bookingDocumentId" },
        { status: 400 },
      );
    }

    if (!paymentPlanId) {
      return NextResponse.json(
        { error: "Missing required field: paymentPlanId" },
        { status: 400 },
      );
    }

    console.log("📝 Processing payment plan selection:", {
      bookingDocumentId,
      paymentPlanId,
      paymentPlanDetails,
    });

    // Fetch the booking document
    const bookingDocRef = doc(db, "bookings", bookingDocumentId);
    const bookingDocSnap = await getDoc(bookingDocRef);

    if (!bookingDocSnap.exists()) {
      return NextResponse.json(
        { error: "Booking document not found" },
        { status: 404 },
      );
    }

    const bookingData = bookingDocSnap.data();

    if (!(await callerHoldsBooking(bookingDocumentId, bookingData, access_token, paymentDocId))) {
      return NextResponse.json(
        { error: "Not allowed to choose a plan for this booking" },
        { status: 403 },
      );
    }

    console.log("📊 Processing booking with payment plan");

    // Fetch the payment term document to get the name
    let paymentPlanString = paymentPlanId;

    try {
      const paymentTermDocRef = doc(db, "paymentTerms", paymentPlanId);
      const paymentTermDocSnap = await getDoc(paymentTermDocRef);

      if (paymentTermDocSnap.exists()) {
        const paymentTermData = paymentTermDocSnap.data();
        const paymentTermName = paymentTermData.name || "";
        // Extract plan type from name (e.g., "P1 - Single Instalment" → "P1")
        paymentPlanString = extractPaymentPlanType(paymentTermName);
        console.log(
          "📋 Payment term name:",
          paymentTermName,
          "→ Plan type:",
          paymentPlanString,
        );
      } else {
        console.log(
          "⚠️ Payment term document not found, using paymentPlanId as-is",
        );
      }
    } catch (err) {
      console.log(
        "⚠️ Error fetching payment term, using paymentPlanId as-is:",
        err,
      );
    }

    // Convert "full_payment" to "Full Payment" for calculation functions
    if (paymentPlanString === "full_payment") {
      paymentPlanString = "Full Payment";
    }

    // Check if payment plan already selected. Choosing the same plan again is a
    // no-op success, so a party confirm that failed half-way can be retried.
    if (bookingData.paymentPlan) {
      if (bookingData.paymentPlan === paymentPlanString) {
        return NextResponse.json({
          success: true,
          bookingDocumentId,
          paymentPlan: bookingData.paymentPlan,
          message: "Payment plan already selected",
        });
      }
      return NextResponse.json(
        { error: "Booking already has a payment plan selected" },
        { status: 400 },
      );
    }

    const reservationDate = bookingData.reservationDate || bookingData.createdAt;
    const daysBetween = getDaysBetweenDates(reservationDate, bookingData.tourDate);
    // A booking's approved date override (e.g. a fixed-deposit sale's balance
    // date) replaces the rule, as it does in the grid columns.
    const eligibleLastFridays = getEligible2ndOfMonths(
      reservationDate,
      bookingData.tourDate,
      bookingData.installmentDatesOverride,
    );
    const computedPaymentCondition = getPaymentCondition(
      bookingData.tourDate,
      eligibleLastFridays,
      daysBetween,
    );
    const computedAvailableTerms = getAvailablePaymentTerms(
      computedPaymentCondition,
      !!bookingData.reasonForCancellation,
    );
    const isLastMinute = computedPaymentCondition === "Last Minute Booking";

    // Automatic selection (booking-status page): only for an admin-entered,
    // live booking whose sole option is the last-minute full payment.
    if (auto) {
      const eligible =
        paymentPlanString === "Full Payment" &&
        isManualBooking(bookingData) &&
        isLastMinute &&
        !bookingData.reasonForCancellation;
      if (!eligible) {
        return NextResponse.json(
          { error: "This booking is not eligible for automatic plan selection" },
          { status: 400 },
        );
      }
    }

    // Already settled (e.g. admin recorded the payment by hand): record the
    // plan without recomputing it — a recompute would reopen the balance,
    // reset paidTerms and switch payment reminders on.
    if (isPaidInFull(bookingData)) {
      if (paymentPlanString !== "Full Payment" || !toDate(bookingData.fullPaymentDatePaid)) {
        return NextResponse.json(
          { error: "This booking is already paid in full" },
          { status: 409 },
        );
      }
      await updateDoc(bookingDocRef, {
        paymentPlan: "Full Payment",
        selectedPlanAt: serverTimestamp(),
        ...(auto && { planAutoSelected: true }),
        updatedAt: serverTimestamp(),
      });
      console.log(
        `✅ Booking ${bookingDocumentId} already paid in full — recorded Full Payment plan only`,
      );
      return NextResponse.json({
        success: true,
        bookingDocumentId,
        paymentPlan: "Full Payment",
        message: "Payment plan recorded",
      });
    }

    // Prepare input for payment plan calculation
    const updateInput: PaymentPlanUpdateInput = {
      paymentPlan: paymentPlanString,
      reservationDate,
      tourDate: bookingData.tourDate,
      paymentCondition: computedPaymentCondition || bookingData.paymentCondition || "",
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

    // Calculate all payment plan fields
    const paymentUpdate = calculatePaymentPlanUpdate(updateInput);

    console.log("📅 Payment plan calculated:", {
      bookingId: bookingDocumentId,
      paymentPlan: paymentUpdate.paymentPlan,
      fullPaymentDueDate: paymentUpdate.fullPaymentDueDate,
      p1DueDate: paymentUpdate.p1DueDate,
      p2DueDate: paymentUpdate.p2DueDate,
    });

    // Update the booking document
    await updateDoc(bookingDocRef, {
      ...paymentUpdate,
      daysBetweenBookingAndTourDate: daysBetween,
      eligible2ndofmonths: eligibleLastFridays,
      paymentCondition: computedPaymentCondition || bookingData.paymentCondition || "",
      availablePaymentTerms: computedAvailableTerms || bookingData.availablePaymentTerms || "",
      paidTerms: 0,
      enablePaymentReminder: true,
      selectedPlanAt: serverTimestamp(),
      ...(auto && { planAutoSelected: true }),
      updatedAt: serverTimestamp(),
      ...(!bookingData.paymentMethod && { paymentMethod: "Stripe" }),
    });

    console.log(`✅ Booking ${bookingDocumentId} updated with payment plan`);

    // Create notification for payment plan selection (don't block if it fails)
    try {
      const { createNotification } =
        await import("@/lib/notification-server");

      const travelerName =
        `${bookingData.firstName || ""} ${bookingData.lastName || ""}`.trim();
      const tourPackageName = bookingData.tourPackageName || "Tour";
      const paymentPlanLabel =
        (paymentPlanDetails?.label ||
          paymentUpdate.paymentPlan ||
          "Payment Plan") + (auto ? " (auto-selected, only option)" : "");

      await createNotification({
        type: "payment_plan_selected",
        title: "Payment Plan Selected",
        body: `${travelerName} selected ${paymentPlanLabel} for ${tourPackageName}`,
        data: {
          bookingId: bookingData.bookingId,
          bookingDocumentId: bookingDocumentId,
          travelerName,
          tourPackageName,
          paymentPlan: paymentPlanLabel,
        },
      });

      console.log("✅ Notification created for payment plan selection");
    } catch (notificationError) {
      console.error("❌ Failed to create notification:", notificationError);
      // Don't block the response - continue anyway
    }

    return NextResponse.json({
      success: true,
      bookingDocumentId: bookingDocumentId,
      paymentPlan: paymentUpdate.paymentPlan,
      message: "Payment plan selected successfully",
    });
  } catch (err: any) {
    console.error("❌ Select Plan Error:", err.message);
    console.error("Error details:", err);

    return NextResponse.json(
      {
        error: err.message ?? "Failed to select payment plan",
        details: process.env.NODE_ENV === "development" ? err.stack : undefined,
      },
      { status: 500 },
    );
  }
}

// Add OPTIONS handler for CORS
export async function OPTIONS() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}
