import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Privacy request routes: admins only, and input checked before any data is
// touched. The server module is mocked.
vi.mock("server-only", () => ({}));

const requireAdmin = vi.fn();
vi.mock("@/lib/require-admin", () => ({ requireAdmin: (h: string | null) => requireAdmin(h) }));
vi.mock("@/lib/partner-applications-server", () => ({ staffDisplayName: async () => "Bella Staff" }));

const listPrivacyCases = vi.fn();
const decidePrivacyCase = vi.fn();
vi.mock("@/lib/privacy-requests-server", () => ({
  listPrivacyCases: () => listPrivacyCases(),
  decidePrivacyCase: (...a: unknown[]) => decidePrivacyCase(...a),
}));

import { GET } from "./route";
import { POST } from "./[caseRef]/route";

const get = () => new NextRequest("http://localhost/api/privacy-requests", { headers: { authorization: "Bearer t" } });
const post = (body: unknown) =>
  new NextRequest("http://localhost/api/privacy-requests/x", {
    method: "POST",
    headers: { authorization: "Bearer t", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const ctx = (caseRef: string) => ({ params: Promise.resolve({ caseRef }) });

beforeEach(() => vi.clearAllMocks());

describe("privacy request routes", () => {
  it("refuse anyone but an admin before loading or changing anything", async () => {
    for (const [status, error] of [
      [401, "Unauthorized"],
      [403, "Admin access required"],
    ] as const) {
      requireAdmin.mockResolvedValue({ ok: false, status, error });
      expect((await GET(get())).status).toBe(status);
      expect((await POST(post({ action: "start" }), ctx("PR-7K3F-9Q2M"))).status).toBe(status);
    }
    expect(listPrivacyCases).not.toHaveBeenCalled();
    expect(decidePrivacyCase).not.toHaveBeenCalled();
  });

  it("checks the reference and the body", async () => {
    requireAdmin.mockResolvedValue({ ok: true, uid: "s1" });
    expect((await POST(post({ action: "start" }), ctx("../x"))).status).toBe(400);
    expect((await POST(post({ action: "complete" }), ctx("PR-7K3F-9Q2M"))).status).toBe(400);
    expect((await POST(post({ action: "decline", outcome: "withdrawn" }), ctx("PR-7K3F-9Q2M"))).status).toBe(400);
    expect(decidePrivacyCase).not.toHaveBeenCalled();
  });

  it("records who decided, from the session", async () => {
    requireAdmin.mockResolvedValue({ ok: true, uid: "s1" });
    decidePrivacyCase.mockResolvedValue({ ok: true, case: { caseRef: "PR-7K3F-9Q2M", state: "completed" } });
    const res = await POST(post({ action: "complete", outcome: "done_as_asked", note: "fixed", uid: "someone-else" }), ctx("PR-7K3F-9Q2M"));
    expect(res.status).toBe(200);
    expect(decidePrivacyCase).toHaveBeenCalledWith(
      "PR-7K3F-9Q2M",
      { action: "complete", outcome: "done_as_asked", note: "fixed" },
      { uid: "s1", name: "Bella Staff" },
    );
  });

  it("passes a missing case and a refused move through", async () => {
    requireAdmin.mockResolvedValue({ ok: true, uid: "s1" });
    decidePrivacyCase.mockResolvedValueOnce({ ok: false, status: 404, error: "Case not found" });
    expect((await POST(post({ action: "start" }), ctx("PR-7K3F-9Q2M"))).status).toBe(404);
    decidePrivacyCase.mockResolvedValueOnce({ ok: false, status: 409, error: "Download cases are closed automatically" });
    expect((await POST(post({ action: "reopen", note: "x" }), ctx("PR-7K3F-9Q2M"))).status).toBe(409);
  });
});
