"use client";

import { useEffect } from "react";

/**
 * Drops the service worker's offline copies of pages and data (names, balances…), which must not
 * outlive the session. The cached app shell (static assets, offline page) is kept.
 */
export async function clearPageCache(store: Pick<CacheStorage, "keys" | "delete">): Promise<void> {
  const keys = await store.keys();
  await Promise.all(keys.filter((key) => key.endsWith("-pages")).map((key) => store.delete(key)));
}

/** Mounted on the sign-in screen, where every sign-out and expired session ends up. */
export function ClearPageCache(): null {
  useEffect(() => {
    if ("caches" in window) void clearPageCache(window.caches).catch(() => {});
  }, []);
  return null;
}
