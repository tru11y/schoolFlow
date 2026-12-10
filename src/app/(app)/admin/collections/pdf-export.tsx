"use client";

import { useState } from "react";
import { collectionFileName, type CollectionPdfData } from "@/core/domain/finance/collection-pdf";
import { Card } from "@/presentation/components/ui";

const field = "min-h-11 rounded-2xl bg-canvas px-4 outline-none ring-1 ring-ink/15 focus-visible:ring-2 focus-visible:ring-accent";

async function fetchSheet(period: string, level: string | null): Promise<CollectionPdfData> {
  const res = await fetch("/api/collections/pdf", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ period, level }),
  });
  // An expired session answers 401, or redirects to the login page (HTML, not JSON).
  if (res.status === 401 || res.redirected) throw new Error("Votre session a expiré. Reconnectez-vous puis réessayez.");
  if (res.status === 403) throw new Error("Vous n'avez pas l'autorisation de générer cette feuille.");
  if (!res.ok) throw new Error("Le serveur n'a pas pu préparer la feuille. Réessayez.");
  return (await res.json()) as CollectionPdfData;
}

export function CollectionPdfExport({ currentPeriod, levels }: { currentPeriod: string; levels: string[] }) {
  const [period, setPeriod] = useState(currentPeriod);
  const [level, setLevel] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function generate() {
    setIsGenerating(true);
    setError(null);
    try {
      if (!navigator.onLine) throw new Error("Hors ligne : la feuille a besoin des chiffres à jour.");
      // The PDF library is only downloaded when someone actually asks for a sheet.
      const [data, { generateCollectionPdf }] = await Promise.all([
        fetchSheet(period, level || null),
        import("@/presentation/pdf/generateCollectionPdf"),
      ]);
      generateCollectionPdf(data).save(collectionFileName(data.period, data.level));
    } catch (err) {
      console.error("collection-pdf", err);
      // TypeError = network or script loading failure, with a message meant for developers.
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : "La génération du PDF a échoué. Vérifiez la connexion et réessayez.");
    } finally {
      setIsGenerating(false);
    }
  }

  return (
    <Card className="mb-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void generate();
        }}
        className="flex flex-wrap items-end gap-4"
      >
        <label className="grid gap-1 text-sm">
          Mois de facturation
          <input type="month" required value={period} onChange={(e) => setPeriod(e.target.value)} className={field} />
        </label>
        <label className="grid gap-1 text-sm">
          Classe
          <select value={level} onChange={(e) => setLevel(e.target.value)} className={`${field} min-w-48`}>
            <option value="">Toutes les classes</option>
            {levels.map((name) => (
              <option key={name} value={name}>{name}</option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={isGenerating || !period}
          aria-busy={isGenerating}
          className="min-h-11 rounded-2xl bg-accent px-5 font-medium text-canvas outline-none transition focus-visible:ring-2 focus-visible:ring-ink active:scale-95 disabled:opacity-60"
        >
          {isGenerating ? "Génération…" : "Générer le PDF"}
        </button>
      </form>
      <p className="mt-3 text-xs text-ink/70">Feuille A4 imprimable, avec les chiffres à jour au moment de la génération.</p>
      {error ? <p role="alert" className="mt-2 text-sm text-danger">{error}</p> : null}
    </Card>
  );
}
