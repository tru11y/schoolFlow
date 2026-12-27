import { describe, expect, it } from "vitest";
import { MemoryRateLimiter } from "@/infrastructure/auth/memory-rate-limiter";
import { Sha256TokenCodec } from "@/infrastructure/auth/token-codec";
import type { AuditEntryInput } from "../../domain/audit/audit-entry";
import { InvalidCredentialsError, RateLimitedError } from "../../domain/errors";
import type { AuthUser, PasswordHasher, SessionRepository } from "../ports/auth-ports";
import { ChangePasswordUseCase, WeakPasswordError } from "./change-password";
import { SessionService } from "./session-service";

function setup() {
  let stored: AuthUser = { id: "u1", schoolId: "s1", role: "TEACHER", passwordHash: "h:old-password-1" };
  const audit: AuditEntryInput[] = [];
  const kept: string[] = [];
  const hasher: PasswordHasher = {
    hash: async (p) => `h:${p}`,
    verify: async (h, p) => h === `h:${p}`,
    needsRehash: () => false,
    verifyDummy: async () => {},
  };
  const sessionRepo = {
    revokeAllExcept: async (_u: string, keep: string) => { kept.push(keep); },
  } as unknown as SessionRepository;
  const useCase = new ChangePasswordUseCase(
    {
      findActiveByEmail: async () => stored,
      findActiveById: async (id) => (id === "u1" ? stored : null),
      updatePasswordHash: async (_id, hash) => { stored = { ...stored, passwordHash: hash }; },
    },
    hasher,
    new SessionService(sessionRepo, new Sha256TokenCodec()),
    new MemoryRateLimiter(3, 60_000),
    { record: async (e) => { audit.push(e); } },
  );
  const input = {
    userId: "u1", sessionId: "sess-1", schoolId: "s1", role: "TEACHER" as const, ip: "1.1.1.1", userAgent: "ua",
    currentPassword: "old-password-1", newPassword: "brand-new-pass", email: "marc.dubois@schoolflow.app",
  };
  return { useCase, input, audit, kept, current: () => stored.passwordHash };
}

describe("ChangePasswordUseCase", () => {
  it("changes the password, keeps this session, signs out the others, and audits without secrets", async () => {
    const { useCase, input, audit, kept, current } = setup();
    await useCase.execute(input);
    expect(current()).toBe("h:brand-new-pass");
    expect(kept).toEqual(["sess-1"]);
    expect(audit.at(-1)).toMatchObject({ action: "auth.password_change", outcome: "SUCCESS", actorId: "u1" });
    expect(JSON.stringify(audit)).not.toContain("brand-new-pass");
    expect(JSON.stringify(audit)).not.toContain("old-password-1");
  });

  it("refuses a wrong current password and leaves everything untouched", async () => {
    const { useCase, input, audit, kept, current } = setup();
    await expect(useCase.execute({ ...input, currentPassword: "nope" })).rejects.toBeInstanceOf(InvalidCredentialsError);
    expect(current()).toBe("h:old-password-1");
    expect(kept).toEqual([]);
    expect(audit.at(-1)).toMatchObject({ outcome: "DENIED", metadata: { reason: "bad_current_password" } });
  });

  it("refuses a new password equal to the current one or containing the e-mail name", async () => {
    const { useCase, input } = setup();
    await expect(useCase.execute({ ...input, newPassword: "old-password-1" })).rejects.toMatchObject({ reason: "same_as_current" });
    await expect(useCase.execute({ ...input, newPassword: "xx-Marc.Dubois-xx" })).rejects.toBeInstanceOf(WeakPasswordError);
  });

  it("rate-limits repeated attempts, even with the right password", async () => {
    const { useCase, input, current } = setup();
    for (let i = 0; i < 3; i++) await expect(useCase.execute({ ...input, currentPassword: "bad" })).rejects.toBeInstanceOf(InvalidCredentialsError);
    await expect(useCase.execute(input)).rejects.toBeInstanceOf(RateLimitedError);
    expect(current()).toBe("h:old-password-1");
  });
});
