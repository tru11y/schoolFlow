/** Monthly level sheet ("fiche mensuelle"): printable roster with check-off boxes, shared by the preview and the PDF. */

export const BLANK_ROWS = 7;

export const SESSION_MODES = ["weeks", "boxes", "none"] as const;
export type SessionMode = (typeof SESSION_MODES)[number];

export interface SheetOptions {
  sessions: SessionMode;
  subjects: boolean;
  tutors: boolean;
  payment: boolean;
  parent: boolean;
  phone: boolean;
  notes: boolean;
}

export const DEFAULT_OPTIONS: SheetOptions = { sessions: "weeks", subjects: false, tutors: false, payment: true, parent: true, phone: true, notes: false };

export interface SheetStudent {
  id: string;
  name: string;
  subjects: string[];
  parentName: string;
  parentPhone: string;
  /** Empty when nothing was invoiced for the month and nothing is owed. */
  status: string;
  /** Formatted amount still owed up to the month, or empty. */
  balance: string;
}

export interface SheetSection {
  level: string;
  tutors: string[];
  students: SheetStudent[];
}

export interface MonthlySheet {
  schoolName: string;
  /** "YYYY-MM" */
  period: string;
  sections: SheetSection[];
}

export const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);

export function monthLabel(period: string): string {
  const label = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    new Date(`${period}-01T00:00:00Z`),
  );
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function parseOptions(params: URLSearchParams): SheetOptions {
  const sessions = SESSION_MODES.find((m) => m === params.get("sessions")) ?? DEFAULT_OPTIONS.sessions;
  const flag = (key: Exclude<keyof SheetOptions, "sessions">) => {
    const v = params.get(key);
    return v === null ? DEFAULT_OPTIONS[key] : v === "1";
  };
  return {
    sessions,
    subjects: flag("subjects"),
    tutors: flag("tutors"),
    payment: flag("payment"),
    parent: flag("parent"),
    phone: flag("phone"),
    notes: flag("notes"),
  };
}

export function optionParams(o: SheetOptions): Record<string, string> {
  const bit = (b: boolean) => (b ? "1" : "0");
  return {
    sessions: o.sessions,
    subjects: bit(o.subjects),
    tutors: bit(o.tutors),
    payment: bit(o.payment),
    parent: bit(o.parent),
    phone: bit(o.phone),
    notes: bit(o.notes),
  };
}

/** Headings of the tick boxes for the sessions of the month. */
export function sessionHeadings(mode: SessionMode): string[] {
  if (mode === "weeks") return ["S1", "S2", "S3", "S4"];
  if (mode === "boxes") return Array.from({ length: 12 }, (_, i) => String(i + 1));
  return [];
}

/** `Fiche_Mensuelle_[Level]_[YYYY-MM].pdf`, ASCII only so it is safe in a header. */
export function sheetFileName(level: string | null, period: string): string {
  const slug =
    (level ?? "Tous_Niveaux")
      .normalize("NFD")
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^A-Za-z0-9-]+/g, "_")
      .replace(/^_+|_+$/g, "") || "Niveau";
  return `Fiche_Mensuelle_${slug}_${period}.pdf`;
}

/** The first parent with a phone number, so the name and the number always belong to the same person. */
export function contactOf(parents: { name: string; phone: string | null }[]): { parentName: string; parentPhone: string } {
  const p = parents.find((x) => x.phone) ?? parents[0];
  return { parentName: p?.name ?? "", parentPhone: p?.phone ?? "" };
}
