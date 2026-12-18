// Reports → Sale report (lib/sale/sale-report.ts builds it, GET /api/reports/sale serves it).

export type SalePhase = "draft" | "scheduled" | "live" | "closed";

export interface SaleReportOption {
  id: string;
  name: string;
  phase: SalePhase;
  startAt: string | null;
  endAt: string | null;
}

export interface SaleReportSale extends SaleReportOption {
  slug: string;
  percentOff: number | null;
  depositGBP: number | null;
  balanceDueDate: string | null;
}

export interface SaleReportTotals {
  /** Paid reservations (one per checkout; a duo is one reservation, two travellers). */
  reservations: number;
  travellers: number;
  slotsTotal: number;
  slotsSold: number;
  slotsHeld: number;
  slotsFree: number;
  /** Money actually taken at checkout. */
  depositsGBP: number;
  /** Still owed by sale bookings, due on the sale's balance date. */
  balancesGBP: number;
  /** Sale price of everything sold (deposits + balances). */
  saleValueGBP: number;
  /** What the same places cost at full price. */
  originalValueGBP: number;
  activeHolds: number;
  unpaidHolds: number;
  /** Paid after their slots were taken; refunded automatically. */
  conflicts: number;
}

export interface SaleReportTour {
  tourPackageId: string;
  name: string;
  total: number;
  sold: number;
  held: number;
  free: number;
  depositsGBP: number;
  saleValueGBP: number;
}

export interface SaleReportBooking {
  docId: string;
  bookingId: string;
  status: string | null;
  plan: string | null;
  remindersOn: boolean;
  confirmationSent: boolean;
}

export interface SaleReportReservation {
  holdId: string;
  paidAt: string | null;
  names: string[];
  email: string;
  whatsApp: string | null;
  tourName: string;
  tourDate: string | null;
  travellers: number;
  paidTodayGBP: number;
  balanceGBP: number;
  balanceDueDate: string | null;
  saleValueGBP: number;
  bookings: SaleReportBooking[];
  /** "instagram / christmas" style, when the visit had UTMs. */
  source: string | null;
}

/** form: didn't reach payment · payment_step: saw the payment form · pressed_pay: pressed Pay. */
export type SaleHoldStage = "form" | "payment_step" | "pressed_pay";

export interface SaleReportHold {
  holdId: string;
  createdAt: string | null;
  email: string;
  tourName: string;
  travellers: number;
  /** on_hold: still holding slots now · unpaid: ended without paying · refunded: paid too late. */
  state: "on_hold" | "unpaid" | "refunded";
  stage: SaleHoldStage;
  /** For unpaid: ran_out · let_go · admin_release. */
  endedHow: "ran_out" | "let_go" | "admin_release" | null;
  expiresAt: string | null;
  source: string | null;
}

export interface SaleReport {
  generatedAt: string;
  sale: SaleReportSale;
  totals: SaleReportTotals;
  tours: SaleReportTour[];
  reservations: SaleReportReservation[];
  holds: SaleReportHold[];
}
