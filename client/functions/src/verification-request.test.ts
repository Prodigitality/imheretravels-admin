/**
 * Plain-assert unit tests for who a verification email may go to.
 * Run with: npx ts-node --transpile-only src/verification-request.test.ts
 */
import assert from "node:assert";
import { escapeHtml, verificationRecipient } from "./verification-request";

const me = { uid: "u1", token: { email: "agent@example.com" } };

// Not signed in.
assert.strictEqual(verificationRecipient(undefined, { userId: "u1" }).ok, false);
assert.deepStrictEqual(
  (verificationRecipient(null, {}) as { code: string }).code,
  "unauthenticated",
);

// Own account: the email comes from the auth token, never the request.
assert.deepStrictEqual(verificationRecipient(me, { userId: "u1" }), {
  ok: true,
  uid: "u1",
  email: "agent@example.com",
});
assert.deepStrictEqual(verificationRecipient(me, {}), {
  ok: true,
  uid: "u1",
  email: "agent@example.com",
});

// Someone else's account.
assert.deepStrictEqual(
  (verificationRecipient(me, { userId: "u2" }) as { code: string }).code,
  "permission-denied",
);
assert.deepStrictEqual(
  (verificationRecipient(me, { userId: "" }) as { code: string }).code,
  "permission-denied",
);

// Signed in without an email (e.g. anonymous auth).
assert.deepStrictEqual(
  (verificationRecipient({ uid: "u1", token: {} }, {}) as { code: string }).code,
  "failed-precondition",
);
assert.deepStrictEqual(
  (verificationRecipient({ uid: "u1", token: { email: "  " } }, {}) as { code: string }).code,
  "failed-precondition",
);

// Names are escaped before they go into the HTML template.
assert.strictEqual(
  escapeHtml(`<a href="x">Bob's</a> & co`),
  "&lt;a href=&quot;x&quot;&gt;Bob&#39;s&lt;/a&gt; &amp; co",
);
assert.strictEqual(escapeHtml("Ana"), "Ana");

console.log("verification-request: all assertions passed");
