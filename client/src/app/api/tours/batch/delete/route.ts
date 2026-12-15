import { requireStaff } from "@/lib/require-staff";
import { NextRequest, NextResponse } from "next/server";
import {
  db,
  doc,
  getDoc,
  writeBatch,
} from "@/lib/server-firestore";
import { revalidateWww } from "@/lib/revalidate-www";

const TOURS_COLLECTION = "tourPackages";

/**
 * POST /api/tours/batch/delete - Batch delete tours
 */
export async function POST(request: NextRequest) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) {
    return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });
  }

  try {
    const { ids } = await request.json();

    if (!Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { success: false, error: "IDs must be a non-empty array" },
        { status: 400 }
      );
    }

    // Merged tours, and tours with others merged into them, must be unmerged
    // first (see src/lib/tour-merge.ts).
    for (const id of ids) {
      const snap = await getDoc(doc(db, TOURS_COLLECTION, id));
      const data = snap.exists() ? snap.data() : undefined;
      if (data?.mergedInto || (Array.isArray(data?.mergedTours) && data.mergedTours.length > 0)) {
        return NextResponse.json(
          {
            success: false,
            error: `"${data?.name ?? id}" is part of a merge. Unmerge it before deleting.`,
          },
          { status: 409 },
        );
      }
    }

    const batch = writeBatch(db);

    ids.forEach((id) => {
      const docRef = doc(db, TOURS_COLLECTION, id);
      batch.delete(docRef);
    });

    await batch.commit();

    console.log(`✅ Batch deleted ${ids.length} tours`);

    await revalidateWww();

    return NextResponse.json({ success: true, count: ids.length });
  } catch (error) {
    console.error("Error batch deleting tours:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to batch delete tours",
        details: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
