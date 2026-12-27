// Service worker SchoolFlow — cache app-shell + offline (lecture seule).
// L'écriture hors-ligne (outbox) est gérée côté app via IndexedDB, pas ici.
const VERSION = "sf-v5";
const OUTBOX_DB = "schoolflow";
const OUTBOX_STORE = "outbox";
const SYNC_TAG = "outbox-flush";
const STATIC = `${VERSION}-static`;
const PAGES = `${VERSION}-pages`;
const OFFLINE_URL = "/offline";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(STATIC).then((c) => c.addAll([OFFLINE_URL, "/manifest.webmanifest", "/icon.svg"])).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "skipWaiting") self.skipWaiting();
});

// --- File hors-ligne (outbox) : rejeu via Background Sync, même app fermée ---
self.addEventListener("sync", (event) => {
  if (event.tag === SYNC_TAG) event.waitUntil(flushOutbox());
});

function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(OUTBOX_DB, 1);
    r.onupgradeneeded = () => {
      if (!r.result.objectStoreNames.contains(OUTBOX_STORE)) r.result.createObjectStore(OUTBOX_STORE, { keyPath: "id" });
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function idbAll(db) {
  return new Promise((resolve, reject) => {
    const r = db.transaction(OUTBOX_STORE, "readonly").objectStore(OUTBOX_STORE).getAll();
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function idbDel(db, id) {
  return new Promise((resolve) => {
    const r = db.transaction(OUTBOX_STORE, "readwrite").objectStore(OUTBOX_STORE).delete(id);
    r.onsuccess = r.onerror = () => resolve();
  });
}

function idbPut(db, item) {
  return new Promise((resolve) => {
    const r = db.transaction(OUTBOX_STORE, "readwrite").objectStore(OUTBOX_STORE).put(item);
    r.onsuccess = r.onerror = () => resolve();
  });
}

// Mêmes règles que src/presentation/offline/outbox.ts : effacer seulement ce qui est enregistré.
async function judge(res) {
  if (res.status === 401) return { kind: "signed-out" };
  let body;
  try {
    body = await res.json();
  } catch {
    return { kind: "keep" };
  }
  if (res.ok && body?.ok === true) return { kind: "sent" };
  if ((res.status === 400 || res.status === 422) && body?.ok === false) {
    return { kind: "refused", message: body.error?.message ?? "Refusée par le serveur." };
  }
  return { kind: "keep" };
}

async function send() {
  const db = await idb();
  const items = (await idbAll(db)).sort((a, b) => a.createdAt - b.createdAt);
  for (const it of items) {
    if (it.refused) continue;
    let res;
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
      break; // toujours hors ligne : SyncManager relancera
    }
    const verdict = await judge(res);
    if (verdict.kind === "signed-out") break;
    if (verdict.kind === "sent") await idbDel(db, it.id);
    else if (verdict.kind === "refused") await idbPut(db, { ...it, refused: verdict.message });
  }
}

async function flushOutbox() {
  if (self.navigator.locks) await self.navigator.locks.request("schoolflow-outbox", send);
  else await send();
  const clients = await self.clients.matchAll();
  clients.forEach((c) => c.postMessage("flush-outbox"));
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return; // POST (server actions / API) : jamais interceptés
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Assets immuables Next → cache-first.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icon")) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request).then((res) => put(STATIC, request, res))),
    );
    return;
  }

  // Navigations (pages) → network-first, repli cache puis page offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => put(PAGES, request, res))
        .catch(() => caches.match(request).then((hit) => hit || caches.match(OFFLINE_URL))),
    );
    return;
  }

  // Autres GET (data RSC, images) → network-first : le cache ne sert que hors ligne.
  // Servir le cache d'abord affichait les montants d'avant la dernière écriture.
  event.respondWith(
    fetch(request)
      .then((res) => put(PAGES, request, res))
      .catch(() => caches.match(request).then((hit) => hit || Response.error())),
  );
});

function put(cacheName, request, response) {
  if (response && response.ok && response.type === "basic") {
    const clone = response.clone();
    caches.open(cacheName).then((c) => c.put(request, clone));
  }
  return response;
}
