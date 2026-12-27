import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { judge, type Verdict } from "./outbox";

/** The service worker cannot import modules, so it carries its own copy of `judge`. */
function workerJudge(): (res: Response) => Promise<Verdict> {
  const context: Record<string, unknown> = { self: { addEventListener: () => {} } };
  runInNewContext(readFileSync(join(process.cwd(), "public/sw.js"), "utf8"), context);
  return context.judge as (res: Response) => Promise<Verdict>;
}

const json = (status: number, body: unknown) => Response.json(body, { status });

describe.each([
  ["page", judge],
  ["service worker", workerJudge()],
])("what the %s does with a queued entry", (_name, decide) => {
  const kind = async (res: Response) => (await decide(res)).kind;

  it("deletes it only when the server confirms it was saved", async () => {
    expect(await kind(json(200, { ok: true }))).toBe("sent");
    expect(await kind(new Response("<html>Connexion</html>", { status: 200 }))).toBe("keep");
  });

  it("keeps it when signed out, on another account or on a server error", async () => {
    expect(await kind(json(401, { ok: false }))).toBe("signed-out");
    expect(await kind(json(409, { ok: false }))).toBe("keep");
    expect(await kind(json(500, { ok: false }))).toBe("keep");
    expect(await kind(new Response("Too many", { status: 429 }))).toBe("keep");
  });

  it("marks it refused, with the reason, when the server rejects it", async () => {
    const verdict = await decide(json(422, { ok: false, error: { message: "Matricule déjà utilisé." } }));
    expect({ ...verdict }).toEqual({ kind: "refused", message: "Matricule déjà utilisé." });
  });
});
