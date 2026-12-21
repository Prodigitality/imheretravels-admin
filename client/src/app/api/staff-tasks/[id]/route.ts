import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { staffDisplayName } from "@/lib/partner-applications-server";
import { decideStaffTask } from "@/lib/staff-tasks-server";
import { parseTaskDecision } from "@/lib/staff-tasks-logic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** POST /api/staff-tasks/{id} { action: "done" | "reopen", note? } */
export async function POST(request: NextRequest, { params }: Ctx) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return NextResponse.json({ success: false, error: "Invalid id" }, { status: 400 });

  const decision = parseTaskDecision(await request.json().catch(() => null));
  if ("error" in decision) return NextResponse.json({ success: false, error: decision.error }, { status: 400 });

  try {
    const r = await decideStaffTask(id, decision, { uid: staff.uid, name: await staffDisplayName(staff.uid) });
    if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
    return NextResponse.json({ success: true, status: r.status, changed: r.changed });
  } catch (error) {
    console.error("[staff-tasks] decision failed", error);
    return NextResponse.json({ success: false, error: "Failed to save" }, { status: 500 });
  }
}
