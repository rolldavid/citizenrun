// The offices the municipal family's fixtures run its part on, with every OfficeRef key the part
// reads: a town council of more than 1,500 people and Scottsdale's council
// (data/templates/az/municipal.yaml, `town-council-seven` and `scottsdale-council`).
import type { ContestRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

export const MUNICIPAL_OFFICES = {
  townCouncil: {
    templateKey: 'town-council-seven',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'az_muni_even',
    trackSet: 'az_muni_nonpartisan',
    termYears: 2,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
  scottsdaleCouncil: {
    templateKey: 'scottsdale-council',
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'az_muni_even_majority',
    trackSet: 'az_muni_nonpartisan',
    termYears: 4,
    staggerGroup: null,
    countyGeoid: null,
    partisan: false,
    payAnnualCents: null,
    population: null,
  },
} as const satisfies Record<string, FixtureOffice>;

/** The consolidated primary and general of a year, as a calendar lists them. */
export function evenYearContests(primary: string, general: string): ContestRef[] {
  return [
    { date: primary, kind: 'primary', party: null },
    { date: general, kind: 'general', party: null },
  ];
}
