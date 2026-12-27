export type AttendanceStatusValue = "PRESENT" | "ABSENT" | "LATE";

export interface SheetStudent {
  name: string;
  status: AttendanceStatusValue;
}

export interface SheetCounts {
  total: number;
  present: number;
  absent: number;
  late: number;
}

export interface SheetLesson {
  title: string;
  content: string;
  homework: string | null;
}

/** Everything printed on one "feuille de présence", on screen, in the PDF and in the image. */
export interface AttendanceSheet {
  schoolName: string;
  logoDataUrl: string | null;
  level: string;
  /** null for a roll call taken outside the timetable. */
  subject: string | null;
  /** Session day, YYYY-MM-DD. */
  date: string;
  /** Scheduled hours ("HH:MM"), null without a timetable slot. */
  startTime: string | null;
  endTime: string | null;
  tutorName: string | null;
  recorderName: string;
  /** Latest submission: a corrected roll call replaces the earlier time and recorder. */
  submittedAt: Date;
  isOverdue: boolean;
  counts: SheetCounts;
  students: SheetStudent[];
  /** From the cahier de texte; null when the lesson was not logged. */
  lesson: SheetLesson | null;
}

export function sheetCounts(students: SheetStudent[]): SheetCounts {
  const of = (status: AttendanceStatusValue) => students.filter((s) => s.status === status).length;
  return { total: students.length, present: of("PRESENT"), absent: of("ABSENT"), late: of("LATE") };
}

const MAX_SEGMENT = 40;

/** ASCII letters, digits and "-" only, so the name survives WhatsApp, e-mail and every file system. */
const segment = (value: string) =>
  value
    .replace(/œ/g, "oe")
    .replace(/Œ/g, "OE")
    .replace(/æ/g, "ae")
    .replace(/Æ/g, "AE")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .slice(0, MAX_SEGMENT)
    .replace(/^-+|-+$/g, "");

/** `Feuille_Presence_<Classe>_<Matiere>_<YYYY-MM-DD>`, without extension. */
export function sheetFileBase({ level, subject, date }: Pick<AttendanceSheet, "level" | "subject" | "date">): string {
  return ["Feuille_Presence", segment(level) || "Classe", segment(subject ?? "") || "Hors-emploi-du-temps", date].join("_");
}
