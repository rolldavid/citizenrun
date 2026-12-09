// The offices Maryland's municipal family fixtures run its part on: Baltimore City's Mayor,
// Comptroller, City Council President and a City Council member, with every OfficeRef key the
// part reads, and the fixture rows each calendar gives every one of them.
import type { ContestRef, OfficeRef, RulesFixture } from '../../../types.ts';

/** Every key the part reads but the state and the derived cycle, so a test can complete it. */
type FixtureOffice = Omit<OfficeRef, 'state' | 'derivedCycle'>;

const BALTIMORE_CITY = '24510';

function baltimoreOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'md_muni_baltimore',
    trackSet: 'md_muni_baltimore_filing',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: BALTIMORE_CITY,
    partisan: true,
    payAnnualCents: null,
    population: 568271,
  };
}

export const MUNICIPAL_OFFICES = {
  mayor: baltimoreOffice('baltimore-mayor', 'mayor'),
  comptroller: baltimoreOffice('baltimore-comptroller', 'city-officer'),
  councilPresident: baltimoreOffice('baltimore-council-president', 'city-council'),
  councilMember: baltimoreOffice('baltimore-council', 'city-council'),
} as const;

const NAMED = Object.entries(MUNICIPAL_OFFICES);

type Contest = RulesFixture['contests'][number];
type Case = RulesFixture['cases'][number];

/** One contest row per office: the two principal parties' primaries and the general election. */
export function contestRows(year: number, primary: string, general: string, quote: string): Contest[] {
  return NAMED.map(([name, office]) => ({
    id: `md-${String(year)}-contests-${name}`,
    office,
    year,
    expect: [
      { date: primary, kind: 'primary', party: 'democratic' },
      { date: primary, kind: 'primary', party: 'republican' },
      { date: general, kind: 'general', party: null },
    ],
    quote,
  }));
}

/** One case per office for a track of one contest. */
export function caseRows(
  year: number,
  track: string,
  contest: ContestRef,
  expect: Case['expect'],
  quote: string,
): Case[] {
  return NAMED.map(([name, office]) => ({
    id: `md-${String(year)}-${track}-${name}`,
    office,
    contest,
    expect,
    quote,
  }));
}
