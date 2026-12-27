import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildCollectionSheet } from "./collection-sheet";

vi.mock("../db/prisma", () => ({
  prisma: {
    user: { findMany: vi.fn() },
    gradeLevel: { findMany: vi.fn() },
    invoice: { findMany: vi.fn() },
  },
}));
vi.mock("../db/school", () => ({ getSchoolCurrency: vi.fn().mockResolvedValue("FCFA") }));

const { prisma } = await import("../db/prisma");
const mock = prisma as unknown as {
  user: { findMany: ReturnType<typeof vi.fn> };
  gradeLevel: { findMany: ReturnType<typeof vi.fn> };
  invoice: { findMany: ReturnType<typeof vi.fn> };
};

const student = (id: string, lastName: string, opts: { level?: string; fee?: number | null } = {}) => ({
  id, firstName: "Prénom", lastName,
  profile: { level: opts.level ?? "3e", monthlyFeeCents: opts.fee ?? null },
});

const invoice = (studentId: string, amountCents: number, paidCents: number, studentRow: object) => ({
  studentId, amountCents, carriedOverCents: 0, paidCents, dueDate: new Date("2099-10-10T00:00:00Z"),
  student: { deletedAt: null, firstName: "Prénom", lastName: "Zulu", profile: { level: "3e", monthlyFeeCents: null }, ...studentRow },
});

beforeEach(() => {
  vi.clearAllMocks();
  mock.gradeLevel.findMany.mockResolvedValue([{ name: "3e", monthlyFee: 25000 }]);
  mock.invoice.findMany.mockResolvedValue([]);
});

describe("buildCollectionSheet", () => {
  it("scopes rows to active accounts with an ACTIVE or PENDING enrollment", async () => {
    mock.user.findMany.mockResolvedValue([]);
    await buildCollectionSheet("school1", "2026-10");
    expect(mock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          schoolId: "school1", role: "STUDENT", deletedAt: null, isActive: true,
          profile: { status: { in: ["ACTIVE", "PENDING"] } },
        }),
      }),
    );
  });

  it("shows a non-invoiced billable student as 'Non facturé' with the resolved fee", async () => {
    mock.user.findMany.mockResolvedValue([student("s1", "Alpha")]);
    const sheet = await buildCollectionSheet("school1", "2026-10");
    expect(sheet.rowCount).toBe(1);
    expect(sheet.rows[0]!.slice(1, 4)).toEqual(["Alpha", "Prénom", "25\u00A0000\u00A0FCFA"]);
    expect(sheet.rows[0]![7]).toBe("Non facturé");
    expect(sheet.totalDueCents).toBe(25000);
    expect(sheet.totalRemainingCents).toBe(25000);
  });

  it("keeps an invoiced student who was archived or deactivated after billing", async () => {
    mock.user.findMany.mockResolvedValue([student("s1", "Alpha")]);
    mock.invoice.findMany.mockResolvedValue([invoice("s2", 25000, 10000, { lastName: "Zulu" })]);

    const sheet = await buildCollectionSheet("school1", "2026-10");
    expect(sheet.rowCount).toBe(2);
    const extra = sheet.rows[1]!;
    expect(extra.slice(0, 3)).toEqual(["3e", "Zulu", "Prénom"]);
    expect(extra[7]).toBe("Partielle");
    expect(sheet.totalDueCents).toBe(50000);
    expect(sheet.totalPaidCents).toBe(10000);
    expect(sheet.totalRemainingCents).toBe(40000);
  });

  it("drops the invoice of a soft-deleted student from the sheet", async () => {
    mock.user.findMany.mockResolvedValue([]);
    mock.invoice.findMany.mockResolvedValue([invoice("s2", 25000, 0, { deletedAt: new Date() })]);

    const sheet = await buildCollectionSheet("school1", "2026-10");
    expect(sheet.rowCount).toBe(0);
    expect(sheet.totalDueCents).toBe(0);
  });

  it("respects the level filter for out-of-scope invoiced students too", async () => {
    mock.user.findMany.mockResolvedValue([]);
    mock.invoice.findMany.mockResolvedValue([
      invoice("s2", 25000, 0, { lastName: "Zulu", profile: { level: "4e", monthlyFeeCents: null } }),
    ]);

    const sheet = await buildCollectionSheet("school1", "2026-10", "3e");
    expect(sheet.rowCount).toBe(0);
  });
});
