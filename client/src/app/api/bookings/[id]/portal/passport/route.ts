import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { openTripPassport } from "@/lib/portal-trip-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/bookings/{id}/portal/passport: a 5-minute URL for this trip's
 * passport copy. POST because every call is logged as a view (05 L4).
 * Admin and agent only; viewers are refused by requireStaff.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ success: false, error: "Invalid id" }, { status: 400 });

  try {
    const r = await openTripPassport(id, staff.uid);
    if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
    return NextResponse.json({ success: true, url: r.url, expiresAt: r.expiresAt }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[portal-trip] passport view failed", error);
    return NextResponse.json({ success: false, error: "Could not open the passport" }, { status: 500 });
  }
}
