import { NextResponse, type NextRequest } from "next/server";
import { buildSaleMonitorFeed } from "@/lib/sale/monitor-feed";
import { monitorKeyMatches } from "@/lib/monitor-key";

// Polled every minute by the iht-monitor Cloudflare Worker (www/monitor), which
// sends new items to Telegram. Returns customer names and emails, so it needs
// the shared SALE_MONITOR_KEY; without it (or with a wrong key) it's a 404.

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!monitorKeyMatches(req.headers.get("x-monitor-key"))) {
    return new NextResponse("Not found", { status: 404 });
  }
  try {
    const feed = await buildSaleMonitorFeed(Date.now());
    return NextResponse.json(feed, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[sale-feed] failed:", e);
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
