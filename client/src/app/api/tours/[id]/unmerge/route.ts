import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { adminDb } from "@/lib/firebase-admin-db";
import { revalidateWww } from "@/lib/revalidate-www";
import { MergeError, unmergeTour } from "@/lib/tour-merge";

export const runtime = "nodejs";

/**
 * POST /api/tours/[id]/unmerge — undo merging this tour into its main tour.
 * The tour comes back as a draft. See src/lib/tour-merge.ts.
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
    const result = await unmergeTour(adminDb(), id);
    await revalidateWww();
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof MergeError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error("Error unmerging tour:", error);
    return NextResponse.json({ success: false, error: "Failed to unmerge tour" }, { status: 500 });
  }
}
