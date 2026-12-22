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

const SOURCES = new Set(["customer", "travel_profile", "profile", "booking", "staff", "form"]);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

type Stored = { value?: unknown; source?: unknown; confirmedAt?: unknown } | undefined;

/** The order and wording staff see; the same fields the traveller fills in. */
const FIELDS: { key: string; label: string; show: (v: unknown) => string }[] = [
  { key: "legalName", label: "Legal name (as on passport)", show: str },
  { key: "dateOfBirth", label: "Date of birth", show: str },
  { key: "nationality", label: "Nationality", show: (v) => countryName(str(v)) },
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
    return { key, label, value: s ? show(s.value) : "", raw: s?.value ?? null, source, confirmed: s?.confirmedAt != null };
  });
}

/** "GB" → "United Kingdom"; anything Intl doesn't know is shown as given. */
export function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return code;
  try {
    return new Intl.DisplayNames(["en-GB"], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * The portal's edit rule (portal trip-requirements `isEditable`): not
 * cancelled, and the trip hasn't ended (return date, else tour date, before
 * today). The portal checks again on every save.
 */
export function tripEditable(bookingStatus: unknown, tourDate: string | null, returnDate: string | null, today: string): boolean {
  if (typeof bookingStatus === "string" && /^\s*cancel/i.test(bookingStatus)) return false;
  const last = returnDate ?? tourDate;
  return !last || last >= today;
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

/* ---------- Staff editing (portal slice 5f) ---------- */

/** The portal's checklist items (portal lib/trip-requirements `items`), in staff words. */
const ITEM_LABELS: Record<string, string> = {
  aboutYou: "legal name, date of birth and nationality",
  whatsApp: "WhatsApp number",
  dietary: "dietary needs",
  passport: "passport copy",
  insurance: "travel insurance (or the no-insurance acknowledgement)",
  flight: "arrival flight",
};

const FIELD_PROBLEMS: Record<string, string> = {
  dateOfBirth: "Use a full date of birth",
  nationality: "Choose a country from the list",
  whatsApp: "Enter the number with its country code, like +44 7700 900123",
  emergencyContact: "Enter the contact's phone with its country code, like +44 7700 900123",
  flight: "Check the flight date and time (time as 24-hour HH:MM)",
};

/** Why the portal refused one field's value. */
export function fieldProblem(key: string): string {
  return FIELD_PROBLEMS[key] ?? "The portal didn't accept that value";
}

/**
 * The portal's 422 on submit ({ missing: item ids, errors: field → message })
 * in a sentence or two. The portal also has a message for every blank field,
 * worded for the traveller, so those show only once nothing is missing.
 */
export function submitProblem(detail: unknown): string {
  const d = (detail ?? {}) as { missing?: unknown; errors?: unknown };
  const missing = Array.isArray(d.missing) ? d.missing.filter((m): m is string => typeof m === "string").map((m) => ITEM_LABELS[m] ?? m) : [];
  const errors = d.errors && typeof d.errors === "object" ? Object.values(d.errors as Record<string, unknown>).filter((e): e is string => typeof e === "string") : [];
  const parts = missing.length ? [`Still needed: ${missing.join(", ")}.`] : errors.map((e) => (/[.!?]$/.test(e) ? e : `${e}.`));
  return parts.length ? `Can't submit yet. ${parts.join(" ")}` : "Can't submit yet: something required is missing.";
}

export type FlightDraft = { status: "" | "booked" | "not_booked"; airline: string; flightNumber: string; date: string; time: string; airport: string };
export type FieldDraft =
  | { key: "legalName" | "dateOfBirth" | "nationality" | "whatsApp" | "dietary"; value: string }
  | { key: "emergencyContact"; value: { name: string; phone: string } }
  | { key: "insurance"; value: { provider: string; policyNumber: string } }
  | { key: "insuranceWaiver"; value: boolean }
  | { key: "flight"; value: FlightDraft };

export const EDITABLE_KEYS = ["legalName", "dateOfBirth", "nationality", "whatsApp", "dietary", "emergencyContact", "insurance", "insuranceWaiver", "flight"] as const;
export type EditableKey = (typeof EDITABLE_KEYS)[number];
export const isEditableKey = (k: unknown): k is EditableKey => typeof k === "string" && (EDITABLE_KEYS as readonly string[]).includes(k);

/** A stored value as a complete, editable draft (the shapes the portal's schema expects). */
export function editDraft(key: EditableKey, raw: unknown): FieldDraft {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  switch (key) {
    case "emergencyContact":
      return { key, value: { name: str(o.name), phone: str(o.phone) } };
    case "insurance":
      return { key, value: { provider: str(o.provider), policyNumber: str(o.policyNumber) } };
    case "insuranceWaiver":
      return { key, value: raw === true };
    case "flight": {
      const status = o.status === "booked" || o.status === "not_booked" ? o.status : "";
      return { key, value: { status, airline: str(o.airline), flightNumber: str(o.flightNumber), date: str(o.date), time: str(o.time), airport: str(o.airport) } };
    }
    default:
      return { key, value: str(raw) };
  }
}
