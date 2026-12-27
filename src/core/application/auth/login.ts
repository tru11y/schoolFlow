import { InvalidCredentialsError, RateLimitedError } from "../../domain/errors";
import type { AuditLogger } from "../audit-service";
import type { PasswordHasher, RateLimiter, UserRepository } from "../ports/auth-ports";
import type { RequestContext, SessionService } from "./session-service";

export interface LoginInput extends RequestContext {
  email: string;
  password: string;
}

export interface LoginLimiters {
  perAccount: RateLimiter;
  perIp: RateLimiter;
}

export class LoginUseCase {
  constructor(
    private readonly users: UserRepository,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly limiters: LoginLimiters,
    private readonly audit: AuditLogger,
  ) {}

  async execute(input: LoginInput): Promise<{ token: string; expiresAt: Date }> {
    const email = input.email.trim().toLowerCase();
    const ipKey = input.ip ?? "unknown";
    const base = { resource: "session", resourceId: null, ip: input.ip, userAgent: input.userAgent };

    // The shared IP bucket is only checked here (never consumed by attempts that may succeed):
    // teachers of one school share a public IP, so their successful logins must not throttle
    // each other — and a success must never clear the bucket, or an attacker holding one valid
    // account could reset it at will and password-spray everyone else.
    const ip = await this.limiters.perIp.peek(ipKey);
    if (!ip.allowed) {
      await this.audit.record({
        ...base, schoolId: null, actorId: null, actorRole: null,
        action: "auth.login.rate_limited", outcome: "DENIED", metadata: { email },
      });
      throw new RateLimitedError(ip.retryAfterSec);
    }

    const account = await this.limiters.perAccount.consume(`${ipKey}|${email}`);
    if (!account.allowed) {
      await this.audit.record({
        ...base, schoolId: null, actorId: null, actorRole: null,
        action: "auth.login.rate_limited", outcome: "DENIED", metadata: { email },
      });
      throw new RateLimitedError(account.retryAfterSec);
    }

    const user = await this.users.findActiveByEmail(email);
    const valid = user
      ? await this.hasher.verify(user.passwordHash, input.password)
      : (await this.hasher.verifyDummy(input.password), false);

    if (!user || !valid) {
      // Only failures consume the IP bucket: this is what throttles brute force.
      await this.limiters.perIp.consume(ipKey);
      await this.audit.record({
        ...base, schoolId: user?.schoolId ?? null, actorId: user?.id ?? null, actorRole: user?.role ?? null,
        action: "auth.login", outcome: "DENIED", metadata: { email },
      });
      throw new InvalidCredentialsError();
    }

    // Knowing the password legitimizes this account: clear its per-account counter only.
    await this.limiters.perAccount.reset(`${ipKey}|${email}`);
    if (this.hasher.needsRehash(user.passwordHash)) {
      await this.users.updatePasswordHash(user.id, await this.hasher.hash(input.password));
    }

    const session = await this.sessions.create(user.id, { ip: input.ip, userAgent: input.userAgent });
    await this.audit.record({
      ...base, schoolId: user.schoolId, actorId: user.id, actorRole: user.role,
      action: "auth.login", outcome: "SUCCESS", metadata: {},
    });
    if (session.otherActiveSessions > 0) {
      await this.audit.record({
        ...base, schoolId: user.schoolId, actorId: user.id, actorRole: user.role,
        action: "USER_LOGIN_MULTI_DEVICE", outcome: "SUCCESS",
        metadata: { device: input.userAgent, otherActiveSessions: session.otherActiveSessions },
      });
    }
    return { token: session.token, expiresAt: session.expiresAt };
  }
}
