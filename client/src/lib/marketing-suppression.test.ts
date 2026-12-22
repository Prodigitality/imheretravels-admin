import { beforeEach, describe, expect, it, vi } from "vitest";

// Unsubscribes reach the shared suppression list: through the portal when it
// answers, else written directly. Firestore and the portal call are mocked.
vi.mock("server-only", () => ({}));

const portalRecordUnsubscribe = vi.fn();
vi.mock("@/lib/portal-internal", () => ({ portalRecordUnsubscribe: (e: string) => portalRecordUnsubscribe(e) }));

const existing: Record<string, unknown> = {};
const writes: { op: string; id: string; data: Record<string, unknown> }[] = [];
const tx = {
  get: async (ref: { id: string }) => ({ get: (path: string) => (path === "marketingEmail.suppressed" ? existing[ref.id] : undefined) }),
  set: (ref: { id: string }, data: Record<string, unknown>) => writes.push({ op: "set", id: ref.id, data }),
  create: (ref: { id: string }, data: Record<string, unknown>) => writes.push({ op: "create", id: ref.id, data }),
};
vi.mock("@/lib/firebase-admin-db", () => ({
  adminDb: () => ({
    collection: (name: string) => ({ doc: (id?: string) => ({ id: id ?? `${name}-new` }) }),
    runTransaction: (fn: (t: typeof tx) => unknown) => fn(tx),
  }),
}));

import { propagateUnsubscribe, suppressionId } from "@/lib/marketing-suppression";

beforeEach(() => {
  vi.clearAllMocks();
  writes.length = 0;
  for (const k of Object.keys(existing)) delete existing[k];
});

describe("propagateUnsubscribe", () => {
  it("keys the list the way the portal does (trim + lowercase, SHA-256)", () => {
    expect(suppressionId(" Ana@Example.COM ")).toBe(suppressionId("ana@example.com"));
    expect(suppressionId("ana@example.com")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("lets the portal record it when it answers", async () => {
    portalRecordUnsubscribe.mockResolvedValue({ ok: true, suppressed: "added", account: "withdrawn" });
    expect(await propagateUnsubscribe("ana@example.com")).toBe("portal");
    expect(writes).toEqual([]);
  });

  it("writes the suppression and an audit entry itself when the portal isn't there", async () => {
    portalRecordUnsubscribe.mockResolvedValue({ ok: false, status: 503, error: "not set" });
    expect(await propagateUnsubscribe("ana@example.com")).toBe("direct");
    const id = suppressionId("ana@example.com");
    expect(writes[0]).toMatchObject({ op: "set", id, data: { marketingEmail: { suppressed: true, reason: "unsubscribed", source: "admin_follow_up" } } });
    expect(writes[1]).toMatchObject({ op: "create", data: { action: "marketing.suppressed", targetId: id, actorType: "system" } });
    expect(JSON.stringify(writes)).not.toContain("ana@example.com");
  });

  it("writes nothing when the address is already suppressed", async () => {
    portalRecordUnsubscribe.mockResolvedValue({ ok: false, status: 502, error: "down" });
    existing[suppressionId("ana@example.com")] = true;
    expect(await propagateUnsubscribe("ana@example.com")).toBe("already");
    expect(writes).toEqual([]);
  });
});
