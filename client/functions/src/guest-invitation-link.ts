/**
 * Which link a guest invitation email carries (customer portal slice 5d,
 * portal docs/05 P8 A "run both in parallel").
 *
 * `config/guest-invitation.portalFromTourDate` ("YYYY-MM-DD") is the cutover:
 * tours departing on or after it get a personal portal link; earlier tours
 * keep the Google Form, so everyone on one departure uses the same system.
 * Unset (the default) = the Form for everyone, exactly as before.
 *
 * The portal link comes from the portal's internal route (it owns the
 * tokens). If that fails, the caller must NOT fall back to the Form for a
 * portal tour: that would split the trip across two systems.
 *
 * Env, needed only once the date is set: PORTAL_URL, PORTAL_INTERNAL_SECRET
 * (same value as the portal's).
 */
import { Timestamp } from "firebase-admin/firestore";

export const FORM_LINK =
  "https://docs.google.com/forms/d/e/1FAIpQLSdwCccoJRIcxpBQYxjs1fZPpqsMpzXDFyQfLdIKr3g-lPvwEg/viewform";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The booking's tour date as "YYYY-MM-DD", from a Timestamp or an ISO-like string. */
export function tourDay(v: unknown): string | null {
  if (v instanceof Timestamp) return v.toDate().toISOString().slice(0, 10);
  const t = v as { toDate?: () => Date } | null;
  if (t && typeof t.toDate === "function") return t.toDate().toISOString().slice(0, 10);
  if (typeof v === "string") {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
    if (m) return m[1]!;
  }
  return null;
}

/**
 * True when this tour goes through the portal. A tour with no readable date
 * stays on the Form: never guess a trip onto the new system.
 */
export function usesPortal(tourDate: string | null, portalFromTourDate: unknown): boolean {
  if (typeof portalFromTourDate !== "string" || !ISO_DAY.test(portalFromTourDate)) return false;
  if (!tourDate || !ISO_DAY.test(tourDate)) return false;
  return tourDate >= portalFromTourDate;
}

export class PortalLinkError extends Error {}

/** A fresh portal guest link for one traveller's booking (any older live link is superseded). */
export async function portalInvitationLink(bookingDocumentId: string, jobId: string): Promise<string> {
  const base = process.env.PORTAL_URL;
  const secret = process.env.PORTAL_INTERNAL_SECRET;
  if (!base || !secret) throw new PortalLinkError("PORTAL_URL / PORTAL_INTERNAL_SECRET not set");
  const res = await fetch(new URL("/account/api/internal/guest-links", base), {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
    body: JSON.stringify({ action: "issue", bookingId: bookingDocumentId, jobId }),
    signal: AbortSignal.timeout(20_000),
  }).catch((e: unknown) => {
    throw new PortalLinkError(`portal unreachable: ${String(e)}`);
  });
  const body = (await res.json().catch(() => null)) as { url?: unknown; error?: unknown } | null;
  if (!res.ok || typeof body?.url !== "string") {
    throw new PortalLinkError(`portal refused (${res.status} ${typeof body?.error === "string" ? body.error : ""})`);
  }
  return body.url;
}

/** The link for this booking's invitation, and which system it points at. */
export async function invitationLink(
  booking: { tourDate?: unknown },
  bookingDocumentId: string,
  config: { portalFromTourDate?: unknown } | undefined,
  jobId: string,
): Promise<{ link: string; via: "form" | "portal" }> {
  if (!usesPortal(tourDay(booking.tourDate), config?.portalFromTourDate)) return { link: FORM_LINK, via: "form" };
  return { link: await portalInvitationLink(bookingDocumentId, jobId), via: "portal" };
}
