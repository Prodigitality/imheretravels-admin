import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { portalSaveField, portalSubmitRequirements } from "@/lib/portal-internal";
import { isEditableKey } from "@/lib/portal-trip-logic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/bookings/{id}/portal/requirements
 *   { action: "save", field: { key, value } } | { action: "submit" }
 * Staff (admin, agent) fill in a traveller's Trip Requirements (portal slice
 * 5f). The portal validates and stores it, tags it as entered by staff and
 * logs it against this staff member.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ success: false, error: "Invalid id" }, { status: 400 });

  const body = (await request.json().catch(() => null)) as { action?: unknown; field?: { key?: unknown; value?: unknown } } | null;
  let r;
  if (body?.action === "submit") r = await portalSubmitRequirements(id, staff.uid);
  else if (body?.action === "save" && isEditableKey(body.field?.key) && body.field && "value" in body.field) {
    r = await portalSaveField(id, staff.uid, body.field.key, body.field.value);
  } else return NextResponse.json({ success: false, error: "Invalid request" }, { status: 400 });

  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, completion: r.completion }, { headers: { "Cache-Control": "no-store" } });
}
