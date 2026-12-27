import { localParts } from "@/core/domain/attendance/policy";
import { effectiveStatus, periodOf, remaining } from "@/core/domain/finance/billing";
import { buildCollectionSheet } from "@/infrastructure/billing/collection-sheet";
import { CURRENCIES, formatMoney } from "@/core/domain/finance/money";
import { ForbiddenError } from "@/core/domain/errors";
import { financeStudentScope } from "@/core/application/finance/student-scope";
import { loadReadableLevels } from "@/app/(app)/cahier-de-texte/scopes";
import { listLevels } from "@/infrastructure/db/levels";
import { toCsv } from "@/core/domain/export/csv";
import { ROLES, type Permission, type Role } from "@/core/domain/rbac/role";
import { ROLE_LABELS } from "@/core/domain/rbac/user-management";
import { ENROLLMENT_STATUSES, STATUS_LABELS, type EnrollmentStatusValue } from "@/core/domain/students/student";
import { feeFilterClauses, parseFeeFilter } from "@/app/(app)/students/fee-filter";
import { WEEKDAY_LABELS } from "@/core/domain/timetable/import";
import { actorNames } from "@/infrastructure/audit/actor-names";
import { prisma } from "@/infrastructure/db/prisma";
import { getSchoolCurrency } from "@/infrastructure/db/school";
import { tenantPrisma } from "@/infrastructure/db/tenant-prisma";
import { container } from "@/presentation/auth/container";
import { requirePermission } from "@/presentation/auth/guards";
import type { Principal } from "@/core/domain/auth/principal";

type Db = ReturnType<typeof tenantPrisma>;
interface Sheet {
  headers: string[];
  rows: unknown[][];
}
interface Resource {
  permission: Permission;
  build: (db: Db, principal: Principal, params: URLSearchParams) => Promise<Sheet>;
}

const INVOICE_STATUS = { PAID: "Payée", PARTIAL: "Partielle", PENDING: "Impayée", OVERDUE: "En retard" } as const;
const METHOD = { CASH: "Espèces", MOBILE_MONEY: "Mobile Money", TRANSFER: "Virement", CHEQUE: "Chèque" } as const;
const ATTENDANCE = { PRESENT: "Présent", ABSENT: "Absent", LATE: "Retard" } as const;

const isStatus = (v: string | undefined): v is EnrollmentStatusValue => ENROLLMENT_STATUSES.some((s) => s === v);
const isPeriod = (v: string | undefined): v is string => /^\d{4}-\d{2}$/.test(v ?? "");
const isRole = (v: string | undefined): v is Role => ROLES.some((r) => r === v);
const severityOf = (m: unknown): string =>
  typeof m === "object" && m !== null && "severity" in m ? String((m as { severity: unknown }).severity) : "INFO";

/** Classes this person may read: own class for students, children's for parents, assigned for teachers, all for admins. */
const readableLevels = async (db: Db, principal: Principal) =>
  loadReadableLevels(db, principal, (await listLevels(db)).map((l) => l.name));

/** Amount as a real number in major units (decimal comma, so a French Excel reads it as a number). */
const amountCell = (cents: number, currency: keyof typeof CURRENCIES): number | string => {
  const { exponent } = CURRENCIES[currency];
  return exponent === 0 ? cents : (cents / 10 ** exponent).toFixed(exponent).replace(".", ",");
};

const RESOURCES: Record<string, Resource> = {
  students: {
    permission: "user:manage",
    async build(db, principal, params) {
      const status = params.get("status") ?? undefined;
      const level = params.get("level") ?? undefined;
      const fee = params.get("fee") ?? undefined;
      const query = params.get("q")?.trim().slice(0, 80);
      const profile = { ...(level ? { level } : {}), ...(isStatus(status) ? { status } : {}) };
      const students = await db.user.findMany({
        where: {
          role: "STUDENT",
          deletedAt: null,
          ...(Object.keys(profile).length ? { profile } : {}),
          ...(fee === "custom" || fee === "standard" ? { AND: feeFilterClauses(parseFeeFilter(fee)) } : {}),
          ...(query
            ? {
                OR: [
                  { firstName: { contains: query, mode: "insensitive" as const } },
                  { lastName: { contains: query, mode: "insensitive" as const } },
                  { email: { contains: query, mode: "insensitive" as const } },
                ],
              }
            : {}),
        },
        orderBy: { lastName: "asc" },
        select: {
          firstName: true, lastName: true, email: true, createdAt: true,
          profile: { select: { level: true, status: true, monthlyFeeCents: true } },
          parents: {
            orderBy: { position: "asc" },
            select: { name: true, relation: true, phone: true, email: true },
          },
        },
      });
      const currency = await getSchoolCurrency(principal.schoolId);
      return {
        headers: [
          "Nom", "Prénom", "E-mail", "Classe", "Statut", "Mensualité", "Inscrit le",
          "Parent 1", "Lien 1", "Téléphone 1", "E-mail 1",
          "Parent 2", "Lien 2", "Téléphone 2", "E-mail 2",
        ],
        rows: students.map((s) => {
          const [p1, p2] = s.parents;
          return [
            s.lastName, s.firstName, s.email, s.profile?.level ?? "",
            s.profile ? STATUS_LABELS[s.profile.status] : "",
            s.profile?.monthlyFeeCents != null ? formatMoney(s.profile.monthlyFeeCents, currency, "code") : "Tarif classe",
            s.createdAt,
            p1?.name ?? "", p1?.relation ?? "", p1?.phone ?? "", p1?.email ?? "",
            p2?.name ?? "", p2?.relation ?? "", p2?.phone ?? "", p2?.email ?? "",
          ];
        }),
      };
    },
  },
  invoices: {
    permission: "finance:read",
    async build(db, principal) {
      const scope = await financeStudentScope(db, principal);
      if (!scope.all) throw new ForbiddenError("finance:read");
      const currency = await getSchoolCurrency(principal.schoolId);
      const today = new Date(localParts(new Date()).date);
      const invoices = await db.invoice.findMany({
        where: { deletedAt: null, carriedToInvoiceId: null },
        orderBy: [{ dueDate: "desc" }, { createdAt: "desc" }],
        include: { student: { select: { firstName: true, lastName: true } } },
      });
      return {
        headers: ["Élève", "Libellé", "Échéance", "Montant dû", "Payé", "Reste", "Statut"],
        rows: invoices.map((inv) => [
          `${inv.student.lastName} ${inv.student.firstName}`, inv.label, inv.dueDate,
          formatMoney(inv.amountCents, currency, "code"),
          formatMoney(inv.paidCents, currency, "code"),
          formatMoney(remaining(inv), currency, "code"),
          INVOICE_STATUS[effectiveStatus(inv, today)],
        ]),
      };
    },
  },
  payments: {
    permission: "finance:read",
    async build(db, principal, params) {
      const scope = await financeStudentScope(db, principal);
      if (!scope.all) throw new ForbiddenError("finance:read");
      const currency = await getSchoolCurrency(principal.schoolId);
      const period = isPeriod(params.get("period") ?? undefined) ? params.get("period")! : undefined;
      const level = params.get("level") ?? undefined;
      const payments = await db.payment.findMany({
        where: { deletedAt: null },
        orderBy: { paidAt: "desc" },
        include: {
          student: { select: { firstName: true, lastName: true, profile: { select: { level: true, monthlyFeeCents: true } } } },
          recordedBy: { select: { firstName: true, lastName: true } },
        },
      });
      const filtered = payments.filter(
        (p) =>
          (!period || (p.period ?? periodOf(localParts(p.paidAt).date)) === period) &&
          (!level || p.student.profile?.level === level),
      );
      return {
        headers: ["Date", "Élève", "Niveau", "Mois", "Type", "Description", "Mode", `Montant (${currency})`, "Référence", "Tarif perso", "Enregistré par"],
        rows: filtered.map((p) => [
          localParts(p.paidAt).date, `${p.student.lastName} ${p.student.firstName}`, p.student.profile?.level ?? "",
          p.period ?? periodOf(localParts(p.paidAt).date), p.kind === "OTHER" ? "Autre frais" : "Scolarité", p.description,
          METHOD[p.method], amountCell(p.amountCents, currency), p.reference ?? p.id,
          p.student.profile?.monthlyFeeCents != null ? "Oui" : "Non",
          `${p.recordedBy.firstName} ${p.recordedBy.lastName}`,
        ]),
      };
    },
  },
  collections: {
    // Monthly collection sheet for manual cash-in: who owes what this month, already paid, left to collect.
    permission: "finance:write",
    async build(db, principal, params) {
      const scope = await financeStudentScope(db, principal);
      if (!scope.all || !principal.schoolId) throw new ForbiddenError("finance:write");
      const period = isPeriod(params.get("period") ?? undefined) ? params.get("period")! : periodOf(localParts(new Date()).date);
      const level = params.get("level") ?? undefined;
      const sheet = await buildCollectionSheet(principal.schoolId, period, level);
      return { headers: sheet.headers, rows: sheet.rows };
    },
  },
  attendance: {
    permission: "attendance:write",
    async build(db, principal, params) {
      const level = params.get("level") ?? undefined;
      // A teacher exports only the roll calls they took or teach, as on the attendance page.
      const own = principal.role === "TEACHER" ? { OR: [{ recorderId: principal.userId }, { teacherId: principal.userId }] } : {};
      const records = await db.attendanceRecord.findMany({
        where: level || principal.role === "TEACHER" ? { session: { ...(level ? { level } : {}), ...own } } : {},
        orderBy: [{ date: "desc" }],
        include: {
          student: { select: { firstName: true, lastName: true } },
          session: { select: { level: true, subject: true } },
        },
      });
      return {
        headers: ["Date", "Élève", "Classe", "Matière", "Statut"],
        rows: records.map((r) => [
          r.date, `${r.student.lastName} ${r.student.firstName}`, r.session?.level ?? "",
          r.session?.subject ?? "", ATTENDANCE[r.status],
        ]),
      };
    },
  },
  curriculum: {
    permission: "homework:read",
    async build(db, principal, params) {
      const level = params.get("level") ?? undefined;
      const readable = await readableLevels(db, principal);
      const chapters = await db.curriculumChapter.findMany({
        where: { deletedAt: null, level: level ? (readable.includes(level) ? level : { in: [] }) : { in: readable } },
        orderBy: [{ level: "asc" }, { subject: "asc" }, { position: "asc" }],
      });
      return {
        headers: ["Classe", "Matière", "N°", "Chapitre", "Terminé", "Terminé le"],
        rows: chapters.map((c) => [
          c.level, c.subject, c.position, c.title, c.completedAt ? "Oui" : "Non", c.completedAt,
        ]),
      };
    },
  },
  users: {
    permission: "user:manage",
    async build(db, _principal, params) {
      const role = params.get("role") ?? undefined;
      const status = params.get("status") ?? undefined;
      const query = params.get("q")?.trim().slice(0, 80);
      const users = await db.user.findMany({
        where: {
          deletedAt: null,
          ...(isRole(role) ? { role } : {}),
          ...(status === "active" ? { isActive: true } : status === "inactive" ? { isActive: false } : {}),
          ...(query
            ? {
                OR: [
                  { firstName: { contains: query, mode: "insensitive" as const } },
                  { lastName: { contains: query, mode: "insensitive" as const } },
                  { email: { contains: query, mode: "insensitive" as const } },
                ],
              }
            : {}),
        },
        orderBy: [{ role: "asc" }, { lastName: "asc" }],
        select: { firstName: true, lastName: true, email: true, phone: true, role: true, specialty: true, isActive: true, createdAt: true },
      });
      return {
        headers: ["Nom", "Prénom", "E-mail", "Téléphone", "Rôle", "Spécialité", "Statut", "Créé le"],
        rows: users.map((u) => [
          u.lastName, u.firstName, u.email, u.phone ?? "", ROLE_LABELS[u.role], u.specialty ?? "",
          u.isActive ? "Actif" : "Inactif", u.createdAt,
        ]),
      };
    },
  },
  timetable: {
    permission: "user:manage",
    async build(db, _principal, params) {
      const level = params.get("level") ?? undefined;
      const slots = await db.timetableSlot.findMany({
        where: { studentId: null, level: { not: null }, ...(level ? { level } : {}) },
        orderBy: [{ level: "asc" }, { weekday: "asc" }, { startTime: "asc" }],
        include: { teacher: { select: { firstName: true, lastName: true } } },
      });
      // When empty, still return the header so the file serves as an import template.
      return {
        headers: ["Classe", "Jour", "Début", "Fin", "Matière", "Enseignant", "Salle"],
        rows: slots.map((s) => [
          s.level, WEEKDAY_LABELS[s.weekday - 1], s.startTime, s.endTime, s.subject,
          s.teacher ? `${s.teacher.firstName} ${s.teacher.lastName}` : "", s.room ?? "",
        ]),
      };
    },
  },
  audit: {
    permission: "audit:read",
    async build(_db, principal) {
      const logs = await prisma.auditLog.findMany({
        where: principal.role === "SUPER_ADMIN" ? {} : { schoolId: principal.schoolId },
        orderBy: { seq: "desc" },
        take: 5000,
      });
      const names = await actorNames(logs.map((l) => l.actorId));
      return {
        headers: ["Date", "Action", "Auteur", "Rôle", "Ressource", "ID ressource", "Résultat", "Sévérité", "IP"],
        rows: logs.map((l) => [
          l.createdAt.toISOString(), l.action, (l.actorId && names.get(l.actorId)) || "", l.actorRole ?? "", l.resource, l.resourceId ?? "",
          l.outcome, severityOf(l.metadata), l.ip ?? "",
        ]),
      };
    },
  },
  logbook: {
    permission: "homework:read",
    async build(db, principal, params) {
      const level = params.get("level") ?? undefined;
      const subject = params.get("subject") ?? undefined;
      const readable = await readableLevels(db, principal);
      const entries = await db.logbookEntry.findMany({
        where: {
          deletedAt: null,
          level: level ? (readable.includes(level) ? level : { in: [] }) : { in: readable },
          ...(subject ? { subject } : {}),
        },
        orderBy: [{ date: "desc" }, { startTime: "desc" }],
        include: { teacher: { select: { firstName: true, lastName: true } } },
      });
      return {
        headers: ["Date", "Classe", "Matière", "Titre", "Contenu", "Devoirs", "À rendre le", "Enseignant"],
        rows: entries.map((e) => [
          e.date, e.level, e.subject, e.title, e.content, e.homework ?? "", e.homeworkDue,
          `${e.teacher.lastName} ${e.teacher.firstName}`,
        ]),
      };
    },
  },
};

export async function GET(req: Request, { params }: { params: Promise<{ resource: string }> }) {
  const name = (await params).resource;
  const resource = RESOURCES[name];
  if (!resource) return new Response("Not found", { status: 404 });

  let principal: Principal;
  let headers: string[];
  let rows: unknown[][];
  try {
    principal = await requirePermission(resource.permission);
    const search = new URL(req.url).searchParams;
    ({ headers, rows } = await resource.build(tenantPrisma(principal), principal, search));
  } catch (err) {
    if (err instanceof ForbiddenError) return new Response("Forbidden", { status: 403 });
    throw err;
  }

  await container().audit.record({
    schoolId: principal.schoolId, actorId: principal.userId, actorRole: principal.role,
    action: "data.export", resource: name, resourceId: `${rows.length} lignes`, outcome: "SUCCESS",
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: req.headers.get("user-agent"),
  });

  const date = localParts(new Date()).date;
  return new Response(toCsv(headers, rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${name}-${date}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
