import { AuditService } from "@/core/application/audit-service";
import { ChangePasswordUseCase } from "@/core/application/auth/change-password";
import { LoginUseCase } from "@/core/application/auth/login";
import { SessionService } from "@/core/application/auth/session-service";
import { PrismaAuditRepository } from "@/infrastructure/audit/prisma-audit-repository";
import { Argon2Hasher } from "@/infrastructure/auth/argon2-hasher";
import { PrismaRateLimiter } from "@/infrastructure/auth/prisma-rate-limiter";
import { PrismaSessionRepository, PrismaUserRepository } from "@/infrastructure/auth/prisma-auth-repositories";
import { Sha256TokenCodec } from "@/infrastructure/auth/token-codec";
import { env } from "@/infrastructure/env/env";

function build() {
  const e = env();
  const windowMs = e.AUTH_LOGIN_WINDOW_SEC * 1000;
  const audit = new AuditService(new PrismaAuditRepository(), (err, lost) => console.error("AUDIT ENTRY LOST", JSON.stringify(lost), err));
  const hasher = new Argon2Hasher();
  const users = new PrismaUserRepository();
  const sessions = new SessionService(new PrismaSessionRepository(), new Sha256TokenCodec());
  const login = new LoginUseCase(
    users,
    hasher,
    sessions,
    // Postgres-backed fixed-window limiters, namespaced so the buckets stay independent.
    {
      perAccount: new PrismaRateLimiter("login-acct", e.AUTH_LOGIN_MAX_ATTEMPTS, windowMs),
      perIp: new PrismaRateLimiter("login-ip", e.AUTH_LOGIN_IP_MAX_ATTEMPTS, windowMs),
    },
    audit,
  );
  const changePassword = new ChangePasswordUseCase(
    users,
    hasher,
    sessions,
    new PrismaRateLimiter("pwd-change", e.AUTH_LOGIN_MAX_ATTEMPTS, windowMs),
    audit,
  );
  return { audit, sessions, login, changePassword };
}

const g = globalThis as unknown as { __container?: ReturnType<typeof build> };

/** Composition root. Cached on globalThis to survive HMR and module re-evaluation. */
export function container() {
  return (g.__container ??= build());
}
