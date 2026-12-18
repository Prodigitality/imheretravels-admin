import { getReservation } from "../api/reservationsApi";
import {
  findSelectedPlanDetails,
  getPaymentPlanId,
  getPaymentPlansToSend,
  getTravelerPaymentPlan,
  resolveBookingDocumentIds,
  type PaymentPlanOption,
  type PersonPaymentPlan,
} from "../utils/step3PaymentPlan";
import {
  buildStripePaymentDocSessionKey,
  buildStripePaymentSessionKey,
} from "../utils/sessionRestore";

type ConfirmBookingActionInput = {
  paymentConfirmed: boolean;
  isLastMinute: boolean;
  /** Fixed-deposit sale: every traveller gets the main booker's (only) plan. */
  planEveryTraveller?: boolean;
  allPlansSelected: boolean;
  numberOfPeople: number;
  paymentPlans: PersonPaymentPlan[];
  availablePaymentPlans: PaymentPlanOption[];
  /** Unused since the booking-code lookup was removed; kept for callers. */
  bookingId?: string;
  paymentDocId: string | null;
  email: string;
  tourPackage: string;
  setConfirmingBooking: (value: boolean) => void;
  setFetchedPaymentPlanLabel: (value: string) => void;
  setBookingConfirmed: (value: boolean) => void;
  onAlert: (message: string) => void;
  onError: (error: unknown) => void;
  /** How long to wait for the webhook to create the bookings (tests pass 0). */
  bookingWaitMs?: number;
};

/** Shown when the bookings still don't exist after waiting: the payment is safe. */
export const BOOKING_NOT_READY_MESSAGE =
  "We've received your payment and are still creating your booking. Please wait a minute, then tap Confirm again.";

const POLL_MS = 2_000;

export const runConfirmBookingAction = async ({
  paymentConfirmed,
  isLastMinute,
  planEveryTraveller = false,
  allPlansSelected,
  numberOfPeople,
  paymentPlans,
  availablePaymentPlans,
  paymentDocId,
  email,
  tourPackage,
  setConfirmingBooking,
  setFetchedPaymentPlanLabel,
  setBookingConfirmed,
  onAlert,
  onError,
  bookingWaitMs = 20_000,
}: ConfirmBookingActionInput): Promise<void> => {
  try {
    setConfirmingBooking(true);

    if (!paymentConfirmed) {
      onAlert("Please complete Step 2 payment before selecting a payment plan.");
      return;
    }

    if (!isLastMinute && !allPlansSelected) {
      onAlert("Please select a payment plan for all travelers to continue");
      return;
    }

    const paymentPlansToSend = getPaymentPlansToSend({
      isLastMinute,
      numberOfPeople,
      paymentPlans,
    });

    const firstPlan = paymentPlans[0];
    const selectedPlan = findSelectedPlanDetails(
      firstPlan?.plan,
      availablePaymentPlans,
    );

    // The reservation is read through the server. There's no lookup by
    // booking code any more: that let anyone holding a booking code fetch
    // the reservation behind it.
    if (!paymentDocId) {
      throw new Error(
        "No booking or payment document found. Please complete payment first.",
      );
    }

    // The Stripe webhook creates the bookings; when it is slow, step 3 can be
    // reached before they exist. Wait for them rather than failing at once.
    let bookingDocumentIds: string[] = [];
    const waitUntil = Date.now() + bookingWaitMs;
    for (;;) {
      const paymentDocData = await getReservation(paymentDocId);
      if (!paymentDocData) {
        throw new Error("Payment document not found in Firestore");
      }
      bookingDocumentIds = resolveBookingDocumentIds(
        paymentDocData as Parameters<typeof resolveBookingDocumentIds>[0],
      );
      if (bookingDocumentIds.length > 0 || Date.now() >= waitUntil) break;
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }

    if (bookingDocumentIds.length === 0) {
      onAlert(BOOKING_NOT_READY_MESSAGE);
      return;
    }

    // Guests choose their own plan from their booking status link. A last-minute
    // booking has no plan to choose: everyone is on full payment. Neither does a
    // fixed-deposit sale: everyone pays the balance on the sale's date (P1).
    const bookingsToPlan =
      isLastMinute || planEveryTraveller
        ? bookingDocumentIds
        : bookingDocumentIds.slice(0, 1);

    let firstSuccessfulResult: any = null;
    for (let i = 0; i < bookingsToPlan.length; i++) {
      const bookingDocumentId = bookingsToPlan[i];
      // Fixed-deposit sale: the guests haven't chosen anything (there is one
      // plan), so they get the main booker's. Their own empty entry would
      // otherwise fall back to Full Payment.
      const personPlan = planEveryTraveller
        ? paymentPlansToSend[0]
        : getTravelerPaymentPlan(paymentPlansToSend, i);
      const paymentPlanId = getPaymentPlanId(personPlan);

      const response = await fetch("/api/stripe-payments/select-plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          bookingDocumentId,
          // The reservation that created this booking; the route checks it lists the booking.
          paymentDocId,
          paymentPlanId,
          paymentPlanDetails: selectedPlan || null,
        }),
      });

      const result = await response.json();

      if (!response.ok) {
        onAlert(
          result.error || "Error confirming your booking. Please try again.",
        );
        return;
      }

      if (!firstSuccessfulResult) firstSuccessfulResult = result;
    }

    if (selectedPlan?.label) {
      setFetchedPaymentPlanLabel(selectedPlan.label);
    }

    try {
      const result = firstSuccessfulResult;
      const mainBookingDocumentId =
        result?.bookingDocumentId || bookingDocumentIds[0];
      await fetch("/api/send-booking-status-confirmation", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          bookingDocumentId: mainBookingDocumentId,
          email,
        }),
      });
    } catch {
      // Preserve behavior: email failure does not block confirmation.
    }

    try {
      const docSessionKey = buildStripePaymentDocSessionKey(email, tourPackage);
      sessionStorage.removeItem(docSessionKey);
      const sessionKey = buildStripePaymentSessionKey(email, tourPackage);
      sessionStorage.removeItem(sessionKey);
    } catch {
      // Ignore cleanup failures.
    }

    setBookingConfirmed(true);
  } catch (error) {
    onError(error);
    onAlert(
      "An error occurred while confirming your booking. Please try again.",
    );
  } finally {
    setConfirmingBooking(false);
  }
};
