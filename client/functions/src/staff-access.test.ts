/**
 * Plain-assert unit tests for the staff-only callable check.
 * Run with: npx ts-node --transpile-only src/staff-access.test.ts
 */
import assert from "node:assert";
import { staffAccessDenial } from "./staff-access";

const code = (uid: string | undefined | null, user: Parameters<typeof staffAccessDenial>[1]) =>
  staffAccessDenial(uid, user)?.code ?? "ok";

// Not signed in: refused before the users doc matters.
assert.strictEqual(code(undefined, undefined), "unauthenticated");
assert.strictEqual(code(null, { role: "admin", isApproved: true }), "unauthenticated");
assert.strictEqual(code("", { role: "admin", isApproved: true }), "unauthenticated");

// Approved admin and agent get through.
assert.strictEqual(code("u1", { role: "admin", isApproved: true }), "ok");
assert.strictEqual(code("u1", { role: "agent", isApproved: true }), "ok");

// Viewers are read-only.
assert.strictEqual(code("u1", { role: "viewer", isApproved: true }), "permission-denied");
assert.match(staffAccessDenial("u1", { role: "viewer", isApproved: true })!.message, /read-only/);

// Signed in but not approved staff.
assert.strictEqual(code("u1", undefined), "permission-denied"); // no users doc
assert.strictEqual(code("u1", {}), "permission-denied");
assert.strictEqual(code("u1", { role: "admin", isApproved: false }), "permission-denied");
assert.strictEqual(code("u1", { role: "admin" }), "permission-denied");
assert.strictEqual(code("u1", { role: "admin", isApproved: "true" }), "permission-denied");
assert.strictEqual(code("u1", { role: "viewer", isApproved: false }), "permission-denied");
assert.strictEqual(code("u1", { role: "customer", isApproved: true }), "permission-denied");
assert.strictEqual(code("u1", { isApproved: true }), "permission-denied");

console.log("staff-access: all assertions passed");
