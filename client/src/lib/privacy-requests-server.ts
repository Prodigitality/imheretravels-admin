import "server-only";

import { randomUUID } from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin-db";
import { retainUntilMs, retentionYears, transition, type CaseDecision } from "@/lib/privacy-requests-logic";
import type { CaseHistoryEntry, CaseState, PrivacyCase } from "@/types/privacy-requests";

/**
 * Staff side of the portal's privacy requests (portal Phase 3a). The portal
 * opens `dataSubjectRequests/{caseRef}` (state open, due in 30 days) and
 * emails a link to `/privacy-requests?case=REF`; staff start, complete,
 * decline or reopen the case here. Each change and its auditLogs entry
 * commit in one transaction. Closing sets `closedAt` and `retainUntil`
 * (5 years); the portal's retention job deletes the case after that.
 * Denied to browsers by firestore.rules; admins only (requireAdmin).
 */
const COL = { cases: "dataSubjectRequests", audit: "auditLogs" } as const;
export const MAX_CASES = 500;

const STATES: CaseState[] = ["open", "in_progress", "completed", "declined"];
const iso = (v: unknown): string | null => (v instanceof Timestamp ? v.toDate().toISOString() : null);
const str = (v: unknown) => (typeof v === "string" ? v : "");
const strOrNull = (v: unknown) => (typeof v === "string" && v ? v : null);
const stateOf = (v: unknown): CaseState => (STATES.includes(v as CaseState) ? (v as CaseState) : "open");

function historyOf(v: unknown): CaseHistoryEntry[] {
  if (!Array.isArray(v)) return [];
  return v.map((h: Record<string, unknown>) => ({
    at: iso(h?.at),
    by: h?.by === "staff" || h?.by === "system" ? h.by : "customer",
    byName: strOrNull(h?.byName),
    action: str(h?.action),
    outcome: strOrNull(h?.outcome),
    note: strOrNull(h?.note),
  }));
}

function toCase(id: string, d: FirebaseFirestore.DocumentData): PrivacyCase {
  return {
    caseRef: id,
    requestType: str(d.requestType),
    state: stateOf(d.state),
    details: str(d.details),
    contactEmail: str(d.contactEmail),
    jurisdiction: str(d.jurisdiction) || "other",
    outcome: strOrNull(d.outcome),
    createdAt: iso(d.createdAt),
    dueAt: iso(d.dueAt),
    closedAt: iso(d.closedAt),
    retainUntil: iso(d.retainUntil),
    history: historyOf(d.history),
  };
}

export async function listPrivacyCases(): Promise<{ cases: PrivacyCase[]; truncated: boolean }> {
  const snap = await adminDb().collection(COL.cases).orderBy("createdAt", "desc").limit(MAX_CASES + 1).get();
  return { cases: snap.docs.slice(0, MAX_CASES).map((d) => toCase(d.id, d.data())), truncated: snap.size > MAX_CASES };
}

export type DecideCaseResult = { ok: true; case: PrivacyCase } | { ok: false; status: number; error: string };

const AUDIT_ACTION: Record<CaseDecision["action"], string> = {
  start: "privacy_request.started",
  complete: "privacy_request.completed",
  decline: "privacy_request.declined",
  reopen: "privacy_request.reopened",
};

/** Moves a case on; the change, its history entry and the audit entry commit together. */
export async function decidePrivacyCase(
  caseRef: string,
  decision: CaseDecision,
  staff: { uid: string; name: string },
  nowMs = Date.now(),
): Promise<DecideCaseResult> {
  const db = adminDb();
  const ref = db.collection(COL.cases).doc(caseRef);
  return db.runTransaction(async (tx): Promise<DecideCaseResult> => {
    const snap = await tx.get(ref);
    if (!snap.exists) return { ok: false, status: 404, error: "Case not found" };
    const to = transition(stateOf(snap.get("state")), str(snap.get("requestType")), decision.action);
    if (typeof to !== "string") return { ok: false, status: 409, error: to.error };

    const at = Timestamp.fromMillis(nowMs);
    const entry = { at, by: "staff", staffId: staff.uid, byName: staff.name, action: decision.action, outcome: decision.outcome, note: decision.note };
    const closing = to === "completed" || to === "declined";
    const patch: Record<string, unknown> = {
      state: to,
      history: FieldValue.arrayUnion(entry),
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (closing) {
      patch.outcome = decision.outcome;
      patch.closedAt = at;
      patch.retainUntil = Timestamp.fromMillis(retainUntilMs(nowMs, retentionYears()));
    } else if (decision.action === "reopen") {
      patch.outcome = null;
      patch.closedAt = null;
      patch.retainUntil = null;
    }
    tx.update(ref, patch);
    tx.create(db.collection(COL.audit).doc(), {
      actorType: "staff",
      actorId: staff.uid,
      action: AUDIT_ACTION[decision.action],
      targetType: "dataSubjectRequest",
      targetId: caseRef,
      reasonCode: decision.outcome ?? (str(snap.get("requestType")) || null),
      correlationId: randomUUID(),
      createdAt: FieldValue.serverTimestamp(),
    });

    const before = snap.data() ?? {};
    return {
      ok: true,
      case: toCase(caseRef, {
        ...before,
        ...patch,
        history: [...(Array.isArray(before.history) ? before.history : []), entry],
        updatedAt: null,
      }),
    };
  });
}
