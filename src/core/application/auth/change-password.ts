import { InvalidCredentialsError, RateLimitedError } from "../../domain/errors";
import type { AuditLogger } from "../audit-service";
import type { PasswordHasher, RateLimiter, UserRepository } from "../ports/auth-ports";
import type { RequestContext, SessionService } from "./session-service";

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export class WeakPasswordError extends Error {
  constructor(readonly reason: "same_as_current" | "contains_email") {
    super(`weak password: ${reason}`);
    this.name = "WeakPasswordError";
  }
}

export interface ChangePasswordInput extends RequestContext {
  userId: string;
  sessionId: string;
  schoolId: string | null;
  role: Parameters<AuditLogger["record"]>[0]["actorRole"];
  currentPassword: string;
  newPassword: string;
  /** Used only to refuse a password that contains it; never stored or logged. */
  email?: string | null;
}

/** A signed-in user changes their own password: proves knowledge of the current one, then signs out the other devices. */
export class ChangePasswordUseCase {
  constructor(
    private readonly users: UserRepository,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
    private readonly audit: AuditLogger,
  ) {}

  async execute(input: ChangePasswordInput): Promise<void> {
    const base = {
      schoolId: input.schoolId, actorId: input.userId, actorRole: input.role,
      resource: "user", resourceId: input.userId, ip: input.ip, userAgent: input.userAgent,
    };

    const gate = await this.limiter.consume(input.userId);
    if (!gate.allowed) {
      await this.audit.record({ ...base, action: "auth.password_change", outcome: "DENIED", metadata: { reason: "rate_limited" } });
      throw new RateLimitedError(gate.retryAfterSec);
    }

    const user = await this.users.findActiveById(input.userId);
    const valid = user
      ? await this.hasher.verify(user.passwordHash, input.currentPassword)
      : (await this.hasher.verifyDummy(input.currentPassword), false);
    if (!user || !valid) {
      await this.audit.record({ ...base, action: "auth.password_change", outcome: "DENIED", metadata: { reason: "bad_current_password" } });
      throw new InvalidCredentialsError();
    }

    if (input.newPassword === input.currentPassword) throw new WeakPasswordError("same_as_current");
    const local = input.email?.split("@")[0]?.toLowerCase();
    if (local && local.length >= 4 && input.newPassword.toLowerCase().includes(local)) {
      throw new WeakPasswordError("contains_email");
    }

    await this.users.updatePasswordHash(user.id, await this.hasher.hash(input.newPassword));
    await this.sessions.revokeOthers(user.id, input.sessionId);
    await this.limiter.reset(input.userId);
    await this.audit.record({ ...base, action: "auth.password_change", outcome: "SUCCESS", metadata: { otherSessionsRevoked: true } });
  }
}
