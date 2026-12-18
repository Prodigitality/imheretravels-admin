import { describe, expect, it } from "vitest";
import { effectiveStatus, isSaleOpen, lostSlots, pickSlots, publicState, salePriceFor, type SlotLike } from "./slots";

const NOW = 1_800_000_000_000;
const ladder = (...statuses: SlotLike["status"][]): SlotLike[] =>
  statuses.map((status, i) => ({ index: i + 1, status, heldUntilMs: status === "held" || status === "paying" ? NOW + 60_000 : null }));

describe("lostSlots", () => {
  it("reports shown slots that are held, sold or gone from the ladder", () => {
    const slots = ladder("held", "sold", "available");
    expect(lostSlots(slots, [1, 2, 3, 4], NOW)).toEqual([1, 2, 4]);
  });

  it("ignores earlier slots freeing up: the shown ones are still there", () => {
    expect(lostSlots(ladder("available", "available", "available"), [2, 3], NOW)).toEqual([]);
  });

  it("treats an expired hold as free again", () => {
    const expired: SlotLike = { index: 1, status: "held", heldUntilMs: NOW - 1 };
    expect(lostSlots([expired], [1], NOW)).toEqual([]);
  });

  it("finds nothing lost when no slots were sent", () => {
    expect(lostSlots(ladder("sold"), [], NOW)).toEqual([]);
  });
});

describe("pickSlots", () => {
  it("takes the lowest free slots in ladder order", () => {
    const picked = pickSlots(ladder("sold", "available", "available", "available"), 2, NOW);
    expect(picked?.map((s) => s.index)).toEqual([2, 3]);
  });

  it("skips held slots and refuses when not enough are free", () => {
    const slots = ladder("available", "held", "sold", "available");
    expect(pickSlots(slots, 2, NOW)?.map((s) => s.index)).toEqual([1, 4]);
    expect(pickSlots(slots, 3, NOW)).toBeNull();
  });

  it("treats an expired hold as free (lazy expiry)", () => {
    const slots: SlotLike[] = [{ index: 1, status: "held", heldUntilMs: NOW - 1 }];
    expect(pickSlots(slots, 1, NOW)?.map((s) => s.index)).toEqual([1]);
  });

  it("an unexpired paying slot is never picked", () => {
    expect(pickSlots(ladder("paying"), 1, NOW)).toBeNull();
  });

  it("rejects invalid party sizes", () => {
    expect(pickSlots(ladder("available"), 0, NOW)).toBeNull();
    expect(pickSlots(ladder("available"), 1.5, NOW)).toBeNull();
  });
});

describe("slot states", () => {
  it("maps to public states without holder detail", () => {
    expect(publicState({ index: 1, status: "paying", heldUntilMs: NOW + 1 }, NOW)).toBe("on_hold");
    expect(publicState({ index: 1, status: "held", heldUntilMs: NOW }, NOW)).toBe("available");
    expect(effectiveStatus({ index: 1, status: "sold" }, NOW)).toBe("sold");
  });
});

describe("salePriceFor", () => {
  it("matches the Black Friday CSV", () => {
    expect(salePriceFor(2199, 500)).toBe(1699);
    expect(salePriceFor(1499, 75)).toBe(1424);
    expect(salePriceFor(100, 500)).toBe(0);
  });
});

describe("isSaleOpen", () => {
  it("needs live status inside the window; null end means TBA", () => {
    expect(isSaleOpen({ status: "live", startAtMs: NOW - 1, endAtMs: null }, NOW)).toBe(true);
    expect(isSaleOpen({ status: "live", startAtMs: NOW + 1, endAtMs: null }, NOW)).toBe(false);
    expect(isSaleOpen({ status: "live", startAtMs: null, endAtMs: NOW }, NOW)).toBe(false);
    expect(isSaleOpen({ status: "paused", startAtMs: null, endAtMs: null }, NOW)).toBe(false);
  });
});

describe("discount model", () => {
  it("defaults anything unknown to tiered", async () => {
    const { parseDiscountModel } = await import("./slots");
    expect(parseDiscountModel(undefined)).toEqual({ type: "tiered" });
    expect(parseDiscountModel({ type: "percent", percent: 0 })).toEqual({ type: "tiered" });
    expect(parseDiscountModel({ type: "percent", percent: 20 })).toEqual({ type: "percent", percent: 20 });
  });
});

describe("fixed-deposit terms", () => {
  it("parse only a positive deposit and a yyyy-mm-dd balance date", async () => {
    const { parsePaymentTerms } = await import("./slots");
    expect(parsePaymentTerms(undefined)).toBeNull();
    expect(parsePaymentTerms({ depositGBP: 0, balanceDueDate: "2027-01-22" })).toBeNull();
    expect(parsePaymentTerms({ depositGBP: 500, balanceDueDate: "22/01/2027" })).toBeNull();
    expect(parsePaymentTerms({ depositGBP: 500, balanceDueDate: "2027-01-22" })).toEqual({ depositGBP: 500, balanceDueDate: "2027-01-22" });
  });

  it("charge the deposit, or the whole sale price when it is lower", async () => {
    const { saleDepositFor } = await import("./slots");
    const terms = { depositGBP: 500, balanceDueDate: "2027-01-22" };
    expect(saleDepositFor(649.5, terms)).toBe(500);
    expect(saleDepositFor(449.5, terms)).toBe(449.5);
    expect(saleDepositFor(500, terms)).toBe(500);
  });

  it("treat anything but private as public", async () => {
    const { parseVisibility } = await import("./slots");
    expect(parseVisibility(undefined)).toBe("public");
    expect(parseVisibility("private")).toBe("private");
    expect(parseVisibility("hidden")).toBe("public");
  });
});
