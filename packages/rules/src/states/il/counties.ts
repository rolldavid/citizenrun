// Illinois's counties family part (D-950, D-951): the years of the Cook County offices elected by
// district. A by-district office carries no stagger group (PIPE-expand step 10), so the schedule
// il_county_cook_general gives each office's years from its template key: the Board of
// Commissioners every fourth year from 1978 (10 ILCS 5/2A-22), and each district of the Board of
// Review on the decade's sequence of 35 ILCS 200/5-5(c). Its contests are the even-year general
// primary and general election of 10 ILCS 5/2A-1.1; the filing tracks stay the base module's
// il_established_party, which this part does not declare.
import type { StateRulesPart } from '../../compose.ts';
import { TUESDAY, addDays, novemberElectionDay, nthWeekdayOfMonth } from '../../dates.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
} from '../../types.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';
const PA_102_15 = 'https://ilga.gov/Documents/legislation/publicacts/102/102-0015.htm';

export const IL_COUNTY_COOK_GENERAL = 'il_county_cook_general';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const EVEN_YEAR_DATES = cite(
  '10 ILCS 5/2A-1.1',
  `${ILCS}001000050K2A-1.1.htm`,
  '(a) Except as otherwise provided in this Code, in even-numbered years, the general election shall be held on the first Tuesday after the first Monday of November; and an election to be known as the general primary election shall be held on the third Tuesday in March.',
  '2021-12-17',
);
const PRIMARY_2022 = cite(
  '10 ILCS 5/2A-1.1b(k)',
  PA_102_15,
  '(k) The general primary election shall be held on June 28, 2022.',
  '2022-01-01',
  '2022-12-31',
);
const COOK_COMMISSIONERS = cite(
  '10 ILCS 5/2A-22',
  `${ILCS}001000050K2A-22.htm`,
  'County Commissioners and the President of the County Board of Cook County, and the Chief Executive officer in other home rule counties, shall be elected at the general election in 1978 and at the general election every 4 years thereafter.',
  '2022-01-01',
);
const BOARD_OF_REVIEW = cite(
  '35 ILCS 200/5-5(c)',
  `${ILCS}003502000K5-5.htm`,
  'The commissioner from the first district shall be elected to terms of 4 years, 4 years, and 2 years. The commissioner from the second district shall be elected to terms of 4 years, 2 years, and 4 years. The commissioner from the third district shall be elected to terms of 2 years, 4 years, and 4 years.',
  '2022-01-01',
);
const COUNTY_CANVASS = cite(
  '10 ILCS 5/22-1',
  `${ILCS}001000050K22-1.htm`,
  'Within 21 days after the close of the election at which candidates for offices hereinafter named in this Section are voted upon, the election authorities of the respective counties shall open the returns and make abstracts of the votes',
  '2019-01-01',
);

/**
 * The years each template key is elected in. The Board of Review's districts are reapportioned in
 * the year after each decennial census (35 ILCS 200/5-5(c)), so the election after it, in the year
 * ending in 2, elects all three, and each district then serves its three terms: the first 4, 4 and
 * 2 years (years ending in 2, 6 and 0), the second 4, 2 and 4 (2, 6 and 8), the third 2, 4 and 4
 * (2, 4 and 8).
 */
const KEY_YEARS: Readonly<
  Record<string, { readonly elected: (year: number) => boolean; readonly citation: Citation }>
> = {
  'cook-county-board': { elected: (year) => (year - 1978) % 4 === 0, citation: COOK_COMMISSIONERS },
  'cook-board-of-review-1': {
    elected: (year) => [2, 6, 0].includes(year % 10),
    citation: BOARD_OF_REVIEW,
  },
  'cook-board-of-review-2': {
    elected: (year) => [2, 6, 8].includes(year % 10),
    citation: BOARD_OF_REVIEW,
  },
  'cook-board-of-review-3': {
    elected: (year) => [2, 4, 8].includes(year % 10),
    citation: BOARD_OF_REVIEW,
  },
};

/**
 * A key with no cited years is elected in its derived cycle's years, its general citing the
 * even-year general's day (D-942); with no derived cycle, never (D-923).
 */
function derivedRule(office: OfficeRef): (typeof KEY_YEARS)[string] | undefined {
  const cycle = cycleOf(office, undefined);
  return cycle === undefined
    ? undefined
    : { elected: (year) => inCycle(cycle, year), citation: EVEN_YEAR_DATES };
}

/** The established parties whose primaries the State holds (10 ILCS 5/10-2), as the base module gives them. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`IL: no rules for ${String(year)}`);
  }
}

function generalPrimary(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  if (year === 2022) {
    return { date: '2022-06-28', citation: PRIMARY_2022 };
  }
  return { date: nthWeekdayOfMonth(year, 3, TUESDAY, 3), citation: EVEN_YEAR_DATES };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== IL_COUNTY_COOK_GENERAL) {
    throw new RangeError(`il counties: unknown schedule ${office.schedule}`);
  }
  const rule = KEY_YEARS[office.templateKey] ?? derivedRule(office);
  if (year % 2 !== 0 || rule === undefined || !rule.elected(year)) {
    return [];
  }
  const primary = generalPrimary(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.date,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: rule.citation,
      electsOutright: false,
    },
  ];
}

/** The county canvass of Article 22 for the general election; a primary's canvass has no fixed day. */
function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    return null;
  }
  return { value: addDays(contest.date, 21), citation: COUNTY_CANVASS };
}

export const ilCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [IL_COUNTY_COOK_GENERAL],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  // The offices on this schedule file on the base module's il_established_party.
  filingTracks: () => [],
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: () => null,
};
