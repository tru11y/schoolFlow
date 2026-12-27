"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { ForbiddenError } from "@/core/domain/errors";
import { can } from "@/core/domain/rbac/role";
import { periodLabel, periodOf, statusAfterPayment } from "@/core/domain/finance/billing";
import { toMinorUnits } from "@/core/domain/finance/money";
import { generateMonthlyInvoices, type GenerationResult } from "@/infrastructure/billing/monthly-invoices";
import { cancelStudentPayment, editStudentPayment, recordStudentPayment, type RecordedPayment } from "@/infrastructure/billing/student-ledger";
import { prisma } from "@/infrastructure/db/prisma";
import { getSchoolCurrency } from "@/infrastructure/db/school";
import { secureAction } from "@/presentation/secure-action";
import { text } from "../students/schemas";
import { localParts } from "@/core/domain/attendance/policy";
import { shiftPeriod } from "./payment-options";

export type PaymentResult =
  | ({ status: "ok" } & RecordedPayment)
  | { status: "duplicate_month"; period: string };

const METHODS = ["CASH", "MOBILE_MONEY", "TRANSFER", "CHEQUE"] as const;
const reference = z.string().trim().max(80).optional().transform((v) => v || null);
/** HTML checkbox: "on" when ticked, absent otherwise. */
const checkbox = z.string().optional().transform((v) => v === "on");

export const recordPayment = secureAction(
  {
    name: "PAYMENT_RECORDED",
    resource: "payment",
    permission: "finance:write",
    input: z.object({
      requestId: z.string().uuid(),
      studentId: z.string().uuid(),
      /** "monthly" = mensualité (kind TUITION, one per student and month); "custom" = paiement libre (kind OTHER without a month, TUITION at a custom amount with one). */
      type: z.enum(["monthly", "custom"]).default("monthly"),
      amount: z.coerce.number().positive().max(1_000_000_000),
      method: z.enum(METHODS),
      /** "YYYY-MM" the payment is for. A custom payment without a month is a one-off fee (inscription, tenue…). */
      period: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      /** Custom payment only: the amount becomes the student's monthly fee (editable later on the student page). */
      setAsMonthlyFee: checkbox,
      description: z.string().trim().max(160).optional(),
      reference: reference,
    }),
    resourceId: (_i, data: PaymentResult) => (data.status === "ok" ? data.paymentId : null),
    // Ids, method and amounts only: no free text.
    auditMetadata: (i, data: PaymentResult | undefined) => ({
      studentId: i.studentId,
      method: i.method,
      type: i.type,
      period: i.period ?? null,
      setAsMonthlyFee: i.type === "custom" && i.period !== undefined && i.setAsMonthlyFee,
      ...(data?.status === "ok"
        ? { amountCents: data.amountCents, allocations: data.allocations, alreadyRecorded: data.alreadyRecorded }
        : { outcome: data?.status }),
    }),
  },
  async ({ input, db, principal }): Promise<PaymentResult> => {
    const student = await db.user.findFirst({
      where: { id: input.studentId, role: "STUDENT", deletedAt: null },
      select: { id: true, schoolId: true },
    });
    if (!student?.schoolId) throw new ForbiddenError("student:not-found");

    const currency = await getSchoolCurrency(student.schoolId);
    const currentPeriod = periodOf(localParts(new Date()).date);
    // Monthly payments carry a month (default: current; at most one month ahead, matching the
    // form's window); a custom payment carries one only when the form picked it, otherwise it is
    // a one-off fee (inscription, tenue…) with no month. A month, whatever the type, is guarded
    // below against a second payment for the same period.
    const period = input.type === "custom" ? (input.period ?? null) : (input.period ?? currentPeriod);
    // Changing a student's fee needs the student-management right; without it the flag is ignored.
    const setMonthlyFee = input.type === "custom" && input.setAsMonthlyFee && period !== null && can(principal.role, "user:manage");
    if (period !== null && period > shiftPeriod(currentPeriod, 1)) {
      throw new ForbiddenError("payment:period-future");
    }

    // One monthly payment per student per month: block a second one for the same period.
    if (period !== null) {
      const existing = await db.payment.findFirst({
        where: { studentId: student.id, deletedAt: null, period },
        select: { id: true },
      });
      if (existing) return { status: "duplicate_month", period };
    }

    const recorded = await recordStudentPayment({
      requestId: input.requestId, schoolId: student.schoolId, studentId: student.id,
      kind: period === null ? "OTHER" : "TUITION",
      amountCents: toMinorUnits(input.amount, currency), method: input.method,
      description: input.description || (period ? `Mensualité ${periodLabel(period)}` : "Paiement"),
      reference: input.reference, recordedById: principal.userId, period: period ?? undefined, setMonthlyFee, customAmount: input.type === "custom" && period !== null,
    });

    revalidatePayments(student.id);
    return { status: "ok", ...recorded };
  },
);

export const generateInvoices = secureAction(
  {
    name: "INVOICES_GENERATED",
    resource: "invoice",
    permission: "finance:write",
    input: z.object({}),
    auditMetadata: (_i, data: GenerationResult | undefined) => ({ ...data, trigger: "manual" }),
  },
  async ({ principal }): Promise<GenerationResult> => {
    if (!principal.schoolId) throw new ForbiddenError("tenant:missing");
    const result = await generateMonthlyInvoices(principal.schoolId);
    revalidatePath("/compta");
    revalidatePath("/dashboard");
    return result;
  },
);

export type PaymentChangeResult =
  | { status: "ok"; paymentId: string; studentId: string; amountCents: number; actor: { name: string; email: string }; period?: { from: string | null; to: string | null } }
  | { status: "not_found" }
  | { status: "duplicate_month"; period: string }
  | { status: "invalid_period"; period: string }
  | { status: "overpay"; outstandingCents: number };

const revalidatePayments = (studentId: string) => {
  revalidatePath("/compta");
  revalidatePath("/dashboard");
  revalidatePath(`/students/${studentId}`);
};

const loadActor = async (userId: string) => {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, email: true } });
  return { name: u ? `${u.firstName} ${u.lastName}` : "?", email: u?.email ?? "?" };
};

export const updatePayment = secureAction(
  {
    name: "PAYMENT_UPDATED",
    resource: "payment",
    permission: "payment:manage",
    input: z.object({
      paymentId: z.string().uuid(),
      amount: z.coerce.number().positive().max(1_000_000_000),
      method: z.enum(METHODS),
      description: text(160),
      paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      /** "YYYY-MM" the payment is booked on; omitted = unchanged. Only monthly payments carry one. */
      period: z.string().regex(/^\d{4}-\d{2}$/).optional(),
      reference,
      reason: text(200),
    }),
    resourceId: (i) => i.paymentId,
    auditMetadata: (i, data: PaymentChangeResult | undefined) => ({
      method: i.method, reference: i.reference, reason: i.reason,
      ...(data?.status === "ok"
        ? { amountCents: data.amountCents, actor: data.actor, ...(data.period && data.period.from !== data.period.to ? { period: data.period } : {}) }
        : { outcome: data?.status }),
    }),
  },
  async ({ input, db, principal }): Promise<PaymentChangeResult> => {
    const payment = await db.payment.findFirst({ where: { id: input.paymentId, deletedAt: null } });
    if (!payment) return { status: "not_found" };

    const currency = await getSchoolCurrency(payment.schoolId);
    // A date left untouched keeps the original timestamp so the certified facts do not drift.
    const paidAt = payment.paidAt.toISOString().slice(0, 10) === input.paidAt ? payment.paidAt : new Date(`${input.paidAt}T12:00:00.000Z`);
    // Month-less payments (one-off fees) stay month-less; a monthly one keeps its month unless the
    // edit moves it explicitly (the reason is mandatory and audited with the old and new month).
    const period = payment.period === null ? null : (input.period ?? payment.period);
    if (period !== null && period !== payment.period && period > shiftPeriod(periodOf(localParts(new Date()).date), 1)) {
      return { status: "invalid_period", period };
    }

    // Keep one monthly payment per student per month: reject a move onto an occupied month.
    // Custom payments have no month, so they can never collide.
    if (period !== null) {
      const clash = await db.payment.findFirst({
        where: { studentId: payment.studentId, deletedAt: null, period, id: { not: payment.id } },
        select: { id: true },
      });
      if (clash) return { status: "duplicate_month", period };
    }

    const outcome = await editStudentPayment(payment.id, payment.studentId, {
      amountCents: toMinorUnits(input.amount, currency), method: input.method, description: input.description,
      reference: input.reference, paidAt, period,
    });
    if (outcome.status !== "ok") return outcome;

    revalidatePayments(payment.studentId);
    return { ...outcome, paymentId: payment.id, actor: await loadActor(principal.userId), period: { from: payment.period, to: period } };
  },
);

export type InvoiceChangeResult =
  | { status: "ok"; invoiceId: string; studentId: string; oldAmountCents: number; newAmountCents: number; actor: { name: string; email: string } }
  | { status: "not_found" }
  | { status: "has_payments"; paidCents: number }
  | { status: "below_paid"; paidCents: number };

export const adjustInvoice = secureAction(
  {
    name: "INVOICE_ADJUSTED",
    resource: "invoice",
    permission: "invoice:manage",
    input: z.object({
      invoiceId: z.string().uuid(),
      amount: z.coerce.number().min(0).max(1_000_000_000),
      reason: text(200),
    }),
    resourceId: (i) => i.invoiceId,
    auditMetadata: (i, data: InvoiceChangeResult | undefined) => ({
      reason: i.reason,
      ...(data?.status === "ok"
        ? { oldAmountCents: data.oldAmountCents, newAmountCents: data.newAmountCents, actor: data.actor }
        : { outcome: data?.status }),
    }),
    auditSeverity: () => "WARNING",
  },
  async ({ input, db, principal }): Promise<InvoiceChangeResult> => {
    const invoice = await db.invoice.findFirst({ where: { id: input.invoiceId, deletedAt: null } });
    if (!invoice) return { status: "not_found" };

    const currency = await getSchoolCurrency(invoice.schoolId);
    const newAmountCents = toMinorUnits(input.amount, currency);
    if (newAmountCents < invoice.paidCents) return { status: "below_paid", paidCents: invoice.paidCents };

    const today = new Date(localParts(new Date()).date);
    const status = statusAfterPayment({ amountCents: newAmountCents, paidCents: invoice.paidCents, dueDate: invoice.dueDate }, today);

    await prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        amountCents: newAmountCents,
        status,
        paidAt: status === "PAID" ? (invoice.paidAt ?? new Date()) : null,
      },
    });

    revalidatePayments(invoice.studentId);
    return {
      status: "ok",
      invoiceId: invoice.id,
      studentId: invoice.studentId,
      oldAmountCents: invoice.amountCents,
      newAmountCents,
      actor: await loadActor(principal.userId),
    };
  },
);

export const deleteInvoice = secureAction(
  {
    name: "INVOICE_DELETED",
    resource: "invoice",
    permission: "invoice:manage",
    input: z.object({ invoiceId: z.string().uuid(), reason: text(200) }),
    resourceId: (i) => i.invoiceId,
    auditMetadata: (i, data: InvoiceChangeResult | undefined) => ({
      reason: i.reason,
      ...(data?.status === "ok"
        ? { oldAmountCents: data.oldAmountCents, newAmountCents: 0, actor: data.actor }
        : { outcome: data?.status, ...(data?.status === "has_payments" ? { paidCents: data.paidCents } : {}) }),
    }),
    auditSeverity: () => "WARNING",
  },
  async ({ input, db, principal }): Promise<InvoiceChangeResult> => {
    const invoice = await db.invoice.findFirst({ where: { id: input.invoiceId, deletedAt: null } });
    if (!invoice) return { status: "not_found" };
    if (invoice.paidCents > 0) return { status: "has_payments", paidCents: invoice.paidCents };

    await prisma.$transaction([
      prisma.invoice.update({
        where: { id: invoice.id },
        data: { deletedAt: new Date(), deletedById: principal.userId, deleteReason: input.reason },
      }),
      // Any later invoice that folded this one's remainder keeps its own total; drop only the back-reference.
      prisma.invoice.updateMany({ where: { carriedToInvoiceId: invoice.id }, data: { carriedToInvoiceId: null } }),
    ]);

    revalidatePayments(invoice.studentId);
    return {
      status: "ok",
      invoiceId: invoice.id,
      studentId: invoice.studentId,
      oldAmountCents: invoice.amountCents,
      newAmountCents: 0,
      actor: await loadActor(principal.userId),
    };
  },
);

export type PurgeResult =
  | { status: "ok"; invoicesPurged: number; paymentsPurged: number; before: string; actor: { name: string; email: string } }
  | { status: "tenant_missing" };

export const purgeTestData = secureAction(
  {
    name: "ACCOUNTING_PURGED",
    resource: "school",
    permission: "invoice:manage",
    input: z.object({
      before: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      reason: text(200),
    }),
    resourceId: (_i, data: PurgeResult | undefined) => (data?.status === "ok" ? null : null),
    auditMetadata: (i, data: PurgeResult | undefined) => ({
      before: i.before,
      reason: i.reason,
      ...(data?.status === "ok"
        ? { invoicesPurged: data.invoicesPurged, paymentsPurged: data.paymentsPurged, actor: data.actor }
        : { outcome: data?.status }),
    }),
    auditSeverity: () => "WARNING",
  },
  async ({ input, principal }): Promise<PurgeResult> => {
    if (!principal.schoolId) return { status: "tenant_missing" };
    const pivot = new Date(`${input.before}T00:00:00.000Z`);
    const now = new Date();

    const [invoices, payments] = await prisma.$transaction([
      prisma.invoice.updateMany({
        where: { schoolId: principal.schoolId, deletedAt: null, createdAt: { lt: pivot } },
        data: { deletedAt: now, deletedById: principal.userId, deleteReason: input.reason },
      }),
      prisma.payment.updateMany({
        where: { schoolId: principal.schoolId, deletedAt: null, createdAt: { lt: pivot } },
        data: { deletedAt: now, deletedById: principal.userId, deleteReason: input.reason },
      }),
    ]);

    revalidatePath("/compta");
    revalidatePath("/dashboard");
    return {
      status: "ok",
      invoicesPurged: invoices.count,
      paymentsPurged: payments.count,
      before: input.before,
      actor: await loadActor(principal.userId),
    };
  },
);

export const deletePayment = secureAction(
  {
    name: "PAYMENT_DELETED",
    resource: "payment",
    permission: "payment:manage",
    input: z.object({ paymentId: z.string().uuid(), reason: text(200) }),
    resourceId: (i) => i.paymentId,
    auditMetadata: (i, data: PaymentChangeResult | undefined) => ({
      reason: i.reason,
      ...(data?.status === "ok" ? { amountCents: data.amountCents, actor: data.actor } : { outcome: data?.status }),
    }),
    auditSeverity: () => "WARNING",
  },
  async ({ input, db, principal }): Promise<PaymentChangeResult> => {
    const payment = await db.payment.findFirst({ where: { id: input.paymentId, deletedAt: null } });
    if (!payment) return { status: "not_found" };

    const outcome = await cancelStudentPayment(payment.id, payment.studentId, principal.userId, input.reason);
    if (outcome.status !== "ok") return outcome;

    revalidatePayments(payment.studentId);
    return { ...outcome, paymentId: payment.id, actor: await loadActor(principal.userId) };
  },
);
