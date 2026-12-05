// The municipal offices the family's fixtures run its part on, with every OfficeRef key the part
// reads, and the contests and cases each published calendar gives them.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'ms_muni_regular',
    trackSet: 'ms_muni_partisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: '28049',
    partisan: true,
    payAnnualCents: null,
    population: null,
  };
}

export const MUNICIPAL_OFFICES = {
  /** A municipality's mayor, nominated at the party primaries (23-15-309(1)). */
  mayor: office('municipal-mayor', 'mayor'),
  /** A municipality's board of aldermen or council, which each municipality sizes. */
  governingBoard: office('municipal-governing-board', 'city-council'),
} as const;

const OFFICES = Object.entries(MUNICIPAL_OFFICES);
const PARTIES = ['democratic', 'republican'] as const;

/** The regular cycle's contests of a year: each party's primary and second primary, and the general. */
function cycle(primary: string, secondPrimary: string, general: string): readonly ContestRef[] {
  return [
    ...PARTIES.map((party): ContestRef => ({ date: primary, kind: 'primary', party })),
    ...PARTIES.map((party): ContestRef => ({ date: secondPrimary, kind: 'primary_runoff', party })),
    { date: general, kind: 'general', party: null },
  ];
}

/** The cycle's contests for each office of the family. */
export function municipalContests(
  year: number,
  dates: { readonly primary: string; readonly secondPrimary: string; readonly general: string },
  quote: string,
): readonly Contest[] {
  return OFFICES.map(([name, target]) => ({
    id: `ms-${String(year)}-municipal-contests-${name}`,
    office: target,
    year,
    expect: cycle(dates.primary, dates.secondPrimary, dates.general),
    quote,
  }));
}

/**
 * The qualifying deadline's cases for each office: the party candidate's fee and statement for
 * each party's first primary, and the independent's petition for the general election. The hour
 * is compared only where the document states it.
 */
export function qualifyingCases(
  year: number,
  dates: {
    readonly primary: string;
    readonly general: string;
    readonly deadline: string;
    readonly hour: string | null;
  },
  quote: string,
): readonly Case[] {
  const hour = dates.hour === null ? {} : { closesTime: dates.hour };
  const party: FixtureTrackExpect = {
    track: 'party_primary',
    closesOn: dates.deadline,
    ...hour,
  };
  const independent: FixtureTrackExpect = {
    track: 'independent',
    closesOn: dates.deadline,
    petitionDue: dates.deadline,
    ...hour,
  };
  return OFFICES.flatMap(([name, target]): Case[] => [
    ...PARTIES.map(
      (p): Case => ({
        id: `ms-${String(year)}-municipal-party-${p}-${name}`,
        office: target,
        contest: { date: dates.primary, kind: 'primary', party: p },
        expect: [party],
        quote,
      }),
    ),
    {
      id: `ms-${String(year)}-municipal-independent-${name}`,
      office: target,
      contest: { date: dates.general, kind: 'general', party: null },
      expect: [independent],
      quote,
    },
  ]);
}
