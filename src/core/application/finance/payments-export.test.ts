import { describe, expect, it } from "vitest";
import { toCsv } from "@/core/domain/export/csv";
import { amountCell, buildPaymentsSheet, monthWindow, type ExportedPayment } from "./payments-export";

const payment = (over: Partial<ExportedPayment> = {}): ExportedPayment => ({
  id: "p1",
  paidAt: new Date("2026-03-10T10:00:00Z"),
  createdAt: new Date("2026-03-12T08:00:00Z"),
  period: "2026-03",
  kind: "TUITION",
  amountCents: 15000,
  method: "CASH",
  description: "Mensualité mars",
  reference: null,
  customAmount: false,
  student: { firstName: "Awa", lastName: "Diallo", profile: { level: "6e" } },
  recordedBy: { firstName: "Marc", lastName: "Kone" },
  ...over,
});

describe("buildPaymentsSheet", () => {
  it("lists every column, with the amount as a number and the recorder's name", () => {
    const { headers, rows } = buildPaymentsSheet([payment()], "FCFA");
    expect(headers).toHaveLength(13);
    expect(headers[9]).toBe("Montant (FCFA)");
    expect(rows[0]).toEqual([1, "2026-03-10", "2026-03-12", "Diallo Awa", "6e", "2026-03", "Scolarité", "Mensualité mars", "Espèces", 15000, "p1", "Non", "Marc Kone"]);
    expect(rows[0]).toHaveLength(headers.length);
  });

  it("numbers the kept lines from 1 and shows the recording date", () => {
    const rows = [payment(), payment({ id: "p2", createdAt: new Date("2026-03-20T09:00:00Z") })];
    const { rows: out, headers } = buildPaymentsSheet(rows, "FCFA");
    expect(headers.slice(0, 3)).toEqual(["N°", "Date", "Date d'enregistrement"]);
    expect(out.map((r) => r[0])).toEqual([1, 2]);
    expect(out[1]![2]).toBe("2026-03-20");
  });

  it("flags custom-amount payments and one-off fees", () => {
    const { rows } = buildPaymentsSheet([payment({ customAmount: true }), payment({ kind: "OTHER", period: null })], "FCFA");
    expect(rows.map((r) => r[11])).toEqual(["Oui", "Non"]);
    expect(rows[1]![6]).toBe("Autre frais");
  });

  it("filters by month, falling back to the paid date for legacy rows without one", () => {
    const legacy = payment({ id: "p2", period: null, paidAt: new Date("2026-04-05T10:00:00Z") });
    const { rows } = buildPaymentsSheet([payment(), legacy], "FCFA", { period: "2026-04" });
    expect(rows.map((r) => r[10])).toEqual(["p2"]);
  });

  it("filters by level", () => {
    const other = payment({ id: "p3", student: { firstName: "Ali", lastName: "Sy", profile: { level: "5e" } } });
    expect(buildPaymentsSheet([payment(), other], "FCFA", { level: "5e" }).rows).toHaveLength(1);
  });

  it("keeps the reference when set and shows no level for a student without profile", () => {
    const { rows } = buildPaymentsSheet([payment({ reference: "REC-9", student: { firstName: "A", lastName: "B", profile: null } })], "FCFA");
    expect(rows[0]![10]).toBe("REC-9");
    expect(rows[0]![4]).toBe("");
  });
});

describe("title and total", () => {
  it("titles the sheet with the month and level, or all months", () => {
    expect(buildPaymentsSheet([], "FCFA", { period: "2026-12" }).title).toBe("Paiements — Décembre 2026");
    expect(buildPaymentsSheet([], "FCFA", { period: "2026-12", level: "6e" }).title).toBe("Paiements — Décembre 2026 · 6e");
    expect(buildPaymentsSheet([], "FCFA").title).toBe("Paiements — tous les mois");
  });

  it("totals the kept rows only, in the amount column", () => {
    const rows = [payment({ amountCents: 15000 }), payment({ id: "p2", amountCents: 5000 }), payment({ id: "p3", period: "2026-04", amountCents: 999 })];
    const sheet = buildPaymentsSheet(rows, "FCFA", { period: "2026-03" });
    expect(sheet.totalRow).toHaveLength(sheet.headers.length);
    expect(sheet.totalRow[3]).toBe("TOTAL (2 lignes)");
    expect(sheet.totalRow[9]).toBe(20000);
  });

  it("totals to zero for an empty month and formats amounts by currency", () => {
    expect(buildPaymentsSheet([], "FCFA").totalRow[9]).toBe(0);
    expect(buildPaymentsSheet([], "FCFA").numberFormats[9]).toBe("#,##0");
    expect(buildPaymentsSheet([], "EUR").numberFormats[9]).toBe("#,##0.00");
  });

  it("ignores a malformed month instead of building a garbage title", () => {
    expect(buildPaymentsSheet([payment()], "FCFA", { period: "2026-13" }).title).toBe("Paiements — tous les mois");
    expect(buildPaymentsSheet([payment()], "FCFA", { period: "abc" }).rows).toHaveLength(1);
  });

  it("keeps the CSV rows free of the total line", () => {
    const sheet = buildPaymentsSheet([payment()], "FCFA");
    expect(toCsv(sheet.headers, sheet.rows)).not.toContain("TOTAL");
  });
});

describe("monthWindow", () => {
  it("spans the month plus a day of slack on each side", () => {
    const { gte, lt } = monthWindow("2026-12");
    expect(gte.toISOString()).toBe("2026-11-30T00:00:00.000Z");
    expect(lt.toISOString()).toBe("2027-01-02T00:00:00.000Z");
  });
});

describe("amountCell", () => {
  it("scales by the currency exponent", () => {
    expect(amountCell(15000, "FCFA")).toBe(15000);
    expect(amountCell(12050, "EUR")).toBe(120.5);
  });
});

describe("payments CSV", () => {
  it("writes a number cell with a decimal comma and a negative amount as a number", () => {
    const csv = toCsv(["Montant"], [[amountCell(12050, "EUR")], [amountCell(-500, "EUR")]]);
    expect(csv).toContain("\r\n120,5\r\n-5\r\n");
  });
});
