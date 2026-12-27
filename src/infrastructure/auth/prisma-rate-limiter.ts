import type { RateLimiter } from "@/core/application/ports/auth-ports";
import { prisma } from "@/infrastructure/db/prisma";

interface BucketRow {
  count: number;
  resetAt: Date;
}

/**
 * Fixed-window limiter persisted in Postgres, so counters are shared across serverless
 * instances and survive cold starts (unlike MemoryRateLimiter, used by unit tests only).
 * `namespace` isolates independent limits (login per-account, login per-IP, password change).
 * Buckets expire lazily: a row whose resetAt has passed starts a new window on the next
 * consume; stale rows are harmless and get reused, so no background cleanup is needed.
 */
export class PrismaRateLimiter implements RateLimiter {
  constructor(
    private readonly namespace: string,
    private readonly max: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  private key(key: string): string {
    return `${this.namespace}:${key}`;
  }

  async consume(key: string): Promise<{ allowed: boolean; retryAfterSec: number }> {
    const k = this.key(key);
    const now = new Date(this.now());
    const newResetAt = new Date(this.now() + this.windowMs);
    // Single atomic statement: count the attempt, or restart the window if it expired.
    const rows = await prisma.$queryRaw<BucketRow[]>`
      INSERT INTO "rate_limit_buckets" ("key", "count", "resetAt")
      VALUES (${k}, 1, ${newResetAt})
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE WHEN "rate_limit_buckets"."resetAt" <= ${now}
                       THEN 1 ELSE "rate_limit_buckets"."count" + 1 END,
        "resetAt" = CASE WHEN "rate_limit_buckets"."resetAt" <= ${now}
                         THEN ${newResetAt} ELSE "rate_limit_buckets"."resetAt" END
      RETURNING "count", "resetAt"
    `;
    const bucket = rows[0]!;
    if (bucket.count > this.max) {
      return { allowed: false, retryAfterSec: this.retryAfterSec(bucket.resetAt) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  async peek(key: string): Promise<{ allowed: boolean; retryAfterSec: number }> {
    const bucket = await prisma.rateLimitBucket.findUnique({ where: { key: this.key(key) } });
    if (!bucket || bucket.resetAt.getTime() <= this.now() || bucket.count < this.max) {
      return { allowed: true, retryAfterSec: 0 };
    }
    return { allowed: false, retryAfterSec: this.retryAfterSec(bucket.resetAt) };
  }

  async reset(key: string): Promise<void> {
    await prisma.rateLimitBucket.deleteMany({ where: { key: this.key(key) } });
  }

  private retryAfterSec(resetAt: Date): number {
    return Math.max(1, Math.ceil((resetAt.getTime() - this.now()) / 1000));
  }
}
