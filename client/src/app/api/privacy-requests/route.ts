import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/require-admin";
import { listPrivacyCases } from "@/lib/privacy-requests-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/privacy-requests: privacy cases the customer portal opened, newest first. Admins only. */
export async function GET(request: NextRequest) {
  const admin = await requireAdmin(request.headers.get("authorization"));
  if (!admin.ok) return NextResponse.json({ success: false, error: admin.error }, { status: admin.status });

  try {
    const { cases, truncated } = await listPrivacyCases();
    return NextResponse.json({ success: true, data: cases, truncated }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[privacy-requests] list failed", error);
    return NextResponse.json({ success: false, error: "Failed to load privacy requests" }, { status: 500 });
  }
}
