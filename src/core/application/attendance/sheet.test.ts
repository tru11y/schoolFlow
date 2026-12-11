import { describe, expect, it, vi } from "vitest";
import type { Principal } from "@/core/domain/auth/principal";
import type { tenantPrisma } from "@/infrastructure/db/tenant-prisma";
import { loadAttendanceSheet } from "./sheet";

type Db = ReturnType<typeof tenantPrisma>;

const ID = "11111111-1111-4111-8111-111111111111";

const principal = (role: Principal["role"]): Principal => ({ sessionId: "s", userId: "u1", schoolId: "school1", role });

const record = (lastName: string, firstName: string, status: "PRESENT" | "ABSENT" | "LATE") => ({
  status,
  student: { lastName, firstName },
});

const session = (over: Record<string, unknown> = {}) => ({
  schoolId: "school1",
  level: "6ème",
  subject: "Maths",
  slotId: "slot1",
  slot: { startTime: "08:00", endTime: "09:00" },
  date: new Date("2026-12-10T00:00:00Z"),
  teacherId: "t1",
  recorder: { firstName: "Awa", lastName: "Koné" },
  submittedAt: new Date("2026-12-10T08:05:00Z"),
  isOverdue: false,
  records: [record("Yao", "Jean", "LATE"), record("Bamba", "Éric", "ABSENT"), record("Bamba", "Aya", "PRESENT")],
  ...over,
});

function fakeDb(found: ReturnType<typeof session> | null, entries: unknown[] = [], logoDataUrl: string | null = null) {
  const db = {
    attendanceSession: { findFirst: vi.fn().mockResolvedValue(found) },
    school: { findUnique: vi.fn().mockResolvedValue({ name: "École Test", logoDataUrl }) },
    user: { findFirst: vi.fn().mockResolvedValue({ firstName: "Paul", lastName: "Aka" }) },
    logbookEntry: { findMany: vi.fn().mockResolvedValue(entries) },
  };
  return { db: db as unknown as Db, calls: db };
}

const entry = (slotId: string | null, title: string) => ({ slotId, title, content: "Cours", homework: null });

describe("loadAttendanceSheet access", () => {
  it("refuses students, parents and accountants without reading anything", async () => {
    for (const role of ["STUDENT", "PARENT", "ACCOUNTANT"] as const) {
      const { db, calls } = fakeDb(session());
      await expect(loadAttendanceSheet(db, principal(role), ID)).rejects.toThrow();
      expect(calls.attendanceSession.findFirst).not.toHaveBeenCalled();
    }
  });

  it("limits a teacher to the roll calls they took or teach", async () => {
    const { db, calls } = fakeDb(null);
    expect(await loadAttendanceSheet(db, principal("TEACHER"), ID)).toBeNull();
    expect(calls.attendanceSession.findFirst.mock.calls[0]![0].where).toEqual({
      id: ID,
      deletedAt: null,
      OR: [{ recorderId: "u1" }, { teacherId: "u1" }],
    });
    expect(calls.school.findUnique).not.toHaveBeenCalled();
  });

  it("does not limit admins to their own roll calls, and never returns deleted ones", async () => {
    for (const role of ["SUPER_ADMIN", "SCHOOL_ADMIN"] as const) {
      const { db, calls } = fakeDb(session());
      expect(await loadAttendanceSheet(db, principal(role), ID)).not.toBeNull();
      expect(calls.attendanceSession.findFirst.mock.calls[0]![0].where).toEqual({ id: ID, deletedAt: null });
    }
  });

  it("treats a malformed id as not found", async () => {
    const { db, calls } = fakeDb(session());
    expect(await loadAttendanceSheet(db, principal("SCHOOL_ADMIN"), "nope")).toBeNull();
    expect(calls.attendanceSession.findFirst).not.toHaveBeenCalled();
  });
});

describe("loadAttendanceSheet content", () => {
  const load = (db: Db) => loadAttendanceSheet(db, principal("SCHOOL_ADMIN"), ID);

  it("builds the header, the sorted roster and the counts", async () => {
    const sheet = await load(fakeDb(session()).db);
    expect(sheet).toMatchObject({
      schoolName: "École Test",
      date: "2026-12-10",
      startTime: "08:00",
      endTime: "09:00",
      tutorName: "Paul Aka",
      recorderName: "Awa Koné",
      counts: { total: 3, present: 1, absent: 1, late: 1 },
      lesson: null,
    });
    expect(sheet?.students.map((s) => s.name)).toEqual(["Bamba Aya", "Bamba Éric", "Yao Jean"]);
  });

  it("copes with a roll call outside the timetable", async () => {
    const { db, calls } = fakeDb(session({ subject: null, slotId: null, slot: null, teacherId: null }));
    expect(await load(db)).toMatchObject({ subject: null, startTime: null, endTime: null, tutorName: null, lesson: null });
    expect(calls.user.findFirst).not.toHaveBeenCalled();
    expect(calls.logbookEntry.findMany).not.toHaveBeenCalled();
  });

  it("prefers the lesson of the same slot, and never reads another slot's", async () => {
    const { db, calls } = fakeDb(session(), [entry(null, "Sans créneau"), entry("slot1", "Même créneau")]);
    expect((await load(db))?.lesson?.title).toBe("Même créneau");
    expect(calls.logbookEntry.findMany.mock.calls[0]![0].where).toMatchObject({
      schoolId: "school1",
      OR: [{ slotId: "slot1" }, { slotId: null }],
    });
  });

  it("drops a logo that is not a real PNG or JPEG", async () => {
    const sheet = await load(fakeDb(session(), [], "data:text/html;base64,PGI+").db);
    expect(sheet?.logoDataUrl).toBeNull();
  });
});
