// The reservation form's tour and payment-term catalog: only the fields the
// form uses. Shared by the cached public endpoint (/api/public/catalog) and
// the form's direct-Firestore fallback, so both give the same shape.
import type {
  ReservationPaymentTerm,
  ReservationTourPackage,
} from "@/app/reservation-booking-form/hooks/state/useReservationCatalogState";
import { toDateString } from "@/lib/reservation-pricing";

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");

/* eslint-disable @typescript-eslint/no-explicit-any */
export function mapTourPackageDoc(id: string, payload: any): ReservationTourPackage {
  const name = payload.name ?? payload.title ?? "";

  // Only offer dates the admin has marked available: hidden/inactive travel
  // windows must never be bookable, even via a deep link.
  const availableTravelDates = (payload.travelDates ?? []).filter(
    (t: any) => t?.isAvailable !== false,
  );

  const dates = availableTravelDates
    .map((t: any) => toDateString(t?.startDate))
    .filter(Boolean) as string[];

  const travelDateDetails = availableTravelDates
    .map((t: any) => {
      const parsedDate = toDateString(t?.startDate);
      if (!parsedDate) return null;
      return {
        date: parsedDate,
        customDeposit: t.customDeposit,
        customOriginal: t.customOriginal,
        hasCustomDeposit: t.hasCustomDeposit,
      };
    })
    .filter(Boolean);

  const coverImage =
    payload.media?.coverImage || payload.coverImage || payload.image || null;

  const slugFromPayload = payload.slug || payload.slugified || null;
  return {
    id,
    name,
    slug: slugFromPayload || (name ? slugify(name) : id),
    travelDates: dates,
    travelDateDetails: travelDateDetails as ReservationTourPackage["travelDateDetails"],
    stripePaymentLink: payload.stripePaymentLink,
    status: payload.status || "active",
    isHosted: payload.isHosted === true,
    deposit: payload.pricing?.deposit ?? 250,
    price: payload.pricing?.original ?? 2050,
    coverImage,
    duration: payload.duration || null,
    highlights: payload.details?.highlights || payload.highlights || [],
    destinations: payload.destinations || payload.details?.destinations || [],
    description: payload.description || payload.summary || "",
    region: payload.region || payload.country || "",
    country: payload.country || "",
    rating: payload.rating || 4.8,
    media: payload.media
      ? { coverImage: payload.media.coverImage, gallery: payload.media.gallery }
      : undefined,
  } satisfies ReservationTourPackage;
}

export function mapPaymentTermDoc(id: string, data: any): ReservationPaymentTerm {
  return {
    id,
    name: data.name,
    description: data.description,
    paymentPlanType: data.paymentPlanType,
    monthsRequired: data.monthsRequired,
    monthlyPercentages: data.monthlyPercentages,
    color: data.color,
  } satisfies ReservationPaymentTerm;
}
/* eslint-enable @typescript-eslint/no-explicit-any */

const PLAN_ORDER = [
  "p1_single_installment",
  "p2_two_installments",
  "p3_three_installments",
  "p4_four_installments",
];

export function sortPaymentTerms(terms: ReservationPaymentTerm[]): ReservationPaymentTerm[] {
  return [...terms].sort(
    (a, b) => PLAN_ORDER.indexOf(a.paymentPlanType) - PLAN_ORDER.indexOf(b.paymentPlanType),
  );
}
