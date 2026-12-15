"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  History,
  Loader2,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { auth } from "@/lib/firebase";
import { staffFetch } from "@/lib/staff-fetch";
import { useAuthStore } from "@/store/auth-store";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  formatTermsDate,
  type TermsContent,
  type TermsVersion,
} from "@/lib/site-content/terms";

const API = "/api/site-content/terms";
const WWW_URL = "https://www.imheretravels.com/terms-and-conditions";

/** Editor form: each block's paragraphs as one line each in a textarea. */
interface DraftSection {
  key: string;
  heading: string;
  text: string;
}
interface Draft {
  lastUpdated: string;
  intro: string;
  sections: DraftSection[];
}

let keySeq = 0;
const newKey = () => `s${++keySeq}`;

function toDraft(t: TermsContent): Draft {
  return {
    lastUpdated: t.lastUpdated,
    intro: t.intro.join("\n"),
    sections: t.sections.map((s) => ({
      key: newKey(),
      heading: s.heading,
      text: s.paragraphs.join("\n"),
    })),
  };
}

const lines = (text: string) =>
  text.split("\n").map((l) => l.trim()).filter(Boolean);

function fromDraft(d: Draft): TermsContent {
  return {
    lastUpdated: d.lastUpdated,
    intro: lines(d.intro),
    sections: d.sections.map((s) => ({
      heading: s.heading.trim(),
      paragraphs: lines(s.text),
    })),
  };
}

function todayManila(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Manila" });
}

async function authHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error("You must be signed in");
  return { Authorization: `Bearer ${await user.getIdToken()}` };
}

function fmtTime(isoTime: string | null) {
  if (!isoTime) return "—";
  return new Date(isoTime).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Manila",
  });
}

/** Which section headings were added, removed or edited between two versions. */
function summariseChanges(before: TermsContent, after: TermsContent): string[] {
  const out: string[] = [];
  const b = new Map(before.sections.map((s) => [s.heading, s.paragraphs.join("\n")]));
  const a = new Map(after.sections.map((s) => [s.heading, s.paragraphs.join("\n")]));
  if (before.intro.join("\n") !== after.intro.join("\n")) out.push("Intro edited");
  for (const [h, text] of a) {
    if (!b.has(h)) out.push(`Added: ${h}`);
    else if (b.get(h) !== text) out.push(`Edited: ${h}`);
  }
  for (const h of b.keys()) if (!a.has(h)) out.push(`Removed: ${h}`);
  const order = (t: TermsContent) => t.sections.map((s) => s.heading).join("|");
  if (out.length === 0 && order(before) !== order(after)) out.push("Sections reordered");
  if (before.lastUpdated !== after.lastUpdated) {
    out.push(
      `Last update: ${formatTermsDate(before.lastUpdated)} → ${formatTermsDate(after.lastUpdated)}`,
    );
  }
  return out;
}

/** Mirrors how www renders the page body. */
function TermsPreview({ terms }: { terms: TermsContent }) {
  return (
    <div className="rounded-lg border bg-white px-6 py-8 text-[#1C1F2A] md:px-12">
      <p className="mb-6 text-sm">Last update: {formatTermsDate(terms.lastUpdated)}</p>
      <div className="mb-6 flex flex-col gap-3">
        {terms.intro.map((p, i) => (
          <p key={i} className="text-sm leading-relaxed">{p}</p>
        ))}
      </div>
      {terms.sections.map((s, i) => (
        <div key={`${s.heading}-${i}`}>
          <h2 className="mb-3 mt-7 text-lg font-bold">{s.heading}</h2>
          <div className="flex flex-col gap-3">
            {s.paragraphs.map((p, j) => (
              <p key={j} className="text-sm leading-relaxed">{p}</p>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function TermsEditor() {
  const { toast } = useToast();
  const userProfile = useAuthStore((s) => s.userProfile);
  const isAdmin = userProfile?.role === "admin";

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [published, setPublished] = useState(false);
  const [publishedAt, setPublishedAt] = useState<string | null>(null);
  const [publishedBy, setPublishedBy] = useState<string | null>(null);
  const [live, setLive] = useState<TermsContent | null>(null);
  const [versions, setVersions] = useState<TermsVersion[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [viewing, setViewing] = useState<TermsVersion | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await staffFetch(API, { headers: await authHeaders() });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to load");
      setPublished(json.published);
      setPublishedAt(json.publishedAt);
      setPublishedBy(json.publishedBy);
      setLive(json.terms);
      setVersions(json.versions ?? []);
      setDraft(toDraft(json.terms));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const current = useMemo(() => (draft ? fromDraft(draft) : null), [draft]);
  const changes = useMemo(
    () => (live && current ? summariseChanges(live, current) : []),
    [live, current],
  );
  const dirty = changes.length > 0;
  const dateUnchanged = !!live && !!current && live.lastUpdated === current.lastUpdated;

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const updateSection = (key: string, patch: Partial<DraftSection>) =>
    setDraft((d) =>
      d && { ...d, sections: d.sections.map((s) => (s.key === key ? { ...s, ...patch } : s)) },
    );

  const moveSection = (index: number, delta: -1 | 1) =>
    setDraft((d) => {
      if (!d) return d;
      const target = index + delta;
      if (target < 0 || target >= d.sections.length) return d;
      const sections = [...d.sections];
      [sections[index], sections[target]] = [sections[target], sections[index]];
      return { ...d, sections };
    });

  const removeSection = (key: string) =>
    setDraft((d) => d && { ...d, sections: d.sections.filter((s) => s.key !== key) });

  const addSection = (afterIndex: number) =>
    setDraft((d) => {
      if (!d) return d;
      const sections = [...d.sections];
      sections.splice(afterIndex + 1, 0, { key: newKey(), heading: "", text: "" });
      return { ...d, sections };
    });

  const publish = async () => {
    if (!current) return;
    setPublishing(true);
    try {
      const res = await staffFetch(API, {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...(await authHeaders()) },
        body: JSON.stringify({ terms: current, basePublishedAt: publishedAt }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error || "Failed to publish");
      toast({
        title: "Terms & Conditions published",
        description: "The website shows the new version within a minute.",
      });
      setConfirmOpen(false);
      await load();
    } catch (e) {
      toast({
        title: "Not published",
        description: e instanceof Error ? e.message : "Failed to publish",
        variant: "destructive",
      });
    } finally {
      setPublishing(false);
    }
  };

  if (loading && !draft) {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading Terms & Conditions…
      </div>
    );
  }
  if (loadError || !draft || !current) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-red-600">{loadError ?? "Failed to load"}</p>
        <Button variant="outline" onClick={() => void load()}>Try again</Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Terms & Conditions</h1>
          <p className="text-sm text-muted-foreground">
            {published
              ? `Published ${fmtTime(publishedAt)}${publishedBy ? ` by ${publishedBy}` : ""}`
              : "Not managed here yet: this is the text the website shows now. Publishing once moves it into the CMS."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {dirty && <Badge variant="outline" className="border-amber-400 text-amber-700">Unpublished changes</Badge>}
          <Button variant="outline" size="sm" asChild>
            <a href={WWW_URL} target="_blank" rel="noreferrer">
              <ExternalLink className="mr-1.5 h-4 w-4" /> View live page
            </a>
          </Button>
          {dirty && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => live && setDraft(toDraft(live))}
            >
              <RotateCcw className="mr-1.5 h-4 w-4" /> Discard changes
            </Button>
          )}
          {isAdmin && (
            <Button
              size="sm"
              disabled={(!dirty && published) || publishing}
              onClick={() => setConfirmOpen(true)}
            >
              Publish
            </Button>
          )}
        </div>
      </div>

      {!isAdmin && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          Only admins can publish changes to the Terms & Conditions.
        </p>
      )}

      <Tabs defaultValue="edit">
        <TabsList>
          <TabsTrigger value="edit">Edit</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
          <TabsTrigger value="history">
            <History className="mr-1.5 h-4 w-4" /> History ({versions.length})
          </TabsTrigger>
        </TabsList>

        {/* ── Edit ─────────────────────────────────────────────────────── */}
        <TabsContent value="edit" className="space-y-5">
          <div className="rounded-lg border bg-card p-4">
            <p className="text-sm text-muted-foreground">
              Each line in a text box is one paragraph on the website. Start a line
              with “• ” to show it as a bullet point.
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4">
            <div className="space-y-1.5">
              <Label htmlFor="terms-last-updated">Last update date (shown on the page)</Label>
              <Input
                id="terms-last-updated"
                type="date"
                className="w-48"
                value={draft.lastUpdated}
                onChange={(e) => setDraft({ ...draft, lastUpdated: e.target.value })}
              />
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setDraft({ ...draft, lastUpdated: todayManila() })}
            >
              Set to today
            </Button>
          </div>

          <div className="space-y-1.5 rounded-lg border bg-card p-4">
            <Label htmlFor="terms-intro">Intro</Label>
            <Textarea
              id="terms-intro"
              rows={4}
              value={draft.intro}
              onChange={(e) => setDraft({ ...draft, intro: e.target.value })}
            />
          </div>

          {draft.sections.map((s, i) => (
            <div key={s.key} className="space-y-2 rounded-lg border bg-card p-4">
              <div className="flex items-center gap-2">
                <Input
                  aria-label={`Section ${i + 1} heading`}
                  placeholder="Section heading, e.g. 10. Changes to Your Booking"
                  value={s.heading}
                  onChange={(e) => updateSection(s.key, { heading: e.target.value })}
                  className="font-semibold"
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Move section up"
                  disabled={i === 0}
                  onClick={() => moveSection(i, -1)}
                >
                  <ArrowUp className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Move section down"
                  disabled={i === draft.sections.length - 1}
                  onClick={() => moveSection(i, 1)}
                >
                  <ArrowDown className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Delete section"
                  className="text-red-600 hover:text-red-700"
                  onClick={() => removeSection(s.key)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
              <Textarea
                aria-label={`Section ${i + 1} text`}
                rows={Math.min(14, Math.max(3, s.text.split("\n").length + 1))}
                value={s.text}
                onChange={(e) => updateSection(s.key, { text: e.target.value })}
              />
              <Button variant="ghost" size="sm" onClick={() => addSection(i)}>
                <Plus className="mr-1.5 h-4 w-4" /> Add section below
              </Button>
            </div>
          ))}
          {draft.sections.length === 0 && (
            <Button variant="outline" onClick={() => addSection(-1)}>
              <Plus className="mr-1.5 h-4 w-4" /> Add section
            </Button>
          )}
        </TabsContent>

        {/* ── Preview ──────────────────────────────────────────────────── */}
        <TabsContent value="preview">
          <TermsPreview terms={current} />
        </TabsContent>

        {/* ── History ──────────────────────────────────────────────────── */}
        <TabsContent value="history">
          {versions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No earlier versions yet. Each time you publish, the version it replaces is kept here.
            </p>
          ) : (
            <div className="divide-y rounded-lg border bg-card">
              {versions.map((v) => (
                <div key={v.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                  <div>
                    <p className="font-medium">
                      Live {fmtTime(v.publishedAt)} → {fmtTime(v.replacedAt)}
                    </p>
                    <p className="text-muted-foreground">
                      “Last update” {formatTermsDate(v.lastUpdated)}
                      {v.publishedBy ? ` · published by ${v.publishedBy}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setViewing(v)}>
                      View
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDraft(toDraft(v));
                        toast({
                          title: "Loaded into the editor",
                          description: "Review it, then publish to restore it.",
                        });
                      }}
                    >
                      Load into editor
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* Publish confirmation */}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent className="max-w-lg">
          <AlertDialogHeader>
            <AlertDialogTitle>Publish the Terms & Conditions?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-sm">
                <p>This updates the live page on imheretravels.com for every guest.</p>
                {changes.length > 0 ? (
                  <ul className="list-disc space-y-1 pl-5 text-foreground">
                    {changes.slice(0, 12).map((c) => <li key={c}>{c}</li>)}
                    {changes.length > 12 && <li>…and {changes.length - 12} more</li>}
                  </ul>
                ) : (
                  <p>No text changes: this moves the current terms into the CMS.</p>
                )}
                {dirty && dateUnchanged && (
                  <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-800">
                    The “Last update” date hasn’t changed. Use “Set to today” if
                    these are changes guests should know about.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={publishing}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={publishing}
              onClick={(e) => {
                e.preventDefault();
                void publish();
              }}
            >
              {publishing && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Publish
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* View an earlier version */}
      <Dialog open={!!viewing} onOpenChange={(o) => !o && setViewing(null)}>
        <DialogContent className="max-h-[85vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              Version live {viewing ? fmtTime(viewing.publishedAt) : ""} →{" "}
              {viewing ? fmtTime(viewing.replacedAt) : ""}
            </DialogTitle>
          </DialogHeader>
          {viewing && <TermsPreview terms={viewing} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}
