import "server-only";

import { randomUUID } from "node:crypto";
import { FieldValue, type Timestamp } from "firebase-admin/firestore";
import { adminBucket, adminDb } from "@/lib/firebase-admin-db";
import { completionOf, dueDate, guestLinkState, issuerLabel, staffFields, tripEditable } from "@/lib/portal-trip-logic";
import type { PortalPassport, PortalTrip } from "@/types/portal-trip";

/**
 * Staff side of the customer portal's Trip Requirements (portal Phase 3b,
 * slice 5). These collections are written by the portal and denied to every
 * browser by firestore.rules, so access goes through firebase-admin here,
 * behind requireStaff (admin and agent; never viewer, 05 L4).
 *
 * Passport copies: staff see only the copy attached to this trip, never one a
 * traveller keeps on file in their account. Every view is an `auditLogs`
 * entry, written before the short-lived URL is handed out (05 L4).
 */
const COL = {
  bookings: "bookings",
  requirements: "tripRequirements",
  documents: "travellerDocuments",
  guestTokens: "guestAccessTokens",
  reminders: "requirementReminders",
  staffTasks: "staffTasks",
  guards: "bookingLinkGuards",
  audit: "auditLogs",
} as const;

export const PASSPORT_URL_TTL_MS = 5 * 60_000;
/** The only types the portal accepts (portal lib/documents `sniff`). */
const TYPES = new Set(["image/jpeg", "image/png", "application/pdf"]);

const iso = (v: unknown): string | null => {
  const t = v as Timestamp | null | undefined;
  return t && typeof t.toDate === "function" ? t.toDate().toISOString() : null;
};
const date = (v: unknown): Date | null => {
  const t = v as Timestamp | null | undefined;
  return t && typeof t.toDate === "function" ? t.toDate() : null;
};

/** "YYYY-MM-DD" from the booking's tourDate, whatever admin stored. */
function tourIso(v: unknown): string | null {
  const d = date(v);
  if (d) return d.toISOString().slice(0, 10);
  if (typeof v === "string") {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(v);
    if (m) return m[1]!;
  }
  return null;
}

async function tripPassport(bookingId: string): Promise<PortalPassport> {
  const q = (status: string) =>
    adminDb()
      .collection(COL.documents)
      .where("bookingDocumentId", "==", bookingId)
      .where("documentType", "==", "passport")
      .where("status", "==", status)
      .limit(1)
      .get();
  const held = (await q("active")).docs[0];
  if (held) {
    return {
      state: "held",
      uploadedAt: iso(held.get("createdAt")),
      contentType: String(held.get("contentType") ?? ""),
      sizeBytes: Number(held.get("sizeBytes") ?? 0),
      fromSavedCopy: held.get("origin") === "on_file",
      deleteOn: typeof held.get("retentionUntil") === "string" ? held.get("retentionUntil") : null,
    };
  }
  return (await q("deleted")).empty ? { state: "none" } : { state: "deleted_after_trip" };
}

/** Everything the Portal card shows for one booking, or null if the booking doesn't exist. */
export async function getPortalTrip(bookingId: string, now = new Date()): Promise<PortalTrip | null> {
  const db = adminDb();
  const [booking, reqs, guard, reminders, task, tokens, passport] = await Promise.all([
    db.collection(COL.bookings).doc(bookingId).get(),
    db.collection(COL.requirements).doc(bookingId).get(),
    db.collection(COL.guards).doc(bookingId).get(),
    db.collection(COL.reminders).doc(bookingId).get(),
    db.collection(COL.staffTasks).doc(`trip_requirements_overdue_${bookingId}`).get(),
    db.collection(COL.guestTokens).where("bookingDocumentId", "==", bookingId).get(),
    tripPassport(bookingId),
  ]);
  if (!booking.exists) return null;

  // Newest link only; older ones are superseded by design.
  const latest = tokens.docs.sort((a, b) => (date(b.get("createdAt"))?.getTime() ?? 0) - (date(a.get("createdAt"))?.getTime() ?? 0))[0];

  return {
    linkedToAccount: guard.exists && guard.get("status") === "active",
    editable: tripEditable(
      booking.get("bookingStatus"),
      tourIso(booking.get("tourDate")),
      tourIso(booking.get("returnDate")),
      now.toISOString().slice(0, 10),
    ),
    completion: completionOf(reqs.get("completionState")),
    submittedAt: iso(reqs.get("submittedAt")),
    updatedAt: iso(reqs.get("updatedAt")),
    dueDate: dueDate(tourIso(booking.get("tourDate"))),
    fields: staffFields(reqs.get("fields")),
    passport,
    guestLink: latest
      ? {
          state: guestLinkState({ revokedAt: date(latest.get("revokedAt")), expiresAt: date(latest.get("expiresAt")) }, now),
          issuedAt: iso(latest.get("createdAt")),
          issuedBy: issuerLabel(latest.get("createdBy")),
          expiresAt: iso(latest.get("expiresAt")),
          firstOpenedAt: iso(latest.get("usedAt")),
          lastOpenedAt: iso(latest.get("lastOpenedAt")),
          revokeReason: typeof latest.get("revokeReason") === "string" ? latest.get("revokeReason") : null,
        }
      : null,
    remindersSent: Array.isArray(reminders.get("stages")) ? (reminders.get("stages") as unknown[]).filter((s): s is string => typeof s === "string") : [],
    overdueTask: task.exists ? { status: String(task.get("status") ?? "open"), createdAt: iso(task.get("createdAt")) } : null,
  };
}

export type PassportViewResult = { ok: true; url: string; expiresAt: string } | { ok: false; status: number; error: string };

/**
 * A short-lived URL for this trip's passport copy. The audit entry is written
 * first: if it fails, no URL is handed out.
 */
export async function openTripPassport(bookingId: string, staffUid: string): Promise<PassportViewResult> {
  const db = adminDb();
  const doc = (
    await db
      .collection(COL.documents)
      .where("bookingDocumentId", "==", bookingId)
      .where("documentType", "==", "passport")
      .where("status", "==", "active")
      .limit(1)
      .get()
  ).docs[0];
  const path = doc?.get("storageObjectPath");
  // Only a trip copy, under this booking's own prefix.
  if (!doc || typeof path !== "string" || !path.startsWith(`traveller-documents/${bookingId}/`)) {
    return { ok: false, status: 404, error: "No passport copy for this trip" };
  }

  await db.collection(COL.audit).add({
    actorType: "staff",
    actorId: staffUid,
    action: "document.viewed",
    targetType: "travellerDocument",
    targetId: doc.id,
    reasonCode: "passport",
    correlationId: randomUUID(),
    createdAt: FieldValue.serverTimestamp(),
  });

  const expires = Date.now() + PASSPORT_URL_TTL_MS;
  const type = String(doc.get("contentType") ?? "");
  const ext = path.split(".").pop() ?? "jpg";
  const [url] = await adminBucket()
    .file(path)
    .getSignedUrl({
      version: "v4",
      action: "read",
      expires,
      responseDisposition: `inline; filename="passport.${ext}"`,
      // The record's type, not the object's: copies made before 2026-12-21 lost theirs.
      ...(TYPES.has(type) ? { responseType: type } : {}),
    });
  return { ok: true, url, expiresAt: new Date(expires).toISOString() };
}
