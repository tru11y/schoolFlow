"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { formatMoney, type CurrencyCode } from "@/core/domain/finance/money";
import { generateInvoices } from "./actions";

/** Manual run of the monthly billing job. Safe to repeat: a student is billed once per month. */
export function GenerateInvoices({ month, currency }: { month: string; currency: CurrencyCode }) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [pending, start] = useTransition();
  const [feedback, setFeedback] = useState<{ tone: "ok" | "error"; lines: string[] } | null>(null);

  const run = () =>
    start(async () => {
      setFeedback(null);
      const res = await generateInvoices({});
      if (!res.ok) return setFeedback({ tone: "error", lines: [res.error.message] });
      const { created, alreadyBilled, skippedNoFee, carriedOverCents } = res.data;
      setFeedback({
        tone: "ok",
        lines: [
          `${created} facture(s) créée(s).`,
          `${alreadyBilled} élève(s) déjà facturé(s) ce mois-ci.`,
          ...(skippedNoFee > 0 ? [`${skippedNoFee} élève(s) sans mensualité configurée : non facturé(s).`] : []),
          ...(carriedOverCents > 0 ? [`Arriérés ajoutés aux nouvelles factures : ${formatMoney(carriedOverCents, currency)}.`] : []),
        ],
      });
      router.refresh();
    });

  const done = feedback?.tone === "ok";

  return (
    <>
      <button
        onClick={() => {
          setFeedback(null);
          dialog.current?.showModal();
        }}
        className="min-h-11 rounded-2xl bg-raised px-5 font-medium outline-none transition focus-visible:ring-2 focus-visible:ring-accent active:scale-95"
      >
        Générer les factures
      </button>
      <dialog
        ref={dialog}
        onClick={(e) => e.target === dialog.current && dialog.current?.close()}
        className="m-auto w-full max-w-md rounded-3xl bg-surface p-0 text-left text-ink shadow-soft backdrop:bg-black/60"
      >
        <div className="grid gap-4 p-6">
          <h2 className="text-lg font-semibold">Factures de {month}</h2>
          <p className="text-sm">
            Une facture est créée pour chaque élève actif pas encore facturé ce mois-ci. Les impayés précédents y sont
            ajoutés et les avances déjà versées en sont déduites.
          </p>
          {feedback ? (
            <ul role={done ? "status" : "alert"} className={`grid gap-1 text-sm ${done ? "text-mint" : "text-danger"}`}>
              {feedback.lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          ) : null}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 rounded-2xl bg-raised px-5 outline-none focus-visible:ring-2 focus-visible:ring-accent">
              {done ? "Fermer" : "Annuler"}
            </button>
            {done ? null : (
              <button type="button" onClick={run} disabled={pending} className="min-h-11 rounded-2xl bg-accent px-5 font-medium text-canvas outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-60">
                {pending ? "Génération…" : "Générer"}
              </button>
            )}
          </div>
        </div>
      </dialog>
    </>
  );
}
