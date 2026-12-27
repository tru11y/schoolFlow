import { localParts } from "@/core/domain/attendance/policy";
import { periodOf } from "@/core/domain/finance/billing";
import { ForbiddenError } from "@/core/domain/errors";
import type { Principal } from "@/core/domain/auth/principal";
import { isMonth, parseOptions, sheetFileName } from "@/core/domain/roster/monthly-sheet";
import { buildMonthlySheetPdf } from "@/infrastructure/pdf/monthly-sheet-pdf";
import { loadMonthlySheet } from "@/infrastructure/roster/monthly-sheet";
import { container } from "@/presentation/auth/container";
import { requirePermission } from "@/presentation/auth/guards";

/** PDF of the monthly level sheet. Admins only: it carries the full roster and parent phone numbers. */
export async function GET(req: Request) {
  let principal: Principal;
  try {
    principal = await requirePermission("user:manage");
  } catch (err) {
    if (err instanceof ForbiddenError) return new Response("Forbidden", { status: 403 });
    throw err;
  }

  const params = new URL(req.url).searchParams;
  const month = params.get("month") ?? periodOf(localParts(new Date()).date);
  if (!isMonth(month)) return new Response("Invalid month", { status: 400 });
  const level = params.get("level") || null;

  const sheet = await loadMonthlySheet(principal, month, level);
  if (level && !sheet.levels.includes(level)) return new Response("Unknown level", { status: 404 });
  if (sheet.sections.length === 0) return new Response("No level configured", { status: 404 });

  const pdf = await buildMonthlySheetPdf(sheet, parseOptions(params));

  const students = sheet.sections.reduce((sum, s) => sum + s.students.length, 0);
  await container().audit.record({
    schoolId: principal.schoolId, actorId: principal.userId, actorRole: principal.role,
    action: "data.export", resource: "monthly-sheet", resourceId: `${month} · ${students} élèves`, outcome: "SUCCESS",
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: req.headers.get("user-agent"),
  });

  return new Response(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${sheetFileName(level, month)}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
