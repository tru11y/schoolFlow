import type { AuditEntryInput } from "../domain/audit/audit-entry";
import type { AuditRepository } from "./ports/audit-repository";

export interface AuditLogger {
  record(entry: AuditEntryInput): Promise<void>;
}

/** Fields safe to log when an audit write fails for good (no metadata: it may hold personal data). */
export type LostAuditEntry = Pick<
  AuditEntryInput,
  "schoolId" | "actorId" | "actorRole" | "action" | "resource" | "resourceId" | "outcome"
>;

/**
 * Never throws: an audit failure must not break the business flow.
 * A failed write is retried (a transient database error is the usual cause), and if it is lost for good
 * `onError` receives who did what, so the gap can be reconstructed instead of vanishing silently.
 */
export class AuditService implements AuditLogger {
  constructor(
    private readonly repo: AuditRepository,
    private readonly onError: (err: unknown, lost: LostAuditEntry) => void = () => {},
    private readonly attempts = 3,
    private readonly backoffMs = 150,
  ) {}

  async record(entry: AuditEntryInput): Promise<void> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.attempts; attempt++) {
      try {
        await this.repo.append(entry);
        return;
      } catch (err) {
        lastError = err;
        if (attempt < this.attempts) await new Promise((r) => setTimeout(r, this.backoffMs * attempt));
      }
    }
    const { schoolId, actorId, actorRole, action, resource, resourceId, outcome } = entry;
    this.onError(lastError, { schoolId, actorId, actorRole, action, resource, resourceId, outcome });
  }
}
