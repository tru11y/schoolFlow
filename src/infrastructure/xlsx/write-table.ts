import ExcelJS from "exceljs";

export interface TableSheet {
  sheetName: string;
  /** Big heading above the table. */
  title: string;
  /** Small line under the title (export date…). */
  subtitle?: string;
  headers: readonly string[];
  rows: readonly (readonly unknown[])[];
  /** Bold row closing the table (totals). */
  totalRow?: readonly unknown[];
  /** Excel number format per column index (e.g. "#,##0" for amounts). */
  numberFormats?: Readonly<Record<number, string>>;
}

const HEADER_FILL = "FF1F4E79";
const TOTAL_FILL = "FFDDEBF7";
const BORDER = { style: "thin", color: { argb: "FFBFBFBF" } } as const;

const cellValue = (v: unknown): ExcelJS.CellValue => (v === null || v === undefined ? null : v instanceof Date || typeof v === "number" ? v : String(v));

/** Formatted .xlsx: big title, styled header with filters, bordered body, optional bold total row. */
export async function tableToXlsx(sheet: TableSheet): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet.sheetName.slice(0, 31), { views: [{ state: "frozen", ySplit: 4 }] });
  const cols = sheet.headers.length;

  ws.mergeCells(1, 1, 1, cols);
  const title = ws.getCell(1, 1);
  title.value = sheet.title;
  title.font = { size: 20, bold: true, color: { argb: HEADER_FILL } };
  title.alignment = { vertical: "middle" };
  ws.getRow(1).height = 34;

  if (sheet.subtitle) {
    ws.mergeCells(2, 1, 2, cols);
    ws.getCell(2, 1).value = sheet.subtitle;
    ws.getCell(2, 1).font = { size: 10, italic: true, color: { argb: "FF595959" } };
  }

  const header = ws.getRow(4);
  sheet.headers.forEach((h, i) => {
    const c = header.getCell(i + 1);
    c.value = h;
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HEADER_FILL } };
    c.alignment = { vertical: "middle", horizontal: sheet.numberFormats?.[i] ? "right" : "left" };
    c.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
  });
  header.height = 22;

  const widths = sheet.headers.map((h) => h.length);
  const put = (rowIndex: number, values: readonly unknown[], total: boolean) => {
    const row = ws.getRow(rowIndex);
    values.forEach((v, i) => {
      const c = row.getCell(i + 1);
      c.value = cellValue(v);
      const format = sheet.numberFormats?.[i];
      if (format && typeof v === "number") c.numFmt = format;
      c.border = { top: BORDER, bottom: BORDER, left: BORDER, right: BORDER };
      if (total) {
        c.font = { bold: true };
        c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: TOTAL_FILL } };
      }
      widths[i] = Math.max(widths[i] ?? 0, String(v ?? "").length + (typeof v === "number" ? 4 : 0));
    });
  };

  sheet.rows.forEach((r, i) => put(5 + i, r, false));
  if (sheet.totalRow) put(5 + sheet.rows.length, sheet.totalRow, true);

  widths.forEach((w, i) => (ws.getColumn(i + 1).width = Math.min(Math.max(w + 2, 10), 48)));
  // Filter the data rows only, so sorting or filtering never moves the total row.
  ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + sheet.rows.length, column: cols } };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
