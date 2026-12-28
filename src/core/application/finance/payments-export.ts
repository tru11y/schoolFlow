import { localParts } from "@/core/domain/attendance/policy";
import { periodLabel, periodOf } from "@/core/domain/finance/billing";
import { CURRENCIES, type CurrencyCode } from "@/core/domain/finance/money";

const METHOD = { CASH: "Espèces", MOBILE_MONEY: "Mobile Money", TRANSFER: "Virement", CHEQUE: "Chèque" } as const;

export interface ExportedPayment {
  id: string;
  paidAt: Date;
  /** When the payment was entered in the system (can differ from `paidAt`). */
  createdAt: Date;
  /** "YYYY-MM"; legacy rows have none and fall back to the school-local month of `paidAt`. */
  period: string | null;
  kind: string;
  amountCents: number;
  method: keyof typeof METHOD;
  description: string;
  reference: string | null;
  customAmount: boolean;
  student: { firstName: string; lastName: string; profile: { level: string } | null };
  recordedBy: { firstName: string; lastName: string };
}

const monthOf = (p: Pick<ExportedPayment, "period" | "paidAt">): string => p.period ?? periodOf(localParts(p.paidAt).date);

/** Amount as a real number in major units; toCsv writes numbers with a decimal comma. */
export const amountCell = (cents: number, currency: CurrencyCode): number => cents / 10 ** CURRENCIES[currency].exponent;

export interface PaymentsSheet {
  title: string;
  headers: string[];
  rows: (string | number)[][];
  /** Closing line: the sum of the amount column. */
  totalRow: (string | number)[];
  /** Excel number formats by column index (amounts). */
  numberFormats: Record<number, string>;
}

/** [first day − 1 day, first day of next month + 1 day) as UTC instants: covers any local-time month boundary. */
export const monthWindow = (period: string): { gte: Date; lt: Date } => {
  const start = new Date(`${period}-01T00:00:00.000Z`);
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return { gte: new Date(start.getTime() - 86_400_000), lt: new Date(next.getTime() + 86_400_000) };
};

const HEADERS = ["N°", "Date", "Date d'enregistrement", "Élève", "Niveau", "Mois", "Type", "Description", "Mode", "Montant", "Référence", "Montant perso", "Enregistré par"] as const;
const AMOUNT_COLUMN = HEADERS.indexOf("Montant");
const STUDENT_COLUMN = HEADERS.indexOf("Élève");
const VALID_PERIOD = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Payments sheet (title, rows, total), optionally narrowed to one month ("YYYY-MM") and/or one class level. */
export function buildPaymentsSheet(
  payments: ExportedPayment[],
  currency: CurrencyCode,
  rawFilters: { period?: string; level?: string } = {},
): PaymentsSheet {
  // A malformed month is ignored rather than turned into a garbage title.
  const filters = { ...rawFilters, period: rawFilters.period && VALID_PERIOD.test(rawFilters.period) ? rawFilters.period : undefined };
  const kept = payments.filter(
    (p) => (!filters.period || monthOf(p) === filters.period) && (!filters.level || p.student.profile?.level === filters.level),
  );
  const { exponent } = CURRENCIES[currency];
  const totalCents = kept.reduce((sum, p) => sum + p.amountCents, 0);
  const totalRow: (string | number)[] = HEADERS.map(() => "");
  totalRow[STUDENT_COLUMN] = `TOTAL (${kept.length} ligne${kept.length > 1 ? "s" : ""})`;
  totalRow[AMOUNT_COLUMN] = amountCell(totalCents, currency);
  return {
    title: `Paiements — ${filters.period ? periodLabel(filters.period) : "tous les mois"}${filters.level ? ` · ${filters.level}` : ""}`,
    totalRow,
    numberFormats: { [AMOUNT_COLUMN]: exponent === 0 ? "#,##0" : `#,##0.${"0".repeat(exponent)}` },
    headers: HEADERS.map((h) => (h === "Montant" ? `Montant (${currency})` : h)),
    rows: kept.map((p, i) => [
      i + 1,
      localParts(p.paidAt).date,
      localParts(p.createdAt).date,
      `${p.student.lastName} ${p.student.firstName}`,
      p.student.profile?.level ?? "",
      monthOf(p),
      p.kind === "OTHER" ? "Autre frais" : "Scolarité",
      p.description,
      METHOD[p.method],
      amountCell(p.amountCents, currency),
      p.reference ?? p.id,
      p.customAmount ? "Oui" : "Non",
      `${p.recordedBy.firstName} ${p.recordedBy.lastName}`,
    ]),
  };
}
