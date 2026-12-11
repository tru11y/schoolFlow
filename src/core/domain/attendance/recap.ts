export type RecapStatus = "ABSENT" | "LATE" | "PRESENT";

export interface RecapGroup {
  status: RecapStatus;
  names: string[];
}

/** Absentees first, then latecomers, then those present: what a teacher wants to check after a roll call. */
const ORDER: RecapStatus[] = ["ABSENT", "LATE", "PRESENT"];

/** The names of a submitted roll call, grouped by status and kept in the order of `students`. Empty groups are dropped. */
export function recapByStatus(students: { id: string; name: string }[], values: Record<string, RecapStatus>): RecapGroup[] {
  return ORDER.map((status) => ({
    status,
    names: students.filter((s) => values[s.id] === status).map((s) => s.name),
  })).filter((g) => g.names.length > 0);
}
