import { novemberElectionDay, nthWeekdayOfMonth, TUESDAY } from '../../dates.ts';
import type {
  Citation,
  Computed,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  TrackOut,
} from '../../types.ts';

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

// Use the regular statutory windows after the one-year 2026 primary change.
// Earlier elections continue to carry their contemporaneous calendar evidence.
export const REGULAR_FROM = '2027-01-01';
export function electionLaw(section: string, part: string, quote: string): Citation {
  return {
    citation: `N.Y. Election Law § ${section}${part}`,
    sourceUrl: `https://www.nysenate.gov/legislation/laws/ELN/${section}`,
    quote,
    validFrom: REGULAR_FROM,
    validTo: null,
  };
}

// The ordinary date remains the alert date. A declination alone is insufficient
// to extend it. The filing data has no record of a subsequent substitution.
export const OPPORTUNITY_DUE = electionLaw(
  '6-158',
  '(4) (ordinary deadline, check the exception after declination and replacement)',
  'A petition of enrolled members of a party requesting an opportunity to write in the name of an undesignated candidate for a public office or party position at a primary election shall be filed not later than the eleventh Thursday preceding the primary election. However, where a designating petition has been filed and the person named therein has declined such designation and another person has been designated to fill the vacancy, then in that event, a petition for an opportunity to ballot in a primary election shall be filed not later than the tenth Thursday preceding such primary election.',
);

// This dates signatures, never the opening of a filing period. A party's
// eligible enrollment and the applicable designation threshold are separate
// facts. No minimum can be derived from total voter registration alone.
export const OPPORTUNITY_SIGNING = electionLaw(
  '6-164',
  ' (enrolled party members need at least the signers required for designation, no candidate need be named)',
  'A signature to a petition for an opportunity to ballot in primary elections made earlier than sixteen days before the last day to file designating petitions for the primary election shall not be counted.',
);

const WESTCHESTER_COUNTY = '36119';
const HOURS_URL = 'https://www.nysenate.gov/legislation/laws/ELN/1-106';

export const FILING_HOURS_1_106: Citation = {
  citation: 'N.Y. Election Law § 1-106(1)',
  sourceUrl: HOURS_URL,
  quote:
    'All papers required to be filed pursuant to the provisions of this chapter shall, unless otherwise provided, be filed between the hours of nine A.M. and five P.M.',
  validFrom: REGULAR_FROM,
  validTo: null,
};

const CITY_HOURS_1_106: Citation = {
  citation: 'N.Y. Election Law § 1-106(1)',
  sourceUrl: HOURS_URL,
  quote:
    'such office shall be open for the receipt of such petitions, certificates and objections until midnight on the last day to file any such petition, certificate or objection.',
  validFrom: REGULAR_FROM,
  validTo: null,
};

const WESTCHESTER_HOURS_1_106: Citation = {
  citation: 'N.Y. Election Law § 1-106(1)',
  sourceUrl: HOURS_URL,
  quote:
    'On the last day of filing in the county of Westchester, petitions of designation or nomination shall be filed between the hours of nine A.M. and midnight and such board of elections office shall be open to receive such petitions during the hours herein specified.',
  validFrom: REGULAR_FROM,
  validTo: null,
};

/** Closing hour of an Article 6 petition (§ 1-106(1)): 5 p.m., or midnight in NYC/Westchester. */
export function petitionClosingHour(
  office: OfficeRef,
  kind: 'party_primary' | 'independent' | 'write_in',
  contestDate: IsoDate,
): Computed<LocalTime> | null {
  if (contestDate < REGULAR_FROM) {
    return null;
  }
  if (kind === 'write_in') {
    return { value: '17:00', citation: FILING_HOURS_1_106 };
  }
  const county = office.countyGeoid;
  if (county === null) {
    return null;
  }
  if (NEW_YORK_CITY_COUNTIES.includes(county)) {
    return { value: '23:59', citation: CITY_HOURS_1_106 };
  }
  if (county === WESTCHESTER_COUNTY) {
    return { value: '23:59', citation: WESTCHESTER_HOURS_1_106 };
  }
  return { value: '17:00', citation: FILING_HOURS_1_106 };
}
