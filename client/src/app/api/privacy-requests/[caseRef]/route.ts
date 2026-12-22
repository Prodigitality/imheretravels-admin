import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-admin";
import { staffDisplayName } from "@/lib/partner-applications-server";
import { decidePrivacyCase } from "@/lib/privacy-requests-server";
import { isCaseRef, parseCaseDecision } from "@/lib/privacy-requests-logic";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ caseRef: string }> };

/** POST /api/privacy-requests/{caseRef} { action: "start" | "complete" | "decline" | "reopen", outcome?, note? }. Admins only. */
export async function POST(request: NextRequest, { params }: Ctx) {
  const admin = await requireAdmin(request.headers.get("authorization"));
  if (!admin.ok) return NextResponse.json({ success: false, error: admin.error }, { status: admin.status });

  const { caseRef } = await params;
  if (!isCaseRef(caseRef)) return NextResponse.json({ success: false, error: "Invalid case reference" }, { status: 400 });

  const decision = parseCaseDecision(await request.json().catch(() => null));
  if ("error" in decision) return NextResponse.json({ success: false, error: decision.error }, { status: 400 });

  try {
    const r = await decidePrivacyCase(caseRef, decision, { uid: admin.uid, name: await staffDisplayName(admin.uid) });
    if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
    return NextResponse.json({ success: true, data: r.case });
  } catch (error) {
    console.error("[privacy-requests] decision failed", error);
    return NextResponse.json({ success: false, error: "Failed to save" }, { status: 500 });
  }
}
