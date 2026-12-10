import Link from "next/link";
import { notFound } from "next/navigation";
import { loadAttendanceSheet } from "@/core/application/attendance/sheet";
import { tenantPrisma } from "@/infrastructure/db/tenant-prisma";
import { requirePagePermission } from "@/presentation/auth/guards";
import { AttendanceSheetDocument } from "@/presentation/components/attendance-sheet";
import { PageTitle } from "@/presentation/components/ui";

export const metadata = { title: "Feuille de présence · SchoolFlow" };

export default async function AttendanceSheetPage({ params }: { params: Promise<{ id: string }> }) {
  const principal = await requirePagePermission("attendance:write");
  const { id } = await params;
  const sheet = await loadAttendanceSheet(tenantPrisma(principal), principal, id);
  if (!sheet) notFound();

  return (
    <>
      <Link href="/absences" className="mb-4 inline-block text-sm text-ink/70 hover:text-ink">← Présences</Link>
      <PageTitle title="Feuille de présence" subtitle={`${sheet.level} · ${sheet.subject ?? "Hors emploi du temps"}`} />
      {/* The sheet keeps its A4 width: small screens scroll it sideways. */}
      <div className="overflow-x-auto">
        <div className="mx-auto w-fit shadow-soft ring-1 ring-ink/10">
          <AttendanceSheetDocument sheet={sheet} generatedAt={new Date()} />
        </div>
      </div>
    </>
  );
}
