import { effectiveStatus, remaining, type InvoiceStatusValue } from "@/core/domain/finance/billing";
import { contactOf, type SheetSection } from "@/core/domain/roster/monthly-sheet";

const STATUS: Record<InvoiceStatusValue, string> = { PAID: "Payé", PARTIAL: "Partiel", PENDING: "Impayé", OVERDUE: "En retard" };

interface Name {
  firstName: string;
  lastName: string;
}

export interface RosterInput {
  period: string;
  today: Date;
  money: (minor: number) => string;
  /** Configured level names, in display order. */
  levels: string[];
  /** Restrict to one level; null for all of them. */
  level: string | null;
  students: (Name & {
    id: string;
    profile: { level: string } | null;
    parents: { name: string; phone: string | null }[];
    studentSlots: { subject: string; teacher: Name | null }[];
    enrollments: { course: { name: string } }[];
  })[];
  classSlots: { level: string | null; subject: string; teacher: Name | null }[];
  teachers: (Name & { classLevels: string[] })[];
  /** Live invoices up to the month, including those folded into a later one. */
  invoices: {
    studentId: string;
    period: string | null;
    amountCents: number;
    paidCents: number;
    dueDate: Date;
    carriedToInvoiceId: string | null;
  }[];
}

const byFrench = (a: string, b: string) => a.localeCompare(b, "fr");
const unique = (values: string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))].sort(byFrench);
const fullName = (n: Name) => `${n.lastName} ${n.firstName}`.trim();

/** One section per level: its tutors and its enrolled students with subjects, parent contact and balance. */
export function buildSections(input: RosterInput): SheetSection[] {
  const levelOf = (s: RosterInput["students"][number]) => s.profile?.level ?? "";
  // Students whose level was renamed or removed must not silently disappear from "all levels".
  const orphans = unique(input.students.map(levelOf)).filter((l) => !input.levels.includes(l));
  const levels = input.level === null ? [...input.levels, ...orphans] : [input.level];

  return levels.map((level) => {
    const members = input.students.filter((s) => levelOf(s) === level);
    const classSlots = input.classSlots.filter((s) => s.level === level);
    const slotTeachers = [...classSlots, ...members.flatMap((s) => s.studentSlots)].flatMap((s) => (s.teacher ? [s.teacher] : []));
    const assigned = input.teachers.filter((t) => t.classLevels.includes(level));

    return {
      level,
      tutors: unique([...slotTeachers, ...assigned].map(fullName)),
      students: members
        .map((s) => {
          const own = input.invoices.filter((i) => i.studentId === s.id);
          const owed = own.filter((i) => !i.carriedToInvoiceId).reduce((sum, i) => sum + remaining(i), 0);
          const month = own.find((i) => i.period === input.period);
          const timetabled = unique([...classSlots, ...s.studentSlots].map((c) => c.subject));
          const status = month
            ? month.carriedToInvoiceId
              ? "Reporté"
              : STATUS[effectiveStatus(month, input.today)]
            : owed > 0
              ? "Arriéré"
              : "Non facturé";
          return {
            id: s.id,
            name: fullName(s),
            // Course names repeat the timetable subjects, so they only fill in for a student with none.
            subjects: timetabled.length ? timetabled : unique(s.enrollments.map((e) => e.course.name)),
            ...contactOf(s.parents),
            status,
            balance: owed > 0 ? input.money(owed) : "",
          };
        })
        .sort((a, b) => byFrench(a.name, b.name)),
    };
  });
}
