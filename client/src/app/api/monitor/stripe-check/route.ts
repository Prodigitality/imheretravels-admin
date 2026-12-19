import { NextResponse, type NextRequest } from "next/server";
import { monitorKeyMatches } from "@/lib/monitor-key";
import { checkStripePayments, MAX_STRIPE_CHECKS, type StripeCheckInput } from "@/lib/sale/monitor-stripe-check";

// Called by the iht-monitor Cloudflare Worker (www/monitor) every minute with
// the successful Stripe payments it saw (read-only Stripe key on its side).
// Body: { payments: [{ id: "pi_…", docId?: "…" }] }
// Reply: { results: { [pi]: { known, recordId?, problem? } } }
// Read-only. Same SALE_MONITOR_KEY as sale-feed; without it, a 404.

export const dynamic = "force-dynamic";

const PI_ID = /^pi_[A-Za-z0-9]{6,64}$/;
const DOC_ID = /^[A-Za-z0-9_-]{1,128}$/;

export async function POST(req: NextRequest) {
  if (!monitorKeyMatches(req.headers.get("x-monitor-key"))) {
    return new NextResponse("Not found", { status: 404 });
  }
  let body: { payments?: unknown };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const list = Array.isArray(body.payments) ? body.payments : [];
  const inputs: StripeCheckInput[] = [];
  for (const p of list.slice(0, MAX_STRIPE_CHECKS)) {
    const id = typeof p?.id === "string" && PI_ID.test(p.id) ? p.id : null;
    if (!id) continue;
    const docId = typeof p?.docId === "string" && DOC_ID.test(p.docId) ? p.docId : null;
    inputs.push({ id, docId });
  }
  try {
    const results = await checkStripePayments(inputs);
    return NextResponse.json({ results }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[stripe-check] failed:", e);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
