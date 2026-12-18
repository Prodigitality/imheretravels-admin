import { useCallback } from "react";
import { SALE_CONFLICT_ERROR, runPaymentSuccessAction } from "../../actions/paymentSuccessAction";
import { markBookingConfirmed } from "../../utils/bookingConfirmedUrl";
import { formNotice } from "@/app/reservation-booking-form/utils/formNotice";

type UsePaymentSuccessFlowOptions = {
  email: string;
  tourPackage: string;
  /** The tour package's name, sent to GTM with reservation_confirmed. */
  tourName?: string;
  completedSteps: number[];
  setCompletedSteps: (
    update: number[] | ((prev: number[]) => number[]),
  ) => void;
  setPaymentConfirmed: (value: boolean) => void;
  setBookingId: (value: string) => void;
};

export const usePaymentSuccessFlow = ({
  email,
  tourPackage,
  tourName,
  completedSteps,
  setCompletedSteps,
  setPaymentConfirmed,
  setBookingId,
}: UsePaymentSuccessFlowOptions) => {
  const handlePaymentSuccess = useCallback(
    async (paymentIntentId?: string, paymentDocId?: string) => {
      await runPaymentSuccessAction({
        paymentIntentId,
        paymentDocId,
        email,
        tourPackage,
        completedSteps,
        setCompletedSteps,
        setPaymentConfirmed,
        setBookingId,
        onConfirmed: (docId, paid) => markBookingConfirmed(docId, { ...paid, tourName }),
        onError: (error) => {
          if (error instanceof Error && error.message === SALE_CONFLICT_ERROR) {
            formNotice(
              "Your held slots were no longer available, so your payment has been refunded and no booking was made. Please go back to the sale and try again.",
            );
            return;
          }
          console.error("âŒ Error in payment success handler:", error);
          formNotice(
            "Payment processing encountered an error. Please refresh the page and verify your payment status.",
          );
        },
      });
    },
    [
      email,
      tourPackage,
      tourName,
      completedSteps,
      setCompletedSteps,
      setPaymentConfirmed,
      setBookingId,
    ],
  );

  return {
    handlePaymentSuccess,
  };
};

