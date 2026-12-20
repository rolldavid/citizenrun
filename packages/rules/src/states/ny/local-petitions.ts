import { novemberElectionDay, nthWeekdayOfMonth, TUESDAY } from '../../dates.ts';
import type { Citation, ContestRef, OfficeRef, TrackOut } from '../../types.ts';

// The four parties named in Erie County's 2026 political calendar.
export const PRIMARY_PARTIES = [
  'democratic',
  'republican',
  'conservative',
  'working_families',
] as const;

export const NEW_YORK_CITY_COUNTIES: readonly string[] = [
  '36005',
  '36047',
  '36061',
  '36081',
  '36085',
];

export const PLACE_OF_FILING: Citation = {
  citation: 'N.Y. Election Law § 6-144',
  sourceUrl: 'https://legislation.nysenate.gov/pdf/laws/ELN6-144/',
  quote:
    'Petitions, certificates and minutes specified in this article shall be filed in the office of the Board of Elections of the county, except as follows: for an office or position to be voted for wholly within the city of New York, in the office of the Board of Elections of that city',
  validFrom: '2022-01-01',
  validTo: null,
};

/**
 * Article 6 petitions only, including an opportunity to ballot (§ 6-164).
 * The caller has to establish the office's territory independently. A county
 * code by itself would not exclude multi-county districts or village elections.
 */
export function petitionBoard(
  office: OfficeRef,
  contest: ContestRef,
  territory: 'county' | 'town' | 'nyc',
): TrackOut['whereToFile'] {
  const county = office.countyGeoid;
  if (
    office.state !== 'NY' ||
    office.partisan !== true ||
    county === null ||
    !/^36\d{2}[13579]$/.test(county) ||
    county > '36123' ||
    NEW_YORK_CITY_COUNTIES.includes(county) !== (territory === 'nyc') ||
    contest.date < '2023-01-01'
  )
    return null;
  const year = Number(contest.date.slice(0, 4));
  const primary = contest.kind === 'primary';
  if (
    primary
      ? !PRIMARY_PARTIES.some((party) => party === contest.party) ||
        contest.date !== nthWeekdayOfMonth(year, 6, TUESDAY, 4)
      : contest.kind !== 'general' ||
        contest.party !== null ||
        contest.date !== novemberElectionDay(year)
  )
    return null;

  // § 6-108 allows caucuses in some towns. This is the destination of a
  // petition if that party uses a primary, never a filing instruction for a caucus.
  const value =
    territory === 'nyc'
      ? 'the Board of Elections in the City of New York'
      : territory === 'town' && primary
        ? 'the county board of elections if the party nominates by town primary'
        : 'the county board of elections';
  return { value, citation: PLACE_OF_FILING };
}
