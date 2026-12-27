import { describe, expect, it } from "vitest";
import { groupPayments, isPeriodParam, paymentPeriods, type PaymentLike } from "./payment-groups";

interface TestPayment extends PaymentLike {
  id: string;
}

const pay = (id: string, over: Partial<TestPayment> = {}): TestPayment => ({
  id,
  period: "2026-03",
  paidAt: new Date("2026-03-10T12:00:00Z"),
  amountCents: 1000,
  student: { profile: { level: "6e A" } },
  ...over,
});

describe("isPeriodParam", () => {
  it("accepts YYYY-MM only", () => {
    expect(isPeriodParam("2026-03")).toBe(true);
    expect(isPeriodParam("2026-3")).toBe(false);
    expect(isPeriodParam("2026-03-01")).toBe(false);
    expect(isPeriodParam("abcd-ef")).toBe(false);
    expect(isPeriodParam(undefined)).toBe(false);
  });
});

describe("groupPayments", () => {
  it("groups by month, newest first, with per-group totals", () => {
    const groups = groupPayments([
      pay("a", { period: "2026-02", amountCents: 500 }),
      pay("b", { period: "2026-03", amountCents: 700 }),
      pay("c", { period: "2026-03", amountCents: 300 }),
    ]);
    expect(groups.map((g) => g.period)).toEqual(["2026-03", "2026-02"]);
    expect(groups.map((g) => g.total)).toEqual([1000, 500]);
  });

  it("falls back to the paidAt month when period is null", () => {
    const groups = groupPayments([pay("a", { period: null, paidAt: new Date("2026-05-15T12:00:00Z") })]);
    expect(groups.map((g) => g.period)).toEqual(["2026-05"]);
  });

  it("sorts rows by level then by date desc inside a month", () => {
    const g = groupPayments([
      pay("a", { student: { profile: { level: "Tle" } }, paidAt: new Date("2026-03-02T12:00:00Z") }),
      pay("b", { student: { profile: { level: "6e A" } }, paidAt: new Date("2026-03-01T12:00:00Z") }),
      pay("c", { student: { profile: { level: "6e A" } }, paidAt: new Date("2026-03-05T12:00:00Z") }),
    ])[0]!;
    expect(g.rows.map((p) => p.id)).toEqual(["c", "b", "a"]);
  });

  it("keeps only the selected month and recomputes totals", () => {
    const groups = groupPayments(
      [pay("a", { period: "2026-02" }), pay("b", { period: "2026-03", amountCents: 700 }), pay("c", { period: "2026-03", amountCents: 300 })],
      { period: "2026-03" },
    );
    expect(groups.map((g) => g.period)).toEqual(["2026-03"]);
    expect(groups[0]!.total).toBe(1000);
  });

  it("keeps only payments of the selected level", () => {
    const groups = groupPayments(
      [
        pay("a", { student: { profile: { level: "6e A" } } }),
        pay("b", { student: { profile: { level: "Tle" } } }),
        pay("c", { student: { profile: null } }),
      ],
      { level: "Tle" },
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rows.map((p) => p.id)).toEqual(["b"]);
  });

  it("combines month and level filters", () => {
    const groups = groupPayments(
      [
        pay("a", { period: "2026-03", student: { profile: { level: "6e A" } } }),
        pay("b", { period: "2026-03", student: { profile: { level: "Tle" } } }),
        pay("c", { period: "2026-02", student: { profile: { level: "6e A" } } }),
      ],
      { period: "2026-03", level: "6e A" },
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.rows.map((p) => p.id)).toEqual(["a"]);
  });

  it("returns no groups when nothing matches", () => {
    expect(groupPayments([pay("a")], { period: "2020-01" })).toEqual([]);
    expect(groupPayments([], {})).toEqual([]);
  });
});

describe("paymentPeriods", () => {
  it("lists distinct periods, newest first, using the paidAt fallback", () => {
    const periods = paymentPeriods([
      pay("a", { period: "2026-02" }),
      pay("b", { period: "2026-03" }),
      pay("c", { period: "2026-03" }),
      pay("d", { period: null, paidAt: new Date("2026-05-15T12:00:00Z") }),
    ]);
    expect(periods).toEqual(["2026-05", "2026-03", "2026-02"]);
  });
});
