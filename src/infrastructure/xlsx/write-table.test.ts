import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { tableToXlsx } from "./write-table";

const load = async (buffer: Buffer) => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  return wb.worksheets[0]!;
};

describe("tableToXlsx", () => {
  it("writes a big title, a header row, the data and a bold total row", async () => {
    const ws = await load(
      await tableToXlsx({
        sheetName: "payments",
        title: "Paiements — Décembre 2026",
        headers: ["Élève", "Montant"],
        rows: [["Awa Diallo", 15000], ["Ali Sy", 5000]],
        totalRow: ["TOTAL", 20000],
        numberFormats: { 1: "#,##0" },
      }),
    );
    expect(ws.getCell("A1").value).toBe("Paiements — Décembre 2026");
    expect(ws.getCell("A1").font?.size).toBe(20);
    expect(ws.getCell("A4").value).toBe("Élève");
    expect(ws.getCell("B5").value).toBe(15000);
    expect(ws.getCell("B5").numFmt).toBe("#,##0");
    expect(ws.getCell("A7").value).toBe("TOTAL");
    expect(ws.getCell("B7").value).toBe(20000);
    expect(ws.getCell("A7").font?.bold).toBe(true);
  });

  it("keeps numbers as numbers and handles an empty table", async () => {
    const ws = await load(await tableToXlsx({ sheetName: "x", title: "Vide", headers: ["A", "B"], rows: [] }));
    expect(ws.getCell("A1").value).toBe("Vide");
    expect(ws.getCell("A4").value).toBe("A");
  });
});
