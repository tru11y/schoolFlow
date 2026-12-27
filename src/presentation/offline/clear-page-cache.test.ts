import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clearPageCache } from "./clear-page-cache";

describe("clearPageCache", () => {
  it("drops cached pages from every version and keeps the app shell", async () => {
    const names = new Set(["sf-v3-pages", "sf-v4-pages", "sf-v4-static"]);
    await clearPageCache({ keys: async () => [...names], delete: async (name) => names.delete(name) });
    expect([...names]).toEqual(["sf-v4-static"]);
  });

  it("matches the cache name the service worker writes pages to", () => {
    expect(readFileSync(join(process.cwd(), "public/sw.js"), "utf8")).toContain("const PAGES = `${VERSION}-pages`;");
  });
});
