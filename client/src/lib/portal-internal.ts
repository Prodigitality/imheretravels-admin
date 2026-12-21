import "server-only";

/**
 * Server-to-server calls into the customer portal (portal Phase 3b slice 5).
 * The portal owns guest-link tokens; admin asks it to issue or revoke one,
 * after its own requireStaff check.
 *
 * Env: PORTAL_URL (portal origin, e.g. https://imheretravels-portal.vercel.app)
 * and PORTAL_INTERNAL_SECRET (the same value as the portal's).
 */
export type GuestLinkCall =
  | { ok: true; url: string; expiresAt: string }
  | { ok: true; revoked: number }
  | { ok: false; status: number; error: string };

const ERRORS: Record<string, string> = {
  not_found: "The portal can't find this booking",
  trip_closed: "This trip is cancelled or has already started, so a link can't be used",
  unauthorised: "Admin isn't connected to the portal (check PORTAL_INTERNAL_SECRET)",
};

export async function portalGuestLink(action: "issue" | "revoke", bookingId: string, staffId: string): Promise<GuestLinkCall> {
  const base = process.env.PORTAL_URL;
  const secret = process.env.PORTAL_INTERNAL_SECRET;
  if (!base || !secret) return { ok: false, status: 503, error: "Admin isn't connected to the portal (PORTAL_URL / PORTAL_INTERNAL_SECRET not set)" };

  let res: Response;
  try {
    res = await fetch(new URL("/account/api/internal/guest-links", base), {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
      body: JSON.stringify({ action, bookingId, staffId }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return { ok: false, status: 502, error: "Couldn't reach the portal" };
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const code = typeof body?.error === "string" ? body.error : "";
    return { ok: false, status: res.status === 401 ? 502 : res.status, error: ERRORS[code] ?? "The portal refused the request" };
  }
  if (action === "revoke") return { ok: true, revoked: Number(body?.revoked ?? 0) };
  if (typeof body?.url !== "string" || typeof body?.expiresAt !== "string") return { ok: false, status: 502, error: "The portal sent an unexpected reply" };
  return { ok: true, url: body.url, expiresAt: body.expiresAt };
}
