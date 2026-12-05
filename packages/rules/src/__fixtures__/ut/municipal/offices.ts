// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: a town's council and its mayor (data/templates/ut/municipal.yaml, `town-council` and
// `town-mayor`).
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];

export const MUNICIPAL_OFFICES = {
  'town-council': {
    templateKey: 'town-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'ut_muni_municipal',
    trackSet: 'ut_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: null,
    payAnnualCents: null,
    population: null,
  },
  'town-mayor': {
    templateKey: 'town-mayor',
    officeTypeId: 'mayor',
    jurisdictionKind: 'city',
    schedule: 'ut_muni_after_presidential',
    trackSet: 'ut_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: null,
    payAnnualCents: null,
    population: null,
  },
} as const satisfies Record<string, FixtureOffice>;

/** One case per named office for a contest, with the same expectation and quote. */
export function municipalCases(
  prefix: string,
  offices: readonly (keyof typeof MUNICIPAL_OFFICES)[],
  contest: ContestRef,
  expect: FixtureTrackExpect,
  quote: string,
): Case[] {
  return offices.map((name) => ({
    id: `${prefix}-${name}`,
    office: MUNICIPAL_OFFICES[name],
    contest,
    expect: [expect],
    quote,
  }));
}
