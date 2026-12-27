import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateMonthlyInvoices } from "./monthly-invoices";

vi.mock("../db/prisma", () => ({
  prisma: {
    user: { findMany: vi.fn() },
    gradeLevel: { findMany: vi.fn() },
    invoice: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

const { prisma } = await import("../db/prisma");
const mock = prisma as unknown as {
  user: { findMany: ReturnType<typeof vi.fn> };
  gradeLevel: { findMany: ReturnType<typeof vi.fn> };
  invoice: {
    findMany: ReturnType<typeof vi.fn>;
    findFirst: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };
  $transaction: ReturnType<typeof vi.fn>;
};

const NOW = new Date("2026-10-05T12:00:00Z"); // period "2026-10", before the due date
const uniqueConflict = () => new Prisma.PrismaClientKnownRequestError("unique", { code: "P2002", clientVersion: "6.0.0" });

const student = (id: string, opts: { level?: string; fee?: number | null } = {}) => ({
  id,
  profile: { level: opts.level ?? "3e", monthlyFeeCents: opts.fee ?? null },
});

beforeEach(() => {
  vi.clearAllMocks();
  mock.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(mock));
  mock.gradeLevel.findMany.mockResolvedValue([{ name: "3e", monthlyFee: 25000 }]);
  mock.invoice.findMany.mockResolvedValue([]);
  mock.invoice.create.mockResolvedValue({ id: "inv-new" });
  mock.invoice.updateMany.mockResolvedValue({ count: 0 });
  mock.invoice.findFirst.mockResolvedValue(null);
  mock.invoice.update.mockResolvedValue({});
});

describe("generateMonthlyInvoices", () => {
  it("scopes generation to active accounts with an ACTIVE or PENDING enrollment", async () => {
    mock.user.findMany.mockResolvedValue([]);
    await generateMonthlyInvoices("school1", NOW);
    expect(mock.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          schoolId: "school1", role: "STUDENT", deletedAt: null, isActive: true,
          profile: { status: { in: ["ACTIVE", "PENDING"] } },
        }),
      }),
    );
  });

  it("ignores soft-deleted invoices when checking who is already billed", async () => {
    mock.user.findMany.mockResolvedValue([]);
    await generateMonthlyInvoices("school1", NOW);
    expect(mock.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { schoolId: "school1", period: "2026-10", deletedAt: null } }),
    );
  });

  it("creates an invoice per billable student and reports honest counters", async () => {
    mock.user.findMany.mockResolvedValue([student("s1"), student("s2", { fee: 18000 }), student("s3", { level: "2nde" })]);
    mock.invoice.findMany.mockImplementation(({ where }: { where: Record<string, unknown> }) =>
      Promise.resolve("studentId" in where ? [] : [{ studentId: "s2" }]),
    );

    const result = await generateMonthlyInvoices("school1", NOW);
    expect(result).toMatchObject({ period: "2026-10", created: 1, alreadyBilled: 1, skippedNoFee: 1 });
    expect(mock.invoice.create).toHaveBeenCalledTimes(1);
    expect(mock.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ studentId: "s1", amountCents: 25000, period: "2026-10" }) }),
    );
  });

  it("never creates a zero-amount invoice for a student with no configured fee", async () => {
    mock.user.findMany.mockResolvedValue([student("s1", { level: "2nde" }), student("s2", { fee: 0 })]);
    const result = await generateMonthlyInvoices("school1", NOW);
    expect(result).toMatchObject({ created: 0, skippedNoFee: 2 });
    expect(mock.invoice.create).not.toHaveBeenCalled();
  });

  it("releases the slot of a soft-deleted invoice and bills the student again", async () => {
    mock.user.findMany.mockResolvedValue([student("s1")]);
    mock.invoice.create.mockRejectedValueOnce(uniqueConflict()).mockResolvedValueOnce({ id: "inv-new" });
    mock.invoice.findFirst.mockResolvedValue({ id: "inv-deleted", deletedAt: new Date("2026-10-02") });

    const result = await generateMonthlyInvoices("school1", NOW);
    expect(mock.invoice.update).toHaveBeenCalledWith({ where: { id: "inv-deleted" }, data: { period: null } });
    expect(result).toMatchObject({ created: 1, alreadyBilled: 0, releasedDeletedSlots: 1 });
  });

  it("counts a live unique conflict as already billed (concurrent run)", async () => {
    mock.user.findMany.mockResolvedValue([student("s1")]);
    mock.invoice.create.mockRejectedValueOnce(uniqueConflict());
    mock.invoice.findFirst.mockResolvedValue({ id: "inv-live", deletedAt: null });

    const result = await generateMonthlyInvoices("school1", NOW);
    expect(mock.invoice.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ created: 0, alreadyBilled: 1, releasedDeletedSlots: 0 });
  });
});
