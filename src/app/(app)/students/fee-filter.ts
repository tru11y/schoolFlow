import type { Prisma } from "@prisma/client";

export type FeeFilter = "all" | "custom" | "standard";

/** Parses the `fee` search param; anything unknown falls back to "all". */
export function parseFeeFilter(value: string | undefined): FeeFilter {
  return value === "custom" || value === "standard" ? value : "all";
}

/**
 * User-level where clauses for the fee filter, returned as an AND list so they combine
 * with the page's other filters (search OR, profile where) without clobbering keys.
 * "standard" includes students without a profile row: no row means no fee override.
 */
export function feeFilterClauses(filter: FeeFilter): Prisma.UserWhereInput[] {
  if (filter === "custom") return [{ profile: { is: { monthlyFeeCents: { not: null } } } }];
  if (filter === "standard") {
    return [{ OR: [{ profile: { is: null } }, { profile: { is: { monthlyFeeCents: null } } }] }];
  }
  return [];
}

/** True when the student has a per-student monthly fee override. */
export function hasCustomFee(profile: { monthlyFeeCents: number | null } | null | undefined): boolean {
  return profile?.monthlyFeeCents != null;
}
