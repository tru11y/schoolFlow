import { z } from "zod";
import { localParts } from "@/core/domain/attendance/policy";
import type { Principal } from "@/core/domain/auth/principal";
import { ForbiddenError } from "@/core/domain/errors";
import { collectionReference, type CollectionPdfData } from "@/core/domain/finance/collection-pdf";
import { CURRENCIES } from "@/core/domain/finance/money";
import { decodeLogoDataUrl } from "@/core/domain/school/logo";
import { loadCollectionRows } from "@/infrastructure/billing/collection-pdf-data";
import { prisma } from "@/infrastructure/db/prisma";
import { getSchoolCurrency } from "@/infrastructure/db/school";
import { container } from "@/presentation/auth/container";
import { requirePermission } from "@/presentation/auth/guards";

const input = z.object({
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  level: z.string().trim().min(1).max(80).nullable(),
});

/**
 * Data of the printable collection sheet; the PDF itself is drawn in the browser.
 * POST because each call issues a new reference number and is audited, and so that the
 * service worker never caches (or replays stale) student balances.
 */
export async function POST(req: Request) {
  let principal: Principal;
  try {
    principal = await requirePermission("finance:write");
  } catch (err) {
    if (err instanceof ForbiddenError) return new Response("Forbidden", { status: 403 });
    throw err;
  }
  const { schoolId } = principal;
  if (!schoolId) return new Response("Forbidden", { status: 403 });

  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return new Response("Bad request", { status: 400 });
  const { period, level } = parsed.data;

  const [school, cashier, currency, rows, issuedBefore] = await Promise.all([
    prisma.school.findUniqueOrThrow({ where: { id: schoolId }, select: { name: true, tagline: true, address: true, phone: true, logoDataUrl: true } }),
    prisma.user.findUnique({ where: { id: principal.userId }, select: { firstName: true, lastName: true } }),
    getSchoolCurrency(schoolId),
    loadCollectionRows(schoolId, period, level),
    prisma.auditLog.count({ where: { schoolId, action: "data.export", resource: "collection-pdf", resourceId: period } }),
  ]);
  const reference = collectionReference(period, issuedBefore + 1);

  await container().audit.record({
    schoolId, actorId: principal.userId, actorRole: principal.role,
    action: "data.export", resource: "collection-pdf", resourceId: period, outcome: "SUCCESS",
    metadata: { reference, level: level ?? "all", rows: rows.length },
    ip: req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null, userAgent: req.headers.get("user-agent"),
  });

  const data: CollectionPdfData = {
    school: { ...school, logoDataUrl: school.logoDataUrl && decodeLogoDataUrl(school.logoDataUrl) ? school.logoDataUrl : null },
    reference,
    issuedOn: localParts(new Date()).date,
    period,
    level,
    cashier: cashier ? `${cashier.firstName} ${cashier.lastName}` : "",
    currencyCode: currency,
    exponent: CURRENCIES[currency].exponent,
    rows,
  };
  return Response.json(data, { headers: { "Cache-Control": "private, no-store" } });
}
