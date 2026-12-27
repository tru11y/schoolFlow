import type { EnrollmentStatusValue } from "../students/student";

export type InvoiceStatusValue = "PENDING" | "PARTIAL" | "PAID" | "OVERDUE";

/**
 * Enrollment statuses that take part in monthly billing. PENDING students are enrolled
 * (shown as regular students with an "En attente" badge) and owe tuition; ARCHIVED
 * students have left the school and are no longer billed.
 */
export const BILLABLE_ENROLLMENT_STATUSES: readonly EnrollmentStatusValue[] = ["ACTIVE", "PENDING"];

/**
 * Monthly fee for a student, in minor units: the per-student override wins (even when
 * lower than the level fee), otherwise the level fee. `null` when nothing usable is
 * configured — such students are never billed a zero-amount invoice.
 */
export function resolveMonthlyFeeCents(overrideCents: number | null | undefined, levelFeeCents: number | null | undefined): number | null {
  const fee = overrideCents ?? levelFeeCents ?? null;
  return fee !== null && fee > 0 ? fee : null;
}

export interface Balance {
  amountCents: number;
  paidCents: number;
}

export const remaining = (i: Balance): number => Math.max(0, i.amountCents - i.paidCents);

/** Status shown to users, derived so it stays right even if no job has run since the due date. */
export function effectiveStatus(i: Balance & { dueDate: Date }, today: Date): InvoiceStatusValue {
  if (remaining(i) === 0) return "PAID";
  if (i.dueDate < today) return "OVERDUE";
  return i.paidCents > 0 ? "PARTIAL" : "PENDING";
}

export interface OpenInvoice {
  id: string;
  dueDate: Date;
  remainingCents: number;
}

export type Allocation = { invoiceId: string; amountCents: number };

/** Spreads a payment over open invoices, oldest due date first. `leftoverCents` > 0 means an overpayment. */
export function allocatePayment(invoices: OpenInvoice[], amountCents: number): { allocations: Allocation[]; leftoverCents: number } {
  let left = amountCents;
  const allocations: Allocation[] = [];
  for (const inv of [...invoices].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())) {
    if (left <= 0) break;
    const take = Math.min(left, inv.remainingCents);
    if (take > 0) {
      allocations.push({ invoiceId: inv.id, amountCents: take });
      left -= take;
    }
  }
  return { allocations, leftoverCents: left };
}

/** "YYYY-MM" of a "YYYY-MM-DD" local date. */
export const periodOf = (localDate: string): string => localDate.slice(0, 7);

const MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

export function periodLabel(period: string): string {
  const [year, month] = period.split("-");
  return `${MONTHS[Number(month) - 1] ?? period} ${year}`;
}

/** Monthly fees are due on this day of the month. */
export const DUE_DAY = 10;

export const periodDueDate = (period: string): Date => new Date(`${period}-${String(DUE_DAY).padStart(2, "0")}T00:00:00.000Z`);

export interface MonthlyPlan {
  amountCents: number;
  carriedOverCents: number;
  carriedInvoiceIds: string[];
}

/** New amount due = monthly fee + remaining balances of the previous invoices (which are then marked as carried). */
export function planMonthlyInvoice(feeCents: number, previousOpen: (Balance & { id: string })[]): MonthlyPlan {
  const open = previousOpen.filter((i) => remaining(i) > 0);
  const carriedOverCents = open.reduce((sum, i) => sum + remaining(i), 0);
  return { amountCents: feeCents + carriedOverCents, carriedOverCents, carriedInvoiceIds: open.map((i) => i.id) };
}

/** Status to persist after a payment was applied. */
export function statusAfterPayment(i: Balance & { dueDate: Date }, today: Date): InvoiceStatusValue {
  return effectiveStatus(i, today);
}

export interface InvoiceState extends Balance {
  id: string;
  dueDate: Date;
  carriedOverCents: number;
  carriedToInvoiceId: string | null;
}

/**
 * Undoes a payment's allocations. An invoice already folded into a newer one has its
 * remaining balance in that newer invoice, so the reversed amount is added back there.
 */
export function reverseAllocations(invoices: InvoiceState[], allocations: Allocation[]): InvoiceState[] {
  const byId = new Map(invoices.map((i) => [i.id, { ...i }]));
  for (const a of allocations) {
    const inv = byId.get(a.invoiceId);
    if (!inv) continue;
    inv.paidCents = Math.max(0, inv.paidCents - a.amountCents);
    let target = inv;
    for (let hops = 0; target.carriedToInvoiceId && hops < byId.size; hops++) {
      const next = byId.get(target.carriedToInvoiceId);
      if (!next) break;
      target = next;
    }
    if (target !== inv) {
      target.amountCents += a.amountCents;
      target.carriedOverCents += a.amountCents;
    }
  }
  return [...byId.values()];
}

/** Applies allocations on top of the given state. */
export function applyAllocations(invoices: InvoiceState[], allocations: Allocation[]): InvoiceState[] {
  const paid = new Map(allocations.map((a) => [a.invoiceId, a.amountCents]));
  return invoices.map((i) => ({ ...i, paidCents: i.paidCents + (paid.get(i.id) ?? 0) }));
}

/** Open (payable) invoices of a state: carried invoices never take payments. */
export const openInvoicesOf = (invoices: InvoiceState[]): OpenInvoice[] =>
  invoices
    .filter((i) => i.carriedToInvoiceId === null && remaining(i) > 0)
    .map((i) => ({ id: i.id, dueDate: i.dueDate, remainingCents: remaining(i) }));

/** Money received on a payment that no invoice has absorbed yet (an advance on future months). */
export const unusedCents = (p: { amountCents: number; allocations: Allocation[] }): number =>
  Math.max(0, p.amountCents - p.allocations.reduce((sum, a) => sum + a.amountCents, 0));

/** Adds allocations, keeping one line per invoice. */
export function mergeAllocations(current: Allocation[], added: Allocation[]): Allocation[] {
  const total = new Map<string, number>();
  for (const a of [...current, ...added]) total.set(a.invoiceId, (total.get(a.invoiceId) ?? 0) + a.amountCents);
  return [...total].map(([invoiceId, amountCents]) => ({ invoiceId, amountCents }));
}

/** Spends advances (payments in the given order) on open invoices (oldest due first). */
export function planCreditUse(
  invoices: OpenInvoice[],
  payments: { id: string; amountCents: number; allocations: Allocation[] }[],
): { paymentId: string; added: Allocation[] }[] {
  let open = invoices;
  const plan: { paymentId: string; added: Allocation[] }[] = [];
  for (const p of payments) {
    const { allocations } = allocatePayment(open, unusedCents(p));
    if (allocations.length === 0) continue;
    plan.push({ paymentId: p.id, added: allocations });
    const used = new Map(allocations.map((a) => [a.invoiceId, a.amountCents]));
    open = open.map((i) => ({ ...i, remainingCents: i.remainingCents - (used.get(i.id) ?? 0) }));
  }
  return plan;
}
