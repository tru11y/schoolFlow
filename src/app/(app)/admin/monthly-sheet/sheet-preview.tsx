"use client";

import { useState } from "react";
import {
  BLANK_ROWS,
  DEFAULT_OPTIONS,
  monthLabel,
  optionParams,
  sessionHeadings,
  type MonthlySheet,
  type SessionMode,
  type SheetOptions,
} from "@/core/domain/roster/monthly-sheet";

const SESSION_LABELS: Record<SessionMode, string> = { weeks: "4 semaines (S1–S4)", boxes: "12 séances", none: "Aucune" };
const TOGGLES = [
  { key: "subjects", label: "Matières" },
  { key: "tutors", label: "Enseignant(s)" },
  { key: "payment", label: "Paiement et solde" },
  { key: "parent", label: "Nom du parent" },
  { key: "phone", label: "Téléphone parent" },
  { key: "notes", label: "Notes" },
] as const;

const CELL = "border border-neutral-400 px-1.5 py-1 align-top";
const Box = () => <span aria-hidden className="mx-auto block size-3.5 border border-black" />;

export function SheetPreview({ sheet, level }: { sheet: MonthlySheet; level: string | null }) {
  const [options, setOptions] = useState<SheetOptions>(DEFAULT_OPTIONS);
  const sessions = sessionHeadings(options.sessions);
  const href = `/api/admin/monthly-sheet?${new URLSearchParams({
    month: sheet.period,
    ...(level ? { level } : {}),
    ...optionParams(options),
  })}`;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 rounded-3xl bg-surface p-4 shadow-soft ring-1 ring-ink/5">
        <label className="flex items-center gap-2 text-sm">
          Séances
          <select
            value={options.sessions}
            onChange={(e) => setOptions({ ...options, sessions: e.target.value as SessionMode })}
            className="min-h-11 rounded-2xl bg-canvas px-3 outline-none ring-1 ring-ink/15 focus-visible:ring-2 focus-visible:ring-accent"
          >
            {Object.entries(SESSION_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        {TOGGLES.map((t) => (
          <label key={t.key} className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={options[t.key]}
              onChange={(e) => setOptions({ ...options, [t.key]: e.target.checked })}
              className="size-4 accent-accent"
            />
            {t.label}
          </label>
        ))}
        {sheet.sections.length > 0 ? (
          <a
            href={href}
            download
            className="ml-auto inline-flex min-h-11 items-center gap-2 rounded-2xl bg-accent px-5 py-3 text-sm font-medium text-canvas outline-none transition focus-visible:ring-2 focus-visible:ring-ink active:scale-95"
          >
            <span aria-hidden>⬇️</span>
            Télécharger le PDF
          </a>
        ) : null}
      </div>

      {sheet.sections.length === 0 ? (
        <p className="rounded-3xl bg-surface p-8 text-center text-sm text-ink/70 shadow-soft">
          Aucun niveau configuré. Créez-en un dans « Niveaux ».
        </p>
      ) : null}

      <div className="grid gap-6">
        {sheet.sections.map((section) => (
          <section key={section.level} aria-label={`Aperçu ${section.level}`} className="overflow-x-auto rounded-xl bg-white p-4 text-black shadow-soft sm:p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-bold">{sheet.schoolName}</h2>
              <p className="font-bold">{monthLabel(sheet.period)}</p>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold">Niveau : {section.level}</p>
              <p className="text-sm font-semibold">
                Inscrits : {section.students.length} élève{section.students.length > 1 ? "s" : ""}
              </p>
            </div>
            {options.tutors ? <p className="text-sm">Enseignant(s) : {section.tutors.join(", ") || "à renseigner"}</p> : null}

            <table className="mt-3 w-full min-w-[640px] border-collapse text-left text-xs">
              <thead className="bg-neutral-100">
                <tr>
                  <th scope="col" className={CELL}>#</th>
                  <th scope="col" className={CELL}>Nom et prénom</th>
                  {options.subjects ? <th scope="col" className={CELL}>Matières</th> : null}
                  {options.parent || options.phone ? <th scope="col" className={CELL}>Contact parent</th> : null}
                  {sessions.map((s) => <th key={s} scope="col" className={`${CELL} text-center`}>{s}</th>)}
                  {options.payment ? (
                    <>
                      <th scope="col" className={`${CELL} text-center`}>Payé</th>
                      <th scope="col" className={CELL}>Statut / Solde</th>
                    </>
                  ) : null}
                  {options.notes ? <th scope="col" className={`${CELL} min-w-28`}>Notes</th> : null}
                </tr>
              </thead>
              <tbody>
                {[...section.students, ...Array.from({ length: BLANK_ROWS }, () => null)].map((student, i) => (
                  <tr key={student?.id ?? `blank-${i}`} className="h-9">
                    <td className={`${CELL} text-center`}>{i + 1}</td>
                    <td className={`${CELL} font-medium`}>{student?.name}</td>
                    {options.subjects ? <td className={CELL}>{student?.subjects.join(", ")}</td> : null}
                    {options.parent || options.phone ? (
                      <td className={CELL}>
                        {options.parent ? student?.parentName : null}
                        {options.phone && student?.parentPhone ? <span className="block whitespace-nowrap">{student.parentPhone}</span> : null}
                      </td>
                    ) : null}
                    {sessions.map((s) => <td key={s} className={CELL}><Box /></td>)}
                    {options.payment ? (
                      <>
                        <td className={CELL}><Box /></td>
                        <td className={CELL}>
                          {student?.status}
                          {student?.balance ? <span className="block whitespace-nowrap font-medium">{student.balance}</span> : null}
                        </td>
                      </>
                    ) : null}
                    {options.notes ? <td className={CELL} /> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>
    </>
  );
}
