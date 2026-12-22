/**
 * Work items for IHT staff that the customer portal raises (portal
 * collection `staffTasks`). Today: one per booking whose Trip Requirements
 * are still incomplete after the deadline (portal 05 P4).
 */
export type StaffTaskStatus = "open" | "done";

export type StaffTask = {
  id: string;
  type: string;
  status: StaffTaskStatus;
  bookingDocumentId: string;
  bookingRef: string;
  tourName: string;
  tourDate: string | null;
  dueDate: string | null;
  createdAt: string | null;
  /** Readiness now, read live from tripRequirements (the task keeps the value it was raised with). */
  completionNow: "not_started" | "in_progress" | "ready";
  doneAt: string | null;
  doneByName: string | null;
  note: string | null;
};
