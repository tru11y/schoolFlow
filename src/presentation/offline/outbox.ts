"use client";

// File d'attente hors-ligne : des requêtes POST idempotentes stockées en
// IndexedDB puis rejouées au retour du réseau (ici + Background Sync côté SW).
// Une saisie n'est effacée que lorsque le serveur confirme l'avoir enregistrée.

export const DB_NAME = "schoolflow";
export const STORE = "outbox";
export const SYNC_TAG = "outbox-flush";
export const CHANGED_EVENT = "outbox-changed";
const LOCK = "schoolflow-outbox";

export interface OutboxItem {
  id: string;
  url: string;
  body: unknown;
  createdAt: number;
  /** Account that typed the entry; the server refuses to save it under another one. */
  owner?: string;
  /** Set when the server rejected the entry: it is kept for the user to see, not resent. */
  refused?: string;
}

let currentOwner: string | undefined;
export const setOutboxOwner = (userId: string) => {
  currentOwner = userId;
};

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const r = fn(db.transaction(STORE, mode).objectStore(STORE));
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      }),
  );
}

const changed = () => window.dispatchEvent(new Event(CHANGED_EVENT));

export async function enqueue(url: string, body: unknown): Promise<OutboxItem> {
  const item: OutboxItem = { id: crypto.randomUUID(), url, body, createdAt: Date.now(), owner: currentOwner };
  await tx("readwrite", (s) => s.add(item));
  changed();
  await requestBackgroundSync();
  return item;
}

/**
 * Exécute l'action en ligne ; hors-ligne (ou sur échec réseau) met la requête en
 * file pour rejeu via `url`. `queued: true` → enregistré localement, à synchroniser.
 */
export async function runOrQueue<R>(
  url: string,
  payload: unknown,
  run: () => Promise<R>,
): Promise<{ queued: true } | { queued: false; res: R }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    await enqueue(url, payload);
    return { queued: true };
  }
  try {
    return { queued: false, res: await run() };
  } catch {
    await enqueue(url, payload);
    return { queued: true };
  }
}

export const listOutbox = () => tx<OutboxItem[]>("readonly", (s) => s.getAll());
export const discard = async (id: string) => {
  await tx("readwrite", (s) => s.delete(id));
  changed();
};

export type Verdict = { kind: "sent" | "signed-out" | "keep" } | { kind: "refused"; message: string };

/** What a replay response means for the queued copy. Mirrored in public/sw.js. */
export async function judge(res: Response): Promise<Verdict> {
  if (res.status === 401) return { kind: "signed-out" };
  let body: { ok?: boolean; error?: { message?: string } };
  try {
    body = await res.json();
  } catch {
    return { kind: "keep" }; // not our API (login page, proxy error, captive portal…)
  }
  if (res.ok && body?.ok === true) return { kind: "sent" };
  if ((res.status === 400 || res.status === 422) && body?.ok === false) {
    return { kind: "refused", message: body.error?.message ?? "Refusée par le serveur." };
  }
  return { kind: "keep" };
}

async function send(): Promise<number> {
  let sent = 0;
  for (const it of (await listOutbox()).sort((a, b) => a.createdAt - b.createdAt)) {
    if (it.refused) continue;
    let res: Response;
    try {
      res = await fetch(it.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": it.id,
          "X-Captured-At": String(it.createdAt),
          ...(it.owner ? { "X-Outbox-Owner": it.owner } : {}),
        },
        body: JSON.stringify(it.body),
        credentials: "same-origin",
        redirect: "manual",
      });
    } catch {
      break; // réseau indisponible : on garde le reste pour plus tard
    }
    const verdict = await judge(res);
    if (verdict.kind === "signed-out") break;
    if (verdict.kind === "sent") {
      await tx("readwrite", (s) => s.delete(it.id));
      sent++;
    } else if (verdict.kind === "refused") {
      await tx("readwrite", (s) => s.put({ ...it, refused: verdict.message }));
    }
  }
  return sent;
}

/** Rejoue la file. Un verrou évite que la page et le service worker envoient en même temps. */
export async function flushOutbox(): Promise<{ sent: number; left: number }> {
  let sent = 0;
  if (navigator.onLine !== false) {
    sent = navigator.locks ? await navigator.locks.request(LOCK, send) : await send();
    changed();
  }
  return { sent, left: (await listOutbox()).length };
}

async function requestBackgroundSync() {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    // @ts-expect-error sync non typé dans lib.dom
    await reg?.sync?.register(SYNC_TAG);
  } catch {
    /* Background Sync indisponible : le flush au retour du réseau prend le relais. */
  }
}
