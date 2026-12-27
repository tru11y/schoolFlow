import { localParts } from "@/core/domain/attendance/policy";
import { remaining, unusedCents, type Allocation } from "@/core/domain/finance/billing";
import { CURRENCIES, type CurrencyCode } from "@/core/domain/finance/money";
import type { tenantPrisma } from "@/infrastructure/db/tenant-prisma";

export interface PayerSummary {
  id: string;
  name: string;
  level: string;
  /** Amounts in major units of the school currency */
  fee: number | null;
  balance: number;
  arrears: number;
  /** "YYYY-MM" months with a booked monthly payment (drives the smart month dropdown). */
  paidPeriods: string[];
  /** "YYYY-MM" months with an unpaid invoice. */
  unpaidPeriods: string[];
  /** Paid in advance, not yet applied to an invoice */
  credit: number;
}

/** Per student: monthly fee, total balance and overdue part (non-carried invoices), and unused advance. */
export async function loadPayerSummaries(db: ReturnType<typeof tenantPrisma>, currency: CurrencyCode): Promise<PayerSummary[]> {
  const factor = 10 ** CURRENCIES[currency].exponent;
  const today = new Date(localParts(new Date()).date);

  const [students, levels, invoices, payments] = await Promise.all([
    db.user.findMany({
      where: { role: "STUDENT", deletedAt: null },
      orderBy: { lastName: "asc" },
      select: { id: true, firstName: true, lastName: true, profile: { select: { level: true, monthlyFeeCents: true } } },
    }),
    db.gradeLevel.findMany(),
    db.invoice.findMany({
      where: { deletedAt: null, carriedToInvoiceId: null },
      select: { studentId: true, amountCents: true, paidCents: true, dueDate: true, period: true },
    }),
    db.payment.findMany({
      where: { deletedAt: null, kind: "TUITION" },
      select: { studentId: true, period: true, amountCents: true, allocations: true },
    }),
  ]);
  const fees = new Map(levels.map((l) => [l.name, l.monthlyFee]));

  const paidByStudent = new Map<string, Set<string>>();
  const credits = new Map<string, number>();
  for (const p of payments) {
    if (!p.period) continue;
    const set = paidByStudent.get(p.studentId) ?? new Set<string>();
    set.add(p.period);
    paidByStudent.set(p.studentId, set);
    const unused = unusedCents({ amountCents: p.amountCents, allocations: p.allocations as Allocation[] });
    if (unused > 0) credits.set(p.studentId, (credits.get(p.studentId) ?? 0) + unused);
  }
  const unpaidByStudent = new Map<string, Set<string>>();
  for (const i of invoices) {
    if (!i.period || remaining(i) <= 0) continue;
    const set = unpaidByStudent.get(i.studentId) ?? new Set<string>();
    set.add(i.period);
    unpaidByStudent.set(i.studentId, set);
  }

  return students.map((s) => {
    const mine = invoices.filter((i) => i.studentId === s.id);
    const level = s.profile?.level ?? "";
    const fee = s.profile?.monthlyFeeCents ?? fees.get(level);
    return {
      id: s.id,
      name: `${s.firstName} ${s.lastName}`,
      level,
      fee: fee == null ? null : fee / factor,
      balance: mine.reduce((sum, i) => sum + remaining(i), 0) / factor,
      arrears: mine.filter((i) => i.dueDate < today).reduce((sum, i) => sum + remaining(i), 0) / factor,
      paidPeriods: [...(paidByStudent.get(s.id) ?? [])].sort(),
      unpaidPeriods: [...(unpaidByStudent.get(s.id) ?? [])].sort(),
      credit: (credits.get(s.id) ?? 0) / factor,
    };
  });
}
