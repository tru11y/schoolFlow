"use client";

import { useEffect, useState } from "react";
import { CHANGED_EVENT, discard, flushOutbox, listOutbox, setOutboxOwner, type OutboxItem } from "./outbox";

const LABELS: Record<string, string> = {
  "/api/attendance/take": "Appel",
  "/api/logbook/save": "Séance",
  "/api/students/create": "Inscription",
  "/api/students/update": "Fiche élève",
  "/api/timetable/slot/save": "Créneau",
  "/api/timetable/slot/delete": "Suppression de créneau",
};

function describe(item: OutboxItem): string {
  const body = (item.body ?? {}) as { level?: string; firstName?: string; lastName?: string; subject?: string };
  const detail = [body.firstName, body.lastName, body.level, body.subject].filter(Boolean).join(" ");
  const when = new Date(item.createdAt).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });
  return `${LABELS[item.url] ?? "Saisie"}${detail ? ` ${detail}` : ""} · ${when}`;
}

/**
 * Vide la file hors-ligne au chargement, au retour du réseau et sur demande du service worker,
 * et montre ce qui n'est pas encore enregistré sur le serveur.
 */
export function OutboxSync({ userId }: { userId: string }) {
  const [items, setItems] = useState<OutboxItem[]>([]);

  useEffect(() => {
    setOutboxOwner(userId);
    const refresh = () => {
      listOutbox().then(setItems).catch(() => {});
    };
    const run = () => {
      flushOutbox().then(refresh).catch(() => {});
    };
    run();
    window.addEventListener("online", run);
    window.addEventListener(CHANGED_EVENT, refresh);
    const onMsg = (e: MessageEvent) => {
      if (e.data === "flush-outbox") run();
    };
    navigator.serviceWorker?.addEventListener("message", onMsg);
    return () => {
      window.removeEventListener("online", run);
      window.removeEventListener(CHANGED_EVENT, refresh);
      navigator.serviceWorker?.removeEventListener("message", onMsg);
    };
  }, [userId]);

  if (items.length === 0) return null;
  const mine = items.filter((i) => !i.owner || i.owner === userId);
  const waiting = mine.filter((i) => !i.refused);
  const refused = mine.filter((i) => i.refused);
  const others = items.length - mine.length;

  return (
    <aside role="status" className="fixed inset-x-4 bottom-4 z-40 mx-auto grid max-h-[50dvh] max-w-md gap-2 overflow-y-auto rounded-3xl bg-raised p-4 text-sm text-ink shadow-soft ring-1 ring-ink/15">
      {waiting.length > 0 ? (
        <div className="flex items-center justify-between gap-3">
          <p>{waiting.length} saisie(s) pas encore envoyée(s).</p>
          <button type="button" onClick={() => void flushOutbox()} className="min-h-9 rounded-xl bg-accent px-3 font-medium text-canvas">Réessayer</button>
        </div>
      ) : null}
      {refused.map((item) => (
        <div key={item.id} className="flex items-center justify-between gap-3">
          <p><span className="text-danger">Non enregistrée :</span> {describe(item)}. {item.refused}</p>
          <button type="button" onClick={() => void discard(item.id)} className="min-h-9 rounded-xl bg-surface px-3">Abandonner</button>
        </div>
      ))}
      {others > 0 ? <p className="text-ink/70">{others} saisie(s) d&apos;un autre compte attendent que cette personne se reconnecte.</p> : null}
    </aside>
  );
}
