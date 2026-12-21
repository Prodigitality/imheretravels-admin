/**
 * Pure shaping for the staff Portal card (portal Phase 3b, slice 5). Mirrors
 * the portal's own rules so staff see what the traveller sees:
 * portal src/lib/trip-requirements.ts (fields, due date) and
 * src/lib/guest-link.ts (link states). Keep them in step.
 */
import type { PortalCompletion, PortalField, PortalGuestLink } from "@/types/portal-trip";

/** 05 P5 A: requirements are due 30 days before departure. */
export const REQUIREMENTS_DUE_DAYS_BEFORE = 30;

export function dueDate(tourDate: string | null): string | null {
  if (!tourDate || !/^\d{4}-\d{2}-\d{2}$/.test(tourDate)) return null;
  const d = new Date(`${tourDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - REQUIREMENTS_DUE_DAYS_BEFORE);
  return d.toISOString().slice(0, 10);
}

const SOURCES = new Set(["customer", "travel_profile", "profile", "booking"]);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

type Stored = { value?: unknown; source?: unknown; confirmedAt?: unknown } | undefined;

/** The order and wording staff see; the same fields the traveller fills in. */
const FIELDS: { key: string; label: string; show: (v: unknown) => string }[] = [
  { key: "legalName", label: "Legal name (as on passport)", show: str },
  { key: "dateOfBirth", label: "Date of birth", show: str },
  { key: "nationality", label: "Nationality", show: str },
  { key: "whatsApp", label: "WhatsApp", show: str },
  { key: "dietary", label: "Dietary needs", show: (v) => (str(v).toLowerCase() === "none" ? "None" : str(v)) },
  {
    key: "emergencyContact",
    label: "Emergency contact",
    show: (v) => {
      const o = (v ?? {}) as { name?: unknown; phone?: unknown };
      return [str(o.name), str(o.phone)].filter(Boolean).join(", ");
    },
  },
  {
    key: "insurance",
    label: "Travel insurance",
    show: (v) => {
      const o = (v ?? {}) as { provider?: unknown; policyNumber?: unknown };
      return [str(o.provider), str(o.policyNumber)].filter(Boolean).join(", policy ");
    },
  },
  { key: "insuranceWaiver", label: "No insurance yet (acknowledged)", show: (v) => (v === true ? "Yes" : "") },
  {
    key: "flight",
    label: "Arrival flight",
    show: (v) => {
      const f = (v ?? {}) as Record<string, unknown>;
      if (f.status === "not_booked") return "Not booked yet";
      if (f.status !== "booked") return "";
      const when = [str(f.date), str(f.time)].filter(Boolean).join(" ");
      return [str(f.airline), str(f.flightNumber), when, str(f.airport)].filter(Boolean).join(" · ");
    },
  },
];

/** Stored `tripRequirements.fields` → rows for staff; missing fields show blank. */
export function staffFields(stored: Record<string, Stored> | undefined): PortalField[] {
  return FIELDS.map(({ key, label, show }) => {
    const s = stored?.[key];
    const source = SOURCES.has(s?.source as string) ? (s!.source as PortalField["source"]) : "customer";
    return { key, label, value: s ? show(s.value) : "", source, confirmed: s?.confirmedAt != null };
  });
}

export function completionOf(v: unknown): PortalCompletion {
  return v === "ready" || v === "in_progress" ? v : "not_started";
}

/** A guest link's state on `now` (portal lib/guest-link: revoked beats expired). */
export function guestLinkState(link: { revokedAt: Date | null; expiresAt: Date | null }, now: Date): PortalGuestLink["state"] {
  if (link.revokedAt) return "revoked";
  if (link.expiresAt && link.expiresAt.getTime() <= now.getTime()) return "expired";
  return "live";
}

/** Who issued a guest link, in staff words. */
export function issuerLabel(createdBy: unknown): string {
  const t = (createdBy as { type?: unknown } | null)?.type;
  if (t === "customer") return "Main Booker";
  if (t === "staff") return "Staff";
  if (t === "system") return "Automatic";
  return "Unknown";
}

/** Reminder stages as staff read them. */
export function reminderLabel(stage: string): string {
  const m = /^t(\d+)$/i.exec(stage);
  if (m) return `${m[1]} days before the deadline`;
  if (stage === "overdue") return "After the deadline";
  return stage;
}
