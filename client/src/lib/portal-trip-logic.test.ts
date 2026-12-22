import { describe, expect, it } from "vitest";
import {
  completionOf,
  countryName,
  dueDate,
  editDraft,
  fieldProblem,
  guestLinkState,
  isEditableKey,
  issuerLabel,
  reminderLabel,
  staffFields,
  submitProblem,
  tripEditable,
} from "./portal-trip-logic";

describe("dueDate", () => {
  it("is 30 days before departure, like the portal", () => {
    expect(dueDate("2027-03-10")).toBe("2027-02-08");
    expect(dueDate(null)).toBeNull();
    expect(dueDate("10/03/2027")).toBeNull();
  });
});

describe("staffFields", () => {
  it("shows every field in order, blank when missing", () => {
    const rows = staffFields(undefined);
    expect(rows.map((r) => r.key)).toEqual([
      "legalName",
      "dateOfBirth",
      "nationality",
      "whatsApp",
      "dietary",
      "emergencyContact",
      "insurance",
      "insuranceWaiver",
      "flight",
    ]);
    expect(rows.every((r) => r.value === "")).toBe(true);
  });

  it("renders values and keeps source and confirmation", () => {
    const rows = staffFields({
      legalName: { value: "Pat Quinn", source: "travel_profile", confirmedAt: { seconds: 1 } },
      dietary: { value: "none", source: "customer", confirmedAt: null },
      emergencyContact: { value: { name: "Sam", phone: "+447700900123" }, source: "travel_profile", confirmedAt: null },
      insurance: { value: { provider: "Acme", policyNumber: "P-1" }, source: "customer" },
      insuranceWaiver: { value: false, source: "customer" },
      flight: { value: { status: "booked", airline: "PAL", flightNumber: "PR 100", date: "2027-03-01", time: "09:30", airport: "MNL" }, source: "customer" },
    });
    const by = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(by.legalName).toMatchObject({ value: "Pat Quinn", source: "travel_profile", confirmed: true });
    expect(by.dietary!.value).toBe("None");
    expect(by.emergencyContact).toMatchObject({ value: "Sam, +447700900123", confirmed: false });
    expect(by.insurance!.value).toBe("Acme, policy P-1");
    expect(by.insuranceWaiver!.value).toBe("");
    expect(by.flight!.value).toBe("PAL · PR 100 · 2027-03-01 09:30 · MNL");
  });

  it("says when the flight isn't booked yet, and ignores unknown sources", () => {
    const rows = staffFields({ flight: { value: { status: "not_booked" }, source: "nonsense" } });
    expect(rows.find((r) => r.key === "flight")).toMatchObject({ value: "Not booked yet", source: "customer" });
  });
});

describe("guest links", () => {
  const now = new Date("2027-01-10T12:00:00Z");
  it("revoked beats expired, like the portal", () => {
    expect(guestLinkState({ revokedAt: new Date("2027-01-01"), expiresAt: new Date("2026-12-01") }, now)).toBe("revoked");
    expect(guestLinkState({ revokedAt: null, expiresAt: new Date("2027-01-10T12:00:00Z") }, now)).toBe("expired");
    expect(guestLinkState({ revokedAt: null, expiresAt: new Date("2027-02-01") }, now)).toBe("live");
  });
  it("names the issuer", () => {
    expect(issuerLabel({ type: "customer", id: "u" })).toBe("Main Booker");
    expect(issuerLabel({ type: "staff", id: "s" })).toBe("Staff");
    expect(issuerLabel({ type: "system", id: "j" })).toBe("Automatic");
    expect(issuerLabel(null)).toBe("Unknown");
  });
});

describe("labels", () => {
  it("reads reminder stages and completion", () => {
    expect(reminderLabel("t14")).toBe("14 days before the deadline");
    expect(reminderLabel("overdue")).toBe("After the deadline");
    expect(completionOf("ready")).toBe("ready");
    expect(completionOf("weird")).toBe("not_started");
  });
});

describe("staff editing", () => {
  it("keeps staff-entered values tagged, with the raw value for editing", () => {
    const rows = staffFields({ nationality: { value: "GB", source: "staff", confirmedAt: { seconds: 1 } } });
    expect(rows.find((r) => r.key === "nationality")).toMatchObject({ value: "United Kingdom", raw: "GB", source: "staff", confirmed: true });
    expect(rows.find((r) => r.key === "legalName")!.raw).toBeNull();
    expect(countryName("ZZZ")).toBe("ZZZ");
  });

  it("keeps values imported from the Google Form tagged as such (slice 5e)", () => {
    const rows = staffFields({ dietary: { value: "none", source: "form", confirmedAt: { seconds: 1 } } });
    expect(rows.find((r) => r.key === "dietary")).toMatchObject({ value: "None", source: "form", confirmed: true });
  });

  it("follows the portal's edit rule", () => {
    const today = "2027-01-10";
    expect(tripEditable("Confirmed", "2027-01-05", "2027-01-10", today)).toBe(true);
    expect(tripEditable("Confirmed", "2027-01-01", "2027-01-09", today)).toBe(false);
    expect(tripEditable("Confirmed", "2027-01-09", null, today)).toBe(false);
    expect(tripEditable("Cancelled", "2027-03-01", null, today)).toBe(false);
    expect(tripEditable(undefined, null, null, today)).toBe(true);
  });

  it("builds complete drafts in the portal's shapes", () => {
    expect(editDraft("legalName", null)).toEqual({ key: "legalName", value: "" });
    expect(editDraft("insuranceWaiver", true)).toEqual({ key: "insuranceWaiver", value: true });
    expect(editDraft("emergencyContact", { name: "Sam" })).toEqual({ key: "emergencyContact", value: { name: "Sam", phone: "" } });
    expect(editDraft("flight", { status: "odd", airline: "PAL" })).toEqual({
      key: "flight",
      value: { status: "", airline: "PAL", flightNumber: "", date: "", time: "", airport: "" },
    });
    expect(isEditableKey("flight")).toBe(true);
    expect(isEditableKey("passport")).toBe(false);
  });

  it("explains refusals", () => {
    expect(fieldProblem("whatsApp")).toMatch(/country code/);
    expect(fieldProblem("legalName")).toMatch(/didn't accept/);
    expect(submitProblem({ missing: ["passport", "flight"], errors: { flight: "Tell us whether you've booked your flight yet." } })).toBe(
      "Can't submit yet. Still needed: passport copy, arrival flight.",
    );
    expect(submitProblem({ missing: [], errors: { dateOfBirth: "Travellers must be 18 or over" } })).toBe(
      "Can't submit yet. Travellers must be 18 or over.",
    );
    expect(submitProblem(null)).toMatch(/missing/);
  });
});
