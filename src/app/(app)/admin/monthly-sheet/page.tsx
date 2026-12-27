import { localParts } from "@/core/domain/attendance/policy";
import { periodOf } from "@/core/domain/finance/billing";
import { isMonth } from "@/core/domain/roster/monthly-sheet";
import { loadMonthlySheet } from "@/infrastructure/roster/monthly-sheet";
import { listLevels } from "@/infrastructure/db/levels";
import { tenantPrisma } from "@/infrastructure/db/tenant-prisma";
import { requirePagePermission } from "@/presentation/auth/guards";
import { PageTitle } from "@/presentation/components/ui";
import { SheetPreview } from "./sheet-preview";

export default async function MonthlySheetPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; level?: string }>;
}) {
  const principal = await requirePagePermission("user:manage");
  const params = await searchParams;
  const month = isMonth(params.month) ? params.month : periodOf(localParts(new Date()).date);
  const levels = await listLevels(tenantPrisma(principal));
  const level = levels.find((l) => l.name === params.level)?.name ?? null;
  const sheet = await loadMonthlySheet(principal, month, level);

  const field =
    "min-h-11 rounded-2xl bg-surface px-4 py-2 text-sm outline-none ring-1 ring-ink/15 focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <>
      <PageTitle title="Fiche mensuelle par niveau" subtitle="Liste à imprimer : présences, paiements et inscriptions sur place" />

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-xs text-ink/70">
          Mois
          <input type="month" name="month" defaultValue={month} required className={field} />
        </label>
        <label className="grid gap-1 text-xs text-ink/70">
          Niveau
          <select name="level" defaultValue={level ?? ""} className={field}>
            <option value="">Tous les niveaux</option>
            {levels.map((l) => (
              <option key={l.id} value={l.name}>{l.name}</option>
            ))}
          </select>
        </label>
        <button className={`${field} bg-raised hover:bg-surface`}>Afficher</button>
      </form>

      <SheetPreview key={`${month}|${level ?? ""}`} sheet={sheet} level={level} />
    </>
  );
}
