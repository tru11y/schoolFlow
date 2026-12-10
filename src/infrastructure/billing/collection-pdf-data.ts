import { localParts, SCHOOL_TZ } from "@/core/domain/attendance/policy";
import type { CollectionRow } from "@/core/domain/finance/collection-pdf";
import { prisma } from "../db/prisma";

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: SCHOOL_TZ });

const allocatedInvoiceIds = (allocations: unknown): string[] =>
  Array.isArray(allocations)
    ? allocations.flatMap((a) => (typeof a === "object" && a !== null && "invoiceId" in a && typeof a.invoiceId === "string" ? [a.invoiceId] : []))
    : [];

/**
 * Live figures of one billing month, one row per student, ordered by class then name.
 * A student with an invoice for the month is always listed (even if since archived, and even if
 * the balance was later carried forward); an active student without one appears with the monthly
 * fee, provided they were already enrolled that month. Scoped explicitly by `schoolId`.
 */
export async function loadCollectionRows(schoolId: string, period: string, level: string | null): Promise<CollectionRow[]> {
  const invoices = await prisma.invoice.findMany({
    where: { schoolId, period, deletedAt: null },
    select: { id: true, studentId: true, amountCents: true, paidCents: true },
  });
  const invoiceOf = new Map(invoices.map((i) => [i.studentId, i]));

  const [students, levels] = await Promise.all([
    prisma.user.findMany({
      where: {
        schoolId,
        role: "STUDENT",
        ...(level === null ? {} : { profile: { level } }),
        OR: [{ id: { in: invoices.map((i) => i.studentId) } }, { deletedAt: null, isActive: true, profile: { status: "ACTIVE" } }],
      },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      select: { id: true, firstName: true, lastName: true, profile: { select: { level: true, monthlyFeeCents: true, createdAt: true } } },
    }),
    prisma.gradeLevel.findMany({ where: { schoolId }, orderBy: [{ position: "asc" }, { name: "asc" }], select: { name: true, monthlyFee: true } }),
  ]);

  const listed = students.filter((s) => {
    if (invoiceOf.has(s.id)) return true;
    return s.profile !== null && localParts(s.profile.createdAt).date.slice(0, 7) <= period;
  });

  const payments = await prisma.payment.findMany({
    where: { schoolId, deletedAt: null, studentId: { in: listed.filter((s) => invoiceOf.has(s.id)).map((s) => s.id) } },
    orderBy: { paidAt: "asc" },
    select: { paidAt: true, allocations: true },
  });
  const lastPaidOn = new Map<string, Date>();
  for (const p of payments) for (const id of allocatedInvoiceIds(p.allocations)) lastPaidOn.set(id, p.paidAt);

  const feeOf = new Map(levels.map((l) => [l.name, l.monthlyFee]));
  const rankOf = new Map(levels.map((l, index) => [l.name, index]));
  const rank = (name: string) => rankOf.get(name) ?? levels.length;

  return listed
    .map((s) => {
      const invoice = invoiceOf.get(s.id);
      const studentLevel = s.profile?.level ?? "";
      const paidOn = invoice ? lastPaidOn.get(invoice.id) : undefined;
      return {
        studentName: `${s.lastName} ${s.firstName}`.trim(),
        level: studentLevel,
        dueCents: invoice ? invoice.amountCents : (s.profile?.monthlyFeeCents ?? feeOf.get(studentLevel) ?? 0),
        paidCents: invoice?.paidCents ?? 0,
        lastPaymentDate: paidOn ? dateFmt.format(paidOn) : null,
      };
    })
    // Array sort is stable: names stay alphabetical inside each class.
    .sort((a, b) => rank(a.level) - rank(b.level) || a.level.localeCompare(b.level));
}
