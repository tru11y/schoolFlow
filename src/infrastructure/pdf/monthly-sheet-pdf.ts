import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import {
  BLANK_ROWS,
  monthLabel,
  sessionHeadings,
  type MonthlySheet,
  type SheetOptions,
  type SheetSection,
  type SheetStudent,
} from "@/core/domain/roster/monthly-sheet";

const A4 = { width: 595.28, height: 841.89 };
const MARGIN = 28;
const FOOTER = 22;
const SIZE = 8;
const LINE = 9.5;
const PAD = 3;
const MIN_ROW = 22;
const BLANK_ROW = 26;
const SIGN_OFF = 58;

const BLACK = rgb(0, 0, 0);
const GREY = rgb(0.35, 0.35, 0.35);
const RULE = rgb(0.45, 0.45, 0.45);
const SHADE = rgb(0.94, 0.94, 0.94);

interface Column {
  title: string;
  width: number;
  center?: boolean;
  /** Lines of text for a student; omitted for columns filled in by hand. */
  text?: (s: SheetStudent, index: number) => string[];
  box?: boolean;
}

/** Standard PDF fonts only cover WinAnsi. */
const safe = (s: string) =>
  s
    .normalize("NFC")
    .replace(/\s+/g, " ")
    .replace(/[^\x20-\x7E\xA0-\xFFŒœŸ‘’“”–—…€]/g, "?");

function columnsFor(o: SheetOptions, contentWidth: number): Column[] {
  const box = o.sessions === "boxes" ? 15 : 22;
  const fixed: Column[] = sessionHeadings(o.sessions).map((title) => ({ title, width: box, center: true, box: true }));
  const payment: Column[] = o.payment
    ? [
        { title: "Payé", width: 24, center: true, box: true },
        { title: "Statut / Solde", width: 70, text: (s) => [s.status, s.balance] },
      ]
    : [];
  const flex: (Column & { weight: number })[] = [
    { title: "Nom et prénom", width: 0, weight: 1.35, text: (s) => [s.name] },
  ];
  if (o.subjects) flex.push({ title: "Matières", width: 0, weight: 1.15, text: (s) => [s.subjects.join(", ")] });
  if (o.parent || o.phone) {
    flex.push({
      title: "Contact parent",
      width: 0,
      weight: 1.25,
      text: (s) => [o.parent ? s.parentName : "", o.phone ? s.parentPhone : ""],
    });
  }
  const notes: (Column & { weight: number })[] = o.notes ? [{ title: "Notes", width: 0, weight: 1 }] : [];

  const used = 20 + [...fixed, ...payment].reduce((sum, c) => sum + c.width, 0);
  const weights = [...flex, ...notes].reduce((sum, c) => sum + c.weight, 0);
  const share = (c: Column & { weight: number }): Column => ({ ...c, width: ((contentWidth - used) * c.weight) / weights });

  return [
    { title: "#", width: 20, center: true, text: (_s, i) => [String(i)] },
    ...flex.map(share),
    ...fixed,
    ...payment,
    ...notes.map(share),
  ];
}

/** Greedy word wrap; words wider than the cell are cut. */
function wrap(value: string, font: PDFFont, size: number, width: number): string[] {
  const fits = (t: string) => font.widthOfTextAtSize(t, size) <= width;
  const lines: string[] = [];
  let line = "";
  for (let word of safe(value).trim().split(" ")) {
    const candidate = line ? `${line} ${word}` : word;
    if (fits(candidate)) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    while (word.length > 1 && !fits(word)) {
      let cut = word.length - 1;
      while (cut > 1 && !fits(word.slice(0, cut))) cut--;
      lines.push(word.slice(0, cut));
      word = word.slice(cut);
    }
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

export async function buildMonthlySheetPdf(sheet: MonthlySheet, options: SheetOptions): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const month = monthLabel(sheet.period);
  pdf.setTitle(`Fiche mensuelle ${month}`);

  // Twelve tick boxes do not fit beside the names in portrait.
  const landscape = options.sessions === "boxes";
  const width = landscape ? A4.height : A4.width;
  const height = landscape ? A4.width : A4.height;
  const contentWidth = width - 2 * MARGIN;
  const bottom = MARGIN + FOOTER;
  const columns = columnsFor(options, contentWidth);

  let page!: PDFPage;
  let y = 0;

  const text = (value: string, x: number, at: number, size = SIZE, f = font, color = BLACK) =>
    page.drawText(safe(value), { x, y: at, size, font: f, color });
  const rule = (x1: number, y1: number, x2: number, y2: number) =>
    page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.6, color: RULE });

  const newPage = () => {
    page = pdf.addPage([width, height]);
    y = height - MARGIN;
  };

  const sectionHeader = (section: SheetSection) => {
    const tutors = options.tutors ? `Enseignant(s) : ${section.tutors.join(", ") || "à renseigner"}` : "";
    text(sheet.schoolName, MARGIN, y - 14, 14, bold);
    const right = safe(month);
    text(right, width - MARGIN - bold.widthOfTextAtSize(right, 13), y - 14, 13, bold);
    text("Fiche mensuelle par niveau", MARGIN, y - 27, 9, font, GREY);
    y -= 46;
    const count = section.students.length;
    text(`Niveau : ${section.level}`, MARGIN, y, 12, bold);
    const total = `Inscrits : ${count} élève${count > 1 ? "s" : ""}`;
    text(total, width - MARGIN - bold.widthOfTextAtSize(safe(total), 10), y, 10, bold);
    y -= 14;
    for (const line of wrap(tutors, font, 9, contentWidth)) {
      text(line, MARGIN, y, 9);
      y -= 11;
    }
    y -= 2;
  };

  /** Draws one table row (or the heading row) and moves the cursor below it. */
  const row = (h: number, cells: string[][], header: boolean) => {
    if (header) page.drawRectangle({ x: MARGIN, y: y - h, width: contentWidth, height: h, color: SHADE });
    const f = header ? bold : font;
    let x = MARGIN;
    columns.forEach((col, i) => {
      const lines = cells[i] ?? [];
      // Narrow headings (box numbers) must not wrap digit by digit.
      const size = header ? 7.5 : SIZE;
      lines.forEach((line, n) => {
        const w = f.widthOfTextAtSize(line, size);
        text(line, col.center ? x + (col.width - w) / 2 : x + PAD, y - PAD - size - n * LINE + 1, size, f);
      });
      if (!header && col.box) {
        const side = Math.min(11, col.width - 5);
        page.drawRectangle({
          x: x + (col.width - side) / 2,
          y: y - h / 2 - side / 2,
          width: side,
          height: side,
          borderWidth: 0.8,
          borderColor: BLACK,
        });
      }
      rule(x, y, x, y - h);
      x += col.width;
    });
    rule(x, y, x, y - h);
    rule(MARGIN, y, x, y);
    rule(MARGIN, y - h, x, y - h);
    y -= h;
  };

  const tableHeader = () => {
    const cells = columns.map((c) => wrap(c.title, bold, 7.5, c.width - (c.center ? 1 : 2 * PAD)));
    row(Math.max(...cells.map((c) => c.length)) * LINE + 2 * PAD, cells, true);
  };

  for (const section of sheet.sections) {
    newPage();
    sectionHeader(section);
    tableHeader();

    const breakIfNeeded = (needed: number) => {
      if (y - needed >= bottom) return;
      newPage();
      text(`${sheet.schoolName} · ${section.level} · ${month} (suite)`, MARGIN, y - 10, 9, bold);
      y -= 20;
      tableHeader();
    };

    section.students.forEach((student, i) => {
      const cells = columns.map((c) =>
        (c.text?.(student, i + 1) ?? []).flatMap((part) => (part ? wrap(part, font, SIZE, c.width - 2 * PAD) : [])),
      );
      const h = Math.max(MIN_ROW, Math.max(...cells.map((c) => c.length)) * LINE + 2 * PAD);
      breakIfNeeded(h);
      row(h, cells, false);
    });

    for (let i = 1; i <= BLANK_ROWS; i++) {
      breakIfNeeded(BLANK_ROW);
      row(BLANK_ROW, [[String(section.students.length + i)]], false);
    }

    if (y - SIGN_OFF < bottom) {
      newPage();
      text(`${sheet.schoolName} · ${section.level} · ${month} (suite)`, MARGIN, y - 10, 9, bold);
      y -= 20;
    }
    y -= 12;
    text(`Les ${BLANK_ROWS} lignes vides servent à inscrire les nouveaux élèves arrivés en cours de mois.`, MARGIN, y, 7.5, font, GREY);
    y -= 24;
    text("Nom de l'administrateur :", MARGIN, y, 9, bold);
    rule(MARGIN + 112, y - 2, MARGIN + 260, y - 2);
    text("Date :", MARGIN + 275, y, 9, bold);
    rule(MARGIN + 305, y - 2, MARGIN + 385, y - 2);
    text("Signature :", MARGIN + 398, y, 9, bold);
    rule(MARGIN + 450, y - 2, width - MARGIN, y - 2);
  }

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} sur ${pages.length}`;
    p.drawText(label, { x: width - MARGIN - font.widthOfTextAtSize(label, 8), y: MARGIN, size: 8, font, color: GREY });
    p.drawText("Document confidentiel", { x: MARGIN, y: MARGIN, size: 8, font, color: GREY });
  });

  return pdf.save();
}
