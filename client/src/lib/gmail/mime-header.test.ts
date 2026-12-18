import { describe, expect, it } from "vitest";
import { encodeMimeHeader } from "./mime-header";

const decode = (header: string) =>
  header
    .split(" ")
    .map((w) => Buffer.from(w.slice(10, -2), "base64"))
    .reduce((a, b) => Buffer.concat([a, b]))
    .toString("utf8");

describe("encodeMimeHeader", () => {
  it("leaves plain ASCII alone", () => {
    expect(encodeMimeHeader("Reservation Confirmed - Peru Expedition")).toBe("Reservation Confirmed - Peru Expedition");
  });
  it("encodes non-ASCII as UTF-8 encoded words that decode back exactly", () => {
    const subject = "Reservation Confirmed - TEST · Christmas Sale click-through, José’s trip → Siargao";
    const out = encodeMimeHeader(subject);
    expect(out.startsWith("=?UTF-8?B?")).toBe(true);
    expect(decode(out)).toBe(subject);
    for (const w of out.split(" ")) expect(w.length).toBeLessThanOrEqual(75);
  });
});
