/**
 * Plain-assert unit tests for the guest invitation cutover (portal slice 5d).
 * Run with: npx ts-node --transpile-only src/guest-invitation-link.test.ts
 */
import assert from "node:assert";
import { Timestamp } from "firebase-admin/firestore";
import { FORM_LINK, invitationLink, tourDay, usesPortal } from "./guest-invitation-link";

async function main() {
  // Switched off: no date (or a bad one) means the Form for everyone.
  assert.strictEqual(usesPortal("2027-06-01", undefined), false);
  assert.strictEqual(usesPortal("2027-06-01", ""), false);
  assert.strictEqual(usesPortal("2027-06-01", "01/03/2027"), false);
  assert.strictEqual(usesPortal("2027-06-01", 20270301), false);

  // Set: on or after the date goes to the portal, by departure date.
  assert.strictEqual(usesPortal("2027-03-01", "2027-03-01"), true);
  assert.strictEqual(usesPortal("2027-06-01", "2027-03-01"), true);
  assert.strictEqual(usesPortal("2027-02-28", "2027-03-01"), false);
  // No readable tour date: stay on the Form.
  assert.strictEqual(usesPortal(null, "2027-03-01"), false);

  // Tour dates as admin stores them.
  assert.strictEqual(tourDay(Timestamp.fromDate(new Date("2027-04-09T00:00:00Z"))), "2027-04-09");
  assert.strictEqual(tourDay("2027-04-09T00:00:00.000Z"), "2027-04-09");
  assert.strictEqual(tourDay("April 9, 2027"), null);
  assert.strictEqual(tourDay(undefined), null);

  // Off: the Form link, and the portal is never called.
  const realFetch = globalThis.fetch;
  let called = 0;
  globalThis.fetch = (async () => {
    called++;
    return new Response(JSON.stringify({ url: "https://portal.example/account/guest/tok" }), { status: 200 });
  }) as typeof fetch;
  try {
    const off = await invitationLink({ tourDate: "2027-06-01" }, "b1", undefined, "guest-invitation");
    assert.deepStrictEqual(off, { link: FORM_LINK, via: "form" });
    assert.strictEqual(called, 0);

    // On, but the portal isn't configured: an error, never the Form.
    delete process.env.PORTAL_URL;
    delete process.env.PORTAL_INTERNAL_SECRET;
    await assert.rejects(() => invitationLink({ tourDate: "2027-06-01" }, "b1", { portalFromTourDate: "2027-03-01" }, "guest-invitation"));
    assert.strictEqual(called, 0);

    // On and configured: the portal's link.
    process.env.PORTAL_URL = "https://portal.example";
    process.env.PORTAL_INTERNAL_SECRET = "x".repeat(40);
    const on = await invitationLink({ tourDate: "2027-06-01" }, "b1", { portalFromTourDate: "2027-03-01" }, "guest-invitation");
    assert.deepStrictEqual(on, { link: "https://portal.example/account/guest/tok", via: "portal" });

    // The portal refusing is an error too.
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: "trip_closed" }), { status: 409 })) as typeof fetch;
    await assert.rejects(() => invitationLink({ tourDate: "2027-06-01" }, "b1", { portalFromTourDate: "2027-03-01" }, "guest-invitation"), /409/);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log("guest-invitation-link tests passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
