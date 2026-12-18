/**
 * Plain-assert tests. Run with: npx ts-node src/installment-override.test.ts
 */
import assert from "node:assert";
import { hasInstallmentDatesOverride } from "./installment-override";
import { encodeMimeHeader } from "./mime-header";

assert.equal(hasInstallmentDatesOverride("2027-01-22"), true);
assert.equal(hasInstallmentDatesOverride("2027-01-22, 2027-02-26"), true);
assert.equal(hasInstallmentDatesOverride(""), false);
assert.equal(hasInstallmentDatesOverride(undefined), false);
assert.equal(hasInstallmentDatesOverride("Jan 22, 2027"), false);
assert.equal(hasInstallmentDatesOverride("2027-13-40"), false);

assert.equal(encodeMimeHeader("Reservation Confirmed - Peru Expedition"), "Reservation Confirmed - Peru Expedition");
const encoded = encodeMimeHeader("Reservation Confirmed - TEST · Christmas Sale click-through, José’s trip");
assert.ok(encoded.startsWith("=?UTF-8?B?"));
const decoded = encoded
  .split(" ")
  .map((w) => Buffer.from(w.slice(10, -2), "base64"))
  .reduce((a, b) => Buffer.concat([a, b]));
assert.equal(decoded.toString("utf8"), "Reservation Confirmed - TEST · Christmas Sale click-through, José’s trip");
for (const w of encoded.split(" ")) assert.ok(w.length <= 75, `encoded word too long: ${w.length}`);
console.log("installment-override + mime-header tests passed");
