/**
 * Plain-assert unit tests for who a verification email may go to.
 * Run with: npx ts-node --transpile-only src/verification-request.test.ts
 */
import assert from "node:assert";
import { escapeHtml, resendWaitSeconds, RESEND_COOLDOWN_MS, verificationRecipient } from "./verification-request";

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

// Resend cooldown: one email a minute per account.
const now = Date.parse("2026-12-21T10:00:00Z");
assert.strictEqual(RESEND_COOLDOWN_MS, 60_000);
assert.strictEqual(resendWaitSeconds(undefined, now), 0); // first email
assert.strictEqual(resendWaitSeconds(null, now), 0);
assert.strictEqual(resendWaitSeconds(NaN, now), 0);
assert.strictEqual(resendWaitSeconds(now, now), 60); // just sent
assert.strictEqual(resendWaitSeconds(now - 1_000, now), 59);
assert.strictEqual(resendWaitSeconds(now - 59_500, now), 1); // rounds up
assert.strictEqual(resendWaitSeconds(now - 60_000, now), 0); // exactly a minute
assert.strictEqual(resendWaitSeconds(now - 3_600_000, now), 0);
assert.strictEqual(resendWaitSeconds(now + 3_600_000, now), 60); // future: capped
assert.strictEqual(resendWaitSeconds(now - 5_000, now, 10_000), 5);

console.log("verification-request: all assertions passed");
