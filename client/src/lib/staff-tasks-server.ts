import "server-only";

import { randomUUID } from "node:crypto";
import { FieldValue, type Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin-db";
import { nextStatus, type TaskDecision } from "@/lib/staff-tasks-logic";
import type { StaffTask } from "@/types/staff-tasks";

/**
 * Staff side of the portal's `staffTasks` (portal slice 5c). The portal's
 * daily reminder job raises a task (doc id `trip_requirements_overdue_{booking}`,
 * created once); staff close or reopen it here. Denied to browsers by
 * firestore.rules, so access is firebase-admin behind requireStaff.
 */
const COL = { tasks: "staffTasks", requirements: "tripRequirements", audit: "auditLogs" } as const;
export const MAX_TASKS = 500;

const iso = (v: unknown): string | null => {
  const t = v as Timestamp | null | undefined;
  return t && typeof t.toDate === "function" ? t.toDate().toISOString() : null;
};
const str = (v: unknown) => (typeof v === "string" ? v : "");
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);

export async function listStaffTasks(): Promise<{ tasks: StaffTask[]; truncated: boolean }> {
  const db = adminDb();
  const snap = await db.collection(COL.tasks).orderBy("createdAt", "desc").limit(MAX_TASKS + 1).get();
  const docs = snap.docs.slice(0, MAX_TASKS);
  const bookingIds = [...new Set(docs.map((d) => str(d.get("bookingDocumentId"))).filter(Boolean))];
  const reqs = new Map<string, unknown>();
  for (let i = 0; i < bookingIds.length; i += 100) {
    const refs = bookingIds.slice(i, i + 100).map((id) => db.collection(COL.requirements).doc(id));
    for (const r of await db.getAll(...refs, { fieldMask: ["completionState"] })) reqs.set(r.id, r.get("completionState"));
  }

  const tasks: StaffTask[] = docs.map((d) => {
    const bookingId = str(d.get("bookingDocumentId"));
    const now = reqs.get(bookingId);
    return {
      id: d.id,
      type: str(d.get("type")),
      status: d.get("status") === "done" ? "done" : "open",
      bookingDocumentId: bookingId,
      bookingRef: str(d.get("bookingRef")),
      tourName: str(d.get("tourName")),
      tourDate: day(d.get("tourDate")),
      dueDate: day(d.get("dueDate")),
      createdAt: iso(d.get("createdAt")),
      completionNow: now === "ready" || now === "in_progress" ? now : "not_started",
      doneAt: iso(d.get("doneAt")),
      doneByName: typeof d.get("doneByName") === "string" ? d.get("doneByName") : null,
      note: typeof d.get("note") === "string" ? d.get("note") : null,
    };
  });
  return { tasks, truncated: snap.size > MAX_TASKS };
}

export type DecideResult = { ok: true; status: "open" | "done"; changed: boolean } | { ok: false; status: number; error: string };

/** Close or reopen a task; the change and its audit entry commit together. */
export async function decideStaffTask(id: string, decision: TaskDecision, staff: { uid: string; name: string }): Promise<DecideResult> {
  const db = adminDb();
  const ref = db.collection(COL.tasks).doc(id);
  return db.runTransaction(async (tx): Promise<DecideResult> => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, status: 404, error: "Task not found" };
    const current = snap.get("status") === "done" ? "done" : "open";
    const to = nextStatus(current, decision.action);
    if (!to) return { ok: true, status: current, changed: false };
    tx.update(
      ref,
      to === "done"
        ? { status: "done", doneAt: FieldValue.serverTimestamp(), doneBy: staff.uid, doneByName: staff.name, note: decision.note }
        : { status: "open", doneAt: null, doneBy: null, doneByName: null, note: decision.note, reopenedAt: FieldValue.serverTimestamp() },
    );
    tx.create(db.collection(COL.audit).doc(), {
      actorType: "staff",
      actorId: staff.uid,
      action: to === "done" ? "staff_task.done" : "staff_task.reopened",
      targetType: "staffTask",
      targetId: id,
      reasonCode: str(snap.get("type")) || null,
      correlationId: randomUUID(),
      createdAt: FieldValue.serverTimestamp(),
    });
    return { ok: true, status: to, changed: true };
  });
}
