import { localParts } from "@/core/domain/attendance/policy";
import { periodOf } from "@/core/domain/finance/billing";

export interface PaymentLike {
  period: string | null;
  paidAt: Date;
  amountCents: number;
  student: { profile: { level: string | null } | null };
}

export interface PaymentGroup<P> {
  period: string;
  total: number;
  rows: P[];
}

/** Validates a "YYYY-MM" month search param. */
export const isPeriodParam = (v: string | undefined): v is string => /^\d{4}-\d{2}$/.test(v ?? "");

const effectivePeriod = (p: Pick<PaymentLike, "period" | "paidAt">) =>
  p.period ?? periodOf(localParts(p.paidAt).date);

/**
 * Groups payments by payment month (newest first), rows sorted by level then
 * date desc inside each month. Optional filters keep only the given month
 * ("YYYY-MM") and/or the given student level; totals reflect the kept rows.
 */
export function groupPayments<P extends PaymentLike>(
  payments: P[],
  filters: { period?: string; level?: string } = {},
): PaymentGroup<P>[] {
  const map = new Map<string, P[]>();
  for (const p of payments) {
    const period = effectivePeriod(p);
    if (filters.period && period !== filters.period) continue;
    if (filters.level && p.student.profile?.level !== filters.level) continue;
    const bucket = map.get(period) ?? (map.set(period, []), map.get(period)!);
    bucket.push(p);
  }
  return [...map.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([period, group]) => ({
      period,
      total: group.reduce((sum, p) => sum + p.amountCents, 0),
      rows: [...group].sort(
        (a, b) =>
          (a.student.profile?.level ?? "").localeCompare(b.student.profile?.level ?? "") ||
          b.paidAt.getTime() - a.paidAt.getTime(),
      ),
    }));
}

/** Distinct effective periods present in the payments, newest first. */
export function paymentPeriods(payments: PaymentLike[]): string[] {
  return [...new Set(payments.map(effectivePeriod))].sort((a, b) => b.localeCompare(a));
}
