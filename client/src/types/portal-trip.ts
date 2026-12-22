/**
 * Staff view of one booking's customer-portal state (portal Phase 3b, slice 5).
 * Built server-side from collections the portal writes; see
 * lib/portal-trip-server.ts.
 */
export type PortalCompletion = "not_started" | "in_progress" | "ready";

export type PortalField = {
  key: string;
  label: string;
  /** Display text; "" when not given. */
  value: string;
  /** The stored value, for staff editing (slice 5f); null when not given. */
  raw: unknown;
  /** Who supplied it: typed for this trip, carried over from their profile, or entered by staff. */
  source: "customer" | "travel_profile" | "profile" | "booking" | "staff" | "form";
  /** A carried-over value counts only once the traveller confirmed it. */
  confirmed: boolean;
};

export type PortalPassport =
  | { state: "none" }
  | { state: "held"; uploadedAt: string | null; contentType: string; sizeBytes: number; fromSavedCopy: boolean; deleteOn: string | null }
  | { state: "deleted_after_trip" };

export type PortalGuestLink = {
  state: "live" | "expired" | "revoked";
  issuedAt: string | null;
  issuedBy: string;
  expiresAt: string | null;
  firstOpenedAt: string | null;
  lastOpenedAt: string | null;
  revokeReason: string | null;
};

export type PortalTrip = {
  linkedToAccount: boolean;
  /** Staff can edit until the trip ends, unless it is cancelled (the portal's own rule). */
  editable: boolean;
  completion: PortalCompletion;
  submittedAt: string | null;
  updatedAt: string | null;
  dueDate: string | null;
  fields: PortalField[];
  passport: PortalPassport;
  guestLink: PortalGuestLink | null;
  remindersSent: string[];
  overdueTask: { status: string; createdAt: string | null } | null;
};
