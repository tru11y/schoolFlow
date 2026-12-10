import { buildSections } from "@/core/application/roster/monthly-sheet";
import type { Principal } from "@/core/domain/auth/principal";
import { localParts } from "@/core/domain/attendance/policy";
import { formatMoney } from "@/core/domain/finance/money";
import type { MonthlySheet } from "@/core/domain/roster/monthly-sheet";
import { listLevels } from "../db/levels";
import { prisma } from "../db/prisma";
import { getSchoolCurrency } from "../db/school";
import { tenantPrisma } from "../db/tenant-prisma";

const NAME = { firstName: true, lastName: true } as const;

/**
 * Roster of the active students for one level, or all of them. Past months list today's roster,
 * since level changes are not historised. Callers must have checked the admin permission.
 */
export async function loadMonthlySheet(
  principal: Principal,
  period: string,
  level: string | null,
): Promise<MonthlySheet & { levels: string[] }> {
  const db = tenantPrisma(principal);
  const [year = 0, month = 0] = period.split("-").map(Number);
  const nextMonth = new Date(Date.UTC(year, month, 1));

  const [levelRows, students, classSlots, teachers, school, currency] = await Promise.all([
    listLevels(db),
    db.user.findMany({
      where: { role: "STUDENT", deletedAt: null, isActive: true, profile: { status: "ACTIVE", ...(level ? { level } : {}) } },
      select: {
        id: true,
        ...NAME,
        profile: { select: { level: true } },
        parents: { orderBy: { position: "asc" }, select: { name: true, phone: true } },
        studentSlots: { select: { subject: true, teacher: { select: NAME } } },
        enrollments: { select: { course: { select: { name: true } } } },
      },
    }),
    db.timetableSlot.findMany({
      where: { level: level ?? { not: null } },
      select: { level: true, subject: true, teacher: { select: NAME } },
    }),
    db.user.findMany({
      where: { role: "TEACHER", deletedAt: null, isActive: true },
      select: { ...NAME, classLevels: true },
    }),
    principal.schoolId
      ? prisma.school.findUnique({ where: { id: principal.schoolId }, select: { name: true } })
      : Promise.resolve(null),
    getSchoolCurrency(principal.schoolId),
  ]);

  const invoices = await db.invoice.findMany({
    where: {
      studentId: { in: students.map((s) => s.id) },
      deletedAt: null,
      OR: [{ period: { lte: period } }, { period: null, dueDate: { lt: nextMonth } }],
    },
    select: { studentId: true, period: true, amountCents: true, paidCents: true, dueDate: true, carriedToInvoiceId: true },
  });

  const levels = levelRows.map((l) => l.name);
  return {
    schoolName: school?.name ?? "SchoolFlow",
    period,
    levels,
    sections: buildSections({
      period,
      today: new Date(localParts(new Date()).date),
      money: (c) => formatMoney(c, currency, "code"),
      levels,
      level,
      students,
      classSlots,
      teachers,
      invoices,
    }),
  };
}
