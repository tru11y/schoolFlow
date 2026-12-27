import { describe, expect, it } from "vitest";
import { defaultPeriod, MONTH_WINDOW, monthChoices, rankStudents, shiftPeriod } from "./payment-options";

const stu = (id: string, name: string, level = "") => ({ id, name, level });

describe("rankStudents", () => {
  const students = [
    stu("1", "Amadou Diallo", "6e A"),
    stu("2", "Fatou Ndiaye", "5e B"),
    stu("3", "Mamadou Sarr", "6e A"),
    stu("4", "Aïssatou Ba", "Tle"),
  ];

  it("ranks prefix matches before substring matches", () => {
    // "dia" word-prefixes student 1's last name ("Diallo") and is only a
    // substring of student 2's ("Ndia"ye): the prefix match comes first.
    expect(rankStudents("dia", students).map((s) => s.id)).toEqual(["1", "2"]);
    // "ama" is a substring of "Mamadou" but a prefix of "Amadou": prefix wins.
    expect(rankStudents("ama", students).map((s) => s.id)).toEqual(["1", "3"]);
  });

  it("matches on any word of the name", () => {
    expect(rankStudents("sarr", students).map((s) => s.id)).toEqual(["3"]);
  });

  it("is accent- and case-insensitive", () => {
    expect(rankStudents("aissatou", students).map((s) => s.id)).toEqual(["4"]);
    expect(rankStudents("AÏSSA", students).map((s) => s.id)).toEqual(["4"]);
  });

  it("ranks level prefixes after name prefixes and finds level substrings", () => {
    expect(rankStudents("6e", students).map((s) => s.id)).toEqual(["1", "3"]);
    expect(rankStudents("tle", students).map((s) => s.id)).toEqual(["4"]);
  });

  it("keeps the incoming order on an empty query and caps the result", () => {
    expect(rankStudents("", students).map((s) => s.id)).toEqual(["1", "2", "3", "4"]);
    expect(rankStudents("  ", students, 2)).toHaveLength(2);
    expect(rankStudents("a", students, 1)).toHaveLength(1);
  });

  it("returns nothing when no student matches", () => {
    expect(rankStudents("zzz", students)).toEqual([]);
  });
});

describe("shiftPeriod", () => {
  it("moves within and across years", () => {
    expect(shiftPeriod("2026-12", 1)).toBe("2027-01");
    expect(shiftPeriod("2026-01", -1)).toBe("2025-12");
    expect(shiftPeriod("2026-12", -3)).toBe("2026-09");
    expect(shiftPeriod("2026-06", 0)).toBe("2026-06");
  });
});

describe("monthChoices", () => {
  it("offers the window around the current month, oldest first", () => {
    const choices = monthChoices("2026-12", undefined);
    expect(choices.map((c) => c.period)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01"]);
    expect(choices.every((c) => c.state === "open")).toBe(true);
  });

  it("flags paid and due months, paid winning over due", () => {
    const choices = monthChoices("2026-12", { paidPeriods: ["2026-11"], unpaidPeriods: ["2026-10", "2026-11"] });
    expect(choices.map((c) => c.state)).toEqual(["open", "due", "paid", "open", "open"]);
  });

  it("respects a custom window", () => {
    const choices = monthChoices("2026-12", undefined, { before: 1, after: 0 });
    expect(choices.map((c) => c.period)).toEqual(["2026-11", "2026-12"]);
    expect(MONTH_WINDOW).toEqual({ before: 3, after: 1 });
  });
});

describe("defaultPeriod", () => {
  it("prefers the oldest month with an unpaid invoice", () => {
    const choices = monthChoices("2026-12", { paidPeriods: [], unpaidPeriods: ["2026-10", "2026-11"] });
    expect(defaultPeriod(choices, "2026-12")).toBe("2026-10");
  });

  it("falls back to the current month, then to any non-paid month", () => {
    expect(defaultPeriod(monthChoices("2026-12", undefined), "2026-12")).toBe("2026-12");
    const allPaid = monthChoices("2026-12", { paidPeriods: ["2026-12", "2027-01"], unpaidPeriods: [] });
    expect(defaultPeriod(allPaid, "2026-12")).toBe("2026-09");
  });
});
