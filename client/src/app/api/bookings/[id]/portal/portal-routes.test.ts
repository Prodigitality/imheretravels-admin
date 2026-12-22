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

const portalGuestLink = vi.fn();
const portalSaveField = vi.fn();
const portalSubmitRequirements = vi.fn();
const portalUploadPassport = vi.fn();
vi.mock("@/lib/portal-internal", () => ({
  portalGuestLink: (...a: unknown[]) => portalGuestLink(...a),
  portalSaveField: (...a: unknown[]) => portalSaveField(...a),
  portalSubmitRequirements: (...a: unknown[]) => portalSubmitRequirements(...a),
  portalUploadPassport: (...a: unknown[]) => portalUploadPassport(...a),
}));

import { GET } from "./route";
import { POST } from "./passport/route";
import { POST as GUEST_LINK } from "./guest-link/route";
import { POST as REQUIREMENTS } from "./requirements/route";
import { POST as UPLOAD } from "./passport-upload/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (method: string) => new NextRequest("http://localhost/api/bookings/b1/portal", { method, headers: { authorization: "Bearer t" } });
const jsonReq = (body: unknown) =>
  new NextRequest("http://localhost/api/bookings/b1/portal/guest-link", {
    method: "POST",
    headers: { authorization: "Bearer t", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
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

  it("guest links: staff only, valid action, and the portal hears who did it", async () => {
    requireStaff.mockResolvedValue({ ok: false, status: 403, error: "Your account has read-only access" });
    expect((await GUEST_LINK(jsonReq({ action: "issue" }), ctx("b1"))).status).toBe(403);
    expect(portalGuestLink).not.toHaveBeenCalled();

    requireStaff.mockResolvedValue({ ok: true, uid: "staff-1", role: "agent" });
    expect((await GUEST_LINK(jsonReq({ action: "delete-everything" }), ctx("b1"))).status).toBe(400);
    expect(portalGuestLink).not.toHaveBeenCalled();

    portalGuestLink.mockResolvedValue({ ok: true, url: "https://portal/account/guest/abc", expiresAt: "2027-02-08T23:59:59.000Z" });
    const res = await GUEST_LINK(jsonReq({ action: "issue", staffId: "someone-else" }), ctx("b1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, url: "https://portal/account/guest/abc" });
    expect(portalGuestLink).toHaveBeenCalledWith("issue", "b1", "staff-1"); // never the body's staffId

    portalGuestLink.mockResolvedValue({ ok: false, status: 409, error: "closed" });
    expect((await GUEST_LINK(jsonReq({ action: "revoke" }), ctx("b1"))).status).toBe(409);
  });

  it("requirements: staff only, known fields only, saved under the session's staff id", async () => {
    requireStaff.mockResolvedValue({ ok: false, status: 403, error: "Your account has read-only access" });
    expect((await REQUIREMENTS(jsonReq({ action: "submit" }), ctx("b1"))).status).toBe(403);
    expect(portalSubmitRequirements).not.toHaveBeenCalled();

    requireStaff.mockResolvedValue({ ok: true, uid: "staff-1", role: "agent" });
    expect((await REQUIREMENTS(jsonReq({ action: "save", field: { key: "userId", value: "x" } }), ctx("b1"))).status).toBe(400);
    expect((await REQUIREMENTS(jsonReq({ action: "save", field: { key: "dietary" } }), ctx("b1"))).status).toBe(400);
    expect(portalSaveField).not.toHaveBeenCalled();

    portalSaveField.mockResolvedValue({ ok: true, completion: "in_progress" });
    const res = await REQUIREMENTS(jsonReq({ action: "save", staffId: "x", field: { key: "dietary", value: "Vegan" } }), ctx("b1"));
    expect(await res.json()).toEqual({ success: true, completion: "in_progress" });
    expect(portalSaveField).toHaveBeenCalledWith("b1", "staff-1", "dietary", "Vegan");

    portalSubmitRequirements.mockResolvedValue({ ok: false, status: 422, error: "Can't submit yet." });
    const sub = await REQUIREMENTS(jsonReq({ action: "submit" }), ctx("b1"));
    expect(sub.status).toBe(422);
    expect(portalSubmitRequirements).toHaveBeenCalledWith("b1", "staff-1");
  });

  it("passport upload: staff only, a file under 4 MB, forwarded with the staff id", async () => {
    const upload = (file?: Blob) => {
      const form = new FormData();
      if (file) form.set("file", file, "scan.jpg");
      return new NextRequest("http://localhost/api/bookings/b1/portal/passport-upload", { method: "POST", headers: { authorization: "Bearer t" }, body: form });
    };
    requireStaff.mockResolvedValue({ ok: false, status: 403, error: "Your account has read-only access" });
    expect((await UPLOAD(upload(new Blob(["x"])), ctx("b1"))).status).toBe(403);

    requireStaff.mockResolvedValue({ ok: true, uid: "staff-1", role: "admin" });
    expect((await UPLOAD(upload(), ctx("b1"))).status).toBe(400);
    expect((await UPLOAD(upload(new Blob([new Uint8Array(4 * 1024 * 1024 + 1)])), ctx("b1"))).status).toBe(413);
    expect(portalUploadPassport).not.toHaveBeenCalled();

    portalUploadPassport.mockResolvedValue({ ok: true, completion: "ready" });
    const res = await UPLOAD(upload(new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" })), ctx("b1"));
    expect(res.status).toBe(200);
    expect(portalUploadPassport).toHaveBeenCalledWith("b1", "staff-1", expect.any(Blob));
  });
});
