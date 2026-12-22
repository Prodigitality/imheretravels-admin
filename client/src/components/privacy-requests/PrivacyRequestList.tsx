"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, ChevronRight, Copy, Inbox, Loader2, Mail, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { staffFetch } from "@/lib/staff-fetch";
import { cn } from "@/lib/utils";
import {
  daysLeft,
  isOpen,
  NOTE_MAX,
  OUTCOMES,
  outcomeLabel,
  REQUEST_TYPES,
  sortCases,
  STATE_LABELS,
  typeLabel,
  type CloseAction,
} from "@/lib/privacy-requests-logic";
import type { CaseState, PrivacyCase } from "@/types/privacy-requests";

// No `dark:` variants: admin's Tailwind has no darkMode setting (see PartnershipsList).
const STATE_STYLES: Record<CaseState, { badge: string; dot: string }> = {
  open: { badge: "bg-[#FDECEE] text-[#B4232F] border-[#F7C4C9]", dot: "bg-[#EF3340]" },
  in_progress: { badge: "bg-[#FFF4D6] text-[#8A5A00] border-[#F5DB8F]", dot: "bg-[#E0A100]" },
  completed: { badge: "bg-[#E3F8EC] text-[#11703F] border-[#B5E8CB]", dot: "bg-[#16A34A]" },
  declined: { badge: "bg-[#F1F1F1] text-[#505050] border-[#DADADA]", dot: "bg-[#959595]" },
};
const JURISDICTIONS: Record<string, string> = { uk_gdpr: "UK GDPR", ph_dpa: "Philippines DPA", other: "Other / not given" };
const HISTORY_LABELS: Record<string, string> = {
  opened: "Opened by the customer",
  start: "Started",
  complete: "Completed",
  decline: "Declined",
  reopen: "Reopened",
};

const TH = "px-4 text-left align-middle text-xs font-semibold uppercase tracking-wide text-muted-foreground";
const TD = "px-4 py-3.5 align-middle";
type View = "open" | "closed";

function fmtDate(iso: string | null, withTime = true): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

function StateBadge({ c }: { c: PrivacyCase }) {
  const label = c.requestType === "access" ? "Downloaded" : STATE_LABELS[c.state];
  return (
    <Badge variant="outline" className={cn("gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 font-medium", STATE_STYLES[c.state].badge)}>
      <span className={cn("size-1.5 rounded-full", STATE_STYLES[c.state].dot)} aria-hidden="true" />
      {label}
    </Badge>
  );
}

function DueText({ c }: { c: PrivacyCase }) {
  if (!isOpen(c) || !c.dueAt) return null;
  const left = daysLeft(c.dueAt, Date.now());
  if (left != null && left < 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#B4232F]">
        <AlertTriangle className="size-3.5" aria-hidden="true" />
        Overdue since {fmtDate(c.dueAt, false)}
      </span>
    );
  }
  return (
    <span className={cn("text-xs", left != null && left <= 5 ? "font-semibold text-[#8A5A00]" : "text-muted-foreground")}>
      Reply by {fmtDate(c.dueAt, false)}
      {left != null && ` (${left === 0 ? "today" : `${left} day${left === 1 ? "" : "s"}`})`}
    </span>
  );
}

/** Privacy requests the customer portal opened (portal Phase 3a). */
export default function PrivacyRequestList() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [cases, setCases] = useState<PrivacyCase[] | null>(null);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedRef, setSelectedRef] = useState<string | null>(searchParams.get("case"));
  const [view, setView] = useState<View>("open");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await staffFetch("/api/privacy-requests");
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? "Failed to load privacy requests");
      setCases(sortCases(body.data as PrivacyCase[]));
      setTruncated(Boolean(body.truncated));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load privacy requests");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const all = useMemo(() => cases ?? [], [cases]);
  const shown = useMemo(() => all.filter((c) => (view === "open" ? isOpen(c) : !isOpen(c))), [all, view]);
  const openCount = all.filter(isOpen).length;
  const overdue = all.filter((c) => isOpen(c) && (daysLeft(c.dueAt, Date.now()) ?? 0) < 0).length;
  const selected = all.find((c) => c.caseRef === selectedRef) ?? null;

  function openDetail(ref: string | null) {
    setSelectedRef(ref);
    const params = new URLSearchParams(searchParams.toString());
    if (ref) params.set("case", ref);
    else params.delete("case");
    router.replace(`?${params.toString()}`, { scroll: false });
  }

  function replaceCase(updated: PrivacyCase) {
    setCases((prev) => sortCases((prev ?? []).map((c) => (c.caseRef === updated.caseRef ? updated : c))));
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList className="h-auto flex-wrap">
            <TabsTrigger value="open" className="gap-2">
              To do
              <span className="rounded-full bg-muted px-2 text-xs text-muted-foreground">{openCount}</span>
              {overdue > 0 && <span className="rounded-full bg-crimson-red px-2 text-xs text-white">{overdue} overdue</span>}
            </TabsTrigger>
            <TabsTrigger value="closed" className="gap-2">
              Closed
              <span className="rounded-full bg-muted px-2 text-xs text-muted-foreground">{all.length - openCount}</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Button variant="outline" size="icon" onClick={() => void load()} disabled={loading} aria-label="Refresh">
          <RefreshCw className={cn("size-4", loading && "animate-spin")} />
        </Button>
      </div>

      {error && <div className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>}
      {truncated && <p className="text-sm text-muted-foreground">Showing the newest 500 cases.</p>}

      <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
        <Table className="table-fixed">
          <TableHeader className="bg-muted/50">
            <TableRow className="hover:bg-transparent">
              <TableHead className={cn(TH, "w-[45%] md:w-[30%]")}>Case</TableHead>
              <TableHead className={cn(TH, "hidden md:table-cell md:w-[30%]")}>Customer</TableHead>
              <TableHead className={cn(TH, "hidden md:table-cell")}>{view === "open" ? "Received" : "Closed"}</TableHead>
              <TableHead className={cn(TH, "w-[150px]")}>Status</TableHead>
              <TableHead className="w-10" aria-hidden="true" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading && !cases ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={5} className="px-4 py-16 text-center text-muted-foreground">
                  <Loader2 className="mx-auto size-5 animate-spin" />
                </TableCell>
              </TableRow>
            ) : shown.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={5} className="px-4 py-16 text-center">
                  <Inbox className="mx-auto size-8 text-muted-foreground/60" aria-hidden="true" />
                  <p className="mt-3 text-sm font-medium text-foreground">{view === "open" ? "Nothing to answer" : "No closed cases yet"}</p>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Cases appear here when a customer asks about their data in the portal (Privacy &amp; Security).
                  </p>
                </TableCell>
              </TableRow>
            ) : (
              shown.map((c) => (
                <TableRow
                  key={c.caseRef}
                  data-testid="privacy-case-row"
                  className={cn("group cursor-pointer focus-visible:bg-muted/60 focus-visible:outline-none", selectedRef === c.caseRef && "bg-muted/60")}
                  onClick={() => openDetail(c.caseRef)}
                  tabIndex={0}
                  aria-label={`Open case ${c.caseRef}`}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openDetail(c.caseRef);
                    }
                  }}
                >
                  <TableCell className={TD}>
                    <p className="truncate font-mono text-sm font-semibold text-foreground">{c.caseRef}</p>
                    <p className="truncate text-xs text-muted-foreground">{typeLabel(c.requestType)}</p>
                    <p className="truncate text-xs text-muted-foreground md:hidden">{c.contactEmail}</p>
                  </TableCell>
                  <TableCell className={cn(TD, "hidden md:table-cell")}>
                    <p className="truncate text-sm text-foreground">{c.contactEmail || "—"}</p>
                  </TableCell>
                  <TableCell className={cn(TD, "hidden md:table-cell")}>
                    <p className="text-sm text-foreground">{fmtDate(view === "open" ? c.createdAt : c.closedAt, false)}</p>
                    {view === "open" ? <DueText c={c} /> : <p className="truncate text-xs text-muted-foreground">{outcomeLabel(c.outcome)}</p>}
                  </TableCell>
                  <TableCell className={TD}>
                    <StateBadge c={c} />
                    <div className="mt-1 md:hidden">
                      <DueText c={c} />
                    </div>
                  </TableCell>
                  <TableCell className="pr-3 text-muted-foreground">
                    <ChevronRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      <Sheet open={!!selected} onOpenChange={(open) => !open && openDetail(null)}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
          {/* Keyed on state too, so the decision form starts fresh after a decision. */}
          {selected && <CaseDetail key={`${selected.caseRef}:${selected.state}`} c={selected} onDecided={replaceCase} />}
        </SheetContent>
      </Sheet>
      {!loading && selectedRef && cases && !selected && (
        <p className="text-sm text-muted-foreground">Case {selectedRef} wasn&apos;t found. It may have passed its retention date.</p>
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_1fr] gap-3 px-4 py-2.5 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words text-foreground">{children}</dd>
    </div>
  );
}

type Action = "start" | CloseAction | "reopen";

function CaseDetail({ c, onDecided }: { c: PrivacyCase; onDecided: (c: PrivacyCase) => void }) {
  const { toast } = useToast();
  const download = c.requestType === "access";
  const closed = !isOpen(c);
  const choices: { value: Action; label: string }[] = download
    ? []
    : closed
      ? [{ value: "reopen", label: "Reopen" }]
      : [
          ...(c.state === "open" ? [{ value: "start" as const, label: "Mark in progress" }] : []),
          { value: "complete", label: "Complete" },
          { value: "decline", label: "Decline" },
        ];
  const [action, setAction] = useState<Action | "">("");
  const [outcome, setOutcome] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const closing = action === "complete" || action === "decline";
  const noteRequired = action === "decline" || action === "reopen";
  const blocked = !action || (closing && !outcome) || (noteRequired && !note.trim());
  const subject = encodeURIComponent(`Your privacy request ${c.caseRef}`);

  async function submit() {
    if (blocked) return;
    setSaving(true);
    try {
      const res = await staffFetch(`/api/privacy-requests/${encodeURIComponent(c.caseRef)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, outcome: closing ? outcome : undefined, note }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.success) throw new Error(body?.error ?? `Failed (${res.status})`);
      const updated = body.data as PrivacyCase;
      onDecided(updated);
      toast({ title: `Saved: ${STATE_LABELS[updated.state]}`, description: c.caseRef });
    } catch (e) {
      toast({ title: "Couldn't save", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <SheetHeader>
        <div className="flex flex-wrap items-center gap-2">
          <StateBadge c={c} />
          <Badge variant="outline" className="rounded-full font-medium">
            {typeLabel(c.requestType)}
          </Badge>
        </div>
        <SheetTitle className="text-left font-mono">{c.caseRef}</SheetTitle>
        <SheetDescription className="text-left">
          Received {fmtDate(c.createdAt)} · <DueText c={c} />
        </SheetDescription>
      </SheetHeader>

      {REQUEST_TYPES[c.requestType] && <p className="rounded-md bg-muted/60 px-4 py-3 text-sm text-foreground">{REQUEST_TYPES[c.requestType].hint}</p>}

      {!download && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Their message</h3>
          <p className="whitespace-pre-wrap rounded-md border px-4 py-3 text-sm">{c.details || "—"}</p>
        </section>
      )}

      <dl className="divide-y rounded-md border">
        <Row label="Customer">
          {c.contactEmail || "—"}
          {c.contactEmail && (
            <span className="ml-2 inline-flex gap-1 align-middle">
              <Button asChild size="sm" variant="outline" className="h-7 px-2">
                <a href={`mailto:${c.contactEmail}?subject=${subject}`}>
                  <Mail className="mr-1 size-3.5" /> Reply
                </a>
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-2"
                aria-label="Copy email address"
                onClick={() => void navigator.clipboard?.writeText(c.contactEmail)}
              >
                <Copy className="size-3.5" />
              </Button>
            </span>
          )}
        </Row>
        <Row label="Law">{JURISDICTIONS[c.jurisdiction] ?? c.jurisdiction}</Row>
        <Row label="Identity">Signed in to their account within 5 minutes of asking</Row>
        {closed && <Row label="Outcome">{outcomeLabel(c.outcome) ?? "—"}</Row>}
        {closed && <Row label="Kept until">{fmtDate(c.retainUntil, false)}</Row>}
      </dl>

      {c.history.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">History</h3>
          <ol className="space-y-2 border-l pl-4">
            {c.history.map((h, i) => (
              <li key={i} className="text-sm">
                <p>
                  <span className="font-medium">{HISTORY_LABELS[h.action] ?? h.action}</span>
                  {h.outcome && `: ${outcomeLabel(h.outcome)}`}
                  {h.byName && <span className="text-muted-foreground"> · {h.byName}</span>}
                </p>
                <p className="text-xs text-muted-foreground">{fmtDate(h.at)}</p>
                {h.note && <p className="mt-1 whitespace-pre-wrap text-xs text-muted-foreground">“{h.note}”</p>}
              </li>
            ))}
          </ol>
        </section>
      )}

      {download ? (
        <p className="text-sm text-muted-foreground">The customer downloaded their data from the portal. Nothing to do; this is the record of it.</p>
      ) : (
        <section className="space-y-4 rounded-md border p-4">
          <h3 className="text-sm font-semibold">{closed ? "Reopen the case" : "Update the case"}</h3>
          <p className="text-xs text-muted-foreground">
            Reply to the customer by email first (use Reply above, quoting {c.caseRef}). This records what was done; it doesn&apos;t email
            them. The customer can see these notes in their data download.
          </p>
          <RadioGroup
            value={action}
            onValueChange={(v) => {
              setAction(v as Action);
              setOutcome("");
            }}
            className="space-y-1"
          >
            {choices.map((ch) => (
              <div key={ch.value} className="flex items-center gap-2">
                <RadioGroupItem id={`action-${ch.value}`} value={ch.value} />
                <Label htmlFor={`action-${ch.value}`}>{ch.label}</Label>
              </div>
            ))}
          </RadioGroup>
          {closing && (
            <div className="space-y-1.5">
              <Label htmlFor="case-outcome">Outcome</Label>
              <Select value={outcome} onValueChange={setOutcome}>
                <SelectTrigger id="case-outcome">
                  <SelectValue placeholder="Choose an outcome" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(OUTCOMES[action]).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {action && (
            <div className="space-y-1.5">
              <Label htmlFor="case-note">
                Note{noteRequired ? "" : " (optional)"}
              </Label>
              <Textarea
                id="case-note"
                rows={3}
                maxLength={NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={
                  action === "decline"
                    ? "Why, in a sentence the customer could read"
                    : action === "reopen"
                      ? "Why it's being reopened"
                      : "What was done and where, e.g. surname corrected in the booking sheet and Mailchimp"
                }
              />
            </div>
          )}
          <Button onClick={() => void submit()} disabled={blocked || saving}>
            {saving && <Loader2 className="mr-1 size-4 animate-spin" />}
            Save
          </Button>
        </section>
      )}
    </div>
  );
}
