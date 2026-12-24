// Ohio's courts (D-950, D-951): the filing of a candidate for judge of a court of appeals, whose
// district is a union of counties. The candidate files the declaration, the independent's petition and
// the write-in declaration with the board of elections of the district's most populous county
// (R.C. 3513.05, 3513.257, 3513.041), and needs the signers of a district office, not of a statewide
// one. The contests are the base module's `oh_judicial` schedule; the Supreme Court, the courts of
// common pleas and the municipal courts file on the base module's track sets. The county courts'
// judges are elected at the general of each even year and nominated only by petition (R.C. 1907.13(C)),
// so their schedule `oh_court_county` gives the general alone (D-923: the template's stagger names the
// years each seat is up). The judges of a municipal court whose territory is one city are nominated as
// that city's charter or R.C. 1901.07(B) provides; `oh_court_municipal` gives them no track yet.
import {
  addDays,
  daysBefore,
  firstWeekdayAfter,
  MONDAY,
  novemberElectionDay,
  nthWeekdayOfMonth,
  selectVersion,
  SUNDAY,
  TUESDAY,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackOut,
} from '../../types.ts';
import { ohBaseRules } from './base.ts';
import { localJudicialFee } from './regular-filings.ts';

export const OH_COURT_APPEALS = 'oh_court_appeals';
/** The county courts' schedule: the general election of each even year (R.C. 1907.13(C)). */
export const OH_COURT_COUNTY = 'oh_court_county';
/** The judges of a municipal court of one city: no filing track is computed yet (R.C. 1901.07(B)). */
export const OH_COURT_MUNICIPAL = 'oh_court_municipal';

const ORC = 'https://codes.ohio.gov/ohio-revised-code';

/**
 * The first contest date the part serves: R.C. 3513.257's text in force from 2021-09-30 is the
 * earliest version of the independent's rules that was read.
 */
export const FIRST_SERVED_DATE: IsoDate = '2021-09-30';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

/** One text in force over the versions the official code site lists, each holding the same words. */
function versions(
  citation: string,
  section: string,
  quote: string,
  spans: readonly (readonly [IsoDate, IsoDate | null, string])[],
): readonly Versioned<Citation>[] {
  return spans.map(([validFrom, validTo, path]) => ({
    validFrom,
    validTo,
    rule: cite(citation, `${ORC}/${section}${path}`, quote, validFrom, validTo),
  }));
}

// --- the primary's date: R.C. 3501.01(E), as each version on the code site reads ---

const R3501_01_SPANS = [
  ['2019-10-17', '2021-09-29', '/10-17-2019'],
  ['2021-09-30', '2023-04-06', '/9-30-2021'],
  ['2023-04-07', '2023-10-02', '/4-7-2023'],
  ['2023-10-03', '2025-09-29', '/10-3-2023'],
  ['2025-09-30', '2026-03-19', '/9-30-2025'],
  ['2026-03-20', '2026-06-15', '/3-20-2026'],
  ['2026-06-16', null, ''],
] as const;
const PRIMARY_DATE = versions(
  'R.C. 3501.01(E)(1)',
  'section-3501.01',
  'Primary elections shall be held on the first Tuesday after the first Monday in May of each year except in years in which a presidential primary election is held.',
  R3501_01_SPANS,
);
const PRESIDENTIAL_PRIMARY_DATE = versions(
  'R.C. 3501.01(E)(2)',
  'section-3501.01',
  'In years in which a presidential primary election is held, all primary elections shall be held on the third Tuesday after the first Monday in March except as otherwise authorized by a municipal or county charter.',
  R3501_01_SPANS,
);

/** The primary of `year`: March in a presidential year (every fourth year), else May (R.C. 3501.01(E)). */
export function primaryDay(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  if (year % 4 === 0) {
    const firstMondayMarch = nthWeekdayOfMonth(year, 3, MONDAY, 1);
    const date = addDays(firstWeekdayAfter(firstMondayMarch, TUESDAY), 14);
    return { date, citation: selectVersion(PRESIDENTIAL_PRIMARY_DATE, date) };
  }
  const date = firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
  return { date, citation: selectVersion(PRIMARY_DATE, date) };
}

const STATE_GENERAL = versions(
  'R.C. 3501.01(C)',
  'section-3501.01',
  'means the election held on the first Tuesday after the first Monday in November in each even-numbered year',
  R3501_01_SPANS,
);

/**
 * A county court's contest: the general of an even year, and no primary, because "All candidates for
 * county court judge shall be nominated by petition" (R.C. 1907.13(C)).
 */
function countyCourtContests(year: number): readonly ContestOut[] {
  if (year % 2 !== 0) {
    return [];
  }
  const date = novemberElectionDay(year);
  return [
    {
      date,
      kind: 'general',
      party: null,
      dateCitation: selectVersion(STATE_GENERAL, date),
      electsOutright: false,
    },
  ];
}

// --- the declaration of candidacy: R.C. 3513.05 (the 2014 and 2026 texts read alike here) ---

const R3513_05_SPANS = [
  ['2014-02-05', '2026-06-15', '/2-5-2014'],
  ['2026-06-16', null, ''],
] as const;
const DECLARATION_DEADLINE = versions(
  'R.C. 3513.05',
  'section-3513.05',
  'not later than four p.m. of the ninetieth day before the day of the primary election',
  R3513_05_SPANS,
);
const DECLARATION_FILED_WITH_DISTRICT = versions(
  'R.C. 3513.05',
  'section-3513.05',
  'the petition shall be filed with the board of elections of the county within which the major portion',
  R3513_05_SPANS,
);
const DECLARATION_SIGNERS = versions(
  'R.C. 3513.05',
  'section-3513.05',
  'shall be signed by not less than fifty qualified electors',
  R3513_05_SPANS,
);
const MINOR_PARTY_SIGNERS = versions(
  'R.C. 3513.05',
  'section-3513.05',
  'If the declaration of candidacy declares a candidacy for party nomination or for election as a candidate of a minor party, the minimum number of signatures on such petition is one-half the minimum number provided in this section',
  R3513_05_SPANS,
);

// --- the independent's petition: R.C. 3513.257 (the text in force from 2021-09-30) ---

const INDEPENDENT_DEADLINE = cite(
  'R.C. 3513.257',
  `${ORC}/section-3513.257`,
  'shall file no later than four p.m. of the day before the day of the primary election',
  FIRST_SERVED_DATE,
);
const INDEPENDENT_FILED_WITH_DISTRICT = cite(
  'R.C. 3513.257',
  `${ORC}/section-3513.257`,
  'which had a population greater than that of any other county,',
  FIRST_SERVED_DATE,
);
const INDEPENDENT_ONE_PERCENT = cite(
  'R.C. 3513.257(C)',
  `${ORC}/section-3513.257`,
  'shall contain a number of signatures equal to at least one per cent of those electors',
  FIRST_SERVED_DATE,
);

// --- the write-in declaration: R.C. 3513.041 (the text in force from 2010-07-02) ---

const WRITE_IN_DEADLINE = cite(
  'R.C. 3513.041',
  `${ORC}/section-3513.041`,
  'before four p.m. of the seventy-second day preceding the election at which such candidacy is to be considered',
  '2010-07-02',
);
const WRITE_IN_FILED_WITH_DISTRICT = cite(
  'R.C. 3513.041',
  `${ORC}/section-3513.041`,
  'such declaration shall be filed with the board of elections of the most populous county in such district.',
  '2010-07-02',
);

// --- computation of time: R.C. 1.14 ---

const NEXT_DAY = versions(
  'R.C. 1.14',
  'section-1.14',
  'except that, when the last day falls on Sunday or a legal holiday, the act may be done on the next succeeding day that is not Sunday or a legal holiday.',
  [
    ['2001-04-10', '2021-09-29', '/4-10-2001'],
    ['2021-09-30', null, ''],
  ],
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** A legal holiday of the state's calendars of the date's year and its neighbours. */
function isLegalHoliday(d: IsoDate, holidays: StateHolidays): boolean {
  const year = yearOf(d);
  return [year - 1, year, year + 1].some((y) => {
    try {
      return holidays(y).holidays.some((h) => h.date === d);
    } catch (error) {
      if (error instanceof RangeError) {
        return false; // a year the state's calendar does not serve has no listed holiday
      }
      throw error;
    }
  });
}

/** R.C. 1.14: a last day on a Sunday or a legal holiday moves to the next day that is neither. */
function lastDay(
  unrolled: IsoDate,
  citation: Citation,
  contestDate: IsoDate,
  holidays: StateHolidays,
): Computed<IsoDate> {
  let value = unrolled;
  while (weekdayOf(value) === SUNDAY || isLegalHoliday(value, holidays)) {
    value = addDays(value, 1);
  }
  return {
    value,
    citation: value === unrolled ? citation : selectVersion(NEXT_DAY, contestDate),
  };
}

// --- tracks ---

const SIXTEEN = '16:00';
const MAJOR_PARTIES: readonly string[] = ['democratic', 'republican'];
const DISTRICT_BOARD = "the board of elections of the most populous county of the court's district";

function emptyTrack(
  track: TrackOut['track'],
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track,
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The declaration and petition, due at 4 p.m. on the 90th day before the primary (R.C. 3513.05). */
function partyPrimaryTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const primary = contest.date;
  const citation = selectVersion(DECLARATION_DEADLINE, primary);
  const due = lastDay(daysBefore(primary, 90), citation, primary, holidays);
  const minor = contest.party !== null && !MAJOR_PARTIES.includes(contest.party);
  const signatures: Computed<SignatureRule> = minor
    ? { value: { kind: 'fixed', count: 25 }, citation: selectVersion(MINOR_PARTY_SIGNERS, primary) }
    : {
        value: { kind: 'fixed', count: 50 },
        citation: selectVersion(DECLARATION_SIGNERS, primary),
      };
  return {
    ...emptyTrack('party_primary', due),
    fee: localJudicialFee('party_primary', due.value),
    closesTime: { value: SIXTEEN, citation },
    petitionDue: due,
    signatures,
    whereToFile: {
      value:
        "the board of elections of the county holding the major portion of the district's population",
      citation: selectVersion(DECLARATION_FILED_WITH_DISTRICT, primary),
    },
  };
}

/** The statement of candidacy and petition, due at 4 p.m. the day before the primary (R.C. 3513.257). */
function independentTrack(election: IsoDate, holidays: StateHolidays): TrackOut {
  const primary = primaryDay(yearOf(election)).date;
  const due = lastDay(daysBefore(primary, 1), INDEPENDENT_DEADLINE, election, holidays);
  return {
    ...emptyTrack('independent', due),
    fee: localJudicialFee('independent', due.value),
    closesTime: { value: SIXTEEN, citation: INDEPENDENT_DEADLINE },
    petitionDue: due,
    signatures: {
      value: { kind: 'percent_of_votes', percent: 1, base: 'last_governor' },
      citation: INDEPENDENT_ONE_PERCENT,
    },
    whereToFile: { value: DISTRICT_BOARD, citation: INDEPENDENT_FILED_WITH_DISTRICT },
  };
}

/** The declaration of intent, due before 4 p.m. on the 72nd day before the election (R.C. 3513.041). */
function writeInTrack(election: IsoDate, holidays: StateHolidays): TrackOut {
  const due = lastDay(daysBefore(election, 72), WRITE_IN_DEADLINE, election, holidays);
  return {
    ...emptyTrack('write_in', due),
    fee: localJudicialFee('write_in', due.value),
    signatures: { value: { kind: 'none' }, citation: WRITE_IN_DEADLINE },
    closesTime: { value: SIXTEEN, citation: WRITE_IN_DEADLINE },
    whereToFile: { value: DISTRICT_BOARD, citation: WRITE_IN_FILED_WITH_DISTRICT },
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === OH_COURT_MUNICIPAL) {
    // The petition follows the city's charter or R.C. 1901.07(B); no published calendar of such a
    // court was read, so no track is given and the filing reads "not known yet".
    return [];
  }
  if (office.trackSet !== OH_COURT_APPEALS) {
    throw new RangeError(`OH courts: unknown track set ${office.trackSet}`);
  }
  if (contest.date < FIRST_SERVED_DATE) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(contest, holidays), writeInTrack(contest.date, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(contest.date, holidays), writeInTrack(contest.date, holidays)];
  }
  // The base schedule gives the judges no runoff or special contest.
  return [];
}

export const ohCourtsPart: StateRulesPart = {
  family: 'courts',
  // The other courts' elections are the base module's `oh_judicial` and `oh_municipal_general`.
  schedules: [OH_COURT_COUNTY],
  trackSets: [OH_COURT_APPEALS, OH_COURT_MUNICIPAL],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => {
    if (office.schedule !== OH_COURT_COUNTY) {
      throw new RangeError(`OH courts: unknown schedule ${office.schedule}`);
    }
    return countyCourtContests(year);
  },
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The county courts' general is certified as every general is (R.C. 3505.32), by the base module.
  certificationDate: (input) =>
    input.office.schedule === OH_COURT_COUNTY ? ohBaseRules.certificationDate(input) : null,
  runPlan: () => null,
};
