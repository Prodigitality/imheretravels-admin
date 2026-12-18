"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Check, Download, ExternalLink, Info, RefreshCw, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { csvDateStamp, downloadCsv, toCsv } from "@/lib/csv-export";
import { staffFetch } from "@/lib/staff-fetch";
import type {
  SalePhase,
  SaleReport as Report,
  SaleReportHold,
  SaleReportOption,
  SaleReportReservation,
} from "@/types/sale-report";

/**
 * Reports → Sale report. Live while a sale is open: refreshes every 30 s
 * (paused while the tab is hidden). All times are UK time, like the sale.
 */

const REFRESH_MS = 30_000;

const gbp = (n: number) =>
  `£${n.toLocaleString("en-GB", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;

function ukTime(isoTime: string | null, withDate = true): string {
  if (!isoTime) return "–";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    ...(withDate ? { weekday: "short", day: "numeric", month: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(isoTime));
}

function longDate(day: string | null): string {
  if (!day) return "–";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day}T12:00:00Z` : day);
  if (Number.isNaN(d.getTime())) return day;
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric" }).format(d);
}

const PHASE: Record<SalePhase, { label: string; className: string }> = {
  live: { label: "Live now", className: "bg-spring-green/15 text-spring-green border-spring-green/30" },
  scheduled: { label: "Starts soon", className: "bg-sunglow-yellow/15 text-vivid-orange border-vivid-orange/30" },
  closed: { label: "Closed", className: "bg-muted text-muted-foreground" },
  draft: { label: "Draft", className: "bg-muted text-muted-foreground" },
};

const STAGE: Record<SaleReportHold["stage"], string> = {
  form: "Didn't reach payment",
  payment_step: "Reached payment, didn't pay",
  pressed_pay: "Pressed Pay, not completed",
};

const ENDED: Record<NonNullable<SaleReportHold["endedHow"]>, string> = {
  ran_out: "Hold ran out",
  let_go: "Let it go",
  admin_release: "Released by admin",
};

async function loadReport(saleId: string | null): Promise<{ sales: SaleReportOption[]; report: Report | null }> {
  const res = await staffFetch(`/api/reports/sale${saleId ? `?saleId=${encodeURIComponent(saleId)}` : ""}`);
  const data = await res.json();
  if (!res.ok || !data.success) throw new Error(data.error || "Couldn't load the sale report");
  return { sales: data.sales, report: data.report };
}

function Tick({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      title={`${label}: ${ok ? "yes" : "no"}`}
      className={`inline-flex items-center gap-0.5 text-xs ${ok ? "text-spring-green" : "text-crimson-red"}`}
    >
      {ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
      {label}
    </span>
  );
}

function exportReservations(report: Report) {
  const rows = report.reservations;
  const csv = toCsv<SaleReportReservation>(rows, [
    { header: "Paid at (UK)", value: (r) => ukTime(r.paidAt) },
    { header: "Travellers", value: (r) => r.names.join(" + ") },
    { header: "Email", value: (r) => r.email },
    { header: "WhatsApp", value: (r) => r.whatsApp ?? "" },
    { header: "Tour", value: (r) => r.tourName },
    { header: "Tour date", value: (r) => r.tourDate ?? "" },
    { header: "People", value: (r) => r.travellers },
    { header: "Sale price (GBP)", value: (r) => r.saleValueGBP },
    { header: "Paid at checkout (GBP)", value: (r) => r.paidTodayGBP },
    { header: "Balance (GBP)", value: (r) => r.balanceGBP },
    { header: "Balance due", value: (r) => r.balanceDueDate ?? "" },
    { header: "Booking IDs", value: (r) => r.bookings.map((b) => b.bookingId).join(" ") },
    { header: "Plan", value: (r) => r.bookings.map((b) => b.plan ?? "none").join(" ") },
    { header: "Source", value: (r) => r.source ?? "" },
  ]);
  downloadCsv(`${report.sale.slug || "sale"}-reservations-${csvDateStamp()}.csv`, csv);
}

function exportHolds(report: Report) {
  const rows = report.holds.filter((h) => h.state !== "on_hold");
  const csv = toCsv<SaleReportHold>(rows, [
    { header: "Held at (UK)", value: (h) => ukTime(h.createdAt) },
    { header: "Email", value: (h) => h.email },
    { header: "Tour", value: (h) => h.tourName },
    { header: "People", value: (h) => h.travellers },
    { header: "What happened", value: (h) => (h.state === "refunded" ? "Paid too late, refunded" : `${h.endedHow ? ENDED[h.endedHow] : ""}; ${STAGE[h.stage]}`) },
    { header: "Source", value: (h) => h.source ?? "" },
  ]);
  downloadCsv(`${report.sale.slug || "sale"}-unpaid-holds-${csvDateStamp()}.csv`, csv);
}

export default function SaleReport() {
  const [saleId, setSaleId] = useState<string | null>(null);
  const [sales, setSales] = useState<SaleReportOption[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    try {
      const data = await loadReport(saleId);
      setSales(data.sales);
      setReport(data.report);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load the sale report");
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [saleId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Auto-refresh while the sale is live or about to start, and the tab is visible.
  const phase = report?.sale.phase;
  useEffect(() => {
    if (phase !== "live" && phase !== "scheduled") return;
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const id = window.setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [phase, refresh]);

  const t = report?.totals;
  const unpaid = report?.holds.filter((h) => h.state !== "on_hold") ?? [];
  const onHold = report?.holds.filter((h) => h.state === "on_hold") ?? [];

  const cards = [
    {
      title: "Reservations",
      value: t ? String(t.reservations) : null,
      hint: t ? `${t.travellers} traveller${t.travellers === 1 ? "" : "s"}` : "",
    },
    {
      title: "Taken at checkout",
      value: t ? gbp(t.depositsGBP) : null,
      hint: report?.sale.depositGBP ? `${gbp(report.sale.depositGBP)} deposit per traveller` : "Reservation fees",
    },
    {
      title: "Balances to collect",
      value: t ? gbp(t.balancesGBP) : null,
      hint: report?.sale.balanceDueDate ? `Due ${longDate(report.sale.balanceDueDate)}` : "Per each booking's payment plan",
    },
    {
      title: "Slots sold",
      value: t ? `${t.slotsSold} / ${t.slotsTotal}` : null,
      hint: t ? `${t.slotsHeld} on hold now · ${t.slotsFree} free` : "",
    },
    {
      title: "Unpaid holds",
      value: t ? String(t.unpaidHolds) : null,
      hint: t?.conflicts ? `${t.conflicts} paid too late (refunded)` : "People to follow up",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold text-foreground">{report?.sale.name ?? "Sale report"}</h1>
            {report && (
              <Badge variant="outline" className={PHASE[report.sale.phase].className}>
                {PHASE[report.sale.phase].label}
              </Badge>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {report
              ? `${ukTime(report.sale.startAt)} – ${ukTime(report.sale.endAt)} UK` +
                (report.sale.percentOff ? ` · ${report.sale.percentOff}% off` : "") +
                (report.sale.depositGBP ? ` · ${gbp(report.sale.depositGBP)} deposit` : "")
              : "Slots, reservations, money taken and unpaid holds for a sale"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sales.length > 1 && (
            <select
              aria-label="Sale"
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
              value={report?.sale.id ?? ""}
              onChange={(e) => setSaleId(e.target.value)}
            >
              {sales.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.phase === "live" ? " (live)" : s.phase === "scheduled" ? " (scheduled)" : ""}
                </option>
              ))}
            </select>
          )}
          <Button size="sm" variant="outline" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
          {report?.sale.slug && (
            <Button size="sm" variant="outline" asChild>
              <a href={`https://www.imheretravels.com/${report.sale.slug}`} target="_blank" rel="noreferrer">
                <ExternalLink className="mr-2 h-4 w-4" />
                Sale page
              </a>
            </Button>
          )}
        </div>
      </div>

      {error && (
        <p className="rounded-md border border-crimson-red/30 bg-crimson-red/10 p-3 text-sm text-crimson-red">{error}</p>
      )}

      {report && (
        <p className="flex items-start gap-2 rounded-md border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Updated {ukTime(report.generatedAt, false)} UK
            {report.sale.phase === "live" || report.sale.phase === "scheduled" ? ", refreshes every 30 seconds" : ""}.
            Times are UK time. A duo or group is one reservation; slots count travellers.
          </span>
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {cards.map((card) => (
          <Card key={card.title}>
            <CardHeader className="pb-1">
              <CardTitle className="text-xs font-medium text-muted-foreground">{card.title}</CardTitle>
            </CardHeader>
            <CardContent>
              {card.value == null ? <Skeleton className="h-7 w-16" /> : <div className="text-2xl font-bold">{card.value}</div>}
              <p className="text-xs text-muted-foreground">{card.hint}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* By tour */}
      <Card>
        <CardHeader>
          <CardTitle>By tour</CardTitle>
          <CardDescription>Live slot counts. A hold frees its slots when it runs out.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {!report ? (
            <Skeleton className="h-40 w-full" />
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Tour</th>
                  <th className="py-2 pr-3 font-medium" title="Red: sold · Orange: on hold · Outline: free">Slots</th>
                  <th className="py-2 pr-3 text-right font-medium">Sold</th>
                  <th className="py-2 pr-3 text-right font-medium">On hold</th>
                  <th className="py-2 pr-3 text-right font-medium">Free</th>
                  <th className="py-2 pr-3 text-right font-medium">Taken at checkout</th>
                  <th className="py-2 text-right font-medium">Sale value</th>
                </tr>
              </thead>
              <tbody>
                {report.tours.map((tour) => (
                  <tr key={tour.tourPackageId} className="border-b last:border-0">
                    <td className="py-2 pr-3 font-medium">
                      {tour.name}
                      {tour.total > 0 && tour.sold === tour.total && (
                        <Badge variant="outline" className="ml-2 border-crimson-red/30 text-crimson-red">
                          Sold out
                        </Badge>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex gap-0.5" aria-hidden>
                        {Array.from({ length: tour.total }, (_, i) => (
                          <span
                            key={i}
                            className={`h-3 w-3 rounded-sm ${
                              i < tour.sold
                                ? "bg-crimson-red"
                                : i < tour.sold + tour.held
                                  ? "bg-vivid-orange"
                                  : "border border-muted-foreground/50 bg-muted-foreground/15"
                            }`}
                          />
                        ))}
                      </div>
                    </td>
                    <td className="py-2 pr-3 text-right">{tour.sold}</td>
                    <td className="py-2 pr-3 text-right">{tour.held}</td>
                    <td className="py-2 pr-3 text-right">{tour.free}</td>
                    <td className="py-2 pr-3 text-right">{tour.depositsGBP ? gbp(tour.depositsGBP) : "–"}</td>
                    <td className="py-2 text-right">{tour.saleValueGBP ? gbp(tour.saleValueGBP) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* Reservations */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
          <div>
            <CardTitle>Reservations</CardTitle>
            <CardDescription>Paid at checkout, newest first. Each traveller has their own booking.</CardDescription>
          </div>
          <Button size="sm" variant="outline" disabled={!report?.reservations.length} onClick={() => report && exportReservations(report)}>
            <Download className="mr-2 h-4 w-4" />
            CSV
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {!report ? (
            <Skeleton className="h-24 w-full" />
          ) : report.reservations.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No reservations yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Paid (UK)</th>
                  <th className="py-2 pr-3 font-medium">Travellers</th>
                  <th className="py-2 pr-3 font-medium">Tour</th>
                  <th className="py-2 pr-3 text-right font-medium">Paid</th>
                  <th className="py-2 pr-3 text-right font-medium">Balance</th>
                  <th className="py-2 font-medium">Bookings</th>
                </tr>
              </thead>
              <tbody>
                {report.reservations.map((r) => (
                  <tr key={r.holdId} className="border-b align-top last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{ukTime(r.paidAt)}</td>
                    <td className="py-2 pr-3">
                      <div className="font-medium">{r.names.join(" + ")}</div>
                      <div className="text-xs text-muted-foreground">
                        {r.email}
                        {r.whatsApp ? ` · ${r.whatsApp}` : ""}
                      </div>
                      {r.source && <div className="text-xs text-muted-foreground">via {r.source}</div>}
                    </td>
                    <td className="py-2 pr-3">
                      <div>{r.tourName}</div>
                      <div className="text-xs text-muted-foreground">
                        {longDate(r.tourDate)} · {r.travellers} {r.travellers === 1 ? "person" : "people"}
                      </div>
                    </td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right">{gbp(r.paidTodayGBP)}</td>
                    <td className="whitespace-nowrap py-2 pr-3 text-right">
                      {r.balanceGBP > 0 ? (
                        <>
                          {gbp(r.balanceGBP)}
                          <div className="text-xs text-muted-foreground">
                            {r.balanceDueDate ? `due ${longDate(r.balanceDueDate)}` : "per payment plan"}
                          </div>
                        </>
                      ) : (
                        "Paid in full"
                      )}
                    </td>
                    <td className="py-2">
                      {r.bookings.length === 0 ? (
                        <span className="text-xs text-crimson-red">Bookings not created yet</span>
                      ) : (
                        <div className="space-y-1">
                          {r.bookings.map((b) => (
                            <div key={b.docId} className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <Link
                                href={`/bookings?tab=bookings&bookingId=${encodeURIComponent(b.docId)}`}
                                className="font-mono text-xs text-crimson-red hover:underline"
                              >
                                {b.bookingId}
                              </Link>
                              <Tick ok={!!b.plan} label={b.plan ?? "Plan"} />
                              <Tick ok={b.remindersOn} label="Reminders" />
                              <Tick ok={b.confirmationSent} label="Email" />
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* Holds */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between gap-2 space-y-0">
          <div>
            <CardTitle>Holds</CardTitle>
            <CardDescription>
              {onHold.length} holding slots right now. Unpaid holds are people who chose a tour but didn't pay: worth a
              follow-up.
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" disabled={!unpaid.length} onClick={() => report && exportHolds(report)}>
            <Download className="mr-2 h-4 w-4" />
            CSV
          </Button>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {!report ? (
            <Skeleton className="h-24 w-full" />
          ) : report.holds.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No holds yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Held (UK)</th>
                  <th className="py-2 pr-3 font-medium">Email</th>
                  <th className="py-2 pr-3 font-medium">Tour</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 font-medium">How far</th>
                </tr>
              </thead>
              <tbody>
                {report.holds.map((h) => (
                  <tr key={h.holdId} className="border-b align-top last:border-0">
                    <td className="whitespace-nowrap py-2 pr-3">{ukTime(h.createdAt)}</td>
                    <td className="py-2 pr-3">
                      {h.email}
                      {h.source && <div className="text-xs text-muted-foreground">via {h.source}</div>}
                    </td>
                    <td className="py-2 pr-3">
                      {h.tourName}
                      <div className="text-xs text-muted-foreground">
                        {h.travellers} {h.travellers === 1 ? "person" : "people"}
                      </div>
                    </td>
                    <td className="py-2 pr-3">
                      {h.state === "on_hold" ? (
                        <Badge variant="outline" className="border-vivid-orange/40 text-vivid-orange">
                          On hold until {ukTime(h.expiresAt, false)}
                        </Badge>
                      ) : h.state === "refunded" ? (
                        <Badge variant="outline" className="border-crimson-red/40 text-crimson-red">
                          Paid too late, refunded
                        </Badge>
                      ) : (
                        <span className="text-muted-foreground">{h.endedHow ? ENDED[h.endedHow] : "Ended"}</span>
                      )}
                    </td>
                    <td className="py-2 text-muted-foreground">{STAGE[h.stage]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
