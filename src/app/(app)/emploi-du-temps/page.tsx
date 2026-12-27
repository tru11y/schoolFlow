import { tenantPrisma } from "@/infrastructure/db/tenant-prisma";
import { requirePagePermission } from "@/presentation/auth/guards";
import { Card, PageTitle } from "@/presentation/components/ui";
import { TimetableGrid, type GridSlot } from "@/presentation/components/timetable-grid";
import { loadReadableLevels } from "../cahier-de-texte/scopes";

/** Read-only weekly timetables of the class levels the teacher is assigned to. */
export default async function TeacherTimetablePage() {
  const principal = await requirePagePermission("homework:write");
  const db = tenantPrisma(principal);

  const gradeLevels = await db.gradeLevel.findMany({ orderBy: { position: "asc" }, select: { name: true } });
  const levels = await loadReadableLevels(db, principal, gradeLevels.map((g) => g.name));

  const slots = levels.length
    ? await db.timetableSlot.findMany({
        where: { studentId: null, level: { in: levels } },
        orderBy: [{ weekday: "asc" }, { startTime: "asc" }],
        include: { teacher: { select: { firstName: true, lastName: true } } },
      })
    : [];

  const byLevel = new Map<string, GridSlot[]>(levels.map((l) => [l, []]));
  for (const s of slots) {
    byLevel.get(s.level!)?.push({
      id: s.id, weekday: s.weekday, startTime: s.startTime, endTime: s.endTime,
      subject: s.subject, room: s.room, teacherId: s.teacherId,
      teacherName: s.teacher ? `${s.teacher.firstName} ${s.teacher.lastName}` : null,
    });
  }

  return (
    <>
      <PageTitle title="Emploi du temps" subtitle="Les classes dont vous avez la charge" />
      <div className="grid gap-6">
        {[...byLevel.entries()].map(([level, levelSlots]) => (
          <Card key={level}>
            <h2 className="mb-3 text-lg font-semibold">{level}</h2>
            {levelSlots.length > 0 ? (
              <TimetableGrid slots={levelSlots} />
            ) : (
              <p className="text-sm text-ink/70">Aucun créneau pour cette classe.</p>
            )}
          </Card>
        ))}
        {levels.length === 0 ? (
          <p className="rounded-3xl bg-surface p-8 text-center text-sm text-ink/70 shadow-soft">Aucune classe ne vous est affectée.</p>
        ) : null}
      </div>
    </>
  );
}
