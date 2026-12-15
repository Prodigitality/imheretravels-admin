import { describe, expect, it } from "vitest";
import {
  deriveHostedTourCode,
  hostInitials,
  hostSegment,
  hostedCodeBase,
  isStandardHostedCode,
} from "./hosted-tour-code";

describe("hosted-tour-code", () => {
  it("reads the host after 'with'", () => {
    expect(hostSegment("Tanzania Exploration with Danielle & Erin")).toBe("Danielle & Erin");
    expect(hostInitials("Tanzania Exploration with Danielle & Erin")).toBe("DE");
    expect(deriveHostedTourCode("India Holi Festival with Dev", "IHF")).toBe("IHF-D");
  });

  it("reads the host after the 'w/' shorthand", () => {
    expect(hostSegment("India Discovery Tour w/ Erin & Danielle")).toBe("Erin & Danielle");
    expect(hostSegment("India Discovery Tour W/Erin")).toBe("Erin");
    expect(hostInitials("India Discovery Tour w/ Erin & Danielle")).toBe("ED");
    expect(hostedCodeBase("India Discovery Tour w/ Erin & Danielle", "IDD-ED")).toBe("IDD");
    expect(deriveHostedTourCode("India Discovery Tour w/ Erin & Danielle", "IDD")).toBe("IDD-ED");
    expect(isStandardHostedCode("India Discovery Tour w/ Erin & Danielle", "IDD-ED")).toBe(true);
  });

  it("ignores names with no host part", () => {
    expect(hostSegment("India Discovery Tour")).toBe("");
    expect(hostSegment("Bhutan w/o Crowds")).toBe(""); // "w/o" means without
    expect(hostedCodeBase("India Discovery Tour", "IDD")).toBeNull();
    expect(deriveHostedTourCode("India Discovery Tour", "IDD")).toBe("IDD");
  });
});
