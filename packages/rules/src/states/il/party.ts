// Illinois's party offices (D-950, D-951): the schedule of Cook County's ward and township
// committeepersons. 10 ILCS 5/7-8(b) elects a ward committeeperson in each ward of a city of
// 200,000 or more at the general primaries of 1972 and every 4 years after, and a township
// committeeperson in each township outside such a city, in a county of 2,000,000 or more, at those of
// 1970 and every 4 years after: so Cook County's party committees are elected half at one general
// primary and half at the next. Their petitions are the base module's `il_precinct_committee` track
// set (7-12(5): precinct, township and ward committeepersons file with the county clerk).
import { TUESDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, IsoDate, OfficeRef } from '../../types.ts';

const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';
const ELECTION_CODE_7_8 = `${ILCS}001000050K7-8.htm`;
/** P.A. 102-15, which holds Section 2A-1.1b, the one-time 2022 dates. */
const PA_102_15 = 'https://ilga.gov/Documents/legislation/publicacts/102/102-0015.htm';

export const IL_PARTY_WARD_TOWNSHIP = 'il_party_ward_township';
export const IL_PARTY_COUNTY_CHAIR = 'il_party_county_chair';
export const IL_PARTY_NO_FILING = 'il_party_no_filing';

/** The template key whose years the schedule gives (D-894). */
export const WARD_OR_TOWNSHIP_KEY = 'ward-or-township-committeeperson';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`IL party: no rules for ${String(year)}`);
  }
}

/** The general primary's date (10 ILCS 5/2A-1.1(a); 2A-1.1b(k) for 2022). */
const EVEN_YEAR_DATES: Citation = {
  citation: '10 ILCS 5/2A-1.1',
  sourceUrl: `${ILCS}001000050K2A-1.1.htm`,
  quote:
    '(a) Except as otherwise provided in this Code, in even-numbered years, the general election shall be held on the first Tuesday after the first Monday of November; and an election to be known as the general primary election shall be held on the third Tuesday in March.',
  validFrom: '2021-12-17',
  validTo: null,
};
const PRIMARY_2022: Citation = {
  citation: '10 ILCS 5/2A-1.1b(k)',
  sourceUrl: PA_102_15,
  quote: '(k) The general primary election shall be held on June 28, 2022.',
  validFrom: '2022-01-01',
  validTo: '2022-12-31',
};

function generalPrimary(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  if (year === 2022) {
    return { date: '2022-06-28', citation: PRIMARY_2022 };
  }
  return { date: nthWeekdayOfMonth(year, 3, TUESDAY, 3), citation: EVEN_YEAR_DATES };
}

/** A cycle of 7-8(b): elected at the general primary of `first` and every `every` years after. */
export type Cycle = {
  readonly first: number;
  readonly every: number;
  readonly citation: string;
  readonly sourceUrl: string;
  readonly quote: string;
};

const WARD_CYCLE: Cycle = {
  first: 1972,
  every: 4,
  citation: '10 ILCS 5/7-8(b)',
  sourceUrl: ELECTION_CODE_7_8,
  quote:
    'At the primary in 1972 and at the general primary election every 4 years thereafter, each primary elector in cities having a population of 200,000 or over may vote for one candidate of his party in his ward for ward committeeperson.',
};
const TOWNSHIP_CYCLE: Cycle = {
  first: 1970,
  every: 4,
  citation: '10 ILCS 5/7-8(b)',
  sourceUrl: ELECTION_CODE_7_8,
  quote:
    'At the primary election in 1970 and at the general primary election every 4 years thereafter, each primary elector in counties containing a population of 2,000,000 or more, outside of cities containing a population of 200,000 or more, may vote for one candidate of his party for township committeeperson.',
};

/** The cycles each template key of the schedule is elected on (D-894); any other key has none. */
export const IL_PARTY_KEY_CYCLES: Readonly<Record<string, readonly Cycle[]>> = {
  [WARD_OR_TOWNSHIP_KEY]: [TOWNSHIP_CYCLE, WARD_CYCLE],
};

/**
 * The established parties whose primaries the State holds (10 ILCS 5/10-2), the two every
 * county clerk's primary notice in the fixtures lists.
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function onCycle(cycle: Cycle, year: number): boolean {
  return year >= cycle.first && (year - cycle.first) % cycle.every === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === IL_PARTY_COUNTY_CHAIR) {
    assertServed(year);
    return [];
  }
  if (office.schedule !== IL_PARTY_WARD_TOWNSHIP) {
    throw new RangeError(`IL party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const cycles = IL_PARTY_KEY_CYCLES[office.templateKey] ?? [];
  if (!cycles.some((cycle) => onCycle(cycle, year))) {
    return [];
  }
  const primary = generalPrimary(year);
  // The primary elects the committeeperson outright: "The one having the highest number of votes
  // shall be such ward committeeperson" (7-8(b); D-329).
  return PRIMARY_PARTIES.map((party) => ({
    date: primary.date,
    kind: 'primary',
    party,
    dateCitation: primary.citation,
    electsOutright: true,
  }));
}

export const ilPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [IL_PARTY_WARD_TOWNSHIP, IL_PARTY_COUNTY_CHAIR],
  trackSets: [IL_PARTY_NO_FILING],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: () => [],
  // A primary's canvass has no day the code fixes (10 ILCS 5/7-56), as the base module says.
  certificationDate: () => null,
  runPlan: () => null,
};
