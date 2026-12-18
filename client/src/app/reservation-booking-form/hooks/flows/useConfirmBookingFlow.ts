import { useCallback } from "react";
import type { PersonPaymentPlan } from "../../utils/step3PaymentPlan";
import { BOOKING_NOT_READY_MESSAGE, runConfirmBookingAction } from "../../actions/confirmBookingAction";
import { formNotice } from "@/app/reservation-booking-form/utils/formNotice";

type PaymentPlanOption = {
  id?: string;
  type?: string;
  label?: string;
};

type UseConfirmBookingFlowOptions = {
  paymentConfirmed: boolean;
  isLastMinute: boolean;
  planEveryTraveller?: boolean;
  allPlansSelected: boolean;
  numberOfPeople: number;
  paymentPlans: PersonPaymentPlan[];
  availablePaymentPlans: PaymentPlanOption[];
  bookingId: string;
  paymentDocId: string | null;
  email: string;
  tourPackage: string;
  setConfirmingBooking: (value: boolean) => void;
  setFetchedPaymentPlanLabel: (value: string) => void;
  setBookingConfirmed: (value: boolean) => void;
};

export const useConfirmBookingFlow = ({
  paymentConfirmed,
  isLastMinute,
  planEveryTraveller = false,
  allPlansSelected,
  numberOfPeople,
  paymentPlans,
  availablePaymentPlans,
  bookingId,
  paymentDocId,
  email,
  tourPackage,
  setConfirmingBooking,
  setFetchedPaymentPlanLabel,
  setBookingConfirmed,
}: UseConfirmBookingFlowOptions) => {
  const handleConfirmBooking = useCallback(async () => {
    await runConfirmBookingAction({
      paymentConfirmed,
      isLastMinute,
      planEveryTraveller,
      allPlansSelected,
      numberOfPeople,
      paymentPlans,
      availablePaymentPlans,
      bookingId,
      paymentDocId,
      email,
      tourPackage,
      setConfirmingBooking,
      setFetchedPaymentPlanLabel,
      setBookingConfirmed,
      onAlert: (message) =>
        formNotice(message, message === BOOKING_NOT_READY_MESSAGE ? "info" : "error"),
      onError: (error) => {
        console.error("âŒ Error confirming booking:", error);
      },
    });
  }, [
    paymentConfirmed,
    isLastMinute,
    planEveryTraveller,
    allPlansSelected,
    numberOfPeople,
    paymentPlans,
    availablePaymentPlans,
    bookingId,
    paymentDocId,
    email,
    tourPackage,
    setConfirmingBooking,
    setFetchedPaymentPlanLabel,
    setBookingConfirmed,
  ]);

  return {
    handleConfirmBooking,
  };
};

