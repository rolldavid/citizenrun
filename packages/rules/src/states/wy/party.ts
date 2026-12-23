// Wyoming's party family part (PIPE-rules-api; D-318, D-950): the precinct committeemen and
// committeewomen of each major party, elected at the August primary of each general election year
// (W.S. 22-2-104(b), 22-4-101(b)) and deemed elected by the most votes on their party's ballot
// (22-5-218). A candidate files the application for election by party primary (22-5-204) with the
// county clerk (22-5-206(b)) in the window of 22-5-209, 96 to 81 days before the primary, with no
// fee (22-5-208(c)); the dates move under 22-2-110(a). The county canvassing board gives each
// county chairman the certified results within 45 days after the primary (22-4-101(d)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'WY';
const TITLE_22 = 'https://wyoleg.gov/statutes/compress/title22.pdf';

/** The schedule of a precinct committee seat: the primary of each general election year. */
export const WY_PARTY_PRIMARY = 'wy_party_primary';
/** The track set of a precinct committee seat: the application for election by party primary. */
export const WY_PARTY_PRECINCT_COMMITTEE = 'wy_party_precinct_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/** The first year the part serves: the earliest fixtured election year. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves; the texts quoted stood then. */
const TEXT_FROM: IsoDate = '2022-01-01';

function statute(section: string, quote: string): Citation {
  return {
    citation: `W.S. ${section}`,
    sourceUrl: TITLE_22,
    quote,
    validFrom: TEXT_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`WY party: no rules for ${String(year)}`);
  }
}

/** The primary's date, which elects the precinct committeemen and committeewomen. */
export const PRIMARY_DAY = statute(
  '22-2-104(b)',
  '(b) A primary election shall be held at the regular polling places for each precinct on the first Tuesday after the third Monday in August in general election years for the nomination of candidates for partisan and nonpartisan offices to be filled at the succeeding general election and for the election of major party precinct committeemen and committeewomen.',
);
/** The most votes on each party ballot elect (D-329). */
export const DEEMED_ELECTED = statute(
  '22-5-218',
  'The candidates equal in number to the number of offices to be filled receiving the greatest number of votes on each party ballot for the offices of major party precinct committeeman and committeewoman shall be deemed elected.',
);
/** The members' registration and residence. */
export const REGISTERED_RESIDENT = statute(
  '22-4-101(b)',
  'Precinct committeemen and committeewomen shall be electors registered in the party and resident in the precinct.',
);
/** The window of the application. */
export const WINDOW = statute(
  '22-5-209',
  'An application for nomination shall be filed not more than ninety-six (96) days and not later than eighty-one (81) days next preceding the primary election.',
);
/** A precinct office is on the ballot in one county: the county clerk. */
export const WHERE_TO_FILE = statute(
  '22-5-206(b)',
  '(b) Applications for other offices that are to appear on the ballot in the county, including district attorneys, shall be filed in the office of the county clerk of the county in which the person filing for nomination resides.',
);
/** No filing fee for a precinct committeeman or committeewoman. */
export const NO_FEE = statute(
  '22-5-208(c)',
  '(c) A filing fee shall not be required of candidates for special district director, school district trustee, community college trustee, precinct committeeman or precinct committeewoman.',
);
/** The certified results for precinct officers, within 45 days after the primary. */
export const CERTIFIED_RESULTS = statute(
  '22-4-101(d)',
  '(d) No later than forty-five (45) days after the date of the primary election, the county canvassing board or a canvassing board appointed by the county clerk consisting of two (2) electors and the county clerk, shall provide to each county chairman the certified election results for precinct committeemen and committeewomen and a list of persons who received write-in votes for precinct committeemen or committeewomen.',
);

/** The application's window in days before the primary: always a Thursday and a Friday. */
const OPENS_DAYS = 96;
const CLOSES_DAYS = 81;
/** Days from the primary to the certified results (22-4-101(d); "not later than", 22-2-110(b)(i)). */
const CERTIFIED_DAYS = 45;

/**
 * The parties whose precinct seats each primary elects. The Secretary of State's "Total Ballots
 * Cast" summaries of the 2022, 2024 and 2026 primaries count Republican and Democratic ballots, and
 * the county clerks' 2026 notices list Democratic and Republican precinct committee seats. From 2027
 * the Secretary of State's list of political parties names the Republican, Democratic and
 * Constitution parties as major parties; chapter 4, article 1 applies to every major party
 * (22-4-101(a)) and each takes part in the primary (22-5-202).
 */
const PUBLISHED_PRIMARY_PARTIES = ['democratic', 'republican'] as const;
const CURRENT_MAJOR_PARTIES = ['constitution', 'democratic', 'republican'] as const;
const LAST_PUBLISHED_PRIMARY_YEAR = 2026;

export function primaryParties(year: number): readonly string[] {
  return year <= LAST_PUBLISHED_PRIMARY_YEAR ? PUBLISHED_PRIMARY_PARTIES : CURRENT_MAJOR_PARTIES;
}

/** The first Tuesday after the third Monday in August of an even year (22-2-104(b)), or null. */
export function primaryDate(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 3), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== WY_PARTY_PRIMARY) {
    throw new RangeError(`WY party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const date = primaryDate(year);
  if (date === null) {
    return [];
  }
  return primaryParties(year).map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: true,
  }));
}

function isPrimary(contest: ContestRef): boolean {
  return contest.kind === 'primary' && primaryDate(yearOf(contest.date)) === contest.date;
}

/** The holidays of the date's year with the years around it, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter(
    (y) => y >= FIRST_SERVED_YEAR - 1 && y <= LAST_SERVED_YEAR,
  );
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/**
 * 22-2-110(a): the first day of a period that falls on a Saturday, Sunday or full legal holiday
 * moves to the preceding day that is none of them; the last day to the next.
 */
function applicationTrack(primary: IsoDate, holidays: StateHolidays): TrackOut {
  const opens = addDays(primary, -OPENS_DAYS);
  const closes = addDays(primary, -CLOSES_DAYS);
  return {
    track: 'party_primary',
    opensOn: computed(
      roll(opens, 'previous_business_day', calendarAround(opens, holidays)),
      WINDOW,
    ),
    closesOn: computed(roll(closes, 'next_business_day', calendarAround(closes, holidays)), WINDOW),
    closesTime: computed('17:00', {
      citation: 'Wyoming Secretary of State, 2025-2026 Election Calendar (W.S. 22-5-209)',
      sourceUrl: 'https://sos.wyo.gov/Elections/Docs/2026/2026_Election_Calendar.pdf',
      quote:
        'Thu May 14, 2026 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 29) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209',
      validFrom: TEXT_FROM,
      validTo: null,
    }),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, WINDOW),
    alternatives: [],
    whereToFile: computed('the county clerk', WHERE_TO_FILE),
    // 22-5-220 lets a candidate withdraw before the primary and fixes no day of its own.
    withdrawalDeadline: null,
  };
}

/**
 * The application for election by party primary. A write-in files nothing before the primary
 * (22-5-218 counts every vote on the party ballot), and no one but a party member may hold the seat
 * (22-4-101(b)), so no other track exists.
 */
function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== WY_PARTY_PRECINCT_COMMITTEE) {
    throw new RangeError(`WY party: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest)) {
    return [];
  }
  return [applicationTrack(contest.date, holidays)];
}

/**
 * The certified results reach the county chairman no later than 45 days after the primary
 * (22-4-101(d)): always a Friday from 30 September to 6 October, which no holiday reaches; the
 * Secretary of State's calendars date it Fri Sep 30, 2022, Fri Oct 4, 2024 and Fri Oct 2, 2026.
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== WY_PARTY_PRIMARY) {
    throw new RangeError(`WY party: unknown schedule ${office.schedule}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest)) {
    return null;
  }
  return computed(addDays(contest.date, CERTIFIED_DAYS), CERTIFIED_RESULTS);
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/**
 * The run plan of a precinct seat on the primary ballot (PIPE-runplan-format, D-479): the seven
 * generic steps in their order. No campaign report is required of a precinct seat elected at the
 * primary (22-25-107(a)(vi)), so no committee step is added.
 */
const PARTY_OFFICE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: TEXT_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], note(REGISTERED_RESIDENT)),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], note(WHERE_TO_FILE)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || track !== 'party_primary' || on < TEXT_FROM) {
    return null;
  }
  return PARTY_OFFICE_PLAN;
}

export const wyPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [WY_PARTY_PRIMARY],
  trackSets: [WY_PARTY_PRECINCT_COMMITTEE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
