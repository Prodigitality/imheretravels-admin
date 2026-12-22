/**
 * Pure rules for staff handling of portal privacy requests (portal Phase 3a).
 * Labels mirror portal/src/lib/privacy-requests.ts; keep them in step.
 */
import type { CaseState, PrivacyCase } from "@/types/privacy-requests";

export const REQUEST_TYPES: Record<string, { label: string; hint: string }> = {
  correction: { label: "Correction", hint: "Fix what we hold (portal, booking sheet, Mailchimp) and tell them what changed." },
  restriction: { label: "Pause use", hint: "Stop using the data for the purpose they name while it's checked; keep storing it." },
  objection: { label: "Objection", hint: "Stop the use they object to unless there's a stronger legitimate reason; marketing objections always win." },
  erasure: { label: "Delete data outside the account", hint: "Remove it from the systems they name (sheets, Mailchimp, email), except what the law makes us keep." },
  other: { label: "Something else", hint: "Read the message and reply." },
  access: { label: "Data download", hint: "Self-service download from the portal; nothing to do." },
};
export const typeLabel = (t: string) => REQUEST_TYPES[t]?.label ?? t;

export const STATE_LABELS: Record<CaseState, string> = {
  open: "New",
  in_progress: "In progress",
  completed: "Completed",
  declined: "Declined",
};

/** Outcomes a closing decision may record, by decision. */
export const OUTCOMES = {
  complete: {
    done_as_asked: "Done as asked",
    done_in_part: "Done in part",
    answered: "Answered, nothing to change",
  },
  decline: {
    identity_not_confirmed: "Couldn't confirm it's them",
    legal_exemption: "A legal exemption applies",
    unfounded_or_excessive: "Manifestly unfounded or excessive",
    withdrawn: "Customer withdrew it",
  },
} as const;
export type CloseAction = keyof typeof OUTCOMES;

export const OUTCOME_LABELS: Record<string, string> = {
  ...OUTCOMES.complete,
  ...OUTCOMES.decline,
  self_service_download: "Downloaded by the customer",
};
export const outcomeLabel = (o: string | null) => (o ? (OUTCOME_LABELS[o] ?? o) : null);

export const NOTE_MAX = 1000;

export type CaseDecision =
  | { action: "start"; outcome: null; note: string | null }
  | { action: "complete" | "decline"; outcome: string; note: string | null }
  | { action: "reopen"; outcome: null; note: string };

export const isCaseRef = (s: string) => /^PR-[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/.test(s);

/** The body of a case decision, or an error message. */
export function parseCaseDecision(body: unknown): CaseDecision | { error: string } {
  const b = (body ?? {}) as { action?: unknown; outcome?: unknown; note?: unknown };
  if (b.note != null && typeof b.note !== "string") return { error: "Invalid note" };
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > NOTE_MAX) return { error: `Note is too long (${NOTE_MAX} characters at most)` };
  switch (b.action) {
    case "start":
      return { action: "start", outcome: null, note: note || null };
    case "complete":
    case "decline": {
      const allowed: Record<string, string> = OUTCOMES[b.action];
      if (typeof b.outcome !== "string" || !(b.outcome in allowed)) return { error: "Choose an outcome" };
      if (b.action === "decline" && !note) return { error: "Say why it was declined (the customer can see this in their data download)" };
      return { action: b.action, outcome: b.outcome, note: note || null };
    }
    case "reopen":
      if (!note) return { error: "Say why it's being reopened" };
      return { action: "reopen", outcome: null, note };
    default:
      return { error: "Invalid action" };
  }
}

/**
 * The state a decision moves a case to, or an error when it doesn't apply.
 * "Download my data" cases are closed by the portal and can't be changed.
 */
export function transition(current: CaseState, requestType: string, action: CaseDecision["action"]): CaseState | { error: string } {
  if (requestType === "access") return { error: "Download cases are closed automatically" };
  const closed = current === "completed" || current === "declined";
  switch (action) {
    case "start":
      return current === "open" ? "in_progress" : { error: "Only a new case can be started" };
    case "complete":
      return closed ? { error: "The case is already closed" } : "completed";
    case "decline":
      return closed ? { error: "The case is already closed" } : "declined";
    case "reopen":
      return closed ? "in_progress" : { error: "Only a closed case can be reopened" };
  }
}

/** How long a closed case is kept (05 L3). Same setting as the portal's. */
export function retentionYears(env: string | undefined = process.env.PRIVACY_REQUEST_RETENTION_YEARS): number {
  const n = Number(env);
  return Number.isInteger(n) && n >= 1 && n <= 10 ? n : 5;
}

/** Same calendar date `years` later (29 February → 28 February). Mirrors the portal's. */
export function retainUntilMs(closedAtMs: number, years: number): number {
  const d = new Date(closedAtMs);
  const t = new Date(Date.UTC(d.getUTCFullYear() + years, d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()));
  if (t.getUTCMonth() !== d.getUTCMonth()) t.setUTCDate(0);
  return t.getTime();
}

export const isOpen = (c: Pick<PrivacyCase, "state">) => c.state === "open" || c.state === "in_progress";

/** Open cases soonest due first; closed cases most recently closed first. */
export function sortCases(cases: PrivacyCase[]): PrivacyCase[] {
  return [...cases].sort((a, b) => {
    if (isOpen(a) !== isOpen(b)) return isOpen(a) ? -1 : 1;
    if (isOpen(a)) return (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999");
    return (b.closedAt ?? "").localeCompare(a.closedAt ?? "");
  });
}

/** Whole days from now to `iso`; negative when overdue. */
export function daysLeft(iso: string | null, nowMs: number): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.floor((t - nowMs) / 86_400_000);
}
