import { describe, expect, it } from "vitest";
import { daysUntil, nextStatus, parseTaskDecision, sortTasks, taskLabel } from "./staff-tasks-logic";
import type { StaffTask } from "@/types/staff-tasks";

const task = (p: Partial<StaffTask>): StaffTask => ({
  id: "t",
  type: "trip_requirements_overdue",
  status: "open",
  bookingDocumentId: "b",
  bookingRef: "",
  tourName: "",
  tourDate: null,
  dueDate: null,
  createdAt: null,
  completionNow: "not_started",
  doneAt: null,
  doneByName: null,
  note: null,
  ...p,
});

describe("parseTaskDecision", () => {
  it("accepts done and reopen with an optional trimmed note", () => {
    expect(parseTaskDecision({ action: "done", note: "  sent on WhatsApp " })).toEqual({ action: "done", note: "sent on WhatsApp" });
    expect(parseTaskDecision({ action: "reopen" })).toEqual({ action: "reopen", note: null });
    expect(parseTaskDecision({ action: "done", note: "   " })).toEqual({ action: "done", note: null });
  });
  it("refuses anything else", () => {
    expect(parseTaskDecision(null)).toEqual({ error: "Invalid action" });
    expect(parseTaskDecision({ action: "delete" })).toEqual({ error: "Invalid action" });
    expect(parseTaskDecision({ action: "done", note: 5 })).toEqual({ error: "Invalid note" });
    expect(parseTaskDecision({ action: "done", note: "x".repeat(501) })).toMatchObject({ error: expect.stringMatching(/too long/) });
  });
});

describe("nextStatus", () => {
  it("moves only when the status changes", () => {
    expect(nextStatus("open", "done")).toBe("done");
    expect(nextStatus("done", "reopen")).toBe("open");
    expect(nextStatus("done", "done")).toBeNull();
    expect(nextStatus("open", "reopen")).toBeNull();
  });
});

describe("sortTasks", () => {
  it("puts open first by departure, then done by most recently closed", () => {
    const out = sortTasks([
      task({ id: "d-old", status: "done", doneAt: "2027-01-01T00:00:00Z" }),
      task({ id: "o-late", tourDate: "2027-06-01" }),
      task({ id: "d-new", status: "done", doneAt: "2027-02-01T00:00:00Z" }),
      task({ id: "o-soon", tourDate: "2027-03-01" }),
      task({ id: "o-nodate" }),
    ]);
    expect(out.map((t) => t.id)).toEqual(["o-soon", "o-late", "o-nodate", "d-new", "d-old"]);
  });
});

describe("helpers", () => {
  it("counts days and names tasks", () => {
    expect(daysUntil("2027-03-11", "2027-03-01")).toBe(10);
    expect(daysUntil("2027-02-27", "2027-03-01")).toBe(-2);
    expect(daysUntil(null, "2027-03-01")).toBeNull();
    expect(taskLabel("trip_requirements_overdue")).toBe("Trip details overdue");
    expect(taskLabel("something_new")).toBe("something_new");
  });
});
