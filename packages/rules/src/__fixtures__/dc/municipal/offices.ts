// The Advisory Neighborhood Commissioner offices that the family's fixtures run its part on, with
// every OfficeRef key the part reads, and the contest and petition case each published calendar
// gives them.
import type { ContestRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function commissioner(templateKey: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId: 'city-council',
    jurisdictionKind: 'city',
    schedule: 'dc_muni_anc',
    trackSet: 'dc_muni_anc_petition',
    termYears: 2,
    staggerGroup: null,
    countyGeoid: '11001',
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const ANC_OFFICES = {
  /** ANC 1A's single-member districts 1A01 to 1A09. */
  anc1a: commissioner('anc-1a'),
  /** ANC 1A's single-member district 1A10. */
  anc1a10: commissioner('anc-1a10'),
  /** ANC 8E's single-member districts 8E01 to 8E09. */
  anc8e: commissioner('anc-8e'),
} as const;

export type AncOfficeName = keyof typeof ANC_OFFICES;

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

/** The year's one general contest for each named office. */
export function ancContests(
  year: number,
  date: string,
  names: readonly AncOfficeName[],
  quote: string,
): readonly Contest[] {
  return names.map((name) => ({
    id: `dc-${String(year)}-anc-contests-${name}`,
    office: ANC_OFFICES[name],
    year,
    expect: [general(date)],
    quote,
  }));
}

/** The nominating-petition deadline of each named office's general election. */
export function ancPetitionCases(
  year: number,
  dates: { readonly election: string; readonly deadline: string },
  names: readonly AncOfficeName[],
  quote: string,
): readonly Case[] {
  return names.map((name) => ({
    id: `dc-${String(year)}-anc-petition-${name}`,
    office: ANC_OFFICES[name],
    contest: general(dates.election),
    expect: [
      {
        track: 'nonpartisan',
        closesOn: dates.deadline,
        closesTime: '17:00',
        petitionDue: dates.deadline,
      },
    ],
    quote,
  }));
}
