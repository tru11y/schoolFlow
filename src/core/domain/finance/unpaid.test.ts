import { describe, expect, it } from "vitest";
import { registrationDate, unpaidForMonth, type UnpaidStudent } from "./unpaid";

const st = (id: string, lastName: string, registeredAt: string): UnpaidStudent => ({
  id, firstName: "A", lastName, level: "6e", registeredAt: new Date(registeredAt),
});

describe("unpaidForMonth", () => {
  const students = [st("1", "Zongo", "2026-01-10T10:00:00Z"), st("2", "Aka", "2026-02-05T10:00:00Z"), st("3", "Bah", "2026-03-02T10:00:00Z")];

  it("excludes students registered after the month", () => {
    expect(unpaidForMonth(students, [], "2026-02").map((r) => r.student.id)).toEqual(["2", "1"]);
  });
  it("sums several invoices of the same month", () => {
    const rows = unpaidForMonth(students, [
      { studentId: "1", amountCents: 100, paidCents: 100 },
      { studentId: "1", amountCents: 50, paidCents: 0 },
    ], "2026-01");
    expect(rows.map((r) => [r.student.id, r.remainingCents])).toEqual([["1", 50]]);
  });
  it("formats the registration date", () => {
    expect(registrationDate(new Date("2026-01-10T10:00:00Z"))).toMatch(/^\d{2}\/\d{2}\/2026$/);
  });
  it("excludes fully paid, keeps partial and missing invoices", () => {
    const rows = unpaidForMonth(students, [
      { studentId: "1", amountCents: 100, paidCents: 100 },
      { studentId: "2", amountCents: 100, paidCents: 40 },
    ], "2026-03");
    expect(rows.map((r) => [r.student.id, r.remainingCents])).toEqual([["2", 60], ["3", null]]);
  });
});
