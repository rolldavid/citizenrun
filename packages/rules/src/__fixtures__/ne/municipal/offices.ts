// The municipal offices the family's fixtures run its part on, with every OfficeRef key the part
// reads, and the cases each published calendar row gives them.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(
  templateKey: string,
  officeTypeId: string,
  jurisdictionKind: 'city' | 'township',
  schedule: string,
  trackSet: string,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet,
    termYears: null,
    staggerGroup: null,
    countyGeoid: '31067',
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const MUNICIPAL_OFFICES = {
  /** A first-class city's mayor, nominated at the statewide primary (32-534). */
  firstClassMayor: office(
    'first-class-mayor',
    'mayor',
    'city',
    'ne_muni_city',
    'ne_muni_city_filing',
  ),
  /** A second-class city's council (32-533). */
  secondClassCouncil: office(
    'second-class-council',
    'city-council',
    'city',
    'ne_muni_city',
    'ne_muni_city_filing',
  ),
  /** A village board of trustees, filed for the general election only (32-606(2)). */
  villageBoard: office(
    'village-board-of-trustees',
    'city-council',
    'city',
    'ne_muni_village',
    'ne_muni_general_filing',
  ),
  /** A township board, filed for the general election only (32-606(2), 32-530). */
  townshipBoard: office(
    'township-board',
    'township-board',
    'township',
    'ne_muni_township',
    'ne_muni_general_filing',
  ),
} as const;

const CITY_OFFICES = [
  ['mayor', MUNICIPAL_OFFICES.firstClassMayor],
  ['council', MUNICIPAL_OFFICES.secondClassCouncil],
] as const;
const GENERAL_ONLY_OFFICES = [
  ['village', MUNICIPAL_OFFICES.villageBoard],
  ['township', MUNICIPAL_OFFICES.townshipBoard],
] as const;

/** One case per city office for a contest, with the same expectation and quote. */
export function cityCases(
  prefix: string,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case[] {
  return CITY_OFFICES.map(([name, target]) => ({
    id: `${prefix}-${name}`,
    office: target,
    contest,
    expect,
    quote,
  }));
}

/** One case per village or township office for a general election. */
export function generalOnlyCases(
  prefix: string,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
  offices: readonly ('village' | 'township')[] = ['village', 'township'],
): Case[] {
  return GENERAL_ONLY_OFFICES.filter(([name]) => offices.includes(name)).map(
    ([name, target]) => ({
      id: `${prefix}-${name}`,
      office: target,
      contest,
      expect,
      quote,
    }),
  );
}

/** The year's statewide contests of a city office and a village board, from the calendar's head. */
export function statewideContests(
  year: number,
  primary: string,
  general: string,
  quote: string,
  townshipElects: boolean,
): Contest[] {
  const out: Contest[] = [
    {
      id: `ne-${String(year)}-muni-city-contests`,
      office: MUNICIPAL_OFFICES.firstClassMayor,
      year,
      expect: [
        { date: primary, kind: 'primary', party: null },
        { date: general, kind: 'general', party: null },
      ],
      quote,
    },
    {
      id: `ne-${String(year)}-muni-village-contests`,
      office: MUNICIPAL_OFFICES.villageBoard,
      year,
      expect: [{ date: general, kind: 'general', party: null }],
      quote,
    },
  ];
  if (townshipElects) {
    out.push({
      id: `ne-${String(year)}-muni-township-contests`,
      office: MUNICIPAL_OFFICES.townshipBoard,
      year,
      expect: [{ date: general, kind: 'general', party: null }],
      quote,
    });
  }
  return out;
}
