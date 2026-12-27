import { remaining } from "@/core/domain/finance/billing";

export const SORT_KEYS = ["student", "label", "due", "amount", "paid", "remaining", "status"] as const;
export type SortKey = (typeof SORT_KEYS)[number];
export type SortDir = "asc" | "desc";

export const isSortKey = (v: string | undefined): v is SortKey => SORT_KEYS.includes(v as SortKey);

interface SortableRow {
  inv: { amountCents: number; paidCents: number; dueDate: Date; label: string; student: { firstName: string; lastName: string } };
  status: string;
}

const STATUS_ORDER: Record<string, number> = { OVERDUE: 0, PENDING: 1, PARTIAL: 2, PAID: 3 };

const compare = (a: SortableRow, b: SortableRow, key: SortKey): number => {
  switch (key) {
    case "student":
      return `${a.inv.student.lastName} ${a.inv.student.firstName}`.localeCompare(`${b.inv.student.lastName} ${b.inv.student.firstName}`, "fr");
    case "label":
      return a.inv.label.localeCompare(b.inv.label, "fr", { numeric: true });
    case "due":
      return a.inv.dueDate.getTime() - b.inv.dueDate.getTime();
    case "amount":
      return a.inv.amountCents - b.inv.amountCents;
    case "paid":
      return a.inv.paidCents - b.inv.paidCents;
    case "remaining":
      return remaining(a.inv) - remaining(b.inv);
    case "status":
      return (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
  }
};

/** Stable sort of invoice rows by a column; without a key the incoming order is kept. */
export function sortInvoiceRows<R extends SortableRow>(rows: R[], key: SortKey | undefined, dir: SortDir): R[] {
  if (!key) return rows;
  const sign = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => sign * compare(a, b, key));
}
