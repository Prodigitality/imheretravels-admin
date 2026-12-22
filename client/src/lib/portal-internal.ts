import "server-only";

import { fieldProblem, submitProblem } from "@/lib/portal-trip-logic";
import type { PortalCompletion } from "@/types/portal-trip";

/**
 * Server-to-server calls into the customer portal (portal Phase 3b slice 5).
 * The portal owns guest-link tokens and the Trip Requirements rules; admin
 * asks it to act, after its own requireStaff check, and names the staff member.
 *
 * Env: PORTAL_URL (portal origin, e.g. https://imheretravels-portal.vercel.app)
 * and PORTAL_INTERNAL_SECRET (the same value as the portal's).
 */
export type GuestLinkCall =
  | { ok: true; url: string; expiresAt: string }
  | { ok: true; revoked: number }
  | { ok: false; status: number; error: string };

export type RequirementsCall = { ok: true; completion: PortalCompletion } | { ok: false; status: number; error: string };

const ERRORS: Record<string, string> = {
  not_found: "The portal can't find this booking",
  trip_closed: "This trip is cancelled or has already started, so a link can't be used",
  read_only: "This trip is cancelled or has ended, so its details can't be changed",
  unauthorised: "Admin isn't connected to the portal (check PORTAL_INTERNAL_SECRET)",
  too_large: "That file is over 4 MB",
  bad_type: "Use a JPG, PNG or PDF",
  empty: "That file is empty",
  rate_limited: "Too many changes in a short time. Wait a few minutes and try again",
};

type Raw = { ok: true; body: Record<string, unknown> } | { ok: false; status: number; code: string; body: Record<string, unknown> | null; error: string };

async function callPortal(path: string, body: string | FormData): Promise<Raw> {
  const base = process.env.PORTAL_URL;
  const secret = process.env.PORTAL_INTERNAL_SECRET;
  if (!base || !secret) {
    return { ok: false, status: 503, code: "", body: null, error: "Admin isn't connected to the portal (PORTAL_URL / PORTAL_INTERNAL_SECRET not set)" };
  }
  let res: Response;
  try {
    res = await fetch(new URL(path, base), {
      method: "POST",
      // FormData sets its own multipart content type.
      headers: { authorization: `Bearer ${secret}`, ...(typeof body === "string" ? { "content-type": "application/json" } : {}) },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { ok: false, status: 502, code: "", body: null, error: "Couldn't reach the portal" };
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && json) return { ok: true, body: json };
  if (res.ok) return { ok: false, status: 502, code: "", body: null, error: "The portal sent an unexpected reply" };
  const code = res.status === 429 ? "rate_limited" : typeof json?.error === "string" ? json.error : "";
  // A 401 here is admin's misconfiguration, not the staff member's sign-in.
  return { ok: false, status: res.status === 401 ? 502 : res.status, code, body: json, error: ERRORS[code] ?? "The portal refused the request" };
}

export async function portalGuestLink(action: "issue" | "revoke", bookingId: string, staffId: string): Promise<GuestLinkCall> {
  const r = await callPortal("/account/api/internal/guest-links", JSON.stringify({ action, bookingId, staffId }));
  if (!r.ok) return { ok: false, status: r.status, error: r.error };
  if (action === "revoke") return { ok: true, revoked: Number(r.body.revoked ?? 0) };
  if (typeof r.body.url !== "string" || typeof r.body.expiresAt !== "string") return { ok: false, status: 502, error: "The portal sent an unexpected reply" };
  return { ok: true, url: r.body.url, expiresAt: r.body.expiresAt };
}

const completion = (body: Record<string, unknown>): RequirementsCall => {
  const c = body.completion;
  return c === "ready" || c === "in_progress" || c === "not_started"
    ? { ok: true, completion: c }
    : { ok: false, status: 502, error: "The portal sent an unexpected reply" };
};

/** Staff save one Trip Requirements field for the traveller (portal slice 5f). */
export async function portalSaveField(bookingId: string, staffId: string, key: string, value: unknown): Promise<RequirementsCall> {
  const r = await callPortal("/account/api/internal/trip-requirements", JSON.stringify({ action: "save", bookingId, staffId, field: { key, value } }));
  if (r.ok) return completion(r.body);
  if (r.code === "invalid_value") return { ok: false, status: 400, error: fieldProblem(key) };
  return { ok: false, status: r.status, error: r.error };
}

/** Staff submit the traveller's details once everything required is there. */
export async function portalSubmitRequirements(bookingId: string, staffId: string): Promise<RequirementsCall> {
  const r = await callPortal("/account/api/internal/trip-requirements", JSON.stringify({ action: "submit", bookingId, staffId }));
  if (r.ok) return completion(r.body);
  if (r.code === "incomplete") return { ok: false, status: 422, error: submitProblem(r.body?.detail) };
  return { ok: false, status: r.status, error: r.error };
}

/** Staff upload the traveller's passport copy; the portal checks, stores and logs it. */
export async function portalUploadPassport(bookingId: string, staffId: string, file: Blob): Promise<RequirementsCall> {
  const form = new FormData();
  form.set("bookingId", bookingId);
  form.set("staffId", staffId);
  form.set("file", file, "passport");
  const r = await callPortal("/account/api/internal/trip-requirements/passport", form);
  if (r.ok) return completion(r.body);
  return { ok: false, status: r.status, error: r.error };
}

export type UnsubscribeCall =
  | { ok: true; suppressed: "added" | "already"; account: "withdrawn" | "already_no" | "none" }
  | { ok: false; status: number; error: string };

/**
 * Someone used the unsubscribe link in an abandoned-booking follow-up. The
 * portal adds the address to the shared suppression list and withdraws a
 * portal account's marketing consent, so its preference centre agrees.
 */
export async function portalRecordUnsubscribe(email: string): Promise<UnsubscribeCall> {
  const r = await callPortal("/account/api/internal/marketing-unsubscribe", JSON.stringify({ email, source: "admin_follow_up" }));
  if (!r.ok) return { ok: false, status: r.status, error: r.error };
  const { suppressed, account } = r.body;
  if ((suppressed !== "added" && suppressed !== "already") || (account !== "withdrawn" && account !== "already_no" && account !== "none")) {
    return { ok: false, status: 502, error: "The portal sent an unexpected reply" };
  }
  return { ok: true, suppressed, account };
}
