import { describe, expect, it, vi } from "vitest";
import { createReplayRoute } from "@/core/application/replay-route";

type Result = Parameters<ReturnType<typeof createReplayRoute>>[0] extends (b: unknown) => Promise<infer R> ? R : never;

function setup({ userId = "teacher-a" as string | null, result = { ok: true } as Result } = {}) {
  const deps = {
    getPrincipal: async () => (userId ? { userId } : null),
    claimKey: vi.fn(async () => true),
    releaseKey: vi.fn(async () => {}),
  };
  const action = vi.fn(async () => result);
  const post = createReplayRoute(deps)(action);
  const send = (headers: Record<string, string> = {}) =>
    post(new Request("https://app.test/api/x", { method: "POST", headers, body: JSON.stringify({ level: "3e" }) }));
  return { deps, action, send };
}

describe("offline replay route", () => {
  it("answers 401 without claiming the key when signed out", async () => {
    const { deps, action, send } = setup({ userId: null });
    expect((await send({ "Idempotency-Key": "k" })).status).toBe(401);
    expect(deps.claimKey).not.toHaveBeenCalled();
    expect(action).not.toHaveBeenCalled();
  });

  it("never saves an entry under another account", async () => {
    const { action, send } = setup({ userId: "teacher-b" });
    expect((await send({ "X-Outbox-Owner": "teacher-a" })).status).toBe(409);
    expect(action).not.toHaveBeenCalled();
  });

  it("passes on when the entry was typed", async () => {
    const { action, send } = setup();
    const typed = Date.parse("2026-12-07T08:05:00Z");
    expect((await send({ "X-Outbox-Owner": "teacher-a", "X-Captured-At": String(typed) })).status).toBe(200);
    expect(action).toHaveBeenCalledWith({ level: "3e", capturedAt: "2026-12-07T08:05:00.000Z" });
  });

  it.each([
    [{ ok: true, data: { status: "matricule_taken" } }, 422],
    [{ ok: false, error: { code: "FORBIDDEN", message: "no" } }, 422],
    [{ ok: false, error: { code: "INTERNAL", message: "boom" } }, 500],
    [{ ok: false, error: { code: "UNAUTHENTICATED", message: "expired" } }, 401],
  ] as [Result, number][])("frees the key when nothing was saved (%j)", async (result, status) => {
    const { deps, send } = setup({ result });
    expect((await send({ "Idempotency-Key": "k" })).status).toBe(status);
    expect(deps.releaseKey).toHaveBeenCalledWith("k");
  });
});
