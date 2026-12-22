import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Staff task routes: staff only (viewers refused) and input checked before
// any data is touched. The server module is mocked.
vi.mock("server-only", () => ({}));

const requireStaff = vi.fn();
vi.mock("@/lib/require-staff", () => ({ requireStaff: (h: string | null) => requireStaff(h) }));
vi.mock("@/lib/partner-applications-server", () => ({ staffDisplayName: async () => "Bella Staff" }));

const listStaffTasks = vi.fn();
const decideStaffTask = vi.fn();
vi.mock("@/lib/staff-tasks-server", () => ({
  listStaffTasks: () => listStaffTasks(),
  decideStaffTask: (...a: unknown[]) => decideStaffTask(...a),
}));

import { GET } from "./route";
import { POST } from "./[id]/route";

const get = () => new NextRequest("http://localhost/api/staff-tasks", { headers: { authorization: "Bearer t" } });
const post = (body: unknown) =>
  new NextRequest("http://localhost/api/staff-tasks/x", {
    method: "POST",
    headers: { authorization: "Bearer t", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => vi.clearAllMocks());

describe("staff task routes", () => {
  it("refuse non-staff and viewers before loading or changing anything", async () => {
    for (const [status, error] of [
      [401, "Unauthorized"],
      [403, "Your account has read-only access"],
    ] as const) {
      requireStaff.mockResolvedValue({ ok: false, status, error });
      expect((await GET(get())).status).toBe(status);
      expect((await POST(post({ action: "done" }), ctx("t1"))).status).toBe(status);
    }
    expect(listStaffTasks).not.toHaveBeenCalled();
    expect(decideStaffTask).not.toHaveBeenCalled();
  });

  it("checks the id and the body", async () => {
    requireStaff.mockResolvedValue({ ok: true, uid: "s1", role: "agent" });
    expect((await POST(post({ action: "done" }), ctx("../x"))).status).toBe(400);
    expect((await POST(post({ action: "archive" }), ctx("t1"))).status).toBe(400);
    expect(decideStaffTask).not.toHaveBeenCalled();
  });

  it("records who closed it, from the session", async () => {
    requireStaff.mockResolvedValue({ ok: true, uid: "s1", role: "agent" });
    decideStaffTask.mockResolvedValue({ ok: true, status: "done", changed: true });
    const res = await POST(post({ action: "done", note: "chased", uid: "someone-else" }), ctx("trip_requirements_overdue_b1"));
    expect(res.status).toBe(200);
    expect(decideStaffTask).toHaveBeenCalledWith(
      "trip_requirements_overdue_b1",
      { action: "done", note: "chased" },
      { uid: "s1", name: "Bella Staff" },
    );
  });

  it("passes a missing task through as 404", async () => {
    requireStaff.mockResolvedValue({ ok: true, uid: "s1", role: "admin" });
    decideStaffTask.mockResolvedValue({ ok: false, status: 404, error: "Task not found" });
    expect((await POST(post({ action: "reopen" }), ctx("t9"))).status).toBe(404);
  });
});
