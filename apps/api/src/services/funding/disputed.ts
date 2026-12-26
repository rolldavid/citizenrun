import type { Db, Tx } from '@citizenrun/db';
import { disputedMoneyPeriods } from '@citizenrun/db/records';
import { fewGiversOf, withoutFewGivers } from '@citizenrun/shared/funding';
import type { CountedGivers, FewGivers, PeriodFigures } from '@citizenrun/shared/funding';

// A period whose own campaign link is held or withdrawn may hold another person's money, so none of
// its stored figures is shown (L-money-recompute). Read on every request and never cached. The same
// read says which periods had fewer than five itemised givers, whose figures are left out too, so
// every answer that shows a period's figures applies both rules (INV-75).

export type PeriodKey = { personId: string; scope: string; cycle: number };

export type DisputedPeriods = {
  /** True when the period's figures are not shown. */
  figures: (p: PeriodKey) => boolean;
  /** True when its outside spending is not shown either. */
  outside: (p: PeriodKey) => boolean;
  /** True when the figures are kept back while a report is looked into, not withdrawn. */
  held: (p: PeriodKey) => boolean;
  /** What of the period's figures is left out because too few people gave. */
  fewGivers: (p: PeriodKey & PeriodFigures) => FewGivers;
};

export function periodKeyOf(p: PeriodKey): string {
  return `${p.personId}|${p.scope}|${String(p.cycle)}`;
}

/** The periods of the people in the scopes whose figures are not all shown: one statement. */
export async function loadDisputedPeriods(
  tx: Db | Tx,
  q: { personIds: readonly string[]; scopes: readonly string[] },
): Promise<DisputedPeriods> {
  const rows = await disputedMoneyPeriods(tx, q);
  const figures = new Set(rows.filter((row) => row.disputed).map(periodKeyOf));
  const counted = new Map<string, CountedGivers>();
  for (const row of rows) {
    if (row.givers !== null) {
      counted.set(periodKeyOf(row), row.givers);
    }
  }
  const outside = new Set(rows.filter((row) => row.outside).map(periodKeyOf));
  const held = new Set(rows.filter((row) => row.held).map(periodKeyOf));
  return {
    held: (p) => held.has(periodKeyOf(p)),
    figures: (p) => figures.has(periodKeyOf(p)),
    outside: (p) => outside.has(periodKeyOf(p)),
    fewGivers: (p) => fewGiversOf(p, counted.get(periodKeyOf(p)) ?? null),
  };
}

/**
 * Every stored figure of a person-cycle, and of a report or a seat's campaign that a read lays beside
 * one, whichever of them a read selects.
 */
export const FIGURES = [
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
  'totalSpentCents',
  'candidateLoansRepaidCents',
  'cashOnHandCents',
  'debtsCents',
  'balancesAsOf',
  'coveredFrom',
  'placeBaseCents',
  'homeStateCents',
  'homeDistrictCents',
  'districtUnsureCents',
  'placeGiftCount',
  'placeMinDonors',
  'receiptsCents',
  'spentCents',
] as const;

/**
 * The person-cycles as an answer may show them: every figure of a disputed period null, not known and
 * never zero, and in any other those that the five rule leaves out (INV-75).
 */
export function withShownFigures<T extends PeriodKey & PeriodFigures>(
  cycles: readonly T[],
  disputed: DisputedPeriods,
): T[] {
  return cycles.map((pc) =>
    disputed.figures(pc)
      ? {
          ...pc,
          ...Object.fromEntries(FIGURES.filter((name) => name in pc).map((name) => [name, null])),
        }
      : withoutFewGivers(pc, disputed.fewGivers(pc)),
  );
}
