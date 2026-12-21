import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Portal staff routes (05 L4): staff only, viewers refused, and a passport
// URL only after its view is logged. Firestore and Storage are mocked.
vi.mock("server-only", () => ({}));

const requireStaff = vi.fn();
vi.mock("@/lib/require-staff", () => ({ requireStaff: (h: string | null) => requireStaff(h) }));

const calls: string[] = [];
let passportDocs: { id: string; get: (k: string) => unknown }[] = [];
const auditAdd = vi.fn(async () => {
  calls.push("audit");
});
const getSignedUrl = vi.fn(async () => {
  calls.push("sign");
  return ["https://signed.example/passport"];
});

vi.mock("@/lib/firebase-admin-db", () => {
  const query = {
    where: () => query,
    limit: () => query,
    get: async () => ({ docs: passportDocs, empty: passportDocs.length === 0 }),
  };
  return {
    adminDb: () => ({
      collection: (name: string) => (name === "auditLogs" ? { add: auditAdd } : query),
    }),
    adminBucket: () => ({ file: () => ({ getSignedUrl }) }),
  };
});

import { GET } from "./route";
import { POST } from "./passport/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (method: string) => new NextRequest("http://localhost/api/bookings/b1/portal", { method, headers: { authorization: "Bearer t" } });
const doc = (path: string) => ({ id: "d1", get: (k: string) => (k === "storageObjectPath" ? path : undefined) });

beforeEach(() => {
  calls.length = 0;
  passportDocs = [];
  vi.clearAllMocks();
});

describe("portal staff routes", () => {
  it("refuse callers who aren't admin or agent before touching data", async () => {
    for (const [status, error] of [
      [401, "Unauthorized"],
      [403, "Your account has read-only access"],
    ] as const) {
      requireStaff.mockResolvedValue({ ok: false, status, error });
      expect((await GET(req("GET"), ctx("b1"))).status).toBe(status);
      expect((await POST(req("POST"), ctx("b1"))).status).toBe(status);
    }
    expect(auditAdd).not.toHaveBeenCalled();
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it("logs the view before handing out the passport URL", async () => {
    requireStaff.mockResolvedValue({ ok: true, uid: "staff-1", role: "agent" });
    passportDocs = [doc("traveller-documents/b1/d1.jpg")];
    const res = await POST(req("POST"), ctx("b1"));
    expect(res.status).toBe(200);
    expect((await res.json()).url).toBe("https://signed.example/passport");
    expect(calls).toEqual(["audit", "sign"]);
    expect(auditAdd).toHaveBeenCalledWith(
      expect.objectContaining({ actorType: "staff", actorId: "staff-1", action: "document.viewed", targetId: "d1" }),
    );
  });

  it("gives no URL when the log can't be written", async () => {
    requireStaff.mockResolvedValue({ ok: true, uid: "staff-1", role: "admin" });
    passportDocs = [doc("traveller-documents/b1/d1.jpg")];
    auditAdd.mockRejectedValueOnce(new Error("down"));
    const res = await POST(req("POST"), ctx("b1"));
    expect(res.status).toBe(500);
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it("never opens a copy outside this booking's trip prefix (e.g. one kept on file)", async () => {
    requireStaff.mockResolvedValue({ ok: true, uid: "staff-1", role: "admin" });
    passportDocs = [doc("traveller-documents/accounts/u1/d1.jpg")];
    expect((await POST(req("POST"), ctx("b1"))).status).toBe(404);
    expect(auditAdd).not.toHaveBeenCalled();
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it("rejects malformed ids", async () => {
    requireStaff.mockResolvedValue({ ok: true, uid: "staff-1", role: "admin" });
    expect((await POST(req("POST"), ctx("../x"))).status).toBe(400);
  });
});
