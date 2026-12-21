"use client";

import { useEffect, useState } from "react";
import { ExternalLink, FileCheck2, Link2, Loader2, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { staffFetch } from "@/lib/staff-fetch";
import { reminderLabel } from "@/lib/portal-trip-logic";
import type { PortalTrip } from "@/types/portal-trip";

const COMPLETION: Record<PortalTrip["completion"], { label: string; className: string }> = {
  ready: { label: "Ready", className: "bg-green-100 text-green-800" },
  in_progress: { label: "In progress", className: "bg-amber-100 text-amber-800" },
  not_started: { label: "Not started", className: "bg-muted text-muted-foreground" },
};

const SOURCE: Record<string, string> = { travel_profile: "from Travel Profile", profile: "from profile", booking: "from booking" };

const fmt = (iso: string | null, withTime = false) =>
  iso
    ? new Date(iso.length === 10 ? `${iso}T00:00:00Z` : iso).toLocaleString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
        timeZone: iso.length === 10 ? "UTC" : undefined,
      })
    : "—";

/**
 * Portal Trip Requirements for one booking (portal Phase 3b, slice 5):
 * what the traveller has given, the passport copy (each view logged),
 * the guest link and the reminders. Read-only.
 */
export default function PortalTripCard({ bookingId }: { bookingId: string }) {
  const [data, setData] = useState<PortalTrip | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const [passportError, setPassportError] = useState<string | null>(null);
  // Viewers (read-only role) get 403: no card at all (05 L4: admin and ops only).
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    staffFetch(`/api/bookings/${encodeURIComponent(bookingId)}/portal`)
      .then(async (res) => {
        const body = await res.json().catch(() => null);
        if (!live) return;
        if (res.status === 403) return setHidden(true);
        if (!res.ok || !body?.success) setError(body?.error ?? "Couldn't load portal details");
        else setData(body.data as PortalTrip);
      })
      .catch(() => live && setError("Couldn't load portal details"));
    return () => {
      live = false;
    };
  }, [bookingId]);

  async function viewPassport() {
    setOpening(true);
    setPassportError(null);
    // Open the tab now (a later window.open after await is blocked as a pop-up).
    const tab = window.open("about:blank", "_blank");
    try {
      const res = await staffFetch(`/api/bookings/${encodeURIComponent(bookingId)}/portal/passport`, { method: "POST" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? "Could not open the passport");
      if (tab) {
        tab.opener = null;
        tab.location.href = body.url;
      } else window.location.assign(body.url);
    } catch (e) {
      tab?.close();
      setPassportError(e instanceof Error ? e.message : "Could not open the passport");
    } finally {
      setOpening(false);
    }
  }

  if (hidden) return null;
  return (
    <Card className="bg-background shadow-sm" data-testid="portal-trip-card">
      <CardHeader className="pb-2">
        <CardTitle className="flex flex-wrap items-center gap-2 text-sm sm:text-base">
          <ShieldCheck className="h-4 w-4 text-crimson-red" />
          Portal: Trip Requirements
          {data && <Badge className={`border-0 ${COMPLETION[data.completion].className}`}>{COMPLETION[data.completion].label}</Badge>}
          {data?.linkedToAccount && <Badge variant="outline">Portal account</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!data && !error && (
          <p className="flex items-center gap-2 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </p>
        )}
        {error && <p className="text-red-700">{error}</p>}
        {data && (
          <>
            <p className="text-muted-foreground">
              Due {fmt(data.dueDate)}
              {data.submittedAt && <> · submitted {fmt(data.submittedAt, true)}</>}
              {data.updatedAt && <> · last change {fmt(data.updatedAt, true)}</>}
            </p>

            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
              {data.fields.map((f) => (
                <div key={f.key}>
                  <dt className="text-xs uppercase text-muted-foreground">{f.label}</dt>
                  <dd className="font-medium break-words">
                    {f.value || <span className="text-muted-foreground">Not given</span>}
                    {f.value && f.source !== "customer" && (
                      <span className="ml-1 text-xs text-muted-foreground">
                        ({SOURCE[f.source] ?? f.source}
                        {f.confirmed ? ", confirmed" : ", not confirmed"})
                      </span>
                    )}
                  </dd>
                </div>
              ))}
            </dl>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
              <div className="flex items-start gap-2">
                <FileCheck2 className="mt-0.5 h-4 w-4 text-crimson-red" />
                <div>
                  <p className="font-semibold">Passport copy</p>
                  <p className="text-muted-foreground">
                    {data.passport.state === "held" &&
                      `Uploaded ${fmt(data.passport.uploadedAt, true)}${data.passport.fromSavedCopy ? " (from their saved copy)" : ""}. Deleted on ${fmt(data.passport.deleteOn)}.`}
                    {data.passport.state === "none" && "Not uploaded yet."}
                    {data.passport.state === "deleted_after_trip" && "Deleted after the trip (retention)."}
                  </p>
                  {passportError && <p className="text-red-700">{passportError}</p>}
                </div>
              </div>
              {data.passport.state === "held" && (
                <Button size="sm" variant="outline" onClick={viewPassport} disabled={opening}>
                  {opening ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ExternalLink className="mr-1 h-4 w-4" />}
                  View passport
                </Button>
              )}
            </div>
            {data.passport.state === "held" && (
              <p className="-mt-2 text-xs text-muted-foreground">Each view is logged with your name. The link works for 5 minutes.</p>
            )}

            <div className="flex items-start gap-2">
              <Link2 className="mt-0.5 h-4 w-4 text-crimson-red" />
              <div>
                <p className="font-semibold">Guest link</p>
                <p className="text-muted-foreground">
                  {!data.guestLink && (data.linkedToAccount ? "None needed: they use their portal account." : "None issued.")}
                  {data.guestLink && (
                    <>
                      {data.guestLink.state === "live" ? "Live" : data.guestLink.state === "expired" ? "Expired" : "Revoked"} · issued{" "}
                      {fmt(data.guestLink.issuedAt)} by {data.guestLink.issuedBy} · expires {fmt(data.guestLink.expiresAt)} ·{" "}
                      {data.guestLink.firstOpenedAt ? `last opened ${fmt(data.guestLink.lastOpenedAt ?? data.guestLink.firstOpenedAt, true)}` : "never opened"}
                    </>
                  )}
                </p>
              </div>
            </div>

            <p className="text-muted-foreground">
              Reminders sent: {data.remindersSent.length ? data.remindersSent.map(reminderLabel).join(", ") : "none"}
              {data.overdueTask && <> · overdue task {data.overdueTask.status}</>}
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
