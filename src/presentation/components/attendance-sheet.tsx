import { SCHOOL_TZ } from "@/core/domain/attendance/policy";
import type { AttendanceSheet, AttendanceStatusValue } from "@/core/domain/attendance/sheet";

export const SHEET_ID = "attendance-sheet";

const STATUS: Record<AttendanceStatusValue, { label: string; className: string }> = {
  // Weight and fill, not colour: the three stay distinct when printed in black and white.
  PRESENT: { label: "Présent", className: "" },
  ABSENT: { label: "Absent", className: "bg-black font-semibold text-white" },
  LATE: { label: "Retard", className: "border border-black font-semibold" },
};

const day = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString("fr-FR", { dateStyle: "full", timeZone: "UTC" });
const moment = (at: Date) => at.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short", timeZone: SCHOOL_TZ });
const hour = (time: string) => time.replace(":", "h");

const cell = "border border-neutral-800 px-3 py-1.5";

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">{label}</dt>
      <dd className="break-words text-sm font-medium">{value}</dd>
    </div>
  );
}

/**
 * The printable sheet, also the node captured as an image: fixed A4 width (794 px) so a phone
 * and a desktop produce the same document, and fixed colours so dark mode never applies.
 */
export function AttendanceSheetDocument({ sheet, generatedAt }: { sheet: AttendanceSheet; generatedAt: Date }) {
  const { counts, lesson } = sheet;
  return (
    <article id={SHEET_ID} className="w-[794px] bg-white p-10 text-black [color-scheme:light]">
      <header className="flex items-center justify-between gap-4 border-b-2 border-black pb-4">
        <div className="min-w-0">
          <p className="break-words text-sm font-medium text-neutral-700">{sheet.schoolName}</p>
          <h2 className="text-2xl font-bold uppercase tracking-tight">Feuille de présence</h2>
        </div>
        {sheet.logoDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- data URL, must be embedded for the capture
          <img src={sheet.logoDataUrl} alt="" className="max-h-16 max-w-24 object-contain" />
        ) : null}
      </header>

      <dl className="mt-4 grid grid-cols-3 gap-x-6 gap-y-3">
        <Field label="Classe" value={sheet.level} />
        <Field label="Matière" value={sheet.subject ?? "Hors emploi du temps"} />
        <Field label="Date" value={day(sheet.date)} />
        <Field
          label="Horaire"
          value={sheet.startTime && sheet.endTime ? `${hour(sheet.startTime)} - ${hour(sheet.endTime)}` : "Non renseigné"}
        />
        <Field label="Enseignant" value={sheet.tutorName ?? "Non renseigné"} />
        <Field label="Saisi par" value={`${sheet.recorderName}, le ${moment(sheet.submittedAt)}`} />
      </dl>

      <dl className="mt-5 grid grid-cols-4 border border-neutral-800 text-center">
        {[
          ["Total", counts.total],
          ["Présents", counts.present],
          ["Absents", counts.absent],
          ["Retards", counts.late],
        ].map(([label, value]) => (
          <div key={label} className="border-r border-neutral-800 py-2 last:border-r-0">
            <dt className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">{label}</dt>
            <dd className="text-xl font-bold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <table className="mt-5 w-full border-collapse text-sm">
        <thead>
          <tr className="text-left">
            <th scope="col" className={`${cell} w-12`}>N°</th>
            <th scope="col" className={cell}>Élève</th>
            <th scope="col" className={`${cell} w-32 text-center`}>Statut</th>
          </tr>
        </thead>
        <tbody>
          {sheet.students.map((s, i) => (
            <tr key={i}>
              <td className={`${cell} tabular-nums`}>{i + 1}</td>
              <td className={`${cell} break-words`}>{s.name}</td>
              <td className={`${cell} text-center`}>
                <span className={`inline-block min-w-20 px-2 ${STATUS[s.status].className}`}>{STATUS[s.status].label}</span>
              </td>
            </tr>
          ))}
          {sheet.students.length === 0 ? (
            <tr>
              <td colSpan={3} className={`${cell} text-center`}>Aucun élève sur cet appel.</td>
            </tr>
          ) : null}
        </tbody>
      </table>

      <section className="mt-5 border border-neutral-800 p-3 text-sm">
        <h3 className="text-[10px] font-semibold uppercase tracking-wide text-neutral-600">Leçon du jour</h3>
        {lesson ? (
          <>
            <p className="mt-1 break-words font-semibold">{lesson.title}</p>
            <p className="mt-1 whitespace-pre-wrap break-words">{lesson.content}</p>
            {lesson.homework ? (
              <p className="mt-2 whitespace-pre-wrap break-words">
                <span className="font-semibold">Devoirs : </span>
                {lesson.homework}
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-1 text-neutral-600">Non renseignée dans le cahier de texte.</p>
        )}
      </section>

      <footer className="mt-8">
        <div className="grid grid-cols-2 gap-10 text-sm">
          {["Signature de l'enseignant", "Visa de l'administration"].map((label) => (
            <div key={label}>
              <p className="font-medium">{label}</p>
              <div className="mt-12 border-b border-neutral-800" />
            </div>
          ))}
        </div>
        <p className="mt-4 text-[10px] text-neutral-600">Document généré le {moment(generatedAt)}.</p>
      </footer>
    </article>
  );
}
