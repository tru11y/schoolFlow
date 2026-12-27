import { describe, expect, it } from "vitest";
import { sheetCounts, sheetFileBase } from "./sheet";

describe("sheetCounts", () => {
  it("counts each status, late apart from present", () => {
    expect(
      sheetCounts([
        { name: "A", status: "PRESENT" },
        { name: "B", status: "PRESENT" },
        { name: "C", status: "ABSENT" },
        { name: "D", status: "LATE" },
      ]),
    ).toEqual({ total: 4, present: 2, absent: 1, late: 1 });
  });

  it("handles an empty roster", () => {
    expect(sheetCounts([])).toEqual({ total: 0, present: 0, absent: 0, late: 0 });
  });
});

describe("sheetFileBase", () => {
  const date = "2026-12-10";

  it("builds Feuille_Presence_<class>_<subject>_<date>", () => {
    expect(sheetFileBase({ level: "6ème A", subject: "Mathématiques", date })).toBe(
      "Feuille_Presence_6eme-A_Mathematiques_2026-12-10",
    );
  });

  it("removes accents, apostrophes, slashes and ligatures", () => {
    expect(sheetFileBase({ level: "Tle D/C", subject: "Histoire de l’œuvre", date })).toBe(
      "Feuille_Presence_Tle-D-C_Histoire-de-l-oeuvre_2026-12-10",
    );
  });

  it("names a roll call without subject, and never leaves a segment empty", () => {
    expect(sheetFileBase({ level: "CM2", subject: null, date })).toBe("Feuille_Presence_CM2_Hors-emploi-du-temps_2026-12-10");
    expect(sheetFileBase({ level: "../..", subject: "  ", date })).toBe(
      "Feuille_Presence_Classe_Hors-emploi-du-temps_2026-12-10",
    );
  });

  it("keeps very long names short", () => {
    const base = sheetFileBase({ level: "CP", subject: "a".repeat(200), date });
    expect(base).toBe(`Feuille_Presence_CP_${"a".repeat(40)}_2026-12-10`);
  });
});
