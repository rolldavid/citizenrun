// Ohio's counties family part (D-950, D-951): the years of the charter county councils elected by
// district. A by-district office carries no stagger group (PIPE-expand step 10), so the schedule
// oh_county_charter gives each council's years from its template key: Cuyahoga County's odd
// districts every fourth year from 2010 and its even districts every fourth year from 2012 (the
// charter's initial terms of four and two years), and Summit County's eight districts every fourth
// year from 1992. Its contests are the even-year primary and general election of R.C. 3501.01; the
// filing tracks stay the base module's oh_partisan, which this part does not declare.
import type { StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
} from '../../types.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

const ORC = 'https://codes.ohio.gov/ohio-revised-code';
const OAG_2009_051 =
  'https://ohioattorneygeneral.gov/getattachment/97606672-a99d-4e9d-bd55-314e4aeefd04/2009-051.aspx';
const SUMMIT_CHARTER = 'https://co.summitoh.net/files-generic/13031/file/summitcountycharter.pdf';

export const OH_COUNTY_CHARTER = 'oh_county_charter';

/** The first year the part serves: the earliest published proclamation its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2024;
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

/** R.C. 3501.01 as each version from 2023-10-03 on reads on the code site, the same words in each. */
const R3501_01_SPANS = [
  ['2023-10-03', '2025-09-29', '/10-3-2023'],
  ['2025-09-30', '2026-03-19', '/9-30-2025'],
  ['2026-03-20', '2026-06-15', '/3-20-2026'],
  ['2026-06-16', null, ''],
] as const;

function versions(citation: string, quote: string): readonly Versioned<Citation>[] {
  return R3501_01_SPANS.map(([validFrom, validTo, path]) => ({
    validFrom,
    validTo,
    rule: cite(citation, `${ORC}/section-3501.01${path}`, quote, validFrom, validTo),
  }));
}

const PRIMARY_DATE = versions(
  'R.C. 3501.01(E)(1)',
  'Primary elections shall be held on the first Tuesday after the first Monday in May of each year except in years in which a presidential primary election is held.',
);
/** The general of an even year, the day a key with only a derived cycle is elected on (D-942). */
const GENERAL_DAY = versions(
  'R.C. 3501.01(C)',
  'means the election held on the first Tuesday after the first Monday in November in each even-numbered year',
);
const PRESIDENTIAL_PRIMARY_DATE = versions(
  'R.C. 3501.01(E)(2)',
  'In years in which a presidential primary election is held, all primary elections shall be held on the third Tuesday after the first Monday in March except as otherwise authorized by a municipal or county charter.',
);

const CUYAHOGA_INITIAL_TERMS = cite(
  'Cuyahoga County Charter art. XIII, sec. 13.02 (as quoted in Ohio Attorney General Opinion 2009-051)',
  OAG_2009_051,
  'The initial terms of the six members elected from Council Districts 1,3,5, 7, 9, and 11 shall be for four years, and the initial terms for the members elected from Districts 2, 4,6,8, and 10 shall be for two years.',
  '2010-01-01',
);
const SUMMIT_DISTRICTS = cite(
  'Summit County Charter sec. 3.01.1',
  SUMMIT_CHARTER,
  'In the regular State election in 1992, eight (8) members of County Council shall be elected, one (1) member from each district.',
  '1993-11-02',
);
const CANVASS_COMPLETE = cite(
  'R.C. 3505.32',
  `${ORC}/section-3505.32`,
  'The board shall complete the canvass not later than the twenty-first day after the day of the election.',
  '2023-10-03',
);

type Cycle = { readonly first: number; readonly every: number; readonly citation: Citation };

const CUYAHOGA_ODD: Cycle = { first: 2010, every: 4, citation: CUYAHOGA_INITIAL_TERMS };
const CUYAHOGA_EVEN: Cycle = { first: 2012, every: 4, citation: CUYAHOGA_INITIAL_TERMS };

/** The years each template key is elected in: the first election and every fourth year after. */
const KEY_CYCLES: ReadonlyMap<string, Cycle> = new Map([
  ...Array.from({ length: 11 }, (_, i): [string, Cycle] => [
    `cuyahoga-council-district-${String(i + 1)}`,
    (i + 1) % 2 === 1 ? CUYAHOGA_ODD : CUYAHOGA_EVEN,
  ]),
  ['summit-council-district', { first: 1992, every: 4, citation: SUMMIT_DISTRICTS }],
]);

/**
 * The parties whose primaries the county boards publish in the years served: the two major parties
 * (the 2024 and 2026 proclamations and schedules name no minor party's primary).
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`oh counties: no rules for ${String(year)}`);
  }
}

/** Presidential primaries are held every fourth year (R.C. 3501.01(E)(2)). */
function primaryDay(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  if (year % 4 === 0) {
    const firstMondayMarch = nthWeekdayOfMonth(year, 3, MONDAY, 1);
    const date = addDays(firstWeekdayAfter(firstMondayMarch, TUESDAY), 14);
    return { date, citation: selectVersion(PRESIDENTIAL_PRIMARY_DATE, date) };
  }
  const date = firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
  return { date, citation: selectVersion(PRIMARY_DATE, date) };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== OH_COUNTY_CHARTER) {
    throw new RangeError(`oh counties: unknown schedule ${office.schedule}`);
  }
  const cited = KEY_CYCLES.get(office.templateKey);
  // A key with no cited cycle: its derived cycle's even years (D-942), else none (D-923).
  const cycle = cycleOf(office, cited);
  if (cycle === undefined || !inCycle(cycle, year)) {
    return [];
  }
  if (cited === undefined ? year % 2 !== 0 : year < cited.first) {
    return [];
  }
  const primary = primaryDay(year);
  const generalDay = novemberElectionDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.date,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: generalDay,
      kind: 'general',
      party: null,
      dateCitation: cited === undefined ? selectVersion(GENERAL_DAY, generalDay) : cited.citation,
      electsOutright: false,
    },
  ];
}

/** The board completes the canvass by the twenty-first day after the election (R.C. 3505.32). */
function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.date < CANVASS_COMPLETE.validFrom) {
    return null;
  }
  return { value: addDays(contest.date, 21), citation: CANVASS_COMPLETE };
}

export const ohCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [OH_COUNTY_CHARTER],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  // The offices on this schedule file on the base module's oh_partisan.
  filingTracks: () => [],
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: () => null,
};
