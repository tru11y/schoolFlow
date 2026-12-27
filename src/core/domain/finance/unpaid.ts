import { localParts } from "@/core/domain/attendance/policy";
import { periodOf, remaining } from "./billing";

export interface UnpaidStudent {
  id: string;
  firstName: string;
  lastName: string;
  level: string;
  registeredAt: Date;
}

export interface MonthInvoice {
  studentId: string;
  amountCents: number;
  paidCents: number;
}

export interface UnpaidRow {
  student: UnpaidStudent;
  /** Still owed for the month; `null` when the student has no invoice for it. */
  remainingCents: number | null;
}

/** "YYYY-MM" of the school-local day a student was registered. */
export const registrationPeriod = (registeredAt: Date): string => periodOf(localParts(registeredAt).date);

/** "DD/MM/YYYY" of the school-local day a student was registered. */
export const registrationDate = (registeredAt: Date): string => localParts(registeredAt).date.split("-").reverse().join("/");

/**
 * Students who have not settled `period`: registered in or before that month (nobody owes
 * a month that predates their registration) and whose invoice for it is not fully paid,
 * or who have no invoice at all. Sorted by name.
 */
export function unpaidForMonth(students: UnpaidStudent[], invoices: MonthInvoice[], period: string): UnpaidRow[] {
  const byStudent = new Map<string, MonthInvoice>();
  for (const i of invoices) {
    const sum = byStudent.get(i.studentId);
    byStudent.set(i.studentId, sum ? { studentId: i.studentId, amountCents: sum.amountCents + i.amountCents, paidCents: sum.paidCents + i.paidCents } : i);
  }
  const rows: UnpaidRow[] = [];
  for (const student of students) {
    if (registrationPeriod(student.registeredAt) > period) continue;
    const invoice = byStudent.get(student.id);
    const remainingCents = invoice ? remaining(invoice) : null;
    if (remainingCents === 0) continue;
    rows.push({ student, remainingCents });
  }
  return rows.sort((a, b) => `${a.student.lastName} ${a.student.firstName}`.localeCompare(`${b.student.lastName} ${b.student.firstName}`, "fr"));
}
