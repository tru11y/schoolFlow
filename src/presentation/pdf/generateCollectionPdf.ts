import { jsPDF } from "jspdf";
import { autoTable, type RowInput } from "jspdf-autotable";
import {
  balanceOf,
  billingMonthLabel,
  dayLabel,
  formatAmount,
  statusOf,
  totalsOf,
  type CollectionPdfData,
  type CollectionStatus,
} from "@/core/domain/finance/collection-pdf";

type Rgb = [number, number, number];

const NAVY: Rgb = [15, 23, 42];
const INK: Rgb = [30, 41, 59];
const MUTED: Rgb = [100, 116, 139];
const BORDER: Rgb = [203, 213, 225];
const ZEBRA: Rgb = [248, 250, 252];

const BADGES: Record<CollectionStatus, { label: string; fill: Rgb; text: Rgb }> = {
  PAID: { label: "PAID", fill: [220, 252, 231], text: [21, 128, 61] },
  PARTIAL: { label: "PARTIAL", fill: [254, 243, 199], text: [180, 83, 9] },
  UNPAID: { label: "UNPAID", fill: [254, 226, 226], text: [185, 28, 28] },
  NO_FEE: { label: "NO FEE", fill: [241, 245, 249], text: [71, 85, 105] },
};

// A4 portrait, millimetres.
const PAGE = { width: 210, height: 297, margin: 14 };
const CONTENT = PAGE.width - PAGE.margin * 2;
const BOTTOM = PAGE.height - 18; // lowest point for content; the footer lives below
const SUMMARY_HEIGHT = 32;
const SIGNATURE_HEIGHT = 30;
const STATUS_COLUMN = 5;

/** The built-in PDF fonts only cover Latin-1: strip accents they lack rather than print garbage. */
const safe = (s: string): string =>
  s
    .replace(/[  \t\r\n]+/g, " ")
    .replace(/[‘’ʼ]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/œ/g, "oe")
    .replace(/Œ/g, "OE")
    .replace(/[^\x20-\x7e\xa1-\xff]/g, (c) => c.normalize("NFKD").replace(/[^\x20-\x7e]/g, "") || "?");

function text(doc: jsPDF, value: string, x: number, y: number, size: number, style: "normal" | "bold" | "italic", color: Rgb, align: "left" | "right" | "center" = "left") {
  doc.setFont("helvetica", style).setFontSize(size).setTextColor(...color);
  doc.text(value, x, y, { align });
}

/** Wraps `value` to `width`, keeping at most `maxLines` (the last one gets an ellipsis). Uses the current font. */
function wrap(doc: jsPDF, value: string, width: number, maxLines: number): string[] {
  const lines = doc.splitTextToSize(safe(value), width) as string[];
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1] ?? "";
  while (last && doc.getTextWidth(`${last}...`) > width) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last}...`;
  return kept;
}

function drawLogo(doc: jsPDF, dataUrl: string, x: number, y: number, box: number): boolean {
  try {
    const { width, height, fileType } = doc.getImageProperties(dataUrl);
    const scale = box / Math.max(width, height);
    doc.addImage(dataUrl, fileType, x, y, width * scale, height * scale);
    return true;
  } catch {
    // A damaged logo must not block the sheet.
    return false;
  }
}

/** Institution on the left, document identity in a bordered box on the right. Returns the bottom edge. */
function drawHeader(doc: jsPDF, data: CollectionPdfData): number {
  const top = PAGE.margin;
  const boxWidth = 72;
  const boxHeight = 30;
  const boxX = PAGE.width - PAGE.margin - boxWidth;

  const { school } = data;
  const hasLogo = school.logoDataUrl ? drawLogo(doc, school.logoDataUrl, PAGE.margin, top, 20) : false;
  const x = PAGE.margin + (hasLogo ? 24 : 0);
  const width = boxX - x - 5;

  let y = top + 5;
  const block = (value: string | null, size: number, style: "normal" | "bold" | "italic", color: Rgb, leading: number, maxLines: number) => {
    if (!value?.trim()) return;
    doc.setFont("helvetica", style).setFontSize(size);
    for (const line of wrap(doc, value, width, maxLines)) {
      text(doc, line, x, y, size, style, color);
      y += leading;
    }
  };
  block(school.name, 15, "bold", NAVY, 6, 2);
  block(school.tagline, 9, "italic", MUTED, 4.2, 2);
  block(school.address, 8.5, "normal", INK, 4, 2);
  block(school.phone ? `Tel: ${school.phone}` : null, 8.5, "normal", INK, 4, 1);

  doc.setDrawColor(...NAVY).setLineWidth(0.5).roundedRect(boxX, top, boxWidth, boxHeight, 1.5, 1.5, "S");
  doc.setFillColor(...NAVY).rect(boxX, top + 1.5, boxWidth, 9.5, "F");
  doc.roundedRect(boxX, top, boxWidth, 4, 1.5, 1.5, "F");
  const centre = boxX + boxWidth / 2;
  text(doc, "MONTHLY FEE COLLECTION SHEET", centre, top + 7, 9.5, "bold", [255, 255, 255], "center");
  const detail = (label: string, value: string, lineY: number) => {
    text(doc, label, boxX + 4, lineY, 8, "normal", MUTED);
    text(doc, safe(value), boxX + boxWidth - 4, lineY, 9, "bold", INK, "right");
  };
  detail("Reference No.", data.reference, top + 18.5);
  detail("Issue date", dayLabel(data.issuedOn), top + 25.5);

  const bottom = Math.max(y - 2, top + boxHeight) + 4;
  doc.setDrawColor(...NAVY).setLineWidth(0.8).line(PAGE.margin, bottom, PAGE.width - PAGE.margin, bottom);
  return bottom;
}

function drawBanner(doc: jsPDF, data: CollectionPdfData, top: number): number {
  const cells: [string, string][] = [
    ["BILLING MONTH", billingMonthLabel(data.period)],
    ["CLASS / GRADE LEVEL", data.level ?? "All Classes"],
    ["CASHIER", data.cashier || "-"],
    ["TOTAL HEADCOUNT", `${data.rows.length} ${data.rows.length === 1 ? "student" : "students"}`],
  ];
  const height = 17;
  const cell = CONTENT / cells.length;
  doc.setFillColor(241, 245, 249).setDrawColor(...BORDER).setLineWidth(0.2).roundedRect(PAGE.margin, top, CONTENT, height, 1.5, 1.5, "FD");
  cells.forEach(([label, value], i) => {
    const x = PAGE.margin + i * cell;
    if (i > 0) doc.line(x, top + 3, x, top + height - 3);
    text(doc, label, x + 3.5, top + 5.5, 7, "bold", MUTED);
    doc.setFont("helvetica", "bold").setFontSize(9.5);
    wrap(doc, value, cell - 7, 2).forEach((line, n) => text(doc, line, x + 3.5, top + 10.8 + n * 4, 9.5, "bold", INK));
  });
  return top + height;
}

function tableBody(data: CollectionPdfData): { body: RowInput[]; statuses: (CollectionStatus | null)[] } {
  const body: RowInput[] = [];
  const statuses: (CollectionStatus | null)[] = [];
  const grouped = data.level === null && new Set(data.rows.map((r) => r.level)).size > 1;
  let currentLevel: string | null = null;

  data.rows.forEach((row, i) => {
    if (grouped && row.level !== currentLevel) {
      currentLevel = row.level;
      body.push([{ content: safe(row.level || "No class"), colSpan: 8, styles: { fillColor: [226, 232, 240], textColor: NAVY, fontStyle: "bold", halign: "left", minCellHeight: 6.5 } }]);
      statuses.push(null);
    }
    body.push([
      String(i + 1).padStart(2, "0"),
      safe(row.studentName),
      formatAmount(row.dueCents, data.exponent),
      formatAmount(row.paidCents, data.exponent),
      formatAmount(balanceOf(row), data.exponent),
      "", // badge drawn in didDrawCell
      row.lastPaymentDate ?? "",
    ]);
    statuses.push(statusOf(row));
  });

  if (data.rows.length === 0) {
    body.push([{ content: "No student to bill for this selection.", colSpan: 7, styles: { halign: "center", textColor: MUTED, fontStyle: "italic", minCellHeight: 14 } }]);
    statuses.push(null);
  }
  return { body, statuses };
}

/** Slim identification line on continuation pages, above the repeated table header. */
function drawRunningHeader(doc: jsPDF, data: CollectionPdfData) {
  doc.setFont("helvetica", "bold").setFontSize(9);
  text(doc, wrap(doc, data.school.name, 90, 1)[0] ?? "", PAGE.margin, 11, 9, "bold", NAVY);
  text(doc, safe(`${data.reference}  |  ${billingMonthLabel(data.period)}  |  ${data.level ?? "All Classes"}`), PAGE.width - PAGE.margin, 11, 8, "normal", MUTED, "right");
}

function drawSummary(doc: jsPDF, data: CollectionPdfData, top: number) {
  const totals = totalsOf(data.rows);
  const money = (c: number) => `${formatAmount(c, data.exponent)} ${data.currencyCode}`;
  const width = 90;
  const x = PAGE.width - PAGE.margin - width;
  const lines: [string, string, Rgb][] = [
    ["Total Expected (Due)", money(totals.dueCents), INK],
    ["Total Collected (Paid)", money(totals.paidCents), BADGES.PAID.text],
    ["Total Outstanding Balance", money(totals.balanceCents), totals.balanceCents > 0 ? BADGES.UNPAID.text : INK],
    ["Collection Rate", `${totals.ratePercent.toFixed(1)} %`, NAVY],
  ];
  doc.setDrawColor(...NAVY).setLineWidth(0.4);
  lines.forEach(([label, value, color], i) => {
    const y = top + i * (SUMMARY_HEIGHT / lines.length);
    const height = SUMMARY_HEIGHT / lines.length;
    if (i % 2 === 0) doc.setFillColor(...ZEBRA).rect(x, y, width, height, "F");
    text(doc, label, x + 4, y + 5.2, 9, "normal", INK);
    text(doc, value, x + width - 4, y + 5.2, 10, "bold", color, "right");
  });
  doc.setDrawColor(...NAVY).setLineWidth(0.4).rect(x, top, width, SUMMARY_HEIGHT, "S");

  doc.setFont("helvetica", "italic").setFontSize(7.5);
  const note = `Amounts in ${data.currencyCode}. Amount due includes any balance carried over from earlier months. Figures as recorded on the issue date.`;
  wrap(doc, note, x - PAGE.margin - 8, 4).forEach((line, i) => text(doc, line, PAGE.margin, top + 4 + i * 3.6, 7.5, "italic", MUTED));
}

function drawSignatures(doc: jsPDF, top: number) {
  const gap = 8;
  const width = (CONTENT - gap) / 2;
  ["Secretariat / Cashier Sign-off", "Management Approval"].forEach((title, i) => {
    const x = PAGE.margin + i * (width + gap);
    doc.setDrawColor(...BORDER).setLineWidth(0.4).roundedRect(x, top, width, SIGNATURE_HEIGHT, 1.5, 1.5, "S");
    doc.setFillColor(241, 245, 249).rect(x + 0.3, top + 0.3, width - 0.6, 7.5, "F");
    text(doc, title, x + 4, top + 5.3, 9, "bold", NAVY);
    text(doc, "Name:", x + 4, top + 14, 8, "normal", MUTED);
    text(doc, "Date:", x + 4, top + 20, 8, "normal", MUTED);
    text(doc, "Signature:", x + 4, top + 26, 8, "normal", MUTED);
  });
}

function drawFooters(doc: jsPDF) {
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(...BORDER).setLineWidth(0.2).line(PAGE.margin, PAGE.height - 13, PAGE.width - PAGE.margin, PAGE.height - 13);
    text(doc, "Document generated via SchoolFlow", PAGE.margin, PAGE.height - 8.5, 7.5, "italic", MUTED);
    text(doc, `Page ${page} / ${pages}`, PAGE.width - PAGE.margin, PAGE.height - 8.5, 8, "normal", MUTED, "right");
  }
}

/** Builds the A4 collection sheet. The caller decides whether to save, print or upload it. */
export function generateCollectionPdf(data: CollectionPdfData): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait", compress: true });
  doc.setProperties({ title: safe(`Collection Sheet ${data.reference}`), creator: "SchoolFlow" });

  const bannerBottom = drawBanner(doc, data, drawHeader(doc, data) + 4);
  const { body, statuses } = tableBody(data);

  autoTable(doc, {
    startY: bannerBottom + 5,
    margin: { top: 15, left: PAGE.margin, right: PAGE.margin, bottom: PAGE.height - BOTTOM },
    theme: "grid",
    showHead: "everyPage",
    rowPageBreak: "avoid",
    head: [["#", "Student Full Name", "Amount Due", "Amount Paid", "Balance Due", "Status", "Date / Sign-off"]],
    body,
    styles: { font: "helvetica", fontSize: 8.5, textColor: INK, lineColor: BORDER, lineWidth: 0.2, cellPadding: { top: 2, bottom: 2, left: 2, right: 2 }, valign: "middle", minCellHeight: 8.5 },
    headStyles: { fillColor: NAVY, textColor: 255, fontStyle: "bold", fontSize: 8, lineColor: NAVY, halign: "center" },
    alternateRowStyles: { fillColor: ZEBRA },
    columnStyles: {
      0: { cellWidth: 10, halign: "center", textColor: MUTED },
      1: { cellWidth: "auto" },
      2: { cellWidth: 23, halign: "right" },
      3: { cellWidth: 23, halign: "right" },
      4: { cellWidth: 23, halign: "right", fontStyle: "bold" },
      [STATUS_COLUMN]: { cellWidth: 21, halign: "center" },
      6: { cellWidth: 29, halign: "center" },
    },
    didDrawCell: ({ section, column, row, cell }) => {
      if (section !== "body" || column.index !== STATUS_COLUMN) return;
      const status = statuses[row.index];
      if (!status) return;
      const badge = BADGES[status];
      const width = 17;
      const height = 5;
      const x = cell.x + (cell.width - width) / 2;
      const y = cell.y + (cell.height - height) / 2;
      doc.setFillColor(...badge.fill).roundedRect(x, y, width, height, 1.2, 1.2, "F");
      text(doc, badge.label, x + width / 2, y + 3.5, 7, "bold", badge.text, "center");
    },
    didDrawPage: ({ pageNumber }) => {
      if (pageNumber > 1) drawRunningHeader(doc, data);
    },
  });

  // Totals and approvals stay together, signatures anchored at the bottom of the last page.
  const tableBottom = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  let summaryTop = tableBottom + 6;
  if (summaryTop + SUMMARY_HEIGHT + 6 + SIGNATURE_HEIGHT > BOTTOM) {
    doc.addPage();
    drawRunningHeader(doc, data);
    summaryTop = 18;
  }
  drawSummary(doc, data, summaryTop);
  drawSignatures(doc, BOTTOM - SIGNATURE_HEIGHT);
  drawFooters(doc);
  return doc;
}
