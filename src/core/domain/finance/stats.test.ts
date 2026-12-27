import { describe, expect, it } from "vitest";
import { recoveryRate, splitOutstanding } from "./stats";

const today = new Date("2026-12-15T00:00:00.000Z");
const before = new Date("2026-11-10T00:00:00.000Z");
const after = new Date("2027-01-10T00:00:00.000Z");

describe("splitOutstanding", () => {
  it("splits owed amounts into overdue and not-yet-due parts", () => {
    const split = splitOutstanding(
      [
        { amountCents: 10_000, paidCents: 4_000, dueDate: before }, // 6 000 arriérés
        { amountCents: 5_000, paidCents: 0, dueDate: after }, // 5 000 en cours
        { amountCents: 3_000, paidCents: 3_000, dueDate: before }, // soldée
      ],
      today,
    );
    expect(split).toEqual({ totalCents: 11_000, overdueCents: 6_000, currentCents: 5_000 });
  });

  it("returns zeros when nothing is owed", () => {
    expect(splitOutstanding([], today)).toEqual({ totalCents: 0, overdueCents: 0, currentCents: 0 });
  });
});

describe("recoveryRate", () => {
  it("is collected / billed in percent", () => {
    const r = recoveryRate([
      { amountCents: 10_000, paidCents: 10_000 },
      { amountCents: 10_000, paidCents: 2_500 },
    ]);
    expect(r).toEqual({ rate: 63, billedCents: 20_000, collectedCents: 12_500 });
  });

  it("caps overpaid invoices at their amount", () => {
    const r = recoveryRate([{ amountCents: 5_000, paidCents: 9_000 }]);
    expect(r.rate).toBe(100);
  });

  it("is null when nothing was billed", () => {
    expect(recoveryRate([]).rate).toBeNull();
  });
});
