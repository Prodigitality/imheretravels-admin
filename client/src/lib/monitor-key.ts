import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

// Shared secret between admin's /api/monitor/* routes and the iht-monitor
// Cloudflare Worker (header x-monitor-key = Vercel env SALE_MONITOR_KEY).

const digest = (s: string) => createHash("sha256").update(s).digest();

export function monitorKeyMatches(given: string | null): boolean {
  const key = process.env.SALE_MONITOR_KEY;
  if (!key || !given) return false;
  return timingSafeEqual(digest(given), digest(key));
}
