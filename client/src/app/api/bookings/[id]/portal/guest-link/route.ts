import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { portalGuestLink } from "@/lib/portal-internal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/bookings/{id}/portal/guest-link { action: "issue" | "revoke" }
 * Staff (admin, agent) create or end the traveller's guest link. The portal
 * issues it and logs it against this staff member; the URL is returned once
 * and stored nowhere.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ success: false, error: "Invalid id" }, { status: 400 });

  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  if (body?.action !== "issue" && body?.action !== "revoke") {
    return NextResponse.json({ success: false, error: "Invalid action" }, { status: 400 });
  }

  const r = await portalGuestLink(body.action, id, staff.uid);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r }, { headers: { "Cache-Control": "no-store" } });
}
