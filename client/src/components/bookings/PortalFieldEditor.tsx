"use client";

import { useMemo, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { getCountries } from "react-phone-number-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { countryName, editDraft, type EditableKey, type FieldDraft, type FlightDraft } from "@/lib/portal-trip-logic";
import type { PortalField } from "@/types/portal-trip";

const SELECT = "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/**
 * One Trip Requirements field in staff edit mode (portal slice 5f): inputs in
 * the shapes the portal's schema expects, saved one field at a time. The
 * portal validates; its refusal shows under the field.
 */
export default function PortalFieldEditor({
  field,
  onSave,
}: {
  field: PortalField & { key: EditableKey };
  onSave: (draft: FieldDraft) => Promise<string | null>;
}) {
  const [draft, setDraft] = useState<FieldDraft>(() => editDraft(field.key, field.raw));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const countries = useMemo(
    () => getCountries().map((code) => ({ code, name: countryName(code) })).sort((a, b) => a.name.localeCompare(b.name, "en-GB")),
    [],
  );

  const set = (value: FieldDraft["value"]) => {
    setDraft({ key: draft.key, value } as FieldDraft);
    setSaved(false);
  };

  async function save() {
    setBusy(true);
    setError(null);
    const problem = await onSave(draft);
    setBusy(false);
    setError(problem);
    setSaved(!problem);
  }

  const id = `portal-edit-${field.key}`;
  let input: React.ReactNode;
  switch (draft.key) {
    case "dateOfBirth":
      input = <Input id={id} type="date" value={draft.value} onChange={(e) => set(e.target.value)} />;
      break;
    case "nationality":
      input = (
        <select id={id} className={SELECT} value={draft.value} onChange={(e) => set(e.target.value)}>
          <option value="">Not given</option>
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name}
            </option>
          ))}
        </select>
      );
      break;
    case "whatsApp":
      input = <Input id={id} type="tel" placeholder="+44 7700 900123" value={draft.value} onChange={(e) => set(e.target.value)} />;
      break;
    case "dietary":
      input = <Input id={id} placeholder='e.g. Vegetarian, or "None"' maxLength={500} value={draft.value} onChange={(e) => set(e.target.value)} />;
      break;
    case "legalName":
      input = <Input id={id} placeholder="As on their passport" maxLength={100} value={draft.value} onChange={(e) => set(e.target.value)} />;
      break;
    case "emergencyContact": {
      const v = draft.value;
      input = (
        <div className="grid gap-2 sm:grid-cols-2">
          <Input id={id} aria-label="Emergency contact name" placeholder="Name" maxLength={80} value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} />
          <Input aria-label="Emergency contact phone" type="tel" placeholder="+44 7700 900123" value={v.phone} onChange={(e) => set({ ...v, phone: e.target.value })} />
        </div>
      );
      break;
    }
    case "insurance": {
      const v = draft.value;
      input = (
        <div className="grid gap-2 sm:grid-cols-2">
          <Input id={id} aria-label="Insurance provider" placeholder="Provider" maxLength={100} value={v.provider} onChange={(e) => set({ ...v, provider: e.target.value })} />
          <Input aria-label="Policy number" placeholder="Policy number" maxLength={60} value={v.policyNumber} onChange={(e) => set({ ...v, policyNumber: e.target.value })} />
        </div>
      );
      break;
    }
    case "insuranceWaiver":
      input = (
        <label htmlFor={id} className="flex items-center gap-2">
          <Checkbox id={id} checked={draft.value} onCheckedChange={(c) => set(c === true)} />
          <span>They&apos;ve acknowledged travelling without insurance for now</span>
        </label>
      );
      break;
    case "flight": {
      const v = draft.value;
      const put = (patch: Partial<FlightDraft>) => set({ ...v, ...patch });
      input = (
        <div className="space-y-2">
          <select id={id} className={SELECT} value={v.status} onChange={(e) => put({ status: e.target.value as FlightDraft["status"] })}>
            <option value="">Not given</option>
            <option value="booked">Booked</option>
            <option value="not_booked">Not booked yet</option>
          </select>
          {v.status === "booked" && (
            <div className="grid gap-2 sm:grid-cols-2">
              <Input aria-label="Airline" placeholder="Airline" maxLength={60} value={v.airline} onChange={(e) => put({ airline: e.target.value })} />
              <Input aria-label="Flight number" placeholder="Flight number" maxLength={10} value={v.flightNumber} onChange={(e) => put({ flightNumber: e.target.value })} />
              <Input aria-label="Arrival date" type="date" value={v.date} onChange={(e) => put({ date: e.target.value })} />
              <Input aria-label="Arrival time" type="time" value={v.time} onChange={(e) => put({ time: e.target.value })} />
              <Input aria-label="Arrival airport" placeholder="Arrival airport" maxLength={80} value={v.airport} onChange={(e) => put({ airport: e.target.value })} className="sm:col-span-2" />
            </div>
          )}
        </div>
      );
      break;
    }
  }

  return (
    <div className="space-y-1" data-testid={`portal-edit-${field.key}`}>
      <label htmlFor={id} className="text-xs uppercase text-muted-foreground">
        {field.label}
      </label>
      {input}
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={save} disabled={busy}>
          {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
          Save
        </Button>
        {saved && (
          <span className="inline-flex items-center gap-1 text-xs text-green-700">
            <Check className="h-3 w-3" /> Saved
          </span>
        )}
      </div>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  );
}
