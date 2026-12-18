import { useCallback, useMemo } from "react";
import {
  fixTermName,
  generatePaymentScheduleForMonths,
  getAvailablePaymentTermForDate,
  getFriendlyDescription,
} from "../../utils/bookingFlow";
import {
  areAllPaymentPlansSelected,
  partyTourCost,
  regularPartyTourCost,
  upsertPaymentPlanAtIndex,
  type PersonPaymentPlan,
} from "../../utils/step3PaymentPlan";

type PaymentTerm = {
  id: string;
  name: string;
  paymentPlanType: string;
  monthsRequired?: number;
  color: string;
};

type SelectedPackage = {
  price?: number;
};

type SelectedDateDetail = {
  customOriginal?: number;
};

export type AvailablePaymentPlan = {
  id: string;
  type: string;
  label: string;
  description: string;
  monthsRequired: number;
  color: string;
  schedule: Array<{ date: string; amount: number }>;
};

type UseReservationPaymentPlanningOptions = {
  tourDate: string;
  selectedPackage: SelectedPackage | undefined;
  selectedDateDetail: SelectedDateDetail | undefined;
  numberOfPeople: number;
  depositAmount: number;
  paymentTerms: PaymentTerm[];
  fetchedPaymentPlanLabel: string;
  selectedPaymentPlan: string;
  paymentPlans: PersonPaymentPlan[];
  activePaymentTab: number;
  setPaymentPlans: React.Dispatch<React.SetStateAction<PersonPaymentPlan[]>>;
  /** Per-traveller sale prices while a Black Friday hold is active (traveller 0 = main booker). */
  saleTravellerPrices?: number[] | null;
  /**
   * Fixed-deposit sale (yyyy-mm-dd): the balance is one instalment (P1) on
   * this date, whatever the normal schedule allows. The bookings carry the
   * same date as their Installment Dates Override.
   */
  saleBalanceDueDate?: string | null;
};

export const useReservationPaymentPlanning = ({
  tourDate,
  selectedPackage,
  selectedDateDetail,
  numberOfPeople,
  depositAmount,
  paymentTerms,
  fetchedPaymentPlanLabel,
  selectedPaymentPlan,
  paymentPlans,
  activePaymentTab,
  setPaymentPlans,
  saleTravellerPrices = null,
  saleBalanceDueDate = null,
}: UseReservationPaymentPlanningOptions) => {
  const fixedBalanceDate = tourDate && saleBalanceDueDate ? saleBalanceDueDate : null;
  const availablePaymentTerm = useMemo(
    () =>
      fixedBalanceDate
        ? { term: "P1", isLastMinute: false, isInvalid: false }
        : getAvailablePaymentTermForDate(tourDate),
    [tourDate, fixedBalanceDate],
  );

  // Black Friday holds price each traveller from their own slot; otherwise the
  // date's custom price or the tour price, as before.
  const selectedTourPrice = useMemo(
    () =>
      saleTravellerPrices?.[activePaymentTab] ??
      ((selectedDateDetail?.customOriginal ?? selectedPackage?.price) || 0),
    [saleTravellerPrices, activePaymentTab, selectedDateDetail, selectedPackage],
  );
  const totalPartyPrice = useMemo(
    () =>
      partyTourCost({
        saleTravellerPrices,
        datePrice: selectedDateDetail?.customOriginal,
        tourPrice: selectedPackage?.price,
        numberOfPeople,
      }),
    [saleTravellerPrices, selectedDateDetail, selectedPackage, numberOfPeople],
  );
  const regularPartyPrice = useMemo(
    () =>
      regularPartyTourCost({
        datePrice: selectedDateDetail?.customOriginal,
        tourPrice: selectedPackage?.price,
        numberOfPeople,
      }),
    [selectedDateDetail, selectedPackage, numberOfPeople],
  );

  const availablePaymentPlans = useMemo<AvailablePaymentPlan[]>(() => {
    if (!availablePaymentTerm.term || availablePaymentTerm.isInvalid) return [];

    if (availablePaymentTerm.isLastMinute) {
      return [
        {
          id: "full_payment",
          type: "full_payment",
          label: "Full Payment Required Within 48hrs",
          description: "Complete payment of remaining balance within 2 days",
          monthsRequired: 1,
          color: "#f59e0b",
          schedule: [],
        },
      ];
    }

    if (fixedBalanceDate) {
      // One plan only: the whole balance on the sale's date.
      return paymentTerms
        .filter((term) => term.monthsRequired === 1)
        .slice(0, 1)
        .map((term) => ({
          id: term.id,
          type: term.paymentPlanType,
          label: fixTermName(term.name),
          description: "Pay the balance in one payment on the sale's due date",
          monthsRequired: 1,
          color: term.color,
          schedule: [
            {
              date: fixedBalanceDate,
              amount: Math.round((totalPartyPrice - depositAmount) * 100) / 100,
            },
          ],
        }));
    }

    const termMap: { [key: string]: number } = { P1: 1, P2: 2, P3: 3, P4: 4 };
    const maxMonths = termMap[availablePaymentTerm.term] || 0;

    return paymentTerms
      .filter((term) => term.monthsRequired && term.monthsRequired <= maxMonths)
      .map((term) => {
        const monthsRequired = term.monthsRequired ?? 0;
        const totalTourPrice = totalPartyPrice;
        return {
          id: term.id,
          type: term.paymentPlanType,
          label: fixTermName(term.name),
          description: getFriendlyDescription(monthsRequired),
          monthsRequired,
          color: term.color,
          schedule: generatePaymentScheduleForMonths({
            tourDate,
            monthsRequired,
            totalTourPrice,
            depositAmount,
          }),
        };
      });
  }, [
    availablePaymentTerm,
    paymentTerms,
    totalPartyPrice,
    tourDate,
    depositAmount,
    fixedBalanceDate,
  ]);

  const selectedPaymentPlanLabel = useMemo(() => {
    if (fetchedPaymentPlanLabel) {
      return fetchedPaymentPlanLabel;
    }
    if (availablePaymentTerm.isLastMinute || selectedPaymentPlan === "full_payment") {
      return "Full Payment";
    }
    return fixTermName(
      paymentTerms.find((p) => p.id === selectedPaymentPlan)?.name || "Selected",
    );
  }, [
    fetchedPaymentPlanLabel,
    availablePaymentTerm,
    selectedPaymentPlan,
    paymentTerms,
  ]);

  // Only the main booker chooses here; guests use their booking status link.
  const allPlansSelected = useMemo(
    () => areAllPaymentPlansSelected(paymentPlans.slice(0, 1), 1),
    [paymentPlans],
  );

  const handleSelectPaymentPlanForActiveTraveler = useCallback(
    (planId: string) => {
      // Display only: each booking's own reservation fee is set on the server.
      const reservationFeePerPerson = depositAmount / numberOfPeople;
      setPaymentPlans((prev) =>
        upsertPaymentPlanAtIndex(prev, activePaymentTab, {
          plan: planId,
          tourCostShare: selectedTourPrice,
          reservationFeeShare: reservationFeePerPerson,
        }),
      );
    },
    [
      depositAmount,
      numberOfPeople,
      setPaymentPlans,
      activePaymentTab,
      selectedTourPrice,
    ],
  );

  return {
    availablePaymentTerm,
    selectedTourPrice,
    totalPartyPrice,
    regularPartyPrice,
    availablePaymentPlans,
    selectedPaymentPlanLabel,
    allPlansSelected,
    handleSelectPaymentPlanForActiveTraveler,
  };
};

