import { describe, expect, it } from "vitest";
import { feeFilterClauses, hasCustomFee, parseFeeFilter } from "./fee-filter";

describe("parseFeeFilter", () => {
  it("accepts custom and standard only", () => {
    expect(parseFeeFilter("custom")).toBe("custom");
    expect(parseFeeFilter("standard")).toBe("standard");
    expect(parseFeeFilter("")).toBe("all");
    expect(parseFeeFilter("weird")).toBe("all");
    expect(parseFeeFilter(undefined)).toBe("all");
  });
});

describe("feeFilterClauses", () => {
  it("returns no clause for all", () => {
    expect(feeFilterClauses("all")).toEqual([]);
  });

  it("filters custom-fee students via the profile relation", () => {
    expect(feeFilterClauses("custom")).toEqual([{ profile: { is: { monthlyFeeCents: { not: null } } } }]);
  });

  it("treats profile-less students as standard", () => {
    expect(feeFilterClauses("standard")).toEqual([
      { OR: [{ profile: { is: null } }, { profile: { is: { monthlyFeeCents: null } } }] },
    ]);
  });
});

describe("hasCustomFee", () => {
  it("is true only when a fee override is set", () => {
    expect(hasCustomFee({ monthlyFeeCents: 15000 })).toBe(true);
    expect(hasCustomFee({ monthlyFeeCents: 0 })).toBe(true);
    expect(hasCustomFee({ monthlyFeeCents: null })).toBe(false);
    expect(hasCustomFee(null)).toBe(false);
    expect(hasCustomFee(undefined)).toBe(false);
  });
});
