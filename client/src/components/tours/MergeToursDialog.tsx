"use client";

import { useEffect, useMemo, useState } from "react";
import { GitMerge, Loader2, Search } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { useToast } from "@/hooks/use-toast";
import type { TourPackage } from "@/types/tours";
import { getTourUsage, mergeTours, type TourUsage } from "@/services/tours-service";

interface Props {
  open: boolean;
  /** The tour the others are merged into. */
  mainTour: TourPackage | null;
  allTours: TourPackage[];
  /** Ids to pre-select (e.g. the tour a "new version" replaces). */
  preselectIds?: string[];
  onOpenChange: (open: boolean) => void;
  onMerged?: () => void;
}

const STOP = new Set(["tour", "the", "with", "w", "and", "of", "copy", "a", "to"]);
const tokens = (s: string) =>
  new Set(
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .split(" ")
      .filter((t) => t.length > 1 && !STOP.has(t)),
  );

/** How likely `b` is the same trip as `a` (0–1), from name words and code prefix. */
function similarity(a: TourPackage, b: TourPackage): number {
  const ta = tokens(a.name ?? "");
  const tb = tokens(b.name ?? "");
  const shared = [...ta].filter((t) => tb.has(t)).length;
  const nameScore = shared / Math.max(1, Math.min(ta.size, tb.size));
  const codeA = (a.tourCode ?? "").toUpperCase().split(/[^A-Z]/)[0];
  const codeB = (b.tourCode ?? "").toUpperCase().split(/[^A-Z]/)[0];
  const codeScore = codeA && codeA === codeB ? 0.3 : 0;
  const score = Math.min(1, nameScore * 0.8 + codeScore);
  // A hosted run and the regular tour of the same route are different tours
  // (e.g. "India Discovery Tour" vs "… w/ Erin & Danielle"): never suggest them.
  return (a.isHosted === true) !== (b.isHosted === true) ? Math.min(score, 0.3) : score;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function MergeToursDialog({
  open,
  mainTour,
  allTours,
  preselectIds,
  onOpenChange,
  onMerged,
}: Props) {
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [usage, setUsage] = useState<Record<string, TourUsage | "error">>({});
  const [merging, setMerging] = useState(false);

  useEffect(() => {
    if (open) {
      setSearch("");
      setSelected(preselectIds ?? []);
    }
  }, [open, preselectIds]);

  // Load what each selected tour has attached.
  useEffect(() => {
    for (const id of selected) {
      if (usage[id]) continue;
      getTourUsage(id)
        .then((u) => setUsage((m) => ({ ...m, [id]: u })))
        .catch(() => setUsage((m) => ({ ...m, [id]: "error" })));
    }
  }, [selected, usage]);

  const candidates = useMemo(() => {
    if (!mainTour) return [];
    const q = search.trim().toLowerCase();
    return allTours
      .filter((t) => t.id !== mainTour.id && !t.mergedInto)
      .map((t) => ({ tour: t, score: similarity(mainTour, t) }))
      .filter(
        ({ tour }) =>
          !q ||
          tour.name?.toLowerCase().includes(q) ||
          tour.tourCode?.toLowerCase().includes(q) ||
          tour.slug?.toLowerCase().includes(q),
      )
      .sort((a, b) => b.score - a.score || (a.tour.name ?? "").localeCompare(b.tour.name ?? ""));
  }, [allTours, mainTour, search]);

  const toggle = (id: string) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const selectedTours = selected
    .map((id) => allTours.find((t) => t.id === id))
    .filter(Boolean) as TourPackage[];
  const liveSelected = selectedTours.filter((t) => t.status === "active");
  const usageLoading = selected.some((id) => !usage[id]);

  const totals = selected.reduce(
    (acc, id) => {
      const u = usage[id];
      if (u && u !== "error") {
        acc.bookings += u.bookings.total;
        acc.reviews += u.reviews.total;
      }
      return acc;
    },
    { bookings: 0, reviews: 0 },
  );

  const doMerge = async () => {
    if (!mainTour || selected.length === 0) return;
    setMerging(true);
    try {
      await mergeTours(mainTour.id, selected);
      toast({
        title: "Tours merged",
        description: `${plural(selected.length, "tour", "tours")} merged into "${mainTour.name}".`,
      });
      onOpenChange(false);
      onMerged?.();
    } catch (e) {
      toast({
        title: "Not merged",
        description: e instanceof Error ? e.message : "Failed to merge tours",
        variant: "destructive",
      });
    } finally {
      setMerging(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !merging && onOpenChange(o)}>
      <DialogContent className="max-h-[90vh] max-w-2xl grid-cols-1 overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitMerge className="h-5 w-5 text-royal-purple" />
            Merge tours into “{mainTour?.name}”
          </DialogTitle>
          <DialogDescription>
            Use this for old copies of the <strong>same trip</strong>. Merged tours are
            archived and hidden; their bookings, reviews and web addresses then count as
            this tour, and nothing in a booking is changed. You can unmerge at any time.
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-9"
            placeholder="Search tours by name, code or URL"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="max-h-80 divide-y overflow-y-auto rounded-md border">
          {candidates.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">No other tours to merge.</p>
          )}
          {candidates.map(({ tour, score }) => {
            const checked = selected.includes(tour.id);
            const u = usage[tour.id];
            return (
              <label
                key={tour.id}
                className="flex cursor-pointer items-start gap-3 p-3 hover:bg-muted/50"
              >
                <Checkbox checked={checked} onCheckedChange={() => toggle(tour.id)} className="mt-0.5" />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{tour.name}</span>
                    <Badge variant="outline" className="text-[10px] capitalize">{tour.status}</Badge>
                    {tour.isHosted && <Badge variant="outline" className="text-[10px]">Hosted</Badge>}
                    {score >= 0.6 && (
                      <Badge className="bg-royal-purple/10 text-[10px] text-royal-purple hover:bg-royal-purple/10">
                        Looks like the same trip
                      </Badge>
                    )}
                    {(tour.mergedTours?.length ?? 0) > 0 && (
                      <Badge variant="outline" className="text-[10px]">
                        has {tour.mergedTours!.length} merged
                      </Badge>
                    )}
                  </div>
                  <p className="truncate text-xs text-muted-foreground">
                    {tour.tourCode || "no code"} · /{tour.slug}
                  </p>
                  {checked && (
                    <p className="mt-1 text-xs">
                      {!u ? (
                        <span className="text-muted-foreground">Checking bookings and reviews…</span>
                      ) : u === "error" ? (
                        <span className="text-red-600">Couldn’t check bookings and reviews.</span>
                      ) : (
                        <>
                          {plural(u.bookings.total, "booking", "bookings")} ·{" "}
                          {plural(u.reviews.total, "review", "reviews")} will count as this tour
                        </>
                      )}
                    </p>
                  )}
                </div>
              </label>
            );
          })}
        </div>

        {selected.length > 0 && (
          <div className="space-y-2 rounded-md bg-muted/50 p-3 text-sm">
            <p>
              Merging {plural(selected.length, "tour", "tours")}
              {!usageLoading && (
                <>
                  {" "}with {plural(totals.bookings, "booking", "bookings")} and{" "}
                  {plural(totals.reviews, "review", "reviews")}
                </>
              )}
              . Their pages will redirect to /{mainTour?.slug}.
            </p>
            {liveSelected.length > 0 && (
              <p className="text-amber-700">
                {liveSelected.map((t) => `“${t.name}”`).join(", ")}{" "}
                {liveSelected.length === 1 ? "is" : "are"} live now and will be taken down
                (archived) in favour of this tour.
              </p>
            )}
            {selectedTours.some((t) => (t.mergedTours?.length ?? 0) > 0) && (
              <p className="text-muted-foreground">
                Tours already merged into a selected tour move to this tour as well.
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={merging}>
            Cancel
          </Button>
          <Button onClick={doMerge} disabled={selected.length === 0 || merging || usageLoading}>
            {merging && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
            Merge {selected.length > 0 ? plural(selected.length, "tour", "tours") : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
