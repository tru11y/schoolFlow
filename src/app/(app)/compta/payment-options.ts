/** Pure helpers behind the encaissement form: student ranking and month choices. */

export interface RankableStudent {
  id: string;
  name: string;
  level: string;
}

const normalize = (s: string): string =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");


/**
 * Accent-insensitive search over "name + level": prefix matches (name or any of
 * its words, then level) rank before plain substring matches. Ties keep the
 * incoming order (stable sort). Result capped at `cap`.
 */
export function rankStudents<T extends RankableStudent>(query: string, students: T[], cap = 50): T[] {
  const q = normalize(query.trim());
  if (!q) return students.slice(0, cap);
  const scored: { student: T; score: number }[] = [];
  for (const student of students) {
    const name = normalize(student.name);
    const level = normalize(student.level);
    let score: number | null = null;
    if (name.startsWith(q) || name.split(/\s+/).some((w) => w.startsWith(q))) score = 0;
    else if (level.startsWith(q)) score = 1;
    else if (`${name} ${level}`.includes(q)) score = 2;
    if (score !== null) scored.push({ student, score });
  }
  return scored
    .sort((a, b) => a.score - b.score)
    .slice(0, cap)
    .map((x) => x.student);
}

/** Adds `delta` months to a "YYYY-MM" period. */
export function shiftPeriod(period: string, delta: number): string {
  const [y, m] = period.split("-").map(Number);
  const total = (y ?? 0) * 12 + (m ?? 1) - 1 + delta;
  return `${Math.floor(total / 12)}-${String(((total % 12) + 12) % 12 + 1).padStart(2, "0")}`;
}

export interface MonthChoice {
  period: string;
  /** paid: monthly payment already booked · due: unpaid invoice for that month · open: neither. */
  state: "paid" | "due" | "open";
}

/** How many months around the current one the dropdown offers. */
export const MONTH_WINDOW = { before: 3, after: 1 } as const;

/** Month choices for the dropdown, oldest first, flagged from the student's paid/unpaid month maps. */
export function monthChoices(
  currentPeriod: string,
  student: { paidPeriods: string[]; unpaidPeriods: string[] } | undefined,
  window: { before: number; after: number } = MONTH_WINDOW,
): MonthChoice[] {
  const paid = new Set(student?.paidPeriods ?? []);
  const unpaid = new Set(student?.unpaidPeriods ?? []);
  const choices: MonthChoice[] = [];
  for (let d = -window.before; d <= window.after; d++) {
    const period = shiftPeriod(currentPeriod, d);
    choices.push({ period, state: paid.has(period) ? "paid" : unpaid.has(period) ? "due" : "open" });
  }
  return choices;
}

/** Best default month: the oldest month with an unpaid invoice, else the current month, else any unpaid-for month. */
export function defaultPeriod(choices: MonthChoice[], currentPeriod: string): string {
  const due = choices.find((c) => c.state === "due");
  if (due) return due.period;
  const current = choices.find((c) => c.period === currentPeriod && c.state !== "paid");
  if (current) return current.period;
  return choices.find((c) => c.state !== "paid")?.period ?? currentPeriod;
}
