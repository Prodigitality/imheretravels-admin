import { NextRequest, NextResponse } from "next/server";
import { requireStaff } from "@/lib/require-staff";
import { defaultSaleId, getSaleReport, listSalesForReport } from "@/lib/sale/sale-report";

/**
 * GET /api/reports/sale[?saleId=…] — Reports → Sale report.
 * Staff only (not read-only viewers): it lists customers' names, emails and
 * phone numbers. Without saleId it picks the live sale, else the next one.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const staff = await requireStaff(request.headers.get("authorization"));
  if (!staff.ok) {
    return NextResponse.json({ success: false, error: staff.error }, { status: staff.status });
  }
  try {
    const now = Date.now();
    const sales = await listSalesForReport(now);
    const wanted = request.nextUrl.searchParams.get("saleId");
    const saleId = wanted && sales.some((s) => s.id === wanted) ? wanted : defaultSaleId(sales);
    const report = saleId ? await getSaleReport(saleId, now) : null;
    return NextResponse.json({ success: true, sales, report }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("[sale-report] failed", error);
    return NextResponse.json({ success: false, error: "Couldn't load the sale report" }, { status: 500 });
  }
}
