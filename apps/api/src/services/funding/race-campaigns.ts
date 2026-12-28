import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { RaceCampaigns } from '@citizenrun/shared';
import { shareBp, smallDonorFigures } from '@citizenrun/shared/funding';
import { campaignFiguresOf, coverageFieldsOf, NO_FIGURES, periodSourceUrl } from './figures.ts';

// Everyone in a race side by side, each from their own period of the election after the race rule,
// the disputed periods and the five rule. The order is the candidate list's: nobody is ranked here.

type Campaign = RaceCampaigns['campaigns'][number];
type RacePerson = { personId: string; name: string; slug: string | null };

export const NO_CAMPAIGNS: Omit<RaceCampaigns, 'status'> = { campaigns: [], unread: 0 };

const NOTHING = {
  ...NO_FIGURES,
  raisedCents: null,
  committeeShareBp: null,
  smallDonorShareBp: null,
  givenCents: null,
  lentCents: null,
} as const satisfies Partial<Campaign>;

function committeeShareOf(pc: MoneyPersonCycleRow): number | null {
  const { committeeMoneyCents: cents, totalReceiptsCents: total } = pc;
  return cents === null || total === null || cents < 0 || total <= 0 || cents > total
    ? null
    : shareBp(cents, total);
}

function notBelowZero(cents: number | null): number | null {
  return cents === null || cents < 0 ? null : cents;
}

/** One person of the race with the figures of their period; `not_covered` with no period stored. */
function campaignOf(
  person: RacePerson,
  pc: MoneyPersonCycleRow | undefined,
  stateSiteUrl: string | null,
): Campaign {
  const { personId, name, slug } = person;
  if (pc === undefined) {
    return {
      personId,
      name,
      slug,
      cycle: null,
      coverage: 'not_covered',
      coverageLine: null,
      through: null,
      ...NOTHING,
      sourceUrl: null,
    };
  }
  const { coverage, coverageLine, coverageUrl } = coverageFieldsOf(pc, name);
  const said = { personId, name, slug, cycle: pc.cycle, coverage, coverageLine };
  if (coverage !== 'covered') {
    return { ...said, through: null, ...NOTHING, sourceUrl: coverageUrl };
  }
  return {
    ...said,
    through: pc.through,
    ...campaignFiguresOf(pc),
    // Two sums that disagree say nothing beside other people's.
    raisedCents: pc.totalsAgreement === 'conflict' ? null : notBelowZero(pc.totalReceiptsCents),
    committeeShareBp: pc.totalsAgreement === 'conflict' ? null : committeeShareOf(pc),
    smallDonorShareBp: smallDonorFigures(pc)?.shareBp ?? null,
    givenCents: notBelowZero(pc.candidateContributionsCents),
    lentCents: notBelowZero(pc.candidateLoansCents),
    sourceUrl: periodSourceUrl(pc, stateSiteUrl),
  };
}

/** The race; known when anyone's campaign has an amount to stand beside the others. */
export function raceCampaignsOf(input: {
  people: readonly RacePerson[];
  /** How many more people are in the race than `people` holds. */
  unread: number;
  /** Each person's period of the election as an answer may show it. */
  periods: ReadonlyMap<string, MoneyPersonCycleRow>;
  stateSiteUrl: string | null;
}): RaceCampaigns {
  const campaigns = input.people.map((person) =>
    campaignOf(person, input.periods.get(person.personId), input.stateSiteUrl),
  );
  const known = campaigns.some(
    (each) => each.raisedCents !== null || each.spentCents !== null || each.cashCents !== null,
  );
  return { status: known ? 'known' : 'not_known', campaigns, unread: input.unread };
}
