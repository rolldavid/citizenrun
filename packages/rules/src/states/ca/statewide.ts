// California's statewide family part (D-950, D-951): the schedule of the State Board of
// Equalization's four district members, elected at the gubernatorial elections. Their entry is
// written by district, so its offices carry no stagger group, and a schedule that gives the
// statewide primary of every even year would leave their years unknown (D-923). Their filing
// tracks are the base module's voter-nominated ones.
import type { StateRulesPart } from '../../compose.ts';
import { MONDAY, TUESDAY, addDays, nthWeekdayOfMonth, novemberElectionDay } from '../../dates.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
} from '../../types.ts';

const STATE = 'CA';

/** The schedule of the Board of Equalization's district members. */
export const CA_EQUALIZATION = 'ca_equalization';

const CODE_PAGE = 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml';

/** The text of Elections Code § 1000 in force from 2021, as SB 970 left it. */
const ESTABLISHED_DATES_FROM: IsoDate = '2021-01-01';

/** The first year this part serves: the first gubernatorial year under that text. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function electionsCode(section: string, quote: string, validFrom: IsoDate): Citation {
  return {
    citation: `Cal. Elections Code § ${section}`,
    sourceUrl: `${CODE_PAGE}?lawCode=ELEC&sectionNum=${section.replace(/\(.*$/, '')}`,
    quote,
    validFrom,
    validTo: null,
  };
}

const GUBERNATORIAL_PRIMARY_DAY = electionsCode(
  '1000(d)',
  '(d)The first Tuesday after the first Monday in June in each even-numbered year that is not evenly divisible by four.',
  ESTABLISHED_DATES_FROM,
);
const NOVEMBER_DAY = electionsCode(
  '1000(e)',
  '(e)The first Tuesday after the first Monday in November of each year.',
  ESTABLISHED_DATES_FROM,
);
const STATEMENT_OF_VOTE = electionsCode(
  '15501(b)',
  '(b)The Secretary of State shall prepare, certify, and file a statement of the vote from the compiled results no later than the 38th day after the election.',
  '2014-01-01',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${CA_EQUALIZATION} rules for ${String(year)}`);
  }
}

/** Cal. Const. art. XIII, § 17: the members are elected at gubernatorial elections. */
const isGubernatorialYear = (year: number): boolean => year % 4 === 2;

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  dateCitation: Citation,
): ContestOut {
  // A voter-nominated office: the top two of the primary meet at the general (D-329, R-016).
  return { date, kind, party: null, dateCitation, electsOutright: false };
}

/** The top-two primary in June and the general in November of a gubernatorial year. */
function equalizationContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (!isGubernatorialYear(year)) {
    return [];
  }
  const firstMonday = (month: number) => nthWeekdayOfMonth(year, month, MONDAY, 1);
  return [
    contest(addDays(firstMonday(6), TUESDAY - MONDAY), 'primary', GUBERNATORIAL_PRIMARY_DAY),
    contest(novemberElectionDay(year), 'general', NOVEMBER_DAY),
  ];
}

function certificationDate(office: OfficeRef, c: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== CA_EQUALIZATION || (c.kind !== 'primary' && c.kind !== 'general')) {
    return null;
  }
  return { value: addDays(c.date, 38), citation: STATEMENT_OF_VOTE };
}

export const caStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [CA_EQUALIZATION],
  trackSets: [],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) =>
    office.schedule === CA_EQUALIZATION ? equalizationContests(year) : [],
  filingTracks: () => [],
  certificationDate: ({ office, contest: c }) => certificationDate(office, c),
  runPlan: () => null,
};
