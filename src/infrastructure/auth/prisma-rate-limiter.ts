import type { RateLimiter } from "@/core/application/ports/auth-ports";
import { prisma } from "../db/prisma";

/**
 * Sliding-window limiter stored in PostgreSQL, so the limit holds across serverless instances
 * (the in-memory limiter only counts what one instance sees).
 * A per-key advisory lock makes check-then-insert atomic.
 */
export class PrismaRateLimiter implements RateLimiter {
  constructor(
    private readonly namespace: string,
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  async consume(key: string): Promise<{ allowed: boolean; retryAfterSec: number }> {
    const k = `${this.namespace}:${key}`;
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${k}))`;
      const now = Date.now();
      const cutoff = new Date(now - this.windowMs);
      await tx.loginAttempt.deleteMany({ where: { key: k, at: { lt: cutoff } } });
      const recent = await tx.loginAttempt.findMany({
        where: { key: k },
        orderBy: { at: "asc" },
        take: this.max,
        select: { at: true },
      });
      if (recent.length >= this.max) {
        const oldest = recent[0]?.at.getTime() ?? now;
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000)) };
      }
      await tx.loginAttempt.create({ data: { key: k } });
      // Housekeeping for keys that are never retried (spread over requests, not a cron).
      if (Math.random() < 0.01) {
        await tx.loginAttempt.deleteMany({ where: { at: { lt: new Date(now - 24 * 3600 * 1000) } } });
      }
      return { allowed: true, retryAfterSec: 0 };
    });
  }

  async reset(key: string): Promise<void> {
    await prisma.loginAttempt.deleteMany({ where: { key: `${this.namespace}:${key}` } });
  }
}
