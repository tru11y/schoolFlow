import { BILLABLE_ENROLLMENT_STATUSES, periodOf } from "@/core/domain/finance/billing";
import { localParts } from "@/core/domain/attendance/policy";
import { prisma } from "../db/prisma";
import { applyCredit, billMonth, withStudentLock } from "./student-ledger";

export interface GenerationResult {
  period: string;
  created: number;
  alreadyBilled: number;
  skippedNoFee: number;
  carriedOverCents: number;
}

/**
 * Creates this month's invoice for every billable student of the school (idempotent: one per student and month).
 * Billable = account active, enrollment ACTIVE or PENDING (see BILLABLE_ENROLLMENT_STATUSES). A month whose
 * invoice was deleted stays unbilled by design ("even a deleted one" counts in billMonth). Each new amount =
 * the level's monthly fee + the unpaid balance of earlier invoices, which are then marked as carried so the
 * debt is never counted twice. Advances already paid are then applied to the new invoice. Past-due unpaid
 * invoices are flagged OVERDUE.
 */
export async function generateMonthlyInvoices(schoolId: string, now: Date = new Date()): Promise<GenerationResult> {
  const local = localParts(now);
  const period = periodOf(local.date);
  const today = new Date(local.date);

  const [students, levels, existing] = await Promise.all([
    prisma.user.findMany({
      where: {
        schoolId, role: "STUDENT", deletedAt: null, isActive: true,
        profile: { status: { in: [...BILLABLE_ENROLLMENT_STATUSES] } },
      },
      select: { id: true, profile: { select: { level: true, monthlyFeeCents: true } } },
    }),
    prisma.gradeLevel.findMany({ where: { schoolId } }),
    prisma.invoice.findMany({ where: { schoolId, period }, select: { studentId: true } }),
  ]);
  const fees = new Map(levels.map((l) => [l.name, l.monthlyFee]));
  const billed = new Set(existing.map((i) => i.studentId));

  const result: GenerationResult = { period, created: 0, alreadyBilled: 0, skippedNoFee: 0, carriedOverCents: 0 };

  for (const student of students) {
    if (billed.has(student.id)) {
      result.alreadyBilled++;
      continue;
    }
    // A per-student override (even lower than the level fee) wins; otherwise fall back to the level fee.
    const fee = student.profile?.monthlyFeeCents ?? fees.get(student.profile?.level ?? "");
    if (!fee || fee <= 0) {
      result.skippedNoFee++;
      continue;
    }

    const carried = await withStudentLock(student.id, async (tx) => {
      const billedNow = await billMonth(tx, { schoolId, studentId: student.id, feeCents: fee, period, today });
      if (billedNow) await applyCredit(tx, { schoolId, studentId: student.id, today });
      return billedNow?.carriedOverCents ?? null;
    });
    // null: a payment or a concurrent run billed this student in the meantime.
    if (carried === null) result.alreadyBilled++;
    else {
      result.created++;
      result.carriedOverCents += carried;
    }
  }

  await prisma.invoice.updateMany({
    where: { schoolId, deletedAt: null, carriedToInvoiceId: null, status: { in: ["PENDING", "PARTIAL"] }, dueDate: { lt: today } },
    data: { status: "OVERDUE" },
  });

  return result;
}
