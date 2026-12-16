/**
 * Patch for the live "Late Fee Notice" template, used by
 * scripts/second-late-fee-templates.ts. Kept separate so it can be tested
 * without touching Firestore.
 */

export const MARKER = "<!-- second-late-fee-policy -->";

// ── First-notice patches ────────────────────────────────────────────────────

const ONE_TIME =
  /a one-time late fee of 3% is added\s+when an instalment is still unpaid\s*<strong>\{\{\s*graceDays\s*\}\} days<\/strong>\s+after its due date\./;

const ONE_TIME_REPLACEMENT = (original: string) =>
  [
    "{% if secondLateFeeDays %}a late fee of 3% is added when an instalment is",
    "still unpaid <strong>{{ graceDays }} days</strong> after its due date. If it",
    "is still unpaid <strong>{{ secondLateFeeDays }} days</strong> after its due",
    "date, a second 3% late fee is added.{% else %}" + original + "{% endif %}",
  ].join("\n        ");

const CANCEL =
  /Kindly note that if the outstanding payment remains unsettled within\s*<strong>3 days<\/strong>\s+from this notice, the booking may be subject to\s+cancellation in accordance with our policy\./;

const CANCEL_REPLACEMENT = (original: string) =>
  [
    MARKER,
    "{% if secondLateFeeDays %}Kindly note that if this instalment is still",
    "unpaid <strong>{{ secondLateFeeDays }} days</strong> after its due date, a",
    "second late fee of 3% will be added, and the booking may then be cancelled",
    "in accordance with our policy.{% else %}" + original + "{% endif %}",
  ].join("\n      ");

export function patchFirstNotice(content: string): {
  content: string;
  oneTime: boolean;
} {
  if (content.includes(MARKER)) return { content, oneTime: false };
  const cancel = CANCEL.exec(content);
  if (!cancel) {
    throw new Error('Could not find the "Kindly note … 3 days … cancellation" sentence.');
  }
  let out = content.replace(CANCEL, CANCEL_REPLACEMENT(cancel[0]));
  const oneTime = ONE_TIME.exec(out);
  if (oneTime) out = out.replace(ONE_TIME, ONE_TIME_REPLACEMENT(oneTime[0]));
  return { content: out, oneTime: !!oneTime };
}

