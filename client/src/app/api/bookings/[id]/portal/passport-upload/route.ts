import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { portalUploadPassport } from "@/lib/portal-internal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** The portal's cap (portal lib/documents MAX_UPLOAD_BYTES); the card shrinks photos to fit. */
const MAX_BYTES = 4 * 1024 * 1024;

/**
 * POST /api/bookings/{id}/portal/passport-upload (multipart `file`)
 * Staff upload a traveller's passport copy (portal slice 5f), e.g. one sent
 * by email. The portal checks the file, stores it with this trip and deletes
 * it 30 days after the trip, as for the traveller's own upload.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ success: false, error: "Invalid id" }, { status: 400 });

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 64 * 1024) {
    return NextResponse.json({ success: false, error: "That file is over 4 MB" }, { status: 413 });
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof Blob)) return NextResponse.json({ success: false, error: "Choose a file" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ success: false, error: "That file is over 4 MB" }, { status: 413 });

  const r = await portalUploadPassport(id, staff.uid, file);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, completion: r.completion }, { headers: { "Cache-Control": "no-store" } });
}
