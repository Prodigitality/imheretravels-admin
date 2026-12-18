import { useCallback } from "react";
import { runExistingPaymentsFlowAction } from "../../actions/checkExistingPaymentsAction";
import {
  lookupReservations,
  updateReservationDraft,
  type PublicReservation,
} from "../../api/reservationsApi";
import { formNotice } from "@/app/reservation-booking-form/utils/formNotice";

type UseExistingPaymentCheckOptions = {
  email: string;
  selectedPackageName: string;
  tourDate: string;
  /** Go straight to a new payment: a sale hold can't use an older reservation. */
  skipLookup?: boolean;
  replaceWithPaymentId: (paymentDocId: string | null) => void;
  formSlice: {
    validate: () => boolean;
    isCreatingPayment: boolean;
    getReservationDraftPayload: () => Record<string, unknown>;
    createPlaceholder: () => Promise<string | null>;
  };
  flowSlice: {
    paymentDocId: string | null;
    completedSteps: number[];
    setCompletedSteps: (steps: number[]) => void;
    setStep: (step: number) => void;
  };
  uiSlice: {
    setIsCreatingPayment: (value: boolean) => void;
    setModalLoading: (value: boolean) => void;
    setFoundStripePayments: (records: any[]) => void;
    setShowEmailModal: (value: boolean) => void;
  };
};

export const useExistingPaymentCheck = ({
  email,
  selectedPackageName,
  tourDate,
  skipLookup = false,
  replaceWithPaymentId,
  formSlice,
  flowSlice,
  uiSlice,
}: UseExistingPaymentCheckOptions) => {
  const {
    validate,
    isCreatingPayment,
    getReservationDraftPayload,
    createPlaceholder,
  } = formSlice;
  const { paymentDocId, completedSteps, setCompletedSteps, setStep } =
    flowSlice;
  const {
    setIsCreatingPayment,
    setModalLoading,
    setFoundStripePayments,
    setShowEmailModal,
  } = uiSlice;

  const checkExistingPaymentsAndMaybeProceed = useCallback(async () => {
    // The lookup also returns each reservation's booking plan, so the
    // per-booking check below needs no second request.
    let found: PublicReservation[] = [];
    await runExistingPaymentsFlowAction({
      validate,
      isCreatingPayment,
      paymentDocId,
      updateExistingPaymentDoc: async (existingPaymentDocId) => {
        try {
          await updateReservationDraft(existingPaymentDocId, getReservationDraftPayload());
          return true;
        } catch (err) {
          console.error("Error updating payment document:", err);
          // A 400 is a problem with what was entered (e.g. an email domain that
          // can't take mail): show the server's own message.
          const status = (err as { status?: number })?.status;
          formNotice(status === 400 && err instanceof Error ? err.message : "Unable to update payment record. Please try again.");
          return false;
        }
      },
      createPlaceholder,
      completedSteps,
      setCompletedSteps,
      setStep,
      setIsCreatingPayment,
      setModalLoading,
      setFoundStripePayments,
      setShowEmailModal,
      replaceWithPaymentId,
      skipLookup,
      checkInput: {
        fetchPayments: async () => {
          const draft = getReservationDraftPayload() as {
            customer?: { birthdate?: string };
          };
          found = await lookupReservations(email, draft.customer?.birthdate || "");
          return found;
        },
        fetchBookingHasPaymentPlan: async (bookingDocId) =>
          found.some(
            (r) =>
              (r.booking?.documentId === bookingDocId || r.booking?.id === bookingDocId) &&
              !!r.bookingPaymentPlan,
          ),
        selectedPackageName,
        tourDate,
        onBookingLookupError: (error) => {
          console.error("Error checking booking for payment plan:", error);
        },
      },
      onCheckError: (error) => {
        console.error("Error checking existing payments:", error);
      },
      onFallbackPlaceholderError: (error) => {
        console.debug("Failed to set paymentid query param (fallback):", error);
      },
    });
  }, [
    validate,
    isCreatingPayment,
    paymentDocId,
    skipLookup,
    getReservationDraftPayload,
    createPlaceholder,
    completedSteps,
    setCompletedSteps,
    setStep,
    setIsCreatingPayment,
    setModalLoading,
    setFoundStripePayments,
    setShowEmailModal,
    replaceWithPaymentId,
    email,
    selectedPackageName,
    tourDate,
  ]);

  return {
    checkExistingPaymentsAndMaybeProceed,
  };
};

