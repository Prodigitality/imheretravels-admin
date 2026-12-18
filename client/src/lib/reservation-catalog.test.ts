import { describe, expect, it } from "vitest";
import { mapPaymentTermDoc, mapTourPackageDoc, sortPaymentTerms } from "./reservation-catalog";

describe("reservation catalog", () => {
  it("keeps only available dates and drops fields the form doesn't use", () => {
    const pkg = mapTourPackageDoc("ph", {
      name: "Philippine Sunrise",
      slug: "philippine-sunrise",
      pricing: { original: 1299, deposit: 250 },
      travelDates: [
        { startDate: { seconds: Date.UTC(2027, 2, 20) / 1000 }, isAvailable: true, customOriginal: 1399 },
        { startDate: { seconds: Date.UTC(2027, 3, 10) / 1000 }, isAvailable: false },
      ],
      details: { highlights: ["Beaches"], itinerary: "x".repeat(10000) },
      pricingHistory: [{ a: 1 }],
      _migration066: { big: true },
      media: { coverImage: "cover.jpg", gallery: ["a.jpg"], videos: ["v.mp4"] },
    });
    expect(pkg.travelDates).toEqual(["2027-03-20"]);
    expect(pkg.travelDateDetails).toEqual([
      { date: "2027-03-20", customOriginal: 1399, customDeposit: undefined, hasCustomDeposit: undefined },
    ]);
    expect(pkg.price).toBe(1299);
    expect(pkg.coverImage).toBe("cover.jpg");
    expect(pkg.highlights).toEqual(["Beaches"]);
    expect(pkg.media).toEqual({ coverImage: "cover.jpg", gallery: ["a.jpg"] });
    const json = JSON.stringify(pkg);
    expect(json).not.toContain("itinerary");
    expect(json).not.toContain("pricingHistory");
    expect(json).not.toContain("_migration066");
  });

  it("orders payment terms P1 to P4", () => {
    const terms = sortPaymentTerms([
      mapPaymentTermDoc("p3", { paymentPlanType: "p3_three_installments" }),
      mapPaymentTermDoc("p1", { paymentPlanType: "p1_single_installment" }),
      mapPaymentTermDoc("p2", { paymentPlanType: "p2_two_installments" }),
    ]);
    expect(terms.map((t) => t.id)).toEqual(["p1", "p2", "p3"]);
  });
});
