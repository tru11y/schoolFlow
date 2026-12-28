import { localParts } from "@/core/domain/attendance/policy";
import { periodLabel, periodOf } from "@/core/domain/finance/billing";
import { CURRENCIES, type CurrencyCode } from "@/core/domain/finance/money";

const METHOD = { CASH: "Espèces", MOBILE_MONEY: "Mobile Money", TRANSFER: "Virement", CHEQUE: "Chèque" } as const;

export interface ExportedPayment {
  id: string;
  paidAt: Date;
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

const AMOUNT_COLUMN = 7;

/** Payments sheet (title, rows, total), optionally narrowed to one month ("YYYY-MM") and/or one class level. */
export function buildPaymentsSheet(
  payments: ExportedPayment[],
  currency: CurrencyCode,
  filters: { period?: string; level?: string } = {},
): PaymentsSheet {
  const kept = payments.filter(
    (p) => (!filters.period || monthOf(p) === filters.period) && (!filters.level || p.student.profile?.level === filters.level),
  );
  const { exponent } = CURRENCIES[currency];
  const totalCents = kept.reduce((sum, p) => sum + p.amountCents, 0);
  const totalRow: (string | number)[] = Array.from({ length: 11 }, () => "");
  totalRow[1] = "TOTAL";
  totalRow[AMOUNT_COLUMN] = amountCell(totalCents, currency);
  return {
    title: `Paiements — ${filters.period ? periodLabel(filters.period) : "tous les mois"}${filters.level ? ` · ${filters.level}` : ""}`,
    totalRow,
    numberFormats: { [AMOUNT_COLUMN]: exponent === 0 ? "#,##0" : `#,##0.${"0".repeat(exponent)}` },
    headers: ["Date", "Élève", "Niveau", "Mois", "Type", "Description", "Mode", `Montant (${currency})`, "Référence", "Montant perso", "Enregistré par"],
    rows: kept.map((p) => [
      localParts(p.paidAt).date,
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
