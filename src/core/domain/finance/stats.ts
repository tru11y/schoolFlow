import { remaining, type Balance } from "./billing";

export interface OutstandingSplit {
  /** Total still owed on live (non-carried) invoices. */
  totalCents: number;
  /** Part already due (dueDate < today): the arrears. */
  overdueCents: number;
  /** Part not yet due. */
  currentCents: number;
}

/**
 * Splits what is still owed into arrears vs not-yet-due, so "Reste à payer" can be shown
 * as one number with an explicit breakdown instead of an opaque lump. `invoices` must
 * exclude carried invoices (their balance lives in the newer invoice).
 */
export function splitOutstanding(invoices: (Balance & { dueDate: Date })[], today: Date): OutstandingSplit {
  let overdueCents = 0;
  let currentCents = 0;
  for (const i of invoices) {
    if (i.dueDate < today) overdueCents += remaining(i);
    else currentCents += remaining(i);
  }
  return { totalCents: overdueCents + currentCents, overdueCents, currentCents };
}

export interface Recovery {
  /** Collected / billed in percent, `null` when nothing was billed. */
  rate: number | null;
  billedCents: number;
  collectedCents: number;
}

/**
 * Recovery rate over live (non-carried) invoices: collected = Σ min(paid, due),
 * billed = Σ due. Carried-over amounts are included exactly once because only the
 * newest (non-carried) invoice of a chain is passed in.
 */
export function recoveryRate(invoices: Balance[]): Recovery {
  let billedCents = 0;
  let collectedCents = 0;
  for (const i of invoices) {
    billedCents += i.amountCents;
    collectedCents += Math.min(i.paidCents, i.amountCents);
  }
  return {
    rate: billedCents === 0 ? null : Math.round((collectedCents / billedCents) * 100),
    billedCents,
    collectedCents,
  };
}
