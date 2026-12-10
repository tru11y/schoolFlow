import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

type Reply = { ok: boolean; type: string; body: string; clone(): Reply };
const reply = (body: string): Reply => ({ ok: true, type: "basic", body, clone: () => reply(body) });

/** Runs public/sw.js against a fake browser and returns what it answers to a background data GET. */
async function answer({ cached, network }: { cached?: string; network: string | null }) {
  const listeners: Record<string, (e: unknown) => void> = {};
  runInNewContext(readFileSync(join(process.cwd(), "public/sw.js"), "utf8"), {
    URL,
    Response: { error: () => reply("network-error") },
    self: { location: { origin: "https://app.test" }, addEventListener: (n: string, f: (e: unknown) => void) => (listeners[n] = f) },
    caches: {
      match: async () => (cached ? reply(cached) : undefined),
      open: async () => ({ put: async () => {} }),
    },
    fetch: async () => {
      if (network === null) throw new Error("offline");
      return reply(network);
    },
  });
  let response: Promise<Reply> | undefined;
  listeners.fetch!({
    request: { method: "GET", url: "https://app.test/compta/pay?_rsc=1", mode: "cors" },
    respondWith: (r: Promise<Reply>) => (response = r),
  });
  return (await response!).body;
}

describe("service worker data requests", () => {
  it("prefers fresh data over the cached copy", async () => {
    expect(await answer({ cached: "old balance", network: "new balance" })).toBe("new balance");
  });
  it("falls back to the cached copy when offline", async () => {
    expect(await answer({ cached: "old balance", network: null })).toBe("old balance");
  });
  it("fails cleanly when offline with nothing cached", async () => {
    expect(await answer({ network: null })).toBe("network-error");
  });
});
