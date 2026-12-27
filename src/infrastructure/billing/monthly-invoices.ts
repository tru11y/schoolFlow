import { Prisma } from "@prisma/client";
import {
  BILLABLE_ENROLLMENT_STATUSES,
  periodDueDate,
  periodLabel,
  periodOf,
  planMonthlyInvoice,
  resolveMonthlyFeeCents,
} from "@/core/domain/finance/billing";
import { localParts } from "@/core/domain/attendance/policy";
import { prisma } from "../db/prisma";

export interface GenerationResult {
  period: string;
  created: number;
  alreadyBilled: number;
  skippedNoFee: number;
  /** Soft-deleted invoices whose (studentId, period) slot was released so the student could be billed again. */
  releasedDeletedSlots: number;
  carriedOverCents: number;
}

const isUniqueConflict = (err: unknown): boolean =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";

/**
 * A soft-deleted invoice still occupies the unique (studentId, period) slot, which would
 * otherwise block re-billing that student for the month forever. The deleted row keeps
 * its audit fields (deletedAt, deletedById, deleteReason); only its period is released.
 * Returns false when the conflict is a live invoice (a concurrent run already billed).
 */
async function releaseDeletedInvoiceSlot(studentId: string, period: string): Promise<boolean> {
  const conflict = await prisma.invoice.findFirst({
    where: { studentId, period },
    select: { id: true, deletedAt: true },
  });
  if (!conflict || conflict.deletedAt === null) return false;
  await prisma.invoice.update({ where: { id: conflict.id }, data: { period: null } });
  return true;
}

/**
 * Creates this month's invoice for every billable student of the school (idempotent: one per student
 * and month). Billable = account active, enrollment ACTIVE or PENDING (see BILLABLE_ENROLLMENT_STATUSES);
 * archived enrollments and deactivated accounts are out of scope. Students with no configured fee get
 * no invoice (never a zero-amount one) and stay visible as "Non facturé" on the collection sheet.
 * Each new amount = the level's monthly fee + the unpaid balance of earlier invoices, which are then
 * marked as carried so the debt is never counted twice. Past-due unpaid invoices are flagged OVERDUE.
 */
export async function generateMonthlyInvoices(schoolId: string, now: Date = new Date()): Promise<GenerationResult> {
  const local = localParts(now);
  const period = periodOf(local.date);
  const today = new Date(local.date);
  const dueDate = periodDueDate(period);

  const [students, levels, existing] = await Promise.all([
    prisma.user.findMany({
      where: {
        schoolId, role: "STUDENT", deletedAt: null, isActive: true,
        profile: { status: { in: [...BILLABLE_ENROLLMENT_STATUSES] } },
      },
      select: { id: true, profile: { select: { level: true, monthlyFeeCents: true } } },
    }),
    prisma.gradeLevel.findMany({ where: { schoolId } }),
    prisma.invoice.findMany({ where: { schoolId, period, deletedAt: null }, select: { studentId: true } }),
  ]);
  const fees = new Map(levels.map((l) => [l.name, l.monthlyFee]));
  const billed = new Set(existing.map((i) => i.studentId));

  const result: GenerationResult = { period, created: 0, alreadyBilled: 0, skippedNoFee: 0, releasedDeletedSlots: 0, carriedOverCents: 0 };

  const bill = (studentId: string, fee: number) =>
    prisma.$transaction(async (tx) => {
      const previous = await tx.invoice.findMany({
        where: {
          studentId, schoolId, deletedAt: null, carriedToInvoiceId: null,
          OR: [{ period: null }, { period: { not: period } }],
        },
        select: { id: true, amountCents: true, paidCents: true },
      });
      const plan = planMonthlyInvoice(fee, previous);
      const invoice = await tx.invoice.create({
        data: {
          schoolId, studentId, label: `Mensualité ${periodLabel(period)}`, period, dueDate,
          amountCents: plan.amountCents, carriedOverCents: plan.carriedOverCents,
          status: dueDate < today ? "OVERDUE" : "PENDING",
        },
        select: { id: true },
      });
      if (plan.carriedInvoiceIds.length > 0) {
        await tx.invoice.updateMany({ where: { id: { in: plan.carriedInvoiceIds } }, data: { carriedToInvoiceId: invoice.id } });
      }
      result.carriedOverCents += plan.carriedOverCents;
    });

  for (const student of students) {
    if (billed.has(student.id)) {
      result.alreadyBilled++;
      continue;
    }
    const fee = resolveMonthlyFeeCents(student.profile?.monthlyFeeCents, fees.get(student.profile?.level ?? ""));
    if (fee === null) {
      result.skippedNoFee++;
      continue;
    }

    try {
      await bill(student.id, fee);
      result.created++;
    } catch (err) {
      if (!isUniqueConflict(err)) throw err;
      // A soft-deleted invoice for this student and month still holds the unique slot: release it and retry once.
      if (await releaseDeletedInvoiceSlot(student.id, period)) {
        result.releasedDeletedSlots++;
        try {
          await bill(student.id, fee);
          result.created++;
        } catch (retryErr) {
          if (!isUniqueConflict(retryErr)) throw retryErr;
          result.alreadyBilled++;
        }
      } else {
        // A concurrent run already billed this student for the month (unique studentId + period).
        result.alreadyBilled++;
      }
    }
  }

  await prisma.invoice.updateMany({
    where: { schoolId, deletedAt: null, carriedToInvoiceId: null, status: { in: ["PENDING", "PARTIAL"] }, dueDate: { lt: today } },
    data: { status: "OVERDUE" },
  });

  return result;
}
