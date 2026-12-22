import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { listStaffTasks } from "@/lib/staff-tasks-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/staff-tasks: work the customer portal raised for staff, newest first. */
export async function GET(request: NextRequest) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });

  try {
    const { tasks, truncated } = await listStaffTasks();
    return NextResponse.json({ success: true, data: tasks, truncated }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[staff-tasks] list failed", error);
    return NextResponse.json({ success: false, error: "Failed to load tasks" }, { status: 500 });
  }
}
