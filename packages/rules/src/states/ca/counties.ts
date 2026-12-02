// California's counties family (D-950, D-951): the schedule of the County Executive the Los Angeles
// County Charter makes elective. Every other county office files and is elected on the base
// module's schedules and track sets.
import type { StateRulesPart } from '../../compose.ts';
import { MONDAY, TUESDAY, addDays, nthWeekdayOfMonth } from '../../dates.ts';
import type { Citation, ContestOut, IsoDate } from '../../types.ts';

const CODE_PAGE = 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml';
const CHARTER = 'https://file.lacounty.gov/SDSInter/bos/supdocs/193728.pdf';

/** The Los Angeles County Executive, from the 2028 election (Charter art. III-B, § 11.2). */
export const COUNTY_EXECUTIVE = 'ca_county_executive';
const FIRST_YEAR = 2028;

/** The charter amendment as the voters adopted it on 5 November 2024 (Measure G). */
const CHARTER_FROM: IsoDate = '2024-11-05';

const EXECUTIVE_ELECTED: Citation = {
  citation: 'Los Angeles County Charter art. III-B, § 11.2 (Measure G, 2024)',
  sourceUrl: CHARTER,
  quote:
    'Section 11.2. At the general election to be held in 2028, a County Executive shall be elected, whose term shall begin at noon on the first Monday in December after their election and shall end at noon on the first Monday in December four years thereafter. The County Executive shall thereafter be elected at each general election for which the office of President appears on the ballot.',
  validFrom: CHARTER_FROM,
  validTo: null,
};

/** A nonpartisan office's primary elects a candidate with a majority (Elections Code § 8140). */
const MAJORITY_AT_PRIMARY: Citation = {
  citation: 'Cal. Elections Code § 8140',
  sourceUrl: `${CODE_PAGE}?lawCode=ELEC&sectionNum=8140`,
  quote:
    'Any candidate for a nonpartisan office who at a primary election receives votes on a majority of all the ballots cast for candidates for that office shall be elected to that office.',
  validFrom: '1995-01-01',
  validTo: null,
};

/** The county canvass (Elections Code § 15372(a)), in the text in force from 1 October 2025. */
const COUNTY_CANVASS: Citation = {
  citation: 'Cal. Elections Code § 15372(a)',
  sourceUrl: `${CODE_PAGE}?lawCode=ELEC&sectionNum=15372`,
  quote:
    '(a)The elections official shall prepare a certified statement of the results of the election and submit it to the governing body within 30 days of the election',
  validFrom: '2025-10-01',
  validTo: null,
};

/** The Tuesday after the first Monday of a month (Elections Code § 1000(a), (e)). */
function firstTuesdayAfterFirstMonday(year: number, month: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, month, MONDAY, 1), TUESDAY - MONDAY);
}

/**
 * The presidential primary (March) and the general (November) of each presidential year from 2028:
 * a majority at the primary elects; otherwise the general decides.
 */
function executiveContests(year: number): readonly ContestOut[] {
  if (year < FIRST_YEAR || year % 4 !== 0) {
    return [];
  }
  return [
    {
      date: firstTuesdayAfterFirstMonday(year, 3),
      kind: 'primary',
      party: null,
      dateCitation: MAJORITY_AT_PRIMARY,
      electsOutright: true,
    },
    {
      date: firstTuesdayAfterFirstMonday(year, 11),
      kind: 'general',
      party: null,
      dateCitation: EXECUTIVE_ELECTED,
      electsOutright: false,
    },
  ];
}

export const caCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [COUNTY_EXECUTIVE],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) =>
    office.schedule === COUNTY_EXECUTIVE ? executiveContests(year) : [],
  filingTracks: () => [],
  certificationDate: ({ office, contest }) => {
    if (office.schedule !== COUNTY_EXECUTIVE || contest.date < COUNTY_CANVASS.validFrom) {
      return null;
    }
    return { value: addDays(contest.date, 30), citation: COUNTY_CANVASS };
  },
  runPlan: () => null,
};
