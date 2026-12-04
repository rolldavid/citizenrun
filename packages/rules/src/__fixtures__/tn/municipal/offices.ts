// The municipal offices of Shelby County that the family's fixtures run its part on, with every
// OfficeRef key the part reads, and the contests and cases each published calendar gives them.
import type { ContestRef, RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];
type Case = RulesFixture['cases'][number];
type Contest = RulesFixture['contests'][number];

function office(templateKey: string, officeTypeId: string, schedule: string): FixtureOffice {
  return {
    templateKey,
    officeTypeId,
    jurisdictionKind: 'city',
    schedule,
    trackSet: 'tn_muni_nonpartisan',
    termYears: null,
    staggerGroup: null,
    countyGeoid: '47157',
    partisan: false,
    payAnnualCents: null,
    population: null,
  };
}

export const MUNICIPAL_OFFICES = {
  /** The Town of Arlington elects with the regular August election. */
  arlingtonMayor: office('arlington-mayor', 'mayor', 'tn_muni_august'),
  arlingtonAldermen: office('arlington-aldermen', 'city-council', 'tn_muni_august'),
  /** The other municipalities of the county elect with the regular November election. */
  bartlettMayor: office('bartlett-mayor', 'mayor', 'tn_muni_november'),
  bartlettAldermen: office('bartlett-aldermen', 'city-council', 'tn_muni_november'),
  collierville: office('collierville-aldermen', 'city-council', 'tn_muni_november'),
  germantown: office('germantown-aldermen', 'city-council', 'tn_muni_november'),
  millington: office('millington-aldermen', 'city-council', 'tn_muni_november'),
} as const;

export type MunicipalOfficeName = keyof typeof MUNICIPAL_OFFICES;

function general(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

/** The year's one general contest for each named office. */
export function municipalContests(
  year: number,
  date: string,
  names: readonly MunicipalOfficeName[],
  quote: string,
): readonly Contest[] {
  return names.map((name) => ({
    id: `tn-${String(year)}-municipal-contests-${name}`,
    office: MUNICIPAL_OFFICES[name],
    year,
    expect: [general(date)],
    quote,
  }));
}

/** The nominating-petition and withdrawal deadlines of each named office's August election. */
export function petitionCases(
  year: number,
  dates: { readonly election: string; readonly deadline: string; readonly withdrawal: string },
  names: readonly MunicipalOfficeName[],
  quote: string,
): readonly Case[] {
  return names.map((name) => ({
    id: `tn-${String(year)}-municipal-petition-${name}`,
    office: MUNICIPAL_OFFICES[name],
    contest: general(dates.election),
    expect: [
      {
        track: 'nonpartisan',
        closesOn: dates.deadline,
        closesTime: '12:00',
        petitionDue: dates.deadline,
        withdrawalDeadline: dates.withdrawal,
      },
    ],
    quote,
  }));
}
