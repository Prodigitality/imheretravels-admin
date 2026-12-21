import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { portalGuestLink, portalSaveField, portalSubmitRequirements, portalUploadPassport } from "./portal-internal";

const fetchMock = vi.fn();
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("PORTAL_URL", "https://portal.example");
  vi.stubEnv("PORTAL_INTERNAL_SECRET", "x".repeat(40));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  fetchMock.mockReset();
});

const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("portalGuestLink", () => {
  it("sends the secret and the staff id to the portal's internal route", async () => {
    fetchMock.mockResolvedValue(reply(200, { url: "https://portal.example/account/guest/t", expiresAt: "2027-01-01T00:00:00.000Z" }));
    expect(await portalGuestLink("issue", "b1", "staff-1")).toEqual({ ok: true, url: "https://portal.example/account/guest/t", expiresAt: "2027-01-01T00:00:00.000Z" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://portal.example/account/api/internal/guest-links");
    expect(init.headers.authorization).toBe(`Bearer ${"x".repeat(40)}`);
    expect(JSON.parse(init.body)).toEqual({ action: "issue", bookingId: "b1", staffId: "staff-1" });
  });

  it("explains portal refusals in staff words", async () => {
    fetchMock.mockResolvedValue(reply(409, { error: "trip_closed" }));
    expect(await portalGuestLink("issue", "b1", "s")).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/cancelled or has already started/) });
    fetchMock.mockResolvedValue(reply(401, { error: "unauthorised" }));
    expect(await portalGuestLink("revoke", "b1", "s")).toMatchObject({ ok: false, status: 502 });
  });

  it("doesn't call out when not configured, and survives a network failure", async () => {
    vi.stubEnv("PORTAL_INTERNAL_SECRET", "");
    expect(await portalGuestLink("issue", "b1", "s")).toMatchObject({ ok: false, status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
    vi.stubEnv("PORTAL_INTERNAL_SECRET", "x".repeat(40));
    fetchMock.mockRejectedValue(new Error("ECONNRESET"));
    expect(await portalGuestLink("revoke", "b1", "s")).toMatchObject({ ok: false, status: 502 });
  });

  it("reads a revoke count", async () => {
    fetchMock.mockResolvedValue(reply(200, { revoked: 1 }));
    expect(await portalGuestLink("revoke", "b1", "s")).toEqual({ ok: true, revoked: 1 });
  });
});

describe("staff editing calls", () => {
  it("saves one field and reads the completion back", async () => {
    fetchMock.mockResolvedValue(reply(200, { completion: "in_progress", submitted: false }));
    expect(await portalSaveField("b1", "staff-1", "dietary", "Vegan")).toEqual({ ok: true, completion: "in_progress" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://portal.example/account/api/internal/trip-requirements");
    expect(JSON.parse(init.body)).toEqual({ action: "save", bookingId: "b1", staffId: "staff-1", field: { key: "dietary", value: "Vegan" } });
  });

  it("says which value was refused, what's missing on submit, and when the trip is closed", async () => {
    fetchMock.mockResolvedValue(reply(400, { error: "invalid_value", detail: { field: "whatsApp" } }));
    expect(await portalSaveField("b1", "s", "whatsApp", "123")).toMatchObject({ ok: false, status: 400, error: expect.stringMatching(/country code/) });
    fetchMock.mockResolvedValue(reply(422, { error: "incomplete", detail: { missing: ["passport"], errors: {} } }));
    expect(await portalSubmitRequirements("b1", "s")).toMatchObject({ ok: false, status: 422, error: expect.stringMatching(/passport copy/) });
    fetchMock.mockResolvedValue(reply(409, { error: "read_only" }));
    expect(await portalSaveField("b1", "s", "dietary", "x")).toMatchObject({ ok: false, status: 409, error: expect.stringMatching(/can't be changed/) });
    fetchMock.mockResolvedValue(reply(429, { error: "rate_limited" }));
    expect(await portalSaveField("b1", "s", "dietary", "x")).toMatchObject({ ok: false, status: 429 });
  });

  it("uploads a passport as multipart with the staff id", async () => {
    fetchMock.mockResolvedValue(reply(200, { completion: "ready" }));
    expect(await portalUploadPassport("b1", "staff-1", new Blob(["x"], { type: "image/jpeg" }))).toEqual({ ok: true, completion: "ready" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe("https://portal.example/account/api/internal/trip-requirements/passport");
    expect(init.headers["content-type"]).toBeUndefined();
    const form = init.body as FormData;
    expect(form.get("bookingId")).toBe("b1");
    expect(form.get("staffId")).toBe("staff-1");
    expect(form.get("file")).toBeInstanceOf(Blob);
    fetchMock.mockResolvedValue(reply(415, { error: "bad_type" }));
    expect(await portalUploadPassport("b1", "s", new Blob(["x"]))).toMatchObject({ ok: false, error: "Use a JPG, PNG or PDF" });
  });
});
