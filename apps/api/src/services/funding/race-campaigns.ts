import type { MoneyPersonCycleRow } from '@citizenrun/db/records';
import type { RaceCampaigns } from '@citizenrun/shared';
import { shareBp, smallDonorFigures } from '@citizenrun/shared/funding';
import {
  campaignFiguresOf,
  campaignsTogetherOf,
  candidatePageUrl,
  coverageFieldsOf,
  httpsOrNull,
  NO_FIGURES,
  spendingSpanOf,
} from './figures.ts';
import type { ScopeFacts } from './scopes.ts';

// Everyone in a race side by side, each from their own period of the election after the race rule,
// the disputed periods and the five rule. A period may hold the money of several campaigns of one
// person, so an amount is the race's only where the finance id says whose it is (D-1169). The order is
// the candidate list's: nobody is ranked here.

type Campaign = RaceCampaigns['campaigns'][number];
type RacePerson = { personId: string; name: string; slug: string | null; running: boolean };
/** How the finance ids of the race's own campaigns look; null for a state's race, whose filers are linked by office. */
export type OwnCampaign = { letter: string; state: string } | null;

export const NO_CAMPAIGNS: Omit<RaceCampaigns, 'status' | 'measure'> = { campaigns: [], unread: 0 };

const NOTHING = {
  ...NO_FIGURES,
  basis: null,
  togetherCount: null,
  togetherCents: null,
  raisedCents: null,
  committeeShareBp: null,
  smallDonorShareBp: null,
  givenCents: null,
  lentCents: null,
} as const satisfies Partial<Campaign>;

/** A state's file lists the contributions, and not all that was raised. */
export function measureOf(scope: string): RaceCampaigns['measure'] {
  return scope === 'federal' ? 'raised' : 'contributions';
}

function committeeShareOf(pc: MoneyPersonCycleRow): number | null {
  const { committeeMoneyCents: cents, totalReceiptsCents: total } = pc;
  return cents === null || total === null || cents < 0 || total <= 0 || cents > total
    ? null
    : shareBp(cents, total);
}

function notBelowZero(cents: number | null): number | null {
  return cents === null || cents < 0 ? null : cents;
}

/** The parts of an FEC candidate id: the office, and the State of a House or a Senate campaign. */
const CANDIDATE_ID = /^([HSP])\d([A-Z0-9]{2})\d{5}$/;

/** Whether an FEC candidate id is of a campaign for the race's office. The district is not compared: an id keeps its first. */
function isOwnId(id: string, own: NonNullable<OwnCampaign>): boolean {
  const [, letter, state] = CANDIDATE_ID.exec(id) ?? [];
  return letter === own.letter && (letter === 'P' || state === own.state);
}

type Basis = {
  /** Null with no finance id on file, so nobody can tell. */
  basis: Campaign['basis'];
  /** How many campaigns or accounts the stored totals add up; null for one. */
  count: number | null;
  sourceUrl: string | null;
};

/** Whose money the totals of a covered period are, seen from one race. */
function basisOf(pc: MoneyPersonCycleRow, own: OwnCampaign, stateSiteUrl: string | null): Basis {
  const count = campaignsTogetherOf(pc);
  if (own === null) {
    return {
      basis: count === null ? 'this_race' : 'together',
      count,
      sourceUrl: httpsOrNull(stateSiteUrl),
    };
  }
  const [first, ...more] = [...new Set(pc.candidateIds)].filter((id) => isOwnId(id, own));
  return {
    basis:
      count !== null
        ? 'together'
        : pc.candidateIds.length === 0
          ? null
          : first === undefined
            ? 'other_race'
            : 'this_race',
    count,
    // Of two campaigns for the race's own office neither page is the one.
    sourceUrl: first === undefined || more.length > 0 ? null : candidatePageUrl(first, pc.cycle),
  };
}

/** One person of the race with the figures of their period; `not_covered` with no period stored. */
function campaignOf(
  person: RacePerson,
  pc: MoneyPersonCycleRow | undefined,
  scope: ScopeFacts,
  own: OwnCampaign,
): Campaign {
  const { personId, name, slug, running } = person;
  if (pc === undefined) {
    return {
      personId,
      name,
      slug,
      running,
      cycle: null,
      from: null,
      to: null,
      coverage: 'not_covered',
      coverageLine: null,
      through: null,
      ...NOTHING,
      sourceUrl: null,
    };
  }
  const { coverage, coverageLine, coverageUrl } = coverageFieldsOf(pc, name);
  const span = spendingSpanOf(pc, scope);
  const days = span !== null && 'from' in span ? span : { from: null, to: null };
  const said = { personId, name, slug, running, cycle: pc.cycle, ...days, coverage, coverageLine };
  if (coverage !== 'covered') {
    return { ...said, through: null, ...NOTHING, sourceUrl: coverageUrl };
  }
  const { basis, count, sourceUrl } = basisOf(pc, own, scope.stateSiteUrl);
  // Two sums that disagree say nothing beside other people's.
  const total = pc.totalsAgreement === 'conflict' ? null : notBelowZero(pc.totalReceiptsCents);
  if (basis !== 'this_race') {
    return {
      ...said,
      through: pc.through,
      ...NOTHING,
      basis,
      togetherCount: count,
      togetherCents: basis === 'together' ? total : null,
      sourceUrl,
    };
  }
  return {
    ...said,
    through: pc.through,
    ...NOTHING,
    basis,
    ...campaignFiguresOf(pc),
    raisedCents: total,
    committeeShareBp: pc.totalsAgreement === 'conflict' ? null : committeeShareOf(pc),
    smallDonorShareBp: smallDonorFigures(pc)?.shareBp ?? null,
    givenCents: notBelowZero(pc.candidateContributionsCents),
    lentCents: notBelowZero(pc.candidateLoansCents),
    sourceUrl,
  };
}

/** The race; known when anyone's campaign has an amount to stand beside the others. */
export function raceCampaignsOf(input: {
  people: readonly RacePerson[];
  /** How many more people are in the race than `people` holds. */
  unread: number;
  /** Each person's period of the election as an answer may show it. */
  periods: ReadonlyMap<string, MoneyPersonCycleRow>;
  scope: ScopeFacts;
  own: OwnCampaign;
}): RaceCampaigns {
  const campaigns = input.people.map((person) =>
    campaignOf(person, input.periods.get(person.personId), input.scope, input.own),
  );
  const known = campaigns.some(
    (each) =>
      each.raisedCents !== null ||
      each.togetherCents !== null ||
      each.spentCents !== null ||
      each.cashCents !== null,
  );
  return {
    status: known ? 'known' : 'not_known',
    measure: measureOf(input.scope.scope),
    campaigns,
    unread: input.unread,
  };
}
