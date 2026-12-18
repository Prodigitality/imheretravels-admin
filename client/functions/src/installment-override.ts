/**
 * True when a booking's "Installment Dates Override" holds at least one valid
 * yyyy-mm-dd date (comma-separated). Such a booking's dates are set by hand or
 * by a fixed-deposit sale (Christmas Sale 2026: one balance date for every
 * tour), so the usual "full balance 2 months before departure" deadline does
 * not apply and the emails must not state it.
 */
export function hasInstallmentDatesOverride(override: unknown): boolean {
  if (typeof override !== "string") return false;
  return override
    .split(",")
    .map((s) => s.trim())
    .some((s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(`${s}T00:00:00Z`)));
}
