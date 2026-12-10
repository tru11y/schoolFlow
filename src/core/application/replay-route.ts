type ActionResult = { ok: true; data?: unknown } | { ok: false; error: { code: string; message: string } };
type ActionLike = (body: unknown) => Promise<ActionResult>;

export interface ReplayDeps {
  getPrincipal(): Promise<{ userId: string } | null>;
  claimKey(key: string): Promise<boolean>;
  releaseKey(key: string): Promise<void>;
}

const fail = (status: number, code: string, message: string) => Response.json({ ok: false, error: { code, message } }, { status });

/** Results an action reports as `ok` although nothing was saved. */
const NOT_SAVED: Record<string, string> = { matricule_taken: "Matricule déjà utilisé." };

/** Adds when the entry was typed, so a late replay is not dated at the time it is sent. */
function withCaptureTime(body: unknown, header: string | null): unknown {
  const captured = new Date(Number(header));
  if (!header || Number.isNaN(captured.getTime()) || typeof body !== "object" || body === null) return body;
  return { ...body, capturedAt: captured.toISOString() };
}

/**
 * Turns a Server Action into a POST route the offline queue can replay. Authorization, validation and
 * audit stay those of the action. The status tells the queue what to do with its copy:
 * 200 saved · 400/422 refused (kept for the user to see) · 401/409/5xx try again later.
 * The `Idempotency-Key` header prevents saving the same entry twice.
 */
export function createReplayRoute(deps: ReplayDeps) {
  return (action: ActionLike) =>
    async function POST(req: Request): Promise<Response> {
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return fail(400, "VALIDATION", "Données invalides.");
      }

      // Checked before the key is claimed, so a refused attempt can be replayed.
      const principal = await deps.getPrincipal();
      if (!principal) return fail(401, "UNAUTHENTICATED", "Session expirée.");
      const owner = req.headers.get("X-Outbox-Owner");
      if (owner && owner !== principal.userId) return fail(409, "OTHER_ACCOUNT", "Saisie d'un autre compte.");

      const key = req.headers.get("Idempotency-Key") ?? "";
      if (!(await deps.claimKey(key))) return Response.json({ ok: true, data: { deduped: true } });

      try {
        const res = await action(withCaptureTime(body, req.headers.get("X-Captured-At")));
        const status = res.ok ? (res.data as { status?: string } | undefined)?.status : undefined;
        const notSaved = status ? NOT_SAVED[status] : undefined;
        if (res.ok && !notSaved) return Response.json(res);

        await deps.releaseKey(key);
        if (notSaved) return fail(422, "VALIDATION", notSaved);
        const error = (res as Extract<ActionResult, { ok: false }>).error;
        const code = error.code === "UNAUTHENTICATED" ? 401 : error.code === "INTERNAL" ? 500 : 422;
        return fail(code, error.code, error.message);
      } catch (err) {
        await deps.releaseKey(key);
        throw err;
      }
    };
}
