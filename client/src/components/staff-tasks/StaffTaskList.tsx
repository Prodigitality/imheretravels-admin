"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CheckCircle2, ExternalLink, Inbox, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { staffFetch } from "@/lib/staff-fetch";
import { daysUntil, sortTasks, TASK_TYPES, taskLabel } from "@/lib/staff-tasks-logic";
import type { StaffTask } from "@/types/staff-tasks";

const fmtDay = (d: string | null) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—";
const fmtWhen = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

const NOW: Record<StaffTask["completionNow"], { label: string; className: string }> = {
  ready: { label: "Now ready", className: "bg-green-100 text-green-800" },
  in_progress: { label: "In progress", className: "bg-amber-100 text-amber-800" },
  not_started: { label: "Not started", className: "bg-muted text-muted-foreground" },
};

/** Staff tasks raised by the customer portal (portal slice 5c). */
export default function StaffTaskList() {
  const { toast } = useToast();
  const [tasks, setTasks] = useState<StaffTask[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"open" | "done">("open");
  const [closing, setClosing] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await staffFetch("/api/staff-tasks");
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? "Failed to load tasks");
      setTasks(sortTasks(body.data as StaffTask[]));
      setTruncated(Boolean(body.truncated));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load tasks");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function decide(task: StaffTask, action: "done" | "reopen") {
    setBusy(task.id);
    try {
      const res = await staffFetch(`/api/staff-tasks/${encodeURIComponent(task.id)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, note: action === "done" ? note : null }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? "Failed to save");
      toast({ title: action === "done" ? "Marked done" : "Reopened", description: task.bookingRef || task.tourName });
      setClosing(null);
      setNote("");
      await load();
    } catch (e) {
      toast({ title: "Couldn't save", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setBusy(null);
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const shown = useMemo(() => (tasks ?? []).filter((t) => t.status === view), [tasks, view]);
  const openCount = (tasks ?? []).filter((t) => t.status === "open").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={view} onValueChange={(v) => setView(v as "open" | "done")}>
          <TabsList>
            <TabsTrigger value="open">Open{tasks ? ` (${openCount})` : ""}</TabsTrigger>
            <TabsTrigger value="done">Done</TabsTrigger>
          </TabsList>
        </Tabs>
        <Button variant="outline" size="sm" onClick={() => void load()}>
          <RefreshCw className="mr-1 h-4 w-4" /> Refresh
        </Button>
      </div>

      {error && <p className="text-red-700">{error}</p>}
      {truncated && <p className="text-sm text-muted-foreground">Showing the newest 500 tasks.</p>}
      {!tasks && !error && (
        <p className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      )}

      {tasks && shown.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-12 text-muted-foreground">
          <Inbox className="h-6 w-6" />
          {view === "open" ? "Nothing to chase. Every portal traveller is on track." : "No closed tasks yet."}
        </div>
      )}

      {shown.length > 0 && (
        <div className="rounded-lg border bg-background">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Task</TableHead>
                <TableHead>Booking</TableHead>
                <TableHead>Tour</TableHead>
                <TableHead>Details now</TableHead>
                <TableHead>{view === "open" ? "Raised" : "Closed"}</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((t) => {
                const left = daysUntil(t.tourDate, today);
                return (
                  <TableRow key={t.id} data-testid="staff-task-row">
                    <TableCell className="align-top">
                      <p className="font-medium">{taskLabel(t.type)}</p>
                      <p className="max-w-xs text-xs text-muted-foreground">{TASK_TYPES[t.type]?.hint}</p>
                    </TableCell>
                    <TableCell className="align-top">
                      <Link
                        href={`/bookings?tab=bookings&bookingId=${encodeURIComponent(t.bookingDocumentId)}`}
                        className="inline-flex items-center gap-1 font-medium text-crimson-red hover:underline"
                      >
                        {t.bookingRef || "Open booking"} <ExternalLink className="h-3 w-3" />
                      </Link>
                    </TableCell>
                    <TableCell className="align-top">
                      <p>{t.tourName || "—"}</p>
                      <p className="text-xs text-muted-foreground">
                        Departs {fmtDay(t.tourDate)}
                        {left != null && left >= 0 && ` (in ${left} day${left === 1 ? "" : "s"})`} · was due {fmtDay(t.dueDate)}
                      </p>
                    </TableCell>
                    <TableCell className="align-top">
                      <Badge className={`border-0 ${NOW[t.completionNow].className}`}>{NOW[t.completionNow].label}</Badge>
                    </TableCell>
                    <TableCell className="align-top text-sm">
                      {view === "open" ? (
                        fmtWhen(t.createdAt)
                      ) : (
                        <>
                          {fmtWhen(t.doneAt)}
                          {t.doneByName && <p className="text-xs text-muted-foreground">by {t.doneByName}</p>}
                          {t.note && <p className="max-w-xs text-xs text-muted-foreground">“{t.note}”</p>}
                        </>
                      )}
                    </TableCell>
                    <TableCell className="align-top text-right">
                      {t.status === "open" ? (
                        closing === t.id ? (
                          <div className="ml-auto flex max-w-xs flex-col items-end gap-2">
                            <Input
                              autoFocus
                              placeholder="Note (optional), e.g. sent by WhatsApp"
                              value={note}
                              maxLength={500}
                              onChange={(e) => setNote(e.target.value)}
                            />
                            <div className="flex gap-2">
                              <Button size="sm" variant="ghost" onClick={() => setClosing(null)} disabled={busy === t.id}>
                                Cancel
                              </Button>
                              <Button size="sm" onClick={() => void decide(t, "done")} disabled={busy === t.id}>
                                {busy === t.id && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                                Mark done
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setClosing(t.id);
                              setNote("");
                            }}
                          >
                            <CheckCircle2 className="mr-1 h-4 w-4" /> Done
                          </Button>
                        )
                      ) : (
                        <Button size="sm" variant="ghost" onClick={() => void decide(t, "reopen")} disabled={busy === t.id}>
                          <RotateCcw className="mr-1 h-4 w-4" /> Reopen
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
