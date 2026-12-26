import type { Db, Tx } from '@citizenrun/db';
import { disputedMoneyPeriods } from '@citizenrun/db/records';

// A period whose own campaign link is held or withdrawn may hold another person's money, so none of
// its stored figures is shown (L-money-recompute). Read on every request and never cached.

export type PeriodKey = { personId: string; scope: string; cycle: number };

export type DisputedPeriods = {
  /** True when the period's figures are not shown. */
  figures: (p: PeriodKey) => boolean;
  /** True when its outside spending is not shown either. */
  outside: (p: PeriodKey) => boolean;
  /** True when the figures are kept back while a report is looked into, not withdrawn. */
  held: (p: PeriodKey) => boolean;
};

export function periodKeyOf(p: PeriodKey): string {
  return `${p.personId}|${p.scope}|${String(p.cycle)}`;
}

/** The disputed periods of the people in the scopes: one statement. */
export async function loadDisputedPeriods(
  tx: Db | Tx,
  q: { personIds: readonly string[]; scopes: readonly string[] },
): Promise<DisputedPeriods> {
  const rows = await disputedMoneyPeriods(tx, q);
  const figures = new Set(rows.map(periodKeyOf));
  const outside = new Set(rows.filter((row) => row.outside).map(periodKeyOf));
  const held = new Set(rows.filter((row) => row.held).map(periodKeyOf));
  return {
    held: (p) => held.has(periodKeyOf(p)),
    figures: (p) => figures.has(periodKeyOf(p)),
    outside: (p) => outside.has(periodKeyOf(p)),
  };
}

/** Every stored figure of a person-cycle, whichever of them a read selects. */
const FIGURES = [
  'totalReceiptsCents',
  'committeeMoneyCents',
  'typeBreakdown',
  'lobbyistPacCents',
  'individualItemisedCents',
  'individualUnitemisedCents',
  'candidateContributionsCents',
  'candidateLoansCents',
  'form3lLobbyistCount',
  'form3lLobbyistCents',
  'platformTotals',
  'secondSourceCents',
  'secondSourceUrl',
  'totalsAgreement',
  'giftDonorCount',
  'giftCount',
  'giftCents',
  'giftMedianCents',
  'giftThrough',
  'smallDonorCents',
] as const;

/** The person-cycles with every figure of a disputed period set to null: not known, never zero. */
export function withoutDisputedFigures<T extends PeriodKey>(
  cycles: readonly T[],
  disputed: DisputedPeriods,
): T[] {
  return cycles.map((pc) =>
    disputed.figures(pc)
      ? {
          ...pc,
          ...Object.fromEntries(FIGURES.filter((name) => name in pc).map((name) => [name, null])),
        }
      : pc,
  );
}
