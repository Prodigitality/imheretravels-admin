import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { adminDb } from "@/lib/firebase-admin-db";
import { revalidateWww } from "@/lib/revalidate-www";
import { MergeError, mergeTours } from "@/lib/tour-merge";

export const runtime = "nodejs";

/**
 * POST /api/tours/[id]/merge — merge other tours into this one (the main tour).
 * Body: { sourceIds: string[] }. See src/lib/tour-merge.ts.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) {
    return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });
  }

  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const sourceIds: string[] = Array.isArray(body?.sourceIds) ? body.sourceIds : [];

    const db = adminDb();
    const u = (await db.collection("users").doc(staff.uid).get()).data() ?? {};
    const actor = [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email || staff.uid;

    const merged = await mergeTours(db, id, sourceIds, actor);
    await revalidateWww();
    return NextResponse.json({ success: true, merged });
  } catch (error) {
    if (error instanceof MergeError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error("Error merging tours:", error);
    return NextResponse.json({ success: false, error: "Failed to merge tours" }, { status: 500 });
  }
}
