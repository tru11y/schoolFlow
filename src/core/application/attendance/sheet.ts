import { z } from "zod";
import { sheetCounts, type AttendanceSheet } from "@/core/domain/attendance/sheet";
import type { Principal } from "@/core/domain/auth/principal";
import { ForbiddenError } from "@/core/domain/errors";
import { can } from "@/core/domain/rbac/role";
import { decodeLogoDataUrl } from "@/core/domain/school/logo";
import type { tenantPrisma } from "@/infrastructure/db/tenant-prisma";

type Db = ReturnType<typeof tenantPrisma>;

const uuid = z.string().uuid();

/**
 * The sheet of one roll call. Same access rule as the attendance CSV export: staff who can take
 * attendance, and a teacher only for the roll calls they took or teach.
 *
 * null when the roll call does not exist or is outside what this person may see.
 */
export async function loadAttendanceSheet(db: Db, principal: Principal, sessionId: string): Promise<AttendanceSheet | null> {
  // The sheet lists the whole class, so reading one's own attendance is not enough.
  if (!can(principal.role, "attendance:write")) throw new ForbiddenError("attendance:write");
  if (!uuid.safeParse(sessionId).success) return null;

  const own = principal.role === "TEACHER" ? { OR: [{ recorderId: principal.userId }, { teacherId: principal.userId }] } : {};
  const session = await db.attendanceSession.findFirst({
    where: { id: sessionId, deletedAt: null, ...own },
    include: {
      recorder: { select: { firstName: true, lastName: true } },
      slot: { select: { startTime: true, endTime: true } },
      records: { select: { status: true, student: { select: { firstName: true, lastName: true } } } },
    },
  });
  if (!session) return null;

  const [school, tutor, entries] = await Promise.all([
    db.school.findUnique({ where: { id: session.schoolId }, select: { name: true, logoDataUrl: true } }),
    session.teacherId
      ? db.user.findFirst({ where: { id: session.teacherId }, select: { firstName: true, lastName: true } })
      : null,
    // Without a subject there is no way to tell which lesson of the day this was.
    session.subject
      ? db.logbookEntry.findMany({
          where: {
            schoolId: session.schoolId,
            level: session.level,
            subject: session.subject,
            date: session.date,
            deletedAt: null,
            // Never the lesson of another slot of the same day.
            OR: [{ slotId: session.slotId }, { slotId: null }],
          },
          orderBy: { updatedAt: "desc" },
          select: { slotId: true, title: true, content: true, homework: true },
        })
      : [],
  ]);

  const entry = entries.find((e) => e.slotId === session.slotId) ?? entries[0];
  const students = [...session.records]
    .sort(
      (a, b) =>
        a.student.lastName.localeCompare(b.student.lastName, "fr") ||
        a.student.firstName.localeCompare(b.student.firstName, "fr"),
    )
    .map((r) => ({ name: `${r.student.lastName} ${r.student.firstName}`, status: r.status }));
  const logo = school?.logoDataUrl;

  return {
    schoolName: school?.name ?? "",
    logoDataUrl: logo && decodeLogoDataUrl(logo) ? logo : null,
    level: session.level,
    subject: session.subject,
    date: session.date.toISOString().slice(0, 10),
    startTime: session.slot?.startTime ?? null,
    endTime: session.slot?.endTime ?? null,
    tutorName: tutor ? `${tutor.firstName} ${tutor.lastName}` : null,
    recorderName: `${session.recorder.firstName} ${session.recorder.lastName}`,
    submittedAt: session.submittedAt,
    isOverdue: session.isOverdue,
    counts: sheetCounts(students),
    students,
    lesson: entry ? { title: entry.title, content: entry.content, homework: entry.homework } : null,
  };
}
