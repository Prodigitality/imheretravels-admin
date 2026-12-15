/**
 * Merging duplicate tours into one main tour, and undoing it.
 *
 * WHY
 * ───
 * Staff duplicate a tour for each new season or host run ("(Copy)", "Oct2027").
 * The old copies keep their own ids, codes, slugs and bookings, so the trip
 * ends up spread over several tourPackages docs: codes can't be shortened
 * (uniqueness counts every doc), reviews and host links point at whichever copy
 * a booking was made on, and nobody knows which doc is the real one.
 *
 * MODEL (non-destructive)
 * ───────────────────────
 * Merging never edits bookings, payments or reviews. Instead:
 *   - the merged tour is archived and gets `mergedInto: <mainId>`;
 *   - the main tour gets a `mergedTours[]` entry (id, name, code, slug) and the
 *     merged tour's slugs as redirecting `previousSlugs`;
 *   - resident hosts that listed the merged tour also list the main tour.
 * Everything that matches bookings/reviews to a tour treats the main tour's
 * `mergedTours` as the same trip (www lib/booking-tour-match.ts,
 * lib/tour-identity.ts, lib/reviews-firestore.ts; admin /api/tours/[id]/usage).
 * Merged tours are left out of the publish uniqueness checks
 * (tour-publish-validation.ts), so the main tour can reuse a cleaner code.
 *
 * Unmerging removes exactly what the merge added (recorded on the entry) and
 * returns the tour as a DRAFT, never straight back to live.
 *
 * Chains are flattened: merging a tour that itself has merged tours moves those
 * onto the new main tour, so `mergedInto` is always one hop.
 */

import { FieldValue, type Firestore, type Transaction } from "firebase-admin/firestore";
import type { MergedTourRef } from "@/types/tours";
import { hasCopyMarker } from "@/lib/tour-publish-validation";

export const TOURS = "tourPackages";
export const RESIDENT_HOSTS = "residentHost";

/** Stored on the main tour; `hostIdsAttached` lets unmerge undo host links. */
export type StoredMergedTourRef = MergedTourRef & { hostIdsAttached?: string[] };

type PrevSlug = { slug: string; redirect: boolean };

export class MergeError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function prevSlugsOf(data: FirebaseFirestore.DocumentData | undefined): PrevSlug[] {
  return Array.isArray(data?.previousSlugs)
    ? data!.previousSlugs.filter((p: any) => p && typeof p.slug === "string" && p.slug)
    : [];
}

function refsOf(data: FirebaseFirestore.DocumentData | undefined): StoredMergedTourRef[] {
  return Array.isArray(data?.mergedTours) ? data!.mergedTours : [];
}

/**
 * Merge `sourceIds` into `mainId`. Returns the refs added to the main tour.
 */
export async function mergeTours(
  db: Firestore,
  mainId: string,
  sourceIds: string[],
  actor: string,
): Promise<StoredMergedTourRef[]> {
  const ids = [...new Set(sourceIds.map(str).filter(Boolean))];
  if (ids.length === 0) throw new MergeError("Choose at least one tour to merge");
  if (ids.includes(mainId)) throw new MergeError("A tour can't be merged into itself");
  if (ids.length > 20) throw new MergeError("Merge at most 20 tours at a time");

  return db.runTransaction(async (tx: Transaction) => {
    const mainRef = db.collection(TOURS).doc(mainId);
    const sourceRefs = ids.map((id) => db.collection(TOURS).doc(id));
    const [mainSnap, ...sourceSnaps] = await tx.getAll(mainRef, ...sourceRefs);

    if (!mainSnap.exists) throw new MergeError("Main tour not found", 404);
    const main = mainSnap.data()!;
    if (main.mergedInto) {
      throw new MergeError("This tour is itself merged into another tour. Unmerge it first.");
    }

    for (const snap of sourceSnaps) {
      if (!snap.exists) throw new MergeError(`Tour ${snap.id} not found`, 404);
      const into = snap.data()!.mergedInto;
      if (into) throw new MergeError(`"${snap.data()!.name}" is already merged into another tour`);
    }

    // Children of the sources (flattening chains).
    const childIds = sourceSnaps.flatMap((s) => refsOf(s.data()).map((r) => r.id));
    const childSnaps = childIds.length
      ? await tx.getAll(...childIds.map((id) => db.collection(TOURS).doc(id)))
      : [];

    // Hosts that list a source: they should list the main tour too.
    const hostSnap = await tx.get(
      db.collection(RESIDENT_HOSTS).where("attachedTourIds", "array-contains-any", ids.slice(0, 30)),
    );

    // ── compute ──────────────────────────────────────────────────────────────
    const mainSlug = str(main.slug);
    const mainPrev = prevSlugsOf(main);
    const taken = new Set([mainSlug, ...mainPrev.map((p) => p.slug)].filter(Boolean));
    const addedPrev: PrevSlug[] = [];
    const now = new Date().toISOString();
    const newRefs: StoredMergedTourRef[] = [];

    for (const snap of sourceSnaps) {
      const d = snap.data()!;
      const candidates = [
        str(d.slug),
        ...prevSlugsOf(d).filter((p) => p.redirect !== false).map((p) => p.slug),
      ];
      const addedSlugs: string[] = [];
      for (const slug of candidates) {
        // Copy-marked slugs ("-copy") were never public, and the publish check
        // refuses them as redirects; skip rather than block the main tour.
        if (!slug || taken.has(slug) || hasCopyMarker(slug)) continue;
        taken.add(slug);
        addedSlugs.push(slug);
        addedPrev.push({ slug, redirect: true });
      }

      const hostIdsAttached = hostSnap.docs
        .filter((h) => {
          const att: string[] = h.data().attachedTourIds ?? [];
          return att.includes(snap.id) && !att.includes(mainId);
        })
        .map((h) => h.id);

      newRefs.push({
        id: snap.id,
        name: str(d.name),
        tourCode: str(d.tourCode),
        slug: str(d.slug),
        addedSlugs,
        statusBefore: (["active", "draft", "archived"].includes(d.status) ? d.status : "draft") as MergedTourRef["statusBefore"],
        mergedAt: now,
        mergedBy: actor,
        hostIdsAttached,
      });
    }

    // Carry the sources' own merged tours over (chain flattening).
    const carried = sourceSnaps.flatMap((s) => refsOf(s.data()));

    // ── write ────────────────────────────────────────────────────────────────
    const existing = refsOf(main).filter(
      (r) => !newRefs.some((n) => n.id === r.id) && !carried.some((c) => c.id === r.id),
    );
    tx.update(mainRef, {
      previousSlugs: [...mainPrev, ...addedPrev],
      mergedTours: [...existing, ...carried, ...newRefs],
      // A "new version" draft has done its job once its source is merged in.
      ...(ids.includes(str(main.replacesTourId)) ? { replacesTourId: FieldValue.delete() } : {}),
      "metadata.updatedAt": FieldValue.serverTimestamp(),
    });

    for (const snap of sourceSnaps) {
      tx.update(snap.ref, {
        mergedInto: mainId,
        status: "archived",
        scheduledPublishAt: null,
        mergedTours: FieldValue.delete(),
        "metadata.updatedAt": FieldValue.serverTimestamp(),
      });
    }
    for (const child of childSnaps) {
      if (child.exists) tx.update(child.ref, { mergedInto: mainId });
    }

    const hostAdds = new Set(newRefs.flatMap((r) => r.hostIdsAttached ?? []));
    for (const hostId of hostAdds) {
      tx.update(db.collection(RESIDENT_HOSTS).doc(hostId), {
        attachedTourIds: FieldValue.arrayUnion(mainId),
      });
    }

    return newRefs;
  });
}

/**
 * Undo the merge of `mergedId`. The tour comes back as a draft; the main tour
 * loses only the slugs and host links this merge added.
 */
export async function unmergeTour(
  db: Firestore,
  mergedId: string,
): Promise<{ mainId: string }> {
  return db.runTransaction(async (tx) => {
    const ref = db.collection(TOURS).doc(mergedId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new MergeError("Tour not found", 404);
    const mainId = str(snap.data()!.mergedInto);
    if (!mainId) throw new MergeError("This tour isn't merged");

    const mainRef = db.collection(TOURS).doc(mainId);
    const mainSnap = await tx.get(mainRef);
    const main = mainSnap.data();
    const refs = refsOf(main);
    const entry = refs.find((r) => r.id === mergedId);

    if (mainSnap.exists && entry) {
      const drop = new Set(entry.addedSlugs ?? []);
      tx.update(mainRef, {
        previousSlugs: prevSlugsOf(main).filter((p) => !drop.has(p.slug)),
        mergedTours: refs.filter((r) => r.id !== mergedId),
        "metadata.updatedAt": FieldValue.serverTimestamp(),
      });
      for (const hostId of entry.hostIdsAttached ?? []) {
        // Only undo links the merge made; still listed elsewhere is fine.
        const stillNeeded = refs.some(
          (r) => r.id !== mergedId && (r.hostIdsAttached ?? []).includes(hostId),
        );
        if (!stillNeeded) {
          tx.update(db.collection(RESIDENT_HOSTS).doc(hostId), {
            attachedTourIds: FieldValue.arrayRemove(mainId),
          });
        }
      }
    }

    tx.update(ref, {
      mergedInto: FieldValue.delete(),
      status: "draft",
      scheduledPublishAt: null,
      "metadata.updatedAt": FieldValue.serverTimestamp(),
    });

    return { mainId };
  });
}
