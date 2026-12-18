export const hasPaymentIdParam = (search: string): boolean => {
  try {
    return new URLSearchParams(search).has("paymentid");
  } catch {
    return false;
  }
};

export const getQueryParam = (
  search: string,
  key: "tour" | "tourdate" | "paymentid",
): string | null => {
  try {
    return new URLSearchParams(search).get(key);
  } catch {
    return null;
  }
};

export const buildUrlWithQueryParam = ({
  pathname,
  search,
  key,
  value,
}: {
  pathname: string;
  search: string;
  key: "tour" | "tourdate" | "paymentid";
  value: string | null;
}): string => {
  const params = new URLSearchParams(search);
  if (value) {
    params.set(key, String(value));
  } else {
    params.delete(key);
  }

  const next = params.toString();
  return next ? `${pathname}?${next}` : pathname;
};

/** Where useSaleHold keeps the sale hold for this tab. */
export const SALE_HOLD_STORAGE_KEY = "iht_sale_hold";

/**
 * The form's address once a reservation draft exists. Besides the draft id it
 * carries `resume=1`, so a reload lands back on the saved step, and the sale
 * hold, so the countdown comes back. Phones often reload a tab after the
 * browser was in the background or closed, and that can lose the tab's
 * sessionStorage, so the address has to be enough on its own.
 */
export const buildPaymentIdUrl = (
  pathname: string,
  paymentDocId: string,
  search: string,
  storedHold?: string | null,
): string => {
  const params = new URLSearchParams();
  params.set("paymentid", paymentDocId);
  params.set("resume", "1");
  let hold: string | null = null;
  try {
    hold = new URLSearchParams(search).get("hold");
  } catch {}
  hold = hold || storedHold || null;
  if (hold) params.set("hold", hold);
  return `${pathname}?${params.toString()}`;
};

/** The hold this tab remembers, if any (sessionStorage can be unavailable). */
export const readStoredSaleHold = (): string | null => {
  try {
    return sessionStorage.getItem(SALE_HOLD_STORAGE_KEY);
  } catch {
    return null;
  }
};
