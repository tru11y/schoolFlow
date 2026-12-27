import { Fragment } from "react";
import Link from "next/link";
import { localParts } from "@/core/domain/attendance/policy";
import { BILLABLE_ENROLLMENT_STATUSES, effectiveStatus, periodLabel, periodOf, remaining, type InvoiceStatusValue } from "@/core/domain/finance/billing";
import { CURRENCIES, formatMoney } from "@/core/domain/finance/money";
import { recoveryRate, splitOutstanding } from "@/core/domain/finance/stats";
import { registrationDate, unpaidForMonth } from "@/core/domain/finance/unpaid";
import { can } from "@/core/domain/rbac/role";
import { financeStudentScope, studentScopeWhere } from "@/core/application/finance/student-scope";
import { getSchoolCurrency } from "@/infrastructure/db/school";
import { tenantPrisma } from "@/infrastructure/db/tenant-prisma";
import { requirePagePermission } from "@/presentation/auth/guards";
import { Badge, Card, PageTitle, StatCard } from "@/presentation/components/ui";
import { ExportButton } from "@/presentation/components/export-button";
import { AutoSubmitForm } from "./auto-submit-form";
import { PayDialog } from "./compta-controls";
import { DangerZone } from "./danger-zone";
import { GenerateInvoices } from "./generate-invoices";
import { InvoiceRowActions } from "./invoice-row-actions";
import { PaymentRowActions } from "./payment-row-actions";
import { isSortKey, sortInvoiceRows, type SortDir, type SortKey } from "./invoice-sort";
import { groupPayments, isPeriodParam, paymentPeriods } from "./payment-groups";
import { loadPayerSummaries } from "./summaries";

const FILTERS = [
  { key: "", label: "Tous" },
  { key: "paid", label: "Payé" },
  { key: "unpaid", label: "Non payé" },
] as const;

const PAID_VIEW = { label: "Payé", tone: "success" } as const;
const UNPAID_VIEW = { label: "Non payé", tone: "danger" } as const;
const statusView = (status: InvoiceStatusValue) => (status === "PAID" ? PAID_VIEW : UNPAID_VIEW);

const METHOD_LABELS = { CASH: "Espèces", MOBILE_MONEY: "Mobile Money", TRANSFER: "Virement", CHEQUE: "Chèque" } as const;

const matches = (filter: string | undefined, status: InvoiceStatusValue) =>
  filter === "paid" ? status === "PAID" : filter === "unpaid" ? status !== "PAID" : true;

export default async function ComptaPage({ searchParams }: { searchParams: Promise<{ status?: string; period?: string; level?: string; sort?: string; dir?: string }> }) {
  const principal = await requirePagePermission("finance:read");
  const { status: filter, period: rawPeriod, level: rawLevel, sort: rawSort, dir: rawDir } = await searchParams;
  const sortKey: SortKey | undefined = isSortKey(rawSort) ? rawSort : undefined;
  const sortDir: SortDir = rawDir === "desc" ? "desc" : "asc";
  const canWrite = can(principal.role, "finance:write");
  const canManagePayments = can(principal.role, "payment:manage");
  const canManageInvoices = can(principal.role, "invoice:manage");
  const currency = await getSchoolCurrency(principal.schoolId);
  const symbol = CURRENCIES[currency].symbol;
  const db = tenantPrisma(principal);

  const local = localParts(new Date());
  const today = new Date(local.date);
  const currentPeriod = periodOf(local.date);
  const monthStart = new Date(`${currentPeriod}-01T00:00:00.000Z`);

  const scope = await financeStudentScope(db, principal);
  const scopeWhere = studentScopeWhere(scope);

  // Month ("YYYY-MM") and class-level filters, applied to invoices and payments alike.
  const periodParam = isPeriodParam(rawPeriod) ? rawPeriod : undefined;
  const levelParam = rawLevel || undefined;
  const invoiceWhere = {
    deletedAt: null,
    carriedToInvoiceId: null,
    ...scopeWhere,
    ...(periodParam ? { period: periodParam } : {}),
    ...(levelParam ? { student: { profile: { level: levelParam } } } : {}),
  };

  const [invoices, invoiceStats, payments, collected, summaries, levelRows, invoicePeriodRows] = await Promise.all([
    db.invoice.findMany({
      where: invoiceWhere,
      orderBy: [{ dueDate: "desc" }, { createdAt: "desc" }],
      take: 500,
      include: { student: { select: { firstName: true, lastName: true, profile: { select: { monthlyFeeCents: true, createdAt: true } } } } },
    }),
    // Untruncated lightweight rows feeding every stat card, so totals are exact beyond
    // the 500-invoice display cap.
    db.invoice.findMany({
      where: invoiceWhere,
      select: { amountCents: true, paidCents: true, dueDate: true, studentId: true },
    }),
    db.payment.findMany({
      where: { deletedAt: null, ...scopeWhere },
      orderBy: { paidAt: "desc" },
      take: 500,
      include: { student: { select: { firstName: true, lastName: true, profile: { select: { level: true } } } } },
    }),
    // Collected "this month" follows the month a payment is booked on (it can be moved); month-less
    // payments (one-off fees) count on the day they were received.
    db.payment.aggregate({
      _sum: { amountCents: true },
      where: { deletedAt: null, ...scopeWhere, OR: [{ period: currentPeriod }, { period: null, paidAt: { gte: monthStart } }] },
    }),
    canWrite ? loadPayerSummaries(db, currency) : Promise.resolve([]),
    db.studentProfile.findMany({
      where: { status: "ACTIVE", ...(scope.all ? {} : { userId: { in: scope.studentIds } }) },
      select: { level: true },
      distinct: ["level"],
    }),
    db.invoice.findMany({
      where: { deletedAt: null, period: { not: null }, ...scopeWhere },
      select: { period: true },
      distinct: ["period"],
    }),
  ]);

  const rows = invoices.map((inv) => ({
    inv,
    status: effectiveStatus(inv, today),
    customFee: inv.student.profile?.monthlyFeeCents != null,
  }));
  const visible = sortInvoiceRows(rows.filter((r) => matches(filter, r.status)), sortKey, sortDir);

  // Stats come from the untruncated set, not the 500-row display list.
  const split = splitOutstanding(invoiceStats, today);
  const recovery = recoveryRate(invoiceStats);

  // Payment filters: month ("YYYY-MM") and class level, both clamped to the available choices.
  const levels = levelRows.map((l) => l.level).sort((a, b) => a.localeCompare(b));
  const periods = [...new Set([...paymentPeriods(payments), ...invoicePeriodRows.flatMap((r) => (r.period ? [r.period] : []))])].sort((a, b) => b.localeCompare(a));
  const period = periodParam && periods.includes(periodParam) ? periodParam : undefined;
  const level = levelParam && levels.includes(levelParam) ? levelParam : undefined;

  // Students who have not settled the selected month (default: current), by registration month.
  const unpaidPeriod = period ?? periodOf(local.date);
  const [unpaidProfiles, unpaidInvoices] = await Promise.all([
    db.studentProfile.findMany({
      where: {
        status: { in: [...BILLABLE_ENROLLMENT_STATUSES] },
        user: { deletedAt: null },
        ...(level ? { level } : {}),
        ...(scope.all ? {} : { userId: { in: scope.studentIds } }),
      },
      select: { level: true, createdAt: true, user: { select: { id: true, firstName: true, lastName: true } } },
    }),
    db.invoice.findMany({
      where: { deletedAt: null, period: unpaidPeriod, ...scopeWhere },
      select: { studentId: true, amountCents: true, paidCents: true, carriedToInvoiceId: true },
    }),
  ]);
  // A balance folded into a later invoice is owed there, not again for this month.
  const unpaid = unpaidForMonth(
    unpaidProfiles.map((p) => ({ id: p.user.id, firstName: p.user.firstName, lastName: p.user.lastName, level: p.level, registeredAt: p.createdAt })),
    unpaidInvoices.map((i) => (i.carriedToInvoiceId ? { ...i, amountCents: 0, paidCents: 0 } : i)),
    unpaidPeriod,
  );

  // Exact paid-vs-total count for the selected month/level (untruncated invoice set).
  const studentsWithBalance = new Set(invoiceStats.filter((i) => remaining(i) > 0).map((i) => i.studentId)).size;
  const totalStudents = new Set(invoiceStats.map((i) => i.studentId)).size;
  const paidStudents = totalStudents - studentsWithBalance;
  const filterLabel = [period ? periodLabel(period) : "tous les mois", level ?? "tous les niveaux"].join(" · ");

  // Builds a /compta href that keeps the current filters unless overridden.
  const comptaHref = (overrides: { status?: string; period?: string; level?: string; sort?: string; dir?: string }) => {
    const merged: Record<string, string | undefined> = { status: filter, period, level, sort: sortKey, dir: sortKey ? sortDir : undefined, ...overrides };
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(merged)) if (value) params.set(key, value);
    const qs = params.toString();
    return qs ? `/compta?${qs}` : "/compta";
  };

  const SortHeader = ({ label, sortKey: key, align }: { label: string; sortKey: SortKey; align: "left" | "right" }) => {
    const active = sortKey === key;
    const nextDir = active && sortDir === "asc" ? "desc" : "asc";
    return (
      <th scope="col" aria-sort={active ? (sortDir === "asc" ? "ascending" : "descending") : "none"} className={`px-4 py-3 font-medium ${align === "right" ? "text-right" : ""}`}>
        <Link href={comptaHref({ sort: key, dir: nextDir })} className="inline-flex items-center gap-1 rounded-lg outline-none hover:text-ink focus-visible:ring-2 focus-visible:ring-accent">
          {label}
          <span aria-hidden>{active ? (sortDir === "asc" ? "▲" : "▼") : "↕"}</span>
        </Link>
      </th>
    );
  };

  // Payments classified by payment month (newest first), then by level inside each month.
  const paymentGroups = groupPayments(payments, { period, level });
  const paymentsEmpty = payments.length === 0 ? "Aucun paiement enregistré." : "Aucun paiement ne correspond à ces filtres.";
  const paymentCols = canManagePayments ? 8 : 7;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <PageTitle title="Comptabilité" subtitle={`Mensualités, arriérés et reçus certifiés · ${periodLabel(periodOf(local.date))}`} />
        <div className="flex flex-wrap items-start gap-3">
          {scope.all ? <ExportButton resource="invoices" label="Exporter les factures" /> : null}
          {scope.all ? <ExportButton resource="payments" params={{ period, level }} label="Exporter les paiements" /> : null}
          {canWrite ? <GenerateInvoices month={periodLabel(periodOf(local.date))} currency={currency} /> : null}
          {canWrite ? (
            <PayDialog students={summaries} currency={symbol} defaultDescription={`Mensualité ${periodLabel(periodOf(local.date))}`} />
          ) : null}
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard index={0} icon="wallet" tone="mint" label="Encaissé ce mois" value={formatMoney(collected._sum.amountCents ?? 0, currency)} />
        <StatCard
          index={1}
          icon="receipt"
          tone="peach"
          label="Reste à payer"
          value={formatMoney(split.totalCents, currency)}
          hint={`dont ${formatMoney(split.overdueCents, currency)} d'arriérés`}
        />
        <StatCard
          index={2}
          icon="trending"
          tone="sky"
          label="Taux de recouvrement"
          value={recovery.rate === null ? "—" : `${recovery.rate} %`}
          hint={`${formatMoney(recovery.collectedCents, currency)} encaissé / ${formatMoney(recovery.billedCents, currency)} facturé`}
        />
        <StatCard
          index={3}
          icon="graduation"
          tone="lilac"
          label="Élèves à jour"
          value={`${paidStudents} / ${totalStudents}`}
          hint={filterLabel}
        />
      </div>

            <AutoSubmitForm action="/compta" label="Filtrer par mois et par niveau">
        {filter ? <input type="hidden" name="status" value={filter} /> : null}
        <label className="grid gap-1 text-sm">
          <span className="text-xs text-ink/60">Mois</span>
          <select
            name="period"
            defaultValue={period ?? ""}
            className="min-h-9 rounded-2xl bg-surface px-3 py-2 text-sm outline-none ring-1 ring-ink/15 focus-visible:ring-2 focus-visible:ring-accent"
          >
            <option value="">Tous les mois</option>
            {periods.map((p) => (
              <option key={p} value={p}>{periodLabel(p)}</option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="text-xs text-ink/60">Niveau</span>
          <select
            name="level"
            defaultValue={level ?? ""}
            className="min-h-9 rounded-2xl bg-surface px-3 py-2 text-sm outline-none ring-1 ring-ink/15 focus-visible:ring-2 focus-visible:ring-accent"
          >
            <option value="">Tous les niveaux</option>
            {levels.map((l) => (
              <option key={l} value={l}>{l}</option>
            ))}
          </select>
        </label>
      </AutoSubmitForm>
      <nav aria-label="Filtrer par statut" className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {FILTERS.map((f) => (
          <Link
            key={f.key}
            href={comptaHref({ status: f.key || undefined })}
            aria-current={(filter ?? "") === f.key ? "page" : undefined}
            className={`min-h-9 whitespace-nowrap rounded-2xl px-4 py-2 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-accent active:scale-95 ${
              (filter ?? "") === f.key ? "bg-accent font-medium text-canvas" : "bg-surface hover:bg-raised"
            }`}
          >
            {f.label}
          </Link>
        ))}
      </nav>

      {/* Mobile: invoice cards */}
      <div className="grid gap-3 sm:hidden">
        {visible.map(({ inv, status, customFee }) => (
          <div key={inv.id} className="rounded-3xl bg-surface p-4 shadow-soft ring-1 ring-ink/5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">
                  {inv.student.firstName} {inv.student.lastName}
                  {customFee ? <> <Badge tone="info">Tarif perso</Badge></> : null}
                </p>
                <p className="truncate text-xs text-ink/70">{inv.label} · {inv.dueDate.toLocaleDateString("fr-FR")}</p>
                <p className="text-xs text-ink/60">Inscrit le {inv.student.profile ? registrationDate(inv.student.profile.createdAt) : "—"}</p>
              </div>
              <Badge tone={statusView(status).tone}>{statusView(status).label}</Badge>
            </div>
            <dl className="mt-3 grid grid-cols-3 gap-2 text-sm tabular-nums">
              <div><dt className="text-xs text-ink/60">Dû</dt><dd>{formatMoney(inv.amountCents, currency)}</dd></div>
              <div><dt className="text-xs text-ink/60">Payé</dt><dd>{formatMoney(inv.paidCents, currency)}</dd></div>
              <div><dt className="text-xs text-ink/60">Reste</dt><dd className="font-medium">{formatMoney(remaining(inv), currency)}</dd></div>
            </dl>
            <div className="mt-3 flex items-center justify-end gap-1">
              {canWrite && status !== "PAID" ? (
                <Link href={`/compta/pay?student=${inv.studentId}`} className="rounded-2xl bg-mint/15 px-4 py-2 text-mint outline-none focus-visible:ring-2 focus-visible:ring-accent">Encaisser</Link>
              ) : null}
              {canManageInvoices ? (
                <InvoiceRowActions currency={symbol} exponent={CURRENCIES[currency].exponent} invoice={{ id: inv.id, amount: inv.amountCents / 10 ** CURRENCIES[currency].exponent, paidCents: inv.paidCents, label: inv.label }} />
              ) : null}
            </div>
          </div>
        ))}
        {visible.length === 0 ? <p className="rounded-3xl bg-surface p-8 text-center text-sm text-ink/70 shadow-soft">Aucune facture.</p> : null}
      </div>

      <Card className="hidden overflow-x-auto p-2 sm:block sm:p-4">
        <table className="w-full min-w-[820px] text-left text-sm">
          <caption className="sr-only">Liste des factures</caption>
          <thead className="text-ink/70">
            <tr>
              <SortHeader label="Élève" sortKey="student" align="left" />
              <th scope="col" className="px-4 py-3 font-medium">Inscrit le</th>
              <SortHeader label="Libellé" sortKey="label" align="left" />
              <SortHeader label="Échéance" sortKey="due" align="left" />
              <SortHeader label="Montant dû" sortKey="amount" align="right" />
              <SortHeader label="Payé" sortKey="paid" align="right" />
              <SortHeader label="Reste" sortKey="remaining" align="right" />
              <SortHeader label="Statut" sortKey="status" align="left" />
              <th scope="col" className="px-4 py-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(({ inv, status, customFee }) => (
              <tr key={inv.id} className="border-t border-ink/10">
                <td className="px-4 py-3">
                  {inv.student.firstName} {inv.student.lastName}
                  {customFee ? <> <Badge tone="info">Tarif perso</Badge></> : null}
                </td>
                <td className="px-4 py-3 tabular-nums">{inv.student.profile ? registrationDate(inv.student.profile.createdAt) : "—"}</td>
                <td className="px-4 py-3">{inv.label}</td>
                <td className="px-4 py-3 tabular-nums">{inv.dueDate.toLocaleDateString("fr-FR")}</td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatMoney(inv.amountCents, currency)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{formatMoney(inv.paidCents, currency)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{formatMoney(remaining(inv), currency)}</td>
                <td className="px-4 py-3">
                  <Badge tone={statusView(status).tone}>{statusView(status).label}</Badge>
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex items-center justify-end gap-1">
                    {canWrite && status !== "PAID" ? (
                      <Link
                        href={`/compta/pay?student=${inv.studentId}`}
                        className="rounded-2xl bg-mint/15 px-4 py-2 text-mint outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        Encaisser
                      </Link>
                    ) : null}
                    {canManageInvoices ? (
                      <InvoiceRowActions
                        currency={symbol}
                        exponent={CURRENCIES[currency].exponent}
                        invoice={{
                          id: inv.id,
                          amount: inv.amountCents / 10 ** CURRENCIES[currency].exponent,
                          paidCents: inv.paidCents,
                          label: inv.label,
                        }}
                      />
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
            {visible.length === 0 ? (
              <tr><td colSpan={9} className="px-4 py-8 text-center text-ink/70">Aucune facture.</td></tr>
            ) : null}
          </tbody>
        </table>
      </Card>

      <h2 className="mb-1 mt-8 text-lg font-semibold">Non payés — {periodLabel(unpaidPeriod)}</h2>
      <p className="mb-3 text-sm text-ink/70">
        {unpaid.length} élève{unpaid.length > 1 ? "s" : ""} inscrit{unpaid.length > 1 ? "s" : ""} au plus tard ce mois-là et pas à jour
        {level ? ` · ${level}` : ""}. Choisis un autre mois dans le filtre ci-dessus.
      </p>
      <Card className="mb-2 overflow-x-auto p-2 sm:p-4">
        <table className="w-full min-w-[480px] text-left text-sm">
          <caption className="sr-only">Élèves non à jour pour {periodLabel(unpaidPeriod)}</caption>
          <thead className="text-ink/70">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Élève</th>
              <th scope="col" className="px-4 py-3 font-medium">Classe</th>
              <th scope="col" className="px-4 py-3 font-medium">Inscrit le</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Reste</th>
            </tr>
          </thead>
          <tbody>
            {unpaid.map(({ student, remainingCents }) => (
              <tr key={student.id} className="border-t border-ink/10">
                <td className="px-4 py-3">{student.firstName} {student.lastName}</td>
                <td className="px-4 py-3">{student.level}</td>
                <td className="px-4 py-3 tabular-nums">{registrationDate(student.registeredAt)}</td>
                <td className="px-4 py-3 text-right tabular-nums">{remainingCents === null ? "Non facturé" : formatMoney(remainingCents, currency)}</td>
              </tr>
            ))}
            {unpaid.length === 0 ? (
              <tr><td colSpan={4} className="px-4 py-8 text-center text-ink/70">Tous les élèves sont à jour.</td></tr>
            ) : null}
          </tbody>
        </table>
      </Card>

      <div className="mb-3 mt-8 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{period ? `Paiements de ${periodLabel(period)}` : "Paiements par mois"}{level ? ` · ${level}` : ""}</h2>
        <ExportButton resource="payments" params={{ period, level }} label="Exporter les paiements" />
      </div>

      {/* Mobile: payment cards grouped by period */}
      <div className="grid gap-4 sm:hidden">
        {paymentGroups.map((g) => (
          <div key={g.period}>
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 className="text-sm font-semibold">{periodLabel(g.period)}</h3>
              <span className="text-sm font-semibold tabular-nums">{formatMoney(g.total, currency)}</span>
            </div>
            <div className="grid gap-3">
              {g.rows.map((p) => (
                <div key={p.id} className="rounded-3xl bg-surface p-4 shadow-soft ring-1 ring-ink/5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-medium">
                        {p.student.firstName} {p.student.lastName}
                        {p.customAmount ? <> <Badge tone="info">Montant perso</Badge></> : null}
                      </p>
                      <p className="truncate text-xs text-ink/70">{p.student.profile?.level ?? "—"} · {p.description}</p>
                    </div>
                    <span className="shrink-0 font-medium tabular-nums">{formatMoney(p.amountCents, currency)}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-xs text-ink/60">
                    <span>{p.paidAt.toLocaleDateString("fr-FR")} · {METHOD_LABELS[p.method]}</span>
                    <a href={`/compta/receipt/${p.id}`} className="rounded-xl bg-sky/15 px-3 py-1.5 text-sky outline-none focus-visible:ring-2 focus-visible:ring-accent">Reçu PDF</a>
                  </div>
                  {canManagePayments ? (
                    <div className="mt-2 flex justify-end">
                      <PaymentRowActions currency={symbol} exponent={CURRENCIES[currency].exponent} payment={{ id: p.id, amount: p.amountCents / 10 ** CURRENCIES[currency].exponent, method: p.method, description: p.description, paidAt: p.paidAt.toISOString().slice(0, 10), reference: p.reference, period: p.period }} />
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
        ))}
        {paymentGroups.length === 0 ? <p className="rounded-3xl bg-surface p-8 text-center text-sm text-ink/70 shadow-soft">{paymentsEmpty}</p> : null}
      </div>

      <Card className="hidden overflow-x-auto p-2 sm:block sm:p-4">
        <table className="w-full min-w-[820px] text-left text-sm">
          <caption className="sr-only">Paiements classés par mois et par niveau</caption>
          <thead className="text-ink/70">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">Date</th>
              <th scope="col" className="px-4 py-3 font-medium">Élève</th>
              <th scope="col" className="px-4 py-3 font-medium">Niveau</th>
              <th scope="col" className="px-4 py-3 font-medium">Description</th>
              <th scope="col" className="px-4 py-3 font-medium">Mode</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Montant</th>
              <th scope="col" className="px-4 py-3 text-right font-medium">Reçu</th>
              {canManagePayments ? <th scope="col" className="px-4 py-3 text-right font-medium">Actions</th> : null}
            </tr>
          </thead>
          <tbody>
            {paymentGroups.map((g) => (
              <Fragment key={g.period}>
                <tr className="border-t border-ink/10 bg-raised/40">
                  <th scope="colgroup" colSpan={5} className="px-4 py-2 text-left font-semibold">{periodLabel(g.period)}</th>
                  <td className="px-4 py-2 text-right font-semibold tabular-nums">{formatMoney(g.total, currency)}</td>
                  <td colSpan={canManagePayments ? 2 : 1} />
                </tr>
                {g.rows.map((p) => (
                  <tr key={p.id} className="border-t border-ink/10">
                    <td className="px-4 py-3 tabular-nums">{p.paidAt.toLocaleDateString("fr-FR")}</td>
                    <td className="px-4 py-3">
                      {p.student.firstName} {p.student.lastName}
                      {p.customAmount ? <> <Badge tone="info">Montant perso</Badge></> : null}
                    </td>
                    <td className="px-4 py-3">{p.student.profile?.level ?? "—"}</td>
                    <td className="px-4 py-3">{p.description}</td>
                    <td className="px-4 py-3">{METHOD_LABELS[p.method]}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatMoney(p.amountCents, currency)}</td>
                    <td className="px-4 py-3 text-right">
                      <a href={`/compta/receipt/${p.id}`} className="rounded-2xl bg-sky/15 px-3 py-1.5 text-sky outline-none focus-visible:ring-2 focus-visible:ring-accent">
                        Reçu PDF certifié SHA-256
                      </a>
                    </td>
                    {canManagePayments ? (
                      <td className="px-4 py-3">
                        <PaymentRowActions
                          currency={symbol}
                          exponent={CURRENCIES[currency].exponent}
                          payment={{
                            id: p.id,
                            amount: p.amountCents / 10 ** CURRENCIES[currency].exponent,
                            method: p.method,
                            description: p.description,
                            paidAt: p.paidAt.toISOString().slice(0, 10),
                            reference: p.reference,
                            period: p.period,
                          }}
                        />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </Fragment>
            ))}
            {paymentGroups.length === 0 ? (
              <tr><td colSpan={paymentCols} className="px-4 py-8 text-center text-ink/70">{paymentsEmpty}</td></tr>
            ) : null}
          </tbody>
        </table>
      </Card>

      {canManageInvoices ? <DangerZone /> : null}
    </>
  );
}
