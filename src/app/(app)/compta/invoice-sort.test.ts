import { describe, expect, it } from "vitest";
import { sortInvoiceRows } from "./invoice-sort";

const row = (lastName: string, amountCents: number, paidCents: number, day: number, status = "PENDING") => ({
  inv: { amountCents, paidCents, dueDate: new Date(Date.UTC(2026, 0, day)), label: "M", student: { firstName: "A", lastName } },
  status,
});

describe("sortInvoiceRows", () => {
  const rows = [row("Bah", 100, 0, 3), row("Aka", 300, 300, 1, "PAID"), row("Coulibaly", 200, 50, 2, "PARTIAL")];
  it("keeps order without key", () => expect(sortInvoiceRows(rows, undefined, "asc")).toBe(rows));
  it("sorts by student asc", () => expect(sortInvoiceRows(rows, "student", "asc").map((r) => r.inv.student.lastName)).toEqual(["Aka", "Bah", "Coulibaly"]));
  it("sorts by remaining desc", () => expect(sortInvoiceRows(rows, "remaining", "desc").map((r) => r.inv.student.lastName)).toEqual(["Bah", "Coulibaly", "Aka"]));
  it("sorts by due asc", () => expect(sortInvoiceRows(rows, "due", "asc").map((r) => r.inv.dueDate.getUTCDate())).toEqual([1, 2, 3]));
  it("sorts by status", () => expect(sortInvoiceRows(rows, "status", "asc").map((r) => r.status)).toEqual(["PENDING", "PARTIAL", "PAID"]));
});
