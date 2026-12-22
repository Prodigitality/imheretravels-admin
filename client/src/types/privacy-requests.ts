/**
 * Privacy requests the customer portal opens (portal collection
 * `dataSubjectRequests`, doc id = case reference "PR-XXXX-XXXX").
 * Staff work them here; "Download my data" cases arrive already closed.
 */
export type CaseState = "open" | "in_progress" | "completed" | "declined";

export type CaseHistoryEntry = {
  at: string | null;
  by: "customer" | "staff" | "system";
  byName: string | null;
  action: string;
  outcome: string | null;
  note: string | null;
};

export type PrivacyCase = {
  caseRef: string;
  requestType: string;
  state: CaseState;
  details: string;
  contactEmail: string;
  jurisdiction: string;
  outcome: string | null;
  createdAt: string | null;
  dueAt: string | null;
  closedAt: string | null;
  retainUntil: string | null;
  history: CaseHistoryEntry[];
};
