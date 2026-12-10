/** Pure rules behind the printable monthly fee collection sheet (no I/O, no PDF library). */

export type CollectionStatus = "PAID" | "PARTIAL" | "UNPAID" | "NO_FEE";

export interface CollectionRow {
  studentName: string;
  /** Class of the student; used to group the rows when all classes are printed. */
  level: string;
  /** Minor units of the school currency, arrears included. */
  dueCents: number;
  paidCents: number;
  /** Last payment on this month's invoice, already formatted; null leaves a box to sign. */
  lastPaymentDate: string | null;
}

export interface CollectionPdfData {
  school: { name: string; tagline: string | null; address: string | null; phone: string | null; logoDataUrl: string | null };
  reference: string;
  /** "YYYY-MM-DD", school time zone. */
  issuedOn: string;
  /** "YYYY-MM". */
  period: string;
  /** null = all classes. */
  level: string | null;
  cashier: string;
  currencyCode: string;
  /** Decimals of the currency (0 for FCFA, 2 for EUR). */
  exponent: number;
  rows: CollectionRow[];
}

export const balanceOf = (row: Pick<CollectionRow, "dueCents" | "paidCents">): number => Math.max(0, row.dueCents - row.paidCents);

export function statusOf(row: Pick<CollectionRow, "dueCents" | "paidCents">): CollectionStatus {
  // A free student owes nothing: neither "paid" nor "unpaid" would be true.
  if (row.dueCents <= 0) return "NO_FEE";
  if (balanceOf(row) === 0) return "PAID";
  return row.paidCents > 0 ? "PARTIAL" : "UNPAID";
}

export function totalsOf(rows: CollectionRow[]) {
  let dueCents = 0;
  let paidCents = 0;
  let balanceCents = 0;
  for (const r of rows) {
    dueCents += r.dueCents;
    paidCents += r.paidCents;
    balanceCents += balanceOf(r);
  }
  // Share of what is expected that is no longer outstanding, so an overpayment cannot push it past 100 %.
  const ratePercent = dueCents > 0 ? ((dueCents - balanceCents) / dueCents) * 100 : 0;
  return { dueCents, paidCents, balanceCents, ratePercent };
}

/** 2500000 → "25,000" (exponent 0 gives no decimals). */
export function formatAmount(minor: number, exponent: number): string {
  const [int = "0", frac] = (Math.abs(minor) / 10 ** exponent).toFixed(exponent).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${minor < 0 ? "-" : ""}${grouped}${frac ? `.${frac}` : ""}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const monthName = (period: string): string => MONTHS[Number(period.slice(5, 7)) - 1] ?? period;

export const billingMonthLabel = (period: string): string => `${monthName(period)} ${period.slice(0, 4)}`;

/** "2026-12-05" → "05 December 2026". */
export const dayLabel = (isoDate: string): string => `${isoDate.slice(8, 10)} ${billingMonthLabel(isoDate)}`;

/** `sequence` starts at 1 for each billing month. */
export const collectionReference = (period: string, sequence: number): string => `COL-${period}-${String(sequence).padStart(3, "0")}`;

/** ASCII letters, digits, "-" and "_" only, so the name is valid on every file system. */
const fileSafe = (s: string): string =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60);

export function collectionFileName(period: string, level: string | null): string {
  const scope = level === null ? "All_Classes" : fileSafe(level) || "Class";
  return `Collection_Sheet_${fileSafe(monthName(period))}_${period.slice(0, 4)}_${scope}.pdf`;
}
