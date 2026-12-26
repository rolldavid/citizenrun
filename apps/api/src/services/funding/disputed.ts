import type { Db, Tx } from '@citizenrun/db';
import { disputedMoneyPeriods } from '@citizenrun/db/records';
import { fewGiversOf, withoutFewGivers } from '@citizenrun/shared/funding';
import type { FewGivers, PeriodFigures } from '@citizenrun/shared/funding';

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
  const few = new Set(rows.filter((row) => row.fewGivers).map(periodKeyOf));
  const outside = new Set(rows.filter((row) => row.outside).map(periodKeyOf));
  return {
    figures: (p) => figures.has(periodKeyOf(p)),
    outside: (p) => outside.has(periodKeyOf(p)),
    fewGivers: (p) => fewGiversOf(p, few.has(periodKeyOf(p))),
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
