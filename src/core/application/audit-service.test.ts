import { describe, expect, it, vi } from "vitest";
import type { AuditEntryInput } from "../domain/audit/audit-entry";
import type { AuditRepository } from "./ports/audit-repository";
import { AuditService } from "./audit-service";

const entry = {
  schoolId: "s1",
  actorId: "u1",
  actorRole: "ADMIN",
  action: "payment.record",
  resource: "payment",
  resourceId: "p1",
  outcome: "SUCCESS",
  ip: null,
  userAgent: null,
  metadata: { secret: "parent phone" },
} as unknown as AuditEntryInput;

const repo = (append: AuditRepository["append"]): AuditRepository => ({
  append,
  verifyChain: async () => ({ valid: true, brokenAt: null }),
});

describe("AuditService", () => {
  it("retries a transient failure and does not report it", async () => {
    const append = vi.fn().mockRejectedValueOnce(new Error("db down")).mockResolvedValue({});
    const onError = vi.fn();
    await new AuditService(repo(append), onError, 3, 0).record(entry);
    expect(append).toHaveBeenCalledTimes(2);
    expect(onError).not.toHaveBeenCalled();
  });

  it("reports who did what, without metadata, when the write is lost", async () => {
    const append = vi.fn().mockRejectedValue(new Error("db down"));
    const onError = vi.fn();
    await expect(new AuditService(repo(append), onError, 3, 0).record(entry)).resolves.toBeUndefined();
    expect(append).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledOnce();
    const lost = onError.mock.calls[0]![1];
    expect(lost).toMatchObject({ actorId: "u1", action: "payment.record", resourceId: "p1", outcome: "SUCCESS" });
    expect(lost).not.toHaveProperty("metadata");
  });
});
