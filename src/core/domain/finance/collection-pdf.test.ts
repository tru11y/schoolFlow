import { describe, expect, it } from "vitest";
import { generateCollectionPdf } from "@/presentation/pdf/generateCollectionPdf";
import {
  collectionFileName,
  collectionReference,
  formatAmount,
  statusOf,
  totalsOf,
  type CollectionPdfData,
  type CollectionRow,
} from "./collection-pdf";

const row = (dueCents: number, paidCents: number, over: Partial<CollectionRow> = {}): CollectionRow => ({
  studentName: "Koné Aïcha",
  level: "CM2",
  dueCents,
  paidCents,
  lastPaymentDate: null,
  ...over,
});

const sheet = (rows: CollectionRow[]): CollectionPdfData => ({
  school: { name: "École Test", tagline: null, address: null, phone: null, logoDataUrl: null },
  reference: "COL-2026-12-001",
  issuedOn: "2026-12-10",
  period: "2026-12",
  level: null,
  cashier: "Awa Traoré",
  currencyCode: "FCFA",
  exponent: 0,
  rows,
});

describe("collection sheet rules", () => {
  it("derives the status from what is due and paid", () => {
    expect(statusOf(row(25_000, 25_000))).toBe("PAID");
    expect(statusOf(row(25_000, 10_000))).toBe("PARTIAL");
    expect(statusOf(row(25_000, 0))).toBe("UNPAID");
    expect(statusOf(row(0, 0))).toBe("NO_FEE");
  });

  it("totals the sheet and never lets the rate exceed 100 %", () => {
    expect(totalsOf([row(20_000, 20_000), row(20_000, 5_000)])).toEqual({ dueCents: 40_000, paidCents: 25_000, balanceCents: 15_000, ratePercent: 62.5 });
    expect(totalsOf([row(10_000, 12_000)]).ratePercent).toBe(100);
    expect(totalsOf([]).ratePercent).toBe(0);
  });

  it("formats amounts with thousand separators", () => {
    expect(formatAmount(25_000, 0)).toBe("25,000");
    expect(formatAmount(1_234_567, 2)).toBe("12,345.67");
    expect(formatAmount(0, 0)).toBe("0");
  });

  it("builds the reference and a safe file name", () => {
    expect(collectionReference("2026-12", 1)).toBe("COL-2026-12-001");
    expect(collectionFileName("2026-12", null)).toBe("Collection_Sheet_December_2026_All_Classes.pdf");
    expect(collectionFileName("2026-12", "3ème / A")).toBe("Collection_Sheet_December_2026_3eme_A.pdf");
    expect(collectionFileName("2026-01", "../..")).toBe("Collection_Sheet_January_2026_Class.pdf");
  });
});

describe("generateCollectionPdf", () => {
  it("handles an empty list on one page", () => {
    expect(generateCollectionPdf(sheet([])).getNumberOfPages()).toBe(1);
  });

  it("paginates long lists and survives a damaged logo", () => {
    const data = sheet(Array.from({ length: 120 }, () => row(25_000, 0)));
    data.school.logoDataUrl = "data:image/png;base64,AAAA";
    expect(generateCollectionPdf(data).getNumberOfPages()).toBeGreaterThan(2);
  });
});
