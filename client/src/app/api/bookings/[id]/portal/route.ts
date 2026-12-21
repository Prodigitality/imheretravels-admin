import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { getPortalTrip } from "@/lib/portal-trip-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** GET /api/bookings/{id}/portal: the traveller's portal Trip Requirements, for staff (not viewers). */
export async function GET(request: NextRequest, { params }: Ctx) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ success: false, error: "Invalid id" }, { status: 400 });

  try {
    const data = await getPortalTrip(id);
    if (!data) return NextResponse.json({ success: false, error: "Booking not found" }, { status: 404 });
    return NextResponse.json({ success: true, data }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[portal-trip] load failed", error);
    return NextResponse.json({ success: false, error: "Failed to load portal details" }, { status: 500 });
  }
}
