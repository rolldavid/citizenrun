// The Chicago offices the municipal family's fixtures run its part on, with every OfficeRef key
// the part reads.
import type { ContestRef, FixtureTrackExpect, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];

function chicagoOffice(templateKey: string, officeTypeId: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule: 'il_muni_chicago',
    trackSet: 'il_muni_nonpartisan_primary',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: '17031',
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const CHICAGO_OFFICES = {
  mayor: chicagoOffice('chicago-mayor', 'mayor'),
  alderperson: chicagoOffice('chicago-alderpersons', 'city-council'),
} as const;

/** One case per Chicago office for a contest, with the same expectation and quote. */
export function chicagoCases(
  prefix: string,
  contest: ContestRef,
  expect: readonly FixtureTrackExpect[],
  quote: string,
): Case[] {
  return Object.entries(CHICAGO_OFFICES).map(([name, office]) => ({
    id: `${prefix}-${name}`,
    office,
    contest,
    expect,
    quote,
  }));
}
