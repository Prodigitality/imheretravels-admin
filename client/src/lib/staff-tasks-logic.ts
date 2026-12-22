/**
 * Pure rules for the staff task list (portal slice 5c).
 */
import type { StaffTask, StaffTaskStatus } from "@/types/staff-tasks";

export const TASK_TYPES: Record<string, { label: string; hint: string }> = {
  trip_requirements_overdue: {
    label: "Trip details overdue",
    hint: "The deadline passed without complete Trip Requirements. Chase the traveller (WhatsApp, or a new guest link on the booking).",
  },
};

export const taskLabel = (type: string) => TASK_TYPES[type]?.label ?? type;

export type TaskDecision = { action: "done" | "reopen"; note: string | null };

/** The body of a status change, or an error message. */
export function parseTaskDecision(body: unknown): TaskDecision | { error: string } {
  const b = (body ?? {}) as { action?: unknown; note?: unknown };
  if (b.action !== "done" && b.action !== "reopen") return { error: "Invalid action" };
  if (b.note != null && typeof b.note !== "string") return { error: "Invalid note" };
  const note = typeof b.note === "string" ? b.note.trim() : "";
  if (note.length > 500) return { error: "Note is too long (500 characters at most)" };
  return { action: b.action, note: note || null };
}

/** Status a decision moves a task to, or null when it is already there. */
export function nextStatus(current: StaffTaskStatus, action: TaskDecision["action"]): StaffTaskStatus | null {
  const to: StaffTaskStatus = action === "done" ? "done" : "open";
  return current === to ? null : to;
}

/** Open first, most overdue first; then done, most recently closed first. */
export function sortTasks(tasks: StaffTask[]): StaffTask[] {
  return [...tasks].sort((a, b) => {
    if (a.status !== b.status) return a.status === "open" ? -1 : 1;
    if (a.status === "open") return (a.tourDate ?? "9999").localeCompare(b.tourDate ?? "9999");
    return (b.doneAt ?? "").localeCompare(a.doneAt ?? "");
  });
}

/** Whole days from `today` to `date` (both YYYY-MM-DD); negative when past. */
export function daysUntil(date: string | null, today: string): number | null {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}
