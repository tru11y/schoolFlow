import { randomUUID } from "node:crypto";
import type { Prisma, PaymentMethod } from "@prisma/client";
import { localParts } from "@/core/domain/attendance/policy";
import {
  allocatePayment, applyAllocations, BILLABLE_ENROLLMENT_STATUSES, mergeAllocations, openInvoicesOf, periodDueDate, periodLabel, periodOf,
  planCreditUse, planMonthlyInvoice, remaining, reverseAllocations, statusAfterPayment, unusedCents,
  type Allocation, type InvoiceState,
} from "@/core/domain/finance/billing";
import { receiptHash } from "@/core/domain/finance/receipt";
import { prisma } from "../db/prisma";

/**
 * Payments and monthly billing go through here. These functions use the raw client:
 * callers must have checked that the student / payment belongs to `schoolId`.
 */
type Tx = Prisma.TransactionClient;

export type PaymentKind = "TUITION" | "OTHER";

const LOCK_NAMESPACE = 727_002;

/** Runs `work` in a transaction, one at a time per student, so balances are never computed from stale rows. */
export function withStudentLock<T>(studentId: string, work: (tx: Tx) => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${LOCK_NAMESPACE}::int, hashtext(${studentId}))`;
      return work(tx);
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}

const todayOf = (now: Date) => new Date(localParts(now).date);

/** The student's monthly fee (0 when none is configured) and whether monthly billing applies to them. */
async function tuitionOf(tx: Tx, schoolId: string, studentId: string): Promise<{ feeCents: number; billable: boolean }> {
  const student = await tx.user.findFirst({
    where: { id: studentId, schoolId, role: "STUDENT", deletedAt: null },
    select: { isActive: true, profile: { select: { level: true, status: true, monthlyFeeCents: true } } },
  });
  const profile = student?.profile;
  if (!profile) return { feeCents: 0, billable: false };
  const level = await tx.gradeLevel.findFirst({ where: { schoolId, name: profile.level }, select: { monthlyFee: true } });
  const feeCents = Math.max(0, profile.monthlyFeeCents ?? level?.monthlyFee ?? 0);
  return { feeCents, billable: feeCents > 0 && student.isActive && BILLABLE_ENROLLMENT_STATUSES.includes(profile.status) };
}

/** Creates the month's invoice (arrears folded in) unless one already exists, even a deleted one. */
export async function billMonth(
  tx: Tx,
  { schoolId, studentId, feeCents, period, today }: { schoolId: string; studentId: string; feeCents: number; period: string; today: Date },
): Promise<{ carriedOverCents: number } | null> {
  if (await tx.invoice.findFirst({ where: { studentId, period }, select: { id: true } })) return null;

  const previous = await tx.invoice.findMany({
    where: { studentId, schoolId, deletedAt: null, carriedToInvoiceId: null },
    select: { id: true, amountCents: true, paidCents: true },
  });
  const plan = planMonthlyInvoice(feeCents, previous);
  const dueDate = periodDueDate(period);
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
  return { carriedOverCents: plan.carriedOverCents };
}

/** Spends any advance on the student's open invoices. */
export async function applyCredit(tx: Tx, { schoolId, studentId, today }: { schoolId: string; studentId: string; today: Date }): Promise<void> {
  const payments = await tx.payment.findMany({
    where: { schoolId, studentId, deletedAt: null, kind: "TUITION" },
    orderBy: { paidAt: "asc" },
    select: { id: true, amountCents: true, allocations: true, paidAt: true },
  });
  const advances = payments
    .map((p) => ({ ...p, allocations: p.allocations as Allocation[] }))
    .filter((p) => unusedCents(p) > 0);
  if (advances.length === 0) return;

  const invoices = await tx.invoice.findMany({
    where: { schoolId, studentId, deletedAt: null, carriedToInvoiceId: null },
    select: { id: true, amountCents: true, paidCents: true, dueDate: true },
  });
  const open = invoices.filter((i) => remaining(i) > 0).map((i) => ({ id: i.id, dueDate: i.dueDate, remainingCents: remaining(i) }));
  const byId = new Map(invoices.map((i) => [i.id, i]));

  for (const { paymentId, added } of planCreditUse(open, advances)) {
    const payment = advances.find((p) => p.id === paymentId)!;
    await tx.payment.update({ where: { id: paymentId }, data: { allocations: mergeAllocations(payment.allocations, added) } });
    for (const a of added) {
      const inv = byId.get(a.invoiceId)!;
      inv.paidCents += a.amountCents;
      const status = statusAfterPayment(inv, today);
      await tx.invoice.update({
        where: { id: inv.id },
        data: { paidCents: inv.paidCents, status, paidAt: status === "PAID" ? payment.paidAt : null },
      });
    }
  }
}

export interface NewPayment {
  /** Chosen by the form; becomes the payment id, so a resubmission is recorded only once. */
  requestId: string;
  schoolId: string;
  studentId: string;
  kind: PaymentKind;
  amountCents: number;
  method: PaymentMethod;
  description: string;
  reference: string | null;
  recordedById: string;
  /** "YYYY-MM" the TUITION payment is declared for (arrears month chosen in the form); defaults to the current month. OTHER payments are always month-less. */
  period?: string;
  /** TUITION only: the amount becomes the student's monthly fee, and the unpaid invoice of `period` is re-priced to it. */
  setMonthlyFee?: boolean;
  /** Recorded as a custom-amount payment; shown as such in the payment list and export. */
  customAmount?: boolean;
}

export interface RecordedPayment {
  paymentId: string;
  amountCents: number;
  allocations: Allocation[];
  /** Part of the amount kept as an advance on future months. */
  creditCents: number;
  /** True when this request had already been saved (the form was submitted twice). */
  alreadyRecorded: boolean;
}

export function recordStudentPayment(input: NewPayment, now: Date = new Date()): Promise<RecordedPayment> {
  const { requestId, schoolId, studentId, amountCents } = input;
  const today = todayOf(now);
  const period = periodOf(localParts(now).date);

  return withStudentLock(studentId, async (tx) => {
    const prior = await tx.payment.findUnique({ where: { id: requestId } });
    if (prior) {
      if (prior.schoolId !== schoolId || prior.studentId !== studentId) throw new Error("payment:request-id-reused");
      const allocations = prior.allocations as Allocation[];
      return {
        paymentId: prior.id, amountCents: prior.amountCents, allocations, alreadyRecorded: true,
        creditCents: unusedCents({ amountCents: prior.amountCents, allocations }),
      };
    }

    /** An invoice created already settled: one-off fees, or students without a monthly fee. */
    const paidInvoice = async (cents: number): Promise<Allocation> => {
      const id = randomUUID();
      await tx.invoice.create({
        data: { id, schoolId, studentId, label: input.description, amountCents: cents, paidCents: cents, dueDate: today, status: "PAID", paidAt: now },
      });
      return { invoiceId: id, amountCents: cents };
    };

    if (input.setMonthlyFee && input.kind === "TUITION") {
      const { count } = await tx.studentProfile.updateMany({ where: { userId: studentId, schoolId }, data: { monthlyFeeCents: amountCents } });
      const invoice = count === 0 ? null : await tx.invoice.findFirst({
        where: { studentId, schoolId, period: input.period ?? period, deletedAt: null, carriedToInvoiceId: null },
        select: { id: true, amountCents: true, paidCents: true, carriedOverCents: true, dueDate: true },
      });
      // Only an invoice still open is re-priced; a settled one keeps its amount.
      if (invoice && invoice.paidCents < invoice.amountCents && invoice.paidCents <= amountCents + invoice.carriedOverCents) {
        const repriced = { amountCents: amountCents + invoice.carriedOverCents, paidCents: invoice.paidCents, dueDate: invoice.dueDate };
        await tx.invoice.update({
          where: { id: invoice.id },
          data: { amountCents: repriced.amountCents, status: statusAfterPayment(repriced, today) },
        });
      }
    }

    let allocations: Allocation[];
    let creditCents = 0;
    let kind = input.kind;
    if (kind === "OTHER") {
      allocations = [await paidInvoice(amountCents)];
    } else {
      const { feeCents, billable } = await tuitionOf(tx, schoolId, studentId);
      // Bill the month first: money paid early settles the real invoice instead of being billed again later.
      if (billable) await billMonth(tx, { schoolId, studentId, feeCents, period, today });
      await applyCredit(tx, { schoolId, studentId, today });

      const invoices = await tx.invoice.findMany({
        where: { schoolId, studentId, deletedAt: null, carriedToInvoiceId: null },
        select: { id: true, amountCents: true, paidCents: true, dueDate: true },
      });
      const open = invoices.filter((i) => remaining(i) > 0).map((i) => ({ id: i.id, dueDate: i.dueDate, remainingCents: remaining(i) }));
      const plan = allocatePayment(open, amountCents);
      allocations = plan.allocations;
      for (const a of allocations) {
        const inv = invoices.find((i) => i.id === a.invoiceId)!;
        const paidCents = inv.paidCents + a.amountCents;
        const status = statusAfterPayment({ ...inv, paidCents }, today);
        await tx.invoice.update({ where: { id: inv.id }, data: { paidCents, status, paidAt: status === "PAID" ? now : null } });
      }
      if (plan.leftoverCents > 0) {
        if (feeCents > 0) creditCents = plan.leftoverCents;
        else {
          // No monthly fee and nothing owed: it is a one-off charge, cancelled together with its payment.
          if (allocations.length === 0) kind = "OTHER";
          allocations.push(await paidInvoice(plan.leftoverCents));
        }
      }
    }

    await tx.payment.create({
      data: {
        id: requestId, schoolId, studentId, kind, amountCents, method: input.method, description: input.description,
        customAmount: input.customAmount ?? false,
        reference: input.reference, paidAt: now,
        period: kind === "OTHER" ? null : (input.period ?? period),
        recordedById: input.recordedById, allocations,
        receiptHash: receiptHash({ paymentId: requestId, schoolId, studentId, amountCents, paidAt: now }),
      },
    });
    return { paymentId: requestId, amountCents, allocations, creditCents, alreadyRecorded: false };
  });
}

/** Undoes a payment on the invoices, then optionally re-applies a new amount (oldest due first). */
async function rebalance(
  tx: Tx,
  payment: { studentId: string; allocations: unknown },
  amountCents: number | null,
  today: Date,
): Promise<{ allocations: Allocation[]; leftoverCents: number; outstandingCents: number; save: () => Promise<void> }> {
  const rows = await tx.invoice.findMany({
    where: { studentId: payment.studentId, deletedAt: null },
    select: { id: true, amountCents: true, paidCents: true, dueDate: true, carriedOverCents: true, carriedToInvoiceId: true, paidAt: true },
  });
  const before: InvoiceState[] = rows;
  let after = reverseAllocations(before, payment.allocations as Allocation[]);
  const open = openInvoicesOf(after);
  const plan = allocatePayment(open, amountCents ?? 0);
  after = applyAllocations(after, plan.allocations);

  const now = new Date();
  const paidAtById = new Map(rows.map((r) => [r.id, r.paidAt]));
  const prev = new Map(before.map((i) => [i.id, i]));
  const save = async () => {
    for (const i of after) {
      const p = prev.get(i.id)!;
      if (p.paidCents === i.paidCents && p.amountCents === i.amountCents) continue;
      const status = statusAfterPayment(i, today);
      await tx.invoice.update({
        where: { id: i.id },
        data: {
          paidCents: i.paidCents, amountCents: i.amountCents, carriedOverCents: i.carriedOverCents, status,
          paidAt: status === "PAID" ? (paidAtById.get(i.id) ?? now) : null,
        },
      });
    }
  };
  return { ...plan, outstandingCents: open.reduce((sum, i) => sum + i.remainingCents, 0), save };
}

export interface PaymentEdit {
  amountCents: number;
  method: PaymentMethod;
  description: string;
  reference: string | null;
  paidAt: Date;
  /** Stored month: null for a month-less (OTHER) payment, otherwise the "YYYY-MM" to file it under. */
  period: string | null;
}

export type ChangeOutcome =
  | { status: "ok"; studentId: string; amountCents: number }
  | { status: "not_found" }
  | { status: "overpay"; outstandingCents: number };

export function editStudentPayment(paymentId: string, studentId: string, edit: PaymentEdit): Promise<ChangeOutcome> {
  const today = todayOf(new Date());
  return withStudentLock(studentId, async (tx) => {
    const payment = await tx.payment.findFirst({ where: { id: paymentId, studentId, deletedAt: null } });
    if (!payment) return { status: "not_found" };
    const { schoolId } = payment;
    const { amountCents, paidAt } = edit;

    let allocations = payment.allocations as Allocation[];
    if (payment.kind === "OTHER") {
      // A one-off fee keeps its own invoice, resized with the payment.
      const own = await tx.invoice.findFirstOrThrow({ where: { id: allocations[0]?.invoiceId, studentId } });
      const delta = amountCents - payment.amountCents;
      const next = { amountCents: own.amountCents + delta, paidCents: own.paidCents + delta, dueDate: own.dueDate };
      await tx.invoice.update({
        where: { id: own.id },
        data: { amountCents: next.amountCents, paidCents: next.paidCents, label: edit.description, status: statusAfterPayment(next, today) },
      });
      allocations = [{ invoiceId: own.id, amountCents }];
    } else {
      const plan = await rebalance(tx, payment, amountCents, today);
      const { feeCents } = await tuitionOf(tx, schoolId, studentId);
      if (plan.leftoverCents > 0 && feeCents === 0) return { status: "overpay", outstandingCents: plan.outstandingCents };
      await plan.save();
      allocations = plan.allocations;
    }

    await tx.payment.update({
      where: { id: paymentId },
      data: {
        amountCents, method: edit.method, description: edit.description, reference: edit.reference, paidAt,
        period: edit.period, allocations,
        receiptHash: receiptHash({ paymentId, schoolId, studentId, amountCents, paidAt }),
      },
    });
    await applyCredit(tx, { schoolId, studentId, today });
    return { status: "ok", studentId, amountCents };
  });
}

export function cancelStudentPayment(paymentId: string, studentId: string, deletedById: string, reason: string): Promise<ChangeOutcome> {
  const today = todayOf(new Date());
  return withStudentLock(studentId, async (tx) => {
    const payment = await tx.payment.findFirst({ where: { id: paymentId, studentId, deletedAt: null } });
    if (!payment) return { status: "not_found" };
    const deleted = { deletedAt: new Date(), deletedById, deleteReason: reason };

    if (payment.kind === "OTHER") {
      // The one-off charge is cancelled with its payment: it must not turn into a debt.
      const id = (payment.allocations as Allocation[])[0]?.invoiceId;
      const own = await tx.invoice.findFirst({ where: { id, studentId, deletedAt: null } });
      if (own) {
        const left = own.amountCents - payment.amountCents;
        await tx.invoice.update({
          where: { id: own.id },
          data: left <= 0 ? deleted : { amountCents: left, paidCents: Math.max(0, own.paidCents - payment.amountCents) },
        });
      }
    } else {
      await (await rebalance(tx, payment, null, today)).save();
    }

    await tx.payment.update({ where: { id: paymentId }, data: deleted });
    await applyCredit(tx, { schoolId: payment.schoolId, studentId, today });
    return { status: "ok", studentId, amountCents: payment.amountCents };
  });
}
