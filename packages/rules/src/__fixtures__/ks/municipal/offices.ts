// The municipal and township offices the family's fixtures run its part on, with every OfficeRef
// key the part reads, and the cases each published calendar row gives them.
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
  termYears: number,
): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind,
    schedule,
    trackSet,
    termYears,
    staggerGroup: null,
    countyGeoid: '20055',
    partisan: jurisdictionKind === 'township',
    payAnnualCents: null,
    population: null,
  };
}

export const MUNICIPAL_OFFICES = {
  /** A city of the third class's mayor (K.S.A. 15-201). */
  thirdClassMayor: office(
    'third-class-mayor',
    'mayor',
    'city',
    'ks_muni_city',
    'ks_muni_city_filing',
    2,
  ),
  /** A city of the third class's council of five (K.S.A. 15-105, 15-201). */
  thirdClassCouncil: office(
    'third-class-city-council',
    'city-council',
    'city',
    'ks_muni_city',
    'ks_muni_city_filing',
    2,
  ),
  /** The township trustee, elected from 1992 every fourth year (K.S.A. 25-1601). */
  townshipTrustee: office(
    'township-trustee',
    'township-board',
    'township',
    'ks_muni_township_trustee',
    'ks_muni_township_filing',
    4,
  ),
  /** The township treasurer, elected with the trustee (K.S.A. 25-1601). */
  townshipTreasurer: office(
    'township-treasurer',
    'township-officer',
    'township',
    'ks_muni_township_trustee',
    'ks_muni_township_filing',
    4,
  ),
  /** The township clerk, elected from 1994 every fourth year (K.S.A. 25-1601). */
  townshipClerk: office(
    'township-clerk',
    'township-officer',
    'township',
    'ks_muni_township_clerk',
    'ks_muni_township_filing',
    4,
  ),
} as const;

const CITY_OFFICES = [
  ['mayor', MUNICIPAL_OFFICES.thirdClassMayor],
  ['council', MUNICIPAL_OFFICES.thirdClassCouncil],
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

/** The odd year's municipal primary and general of each city office. */
export function cityContests(
  year: number,
  primary: string,
  general: string,
  quote: string,
): Contest[] {
  return CITY_OFFICES.map(([name, target]) => ({
    id: `ks-${String(year)}-muni-${name}-contests`,
    office: target,
    year,
    expect: [
      { date: primary, kind: 'primary', party: null },
      { date: general, kind: 'general', party: null },
    ],
    quote,
  }));
}

type TownshipName = 'trustee' | 'treasurer' | 'clerk';
const TOWNSHIP_OFFICES: Readonly<Record<TownshipName, FixtureOffice>> = {
  trustee: MUNICIPAL_OFFICES.townshipTrustee,
  treasurer: MUNICIPAL_OFFICES.townshipTreasurer,
  clerk: MUNICIPAL_OFFICES.townshipClerk,
};
const PARTIES = ['democratic', 'republican'] as const;

/** The year's township primaries (one per party) and general, for each office up that year. */
export function townshipContests(
  year: number,
  names: readonly TownshipName[],
  primary: string,
  general: string,
  quote: string,
): Contest[] {
  return names.map((name) => ({
    id: `ks-${String(year)}-muni-township-${name}-contests`,
    office: TOWNSHIP_OFFICES[name],
    year,
    expect: [
      ...PARTIES.map((party) => ({ date: primary, kind: 'primary' as const, party })),
      { date: general, kind: 'general', party: null },
    ],
    quote,
  }));
}

/** The party declaration of each township office up that year, in each party's primary. */
export function partyCases(
  prefix: string,
  names: readonly TownshipName[],
  primary: string,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case[] {
  return names.flatMap((name) =>
    PARTIES.map((party) => ({
      id: `${prefix}-${name}-${party}`,
      office: TOWNSHIP_OFFICES[name],
      contest: { date: primary, kind: 'primary' as const, party },
      expect,
      quote,
    })),
  );
}

/** The independent nomination petition of each township office up that year. */
export function independentCases(
  prefix: string,
  names: readonly TownshipName[],
  general: string,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case[] {
  return names.map((name) => ({
    id: `${prefix}-${name}`,
    office: TOWNSHIP_OFFICES[name],
    contest: { date: general, kind: 'general' as const, party: null },
    expect,
    quote,
  }));
}
