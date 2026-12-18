import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { buildSaleMonitorFeed } from "@/lib/sale/monitor-feed";

// Polled every minute by the iht-monitor Cloudflare Worker (www/monitor), which
// sends new items to Telegram. Returns customer names and emails, so it needs
// the shared SALE_MONITOR_KEY; without it (or with a wrong key) it's a 404.

export const dynamic = "force-dynamic";

const digest = (s: string) => createHash("sha256").update(s).digest();

function keyMatches(given: string | null): boolean {
  const key = process.env.SALE_MONITOR_KEY;
  if (!key || !given) return false;
  return timingSafeEqual(digest(given), digest(key));
}

export async function GET(req: NextRequest) {
  if (!keyMatches(req.headers.get("x-monitor-key"))) {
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
