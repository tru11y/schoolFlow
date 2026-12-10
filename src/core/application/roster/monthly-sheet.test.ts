import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { can, ROLES } from "@/core/domain/rbac/role";
import { contactOf, DEFAULT_OPTIONS, isMonth, optionParams, parseOptions, sheetFileName } from "@/core/domain/roster/monthly-sheet";
import { buildMonthlySheetPdf } from "@/infrastructure/pdf/monthly-sheet-pdf";
import { buildSections, type RosterInput } from "./monthly-sheet";

const student = (id: string, lastName: string, level: string): RosterInput["students"][number] => ({
  id, lastName, firstName: "Test", profile: { level }, parents: [], studentSlots: [], enrollments: [],
});
const invoice = (studentId: string, period: string, paidCents: number, carriedToInvoiceId: string | null = null) => ({
  studentId, period, amountCents: 100, paidCents, dueDate: new Date("2026-12-31"), carriedToInvoiceId,
});
const input: RosterInput = {
  period: "2026-12",
  today: new Date("2026-12-10"),
  money: (c) => `${c} FCFA`,
  levels: ["3e", "4e"],
  level: null,
  students: [student("b", "Zadi", "3e"), student("a", "Bamba", "3e"), student("c", "Koné", "Ancien")],
  classSlots: [{ level: "3e", subject: "Maths", teacher: { firstName: "Marc", lastName: "Diallo" } }],
  teachers: [{ firstName: "Awa", lastName: "Cissé", classLevels: ["3e"] }],
  invoices: [invoice("a", "2026-11", 0, "x"), invoice("a", "2026-12", 40), invoice("b", "2026-12", 100)],
};

describe("monthly level sheet", () => {
  it("is reserved to admins", () => {
    expect(ROLES.filter((r) => can(r, "user:manage"))).toEqual(["SUPER_ADMIN", "SCHOOL_ADMIN"]);
  });

  it("groups by level and keeps students whose level no longer exists", () => {
    const sections = buildSections(input);
    expect(sections.map((s) => s.level)).toEqual(["3e", "4e", "Ancien"]);
    expect(sections[0]?.students.map((s) => s.name)).toEqual(["Bamba Test", "Zadi Test"]);
    expect(sections[0]?.tutors).toEqual(["Cissé Awa", "Diallo Marc"]);
    expect(sections[0]?.students[0]?.subjects).toEqual(["Maths"]);
  });

  it("does not count a carried-over invoice twice", () => {
    const [first, second] = buildSections(input)[0]!.students;
    expect(first).toMatchObject({ status: "Partiel", balance: "60 FCFA" });
    expect(second).toMatchObject({ status: "Payé", balance: "" });
  });

  it("keeps the parent name and phone together", () => {
    expect(contactOf([{ name: "A", phone: null }, { name: "B", phone: "01" }])).toEqual({ parentName: "B", parentPhone: "01" });
  });

  it("parses options and months, and builds a safe file name", () => {
    expect(parseOptions(new URLSearchParams())).toEqual(DEFAULT_OPTIONS);
    const custom = { sessions: "boxes", subjects: true, tutors: true, payment: false, parent: false, phone: false, notes: true } as const;
    expect(parseOptions(new URLSearchParams(optionParams(custom)))).toEqual(custom);
    expect(isMonth("2026-13")).toBe(false);
    expect(sheetFileName('3ème "A"', "2026-12")).toBe("Fiche_Mensuelle_3eme_A_2026-12.pdf");
    expect(sheetFileName(null, "2026-12")).toBe("Fiche_Mensuelle_Tous_Niveaux_2026-12.pdf");
  });

  it("hides subjects and teachers unless asked for", () => {
    expect(parseOptions(new URLSearchParams())).toMatchObject({ subjects: false, tutors: false, parent: true });
    expect(parseOptions(new URLSearchParams("subjects=1&tutors=1&parent=0"))).toMatchObject({ subjects: true, tutors: true, parent: false });
  });

  it("starts each level on a new page and paginates long rosters", async () => {
    const sections = buildSections(input);
    const pages = async (list: typeof sections) =>
      (await PDFDocument.load(await buildMonthlySheetPdf({ schoolName: "École Œuvre", period: "2026-12", sections: list }, DEFAULT_OPTIONS))).getPageCount();
    expect(await pages(sections)).toBe(3);
    const crowd = Array.from({ length: 80 }, (_, i) => ({ ...sections[0]!.students[0]!, id: String(i), name: "Ɛ".repeat(60) }));
    expect(await pages([{ ...sections[0]!, students: crowd }])).toBeGreaterThan(2);
  });
});
