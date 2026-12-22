import { describe, expect, it } from "vitest";
import { daysLeft, isCaseRef, parseCaseDecision, retainUntilMs, retentionYears, sortCases, transition } from "@/lib/privacy-requests-logic";
import type { PrivacyCase } from "@/types/privacy-requests";

describe("parseCaseDecision", () => {
  it("accepts each action with what it needs", () => {
    expect(parseCaseDecision({ action: "start" })).toEqual({ action: "start", outcome: null, note: null });
    expect(parseCaseDecision({ action: "complete", outcome: "done_as_asked", note: " fixed " })).toEqual({
      action: "complete",
      outcome: "done_as_asked",
      note: "fixed",
    });
    expect(parseCaseDecision({ action: "decline", outcome: "withdrawn", note: "They emailed to cancel" })).toMatchObject({ action: "decline" });
    expect(parseCaseDecision({ action: "reopen", note: "Closed by mistake" })).toMatchObject({ action: "reopen" });
  });

  it("refuses a missing or mismatched outcome and a missing reason", () => {
    expect(parseCaseDecision({ action: "complete" })).toEqual({ error: "Choose an outcome" });
    expect(parseCaseDecision({ action: "complete", outcome: "withdrawn" })).toEqual({ error: "Choose an outcome" });
    expect(parseCaseDecision({ action: "decline", outcome: "withdrawn" })).toHaveProperty("error");
    expect(parseCaseDecision({ action: "reopen", note: "  " })).toHaveProperty("error");
    expect(parseCaseDecision({ action: "delete" })).toEqual({ error: "Invalid action" });
    expect(parseCaseDecision({ action: "start", note: "x".repeat(1001) })).toHaveProperty("error");
    expect(parseCaseDecision(null)).toEqual({ error: "Invalid action" });
  });
});

describe("transition", () => {
  it("moves a case through its states", () => {
    expect(transition("open", "correction", "start")).toBe("in_progress");
    expect(transition("open", "correction", "complete")).toBe("completed");
    expect(transition("in_progress", "erasure", "decline")).toBe("declined");
    expect(transition("declined", "erasure", "reopen")).toBe("in_progress");
  });

  it("refuses moves that don't apply, and any change to a download case", () => {
    expect(transition("in_progress", "correction", "start")).toHaveProperty("error");
    expect(transition("completed", "correction", "complete")).toHaveProperty("error");
    expect(transition("open", "correction", "reopen")).toHaveProperty("error");
    expect(transition("completed", "access", "reopen")).toHaveProperty("error");
  });
});

describe("retention", () => {
  it("keeps a closed case 5 years by default, to the same date", () => {
    expect(retentionYears(undefined)).toBe(5);
    expect(retentionYears("7")).toBe(7);
    expect(retentionYears("0")).toBe(5);
    expect(new Date(retainUntilMs(Date.UTC(2026, 11, 22, 10), 5)).toISOString()).toBe("2031-12-22T10:00:00.000Z");
    expect(new Date(retainUntilMs(Date.UTC(2028, 1, 29), 5)).toISOString().slice(0, 10)).toBe("2033-02-28");
  });
});

describe("helpers", () => {
  it("knows a case reference", () => {
    expect(isCaseRef("PR-7K3F-9Q2M")).toBe(true);
    expect(isCaseRef("PR-7K3F-9Q2O")).toBe(false); // no O
    expect(isCaseRef("../PR-7K3F")).toBe(false);
  });

  it("puts open cases first, soonest due; then the latest closed", () => {
    const c = (caseRef: string, state: PrivacyCase["state"], dueAt: string | null, closedAt: string | null = null) =>
      ({ caseRef, state, dueAt, closedAt }) as PrivacyCase;
    const sorted = sortCases([
      c("A", "completed", null, "2026-12-01T00:00:00Z"),
      c("B", "open", "2027-01-20T00:00:00Z"),
      c("C", "declined", null, "2026-12-10T00:00:00Z"),
      c("D", "in_progress", "2027-01-05T00:00:00Z"),
    ]);
    expect(sorted.map((x) => x.caseRef)).toEqual(["D", "B", "C", "A"]);
  });

  it("counts days left, negative when overdue", () => {
    const now = Date.UTC(2026, 11, 22, 12);
    expect(daysLeft("2026-12-25T12:00:00Z", now)).toBe(3);
    expect(daysLeft("2026-12-21T12:00:00Z", now)).toBe(-1);
    expect(daysLeft(null, now)).toBeNull();
  });
});
