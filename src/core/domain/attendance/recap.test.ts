import { describe, expect, it } from "vitest";
import { recapByStatus } from "./recap";

const students = [
  { id: "a", name: "Aya Bamba" },
  { id: "b", name: "Éric Bamba" },
  { id: "c", name: "Jean Yao" },
  { id: "d", name: "Awa Koné" },
];

describe("recapByStatus", () => {
  it("lists absentees first, then latecomers, then present, keeping the class order", () => {
    expect(recapByStatus(students, { a: "PRESENT", b: "ABSENT", c: "LATE", d: "ABSENT" })).toEqual([
      { status: "ABSENT", names: ["Éric Bamba", "Awa Koné"] },
      { status: "LATE", names: ["Jean Yao"] },
      { status: "PRESENT", names: ["Aya Bamba"] },
    ]);
  });

  it("drops empty groups", () => {
    expect(recapByStatus(students, { a: "PRESENT", b: "PRESENT", c: "PRESENT", d: "PRESENT" })).toEqual([
      { status: "PRESENT", names: ["Aya Bamba", "Éric Bamba", "Jean Yao", "Awa Koné"] },
    ]);
  });

  it("ignores a student without a status and handles an empty class", () => {
    expect(recapByStatus(students, { a: "ABSENT" })).toEqual([{ status: "ABSENT", names: ["Aya Bamba"] }]);
    expect(recapByStatus([], {})).toEqual([]);
  });
});
