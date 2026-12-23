// Arizona's courts family part (D-950). The justices of the Supreme Court, the judges of the Court of
// Appeals, and the superior court judges of Maricopa, Pima and Pinal counties (two hundred fifty
// thousand people or more) and of Coconino County (which chose the same selection under Ariz. Const.
// art. VI, sec. 40) are appointed and stand for retention at the general election under a
// nonpartisan designation (Ariz. Const. art. VI, secs. 37 and 38). A retention question has no filing
// track (D-942 O-E). The superior court judges of the other eleven counties, and every justice of the
// peace, are nominated at the party primary (A.R.S. 16-301) on a nomination paper and petition filed
// from the 150th to the 120th day before the primary (16-311, 16-314) and elected at the general
// election; an independent files a nomination petition in the same window (16-341), and a write-in
// candidate files a nomination paper from the 150th day to 5:00 p.m. on the 60th day before the
// election (16-312; the 40th day before Laws 2025, ch. 18).
//
// A seat is elected in the years a cited source anchors, every four years (Ariz. Const. art. VI,
// sec. 12; A.R.S. 22-111), and otherwise in the years its result-derived cycle gives (D-942), else in
// no year (D-923).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** Appointed justices and judges: a retention question at the general election. */
export const AZ_COURT_RETENTION = 'az_court_retention';
/** Superior court judges of the counties under two hundred fifty thousand people: primary and general. */
export const AZ_COURT_SUPERIOR = 'az_court_superior';
/** Justices of the peace, one per justice precinct: primary and general. */
export const AZ_COURT_JUSTICE = 'az_court_justice';
/** The filing tracks of a judge or justice of the peace nominated at the party primary. */
export const AZ_COURT_PARTISAN = 'az_court_partisan';

/** The office types this part answers the run plan of. */
export const AZ_COURT_RUN_PLAN_TYPES: readonly string[] = ['trial-judge', 'justice-of-the-peace'];

const SCHEDULES: readonly string[] = [AZ_COURT_RETENTION, AZ_COURT_SUPERIOR, AZ_COURT_JUSTICE];
const TRACK_SETS: readonly string[] = [AZ_COURT_PARTISAN, AZ_COURT_RETENTION];

const ARS = 'https://www.azleg.gov/ars/';
const LAWS_2024_1 = 'https://www.azleg.gov/legtext/56leg/2R/laws/0001.htm';
const LAWS_2025_18 = 'https://www.azleg.gov/legtext/57leg/1R/laws/0018.htm';
const LAWS_2026_1 = 'https://www.azleg.gov/legtext/57leg/2R/laws/0001.htm';
/** Greenlee County Elections: the offices on the 2026 ballot. */
export const GREENLEE_OFFICES_2026 =
  'https://greenlee.az.gov/wp-content/uploads/2020/07/Offices-Up-For-Election-2026.pdf';
/** Mohave County Elections: the parties Arizona recognizes, posted for the 2026 primary. */
export const MOHAVE_PARTIES_2026 =
  'https://www.mohave.gov/news-notices/posts/selection-for-political-party-ballot-in-upcoming-primary-election/';

/** The first contest date the texts read govern (the 2022 calendar is the earliest fixtured). */
const IN_FORCE: IsoDate = '2022-01-01';
const FIVE_PM: LocalTime = '17:00';
const JULY = 7;
const TERM = 4;
/** The nomination paper and petition: not more than 150 nor less than 120 days before the primary. */
const WINDOW_OPENS_DAYS = 150;
const WINDOW_CLOSES_DAYS = 120;
/** The write-in nomination paper: from the 150th day before the election. */
const WRITE_IN_OPENS_DAYS = 150;
/** 5:00 p.m. on the 60th day before the election (the 40th before Laws 2025, ch. 18). */
const WRITE_IN_CLOSES_DAYS = 60;
const WRITE_IN_CLOSES_DAYS_BEFORE_2025 = 40;
/** The county canvass: the second Monday and the third Thursday after a Tuesday election. */
const COUNTY_PRIMARY_CANVASS_DAYS = 13;
const COUNTY_GENERAL_CANVASS_DAYS = 16;
/** The Secretary of State's canvass: the third Monday after a Tuesday general election. */
const STATE_GENERAL_CANVASS_DAYS = 20;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = IN_FORCE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function section(
  sec: string,
  path: string,
  quote: string,
  validFrom: IsoDate = IN_FORCE,
): Citation {
  return cite(`A.R.S. § ${sec}`, `${ARS}${path}.htm`, quote, validFrom);
}

// ---------------------------------------------------------------------------------------------
// The election years each seat is elected in.

const GREENLEE_2026 = cite(
  'Greenlee County Elections, Offices up for 2026 Elections; Ariz. Const. art. VI, sec. 12; A.R.S. § 22-111',
  GREENLEE_OFFICES_2026,
  'Clerk of Superior Court Superior Court Judge Justice of the Peace 1 & 2 Constable 1 & 2',
);

/** Each elected superior court's cited years, by template key. */
export const SUPERIOR_YEARS: ReadonlyMap<string, KeyCycleLike> = new Map<string, KeyCycleLike>([
  ['superior-court-judge-greenlee', { first: 2026, every: TERM, citation: GREENLEE_2026 }],
]);

/** Each county's cited years for its justices of the peace, by county GEOID. */
export const JUSTICE_YEARS: ReadonlyMap<string, KeyCycleLike> = new Map<string, KeyCycleLike>([
  ['04011', { first: 2026, every: TERM, citation: GREENLEE_2026 }],
]);

/** The cited cycle of an elected seat, if a source read anchors one. */
function citedCycle(office: OfficeRef): KeyCycleLike | undefined {
  if (office.schedule === AZ_COURT_SUPERIOR) {
    return SUPERIOR_YEARS.get(office.templateKey);
  }
  if (office.schedule === AZ_COURT_JUSTICE && office.countyGeoid !== null) {
    return JUSTICE_YEARS.get(office.countyGeoid);
  }
  return undefined;
}

/** Arizona elects its courts at the even-year general election (A.R.S. 16-211). */
function electedIn(office: OfficeRef, year: number): boolean {
  const cycle = cycleOf(office, citedCycle(office));
  return cycle !== undefined && year % 2 === 0 && inCycle(cycle, year);
}

// ---------------------------------------------------------------------------------------------
// Contests.

const GENERAL_DAY = section(
  '16-211',
  '16/00211',
  'On the first Tuesday after the first Monday in November of every even-numbered year, a general election shall be held for the election of representatives in Congress, members of the legislature, and state, county and precinct officers whose terms expire at the end of the year in which the election is being held or in the following year.',
);

/** The primary date's texts, by the contest it governs (D-330). */
const PRIMARY_FIRST_TUESDAY_IN_AUGUST = cite(
  'A.R.S. § 16-201 (before Laws 2026, ch. 1, § 2)',
  LAWS_2026_1,
  'A primary election shall be held on the first second to last Tuesday in August july in any year in which a general election or special election is held',
  IN_FORCE,
  '2026-02-05',
);
const PRIMARY_2024 = cite(
  'Laws 2024, ch. 1, § 20',
  LAWS_2024_1,
  'the 2024 primary election shall be held on July 30, 2024.',
  '2024-02-09',
  '2024-12-31',
);
const PRIMARY_SECOND_TO_LAST_TUESDAY_IN_JULY = section(
  '16-201',
  '16/00201',
  'A primary election shall be held on the second to last Tuesday in July in any year in which a general election or special election is held and at which candidates for public office are to be elected.',
  '2026-02-06',
);

/** The primary of `year` with the text that dates it. */
export function primaryDate(year: number): { date: IsoDate; citation: Citation } {
  if (year >= 2026) {
    const lastTuesday = nthWeekdayOfMonth(year, JULY, TUESDAY, -1);
    return { date: daysBefore(lastTuesday, 7), citation: PRIMARY_SECOND_TO_LAST_TUESDAY_IN_JULY };
  }
  if (year === 2024) {
    return { date: '2024-07-30', citation: PRIMARY_2024 };
  }
  // The first Tuesday in August.
  return {
    date: nthWeekdayOfMonth(year, 8, TUESDAY, 1),
    citation: PRIMARY_FIRST_TUESDAY_IN_AUGUST,
  };
}

/**
 * The parties Arizona recognizes, each of which nominates at the primary, as the Mohave County
 * notice for the 2026 primary lists them; the newest published list stands for later primaries. No
 * list read names the parties of an earlier primary, so a primary before 2026 gives no party contest.
 */
export const RECOGNIZED_PARTIES = {
  from: 2026,
  parties: ['democratic', 'green', 'libertarian', 'no_labels', 'republican'],
  citation: cite(
    'Mohave County, Selection for Political Party Ballot in Upcoming Primary Election (A.R.S. § 16-301)',
    MOHAVE_PARTIES_2026,
    'Voters are reminded that Arizona recognizes five political parties: No Labels, Republican, Democratic, Libertarian, and Green.',
    '2026-01-01',
  ),
} as const;

function partisanContests(year: number): readonly ContestOut[] {
  const parties = year >= RECOGNIZED_PARTIES.from ? RECOGNIZED_PARTIES.parties : [];
  const primary = primaryDate(year);
  return [
    ...parties.map((party): ContestOut => ({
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
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function assertSchedule(schedule: string): void {
  if (!SCHEDULES.includes(schedule)) {
    throw new RangeError(`az courts: unknown schedule ${schedule}`);
  }
}

function assertTrackSet(trackSet: string): void {
  if (!TRACK_SETS.includes(trackSet)) {
    throw new RangeError(`az courts: unknown track set ${trackSet}`);
  }
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  assertSchedule(office.schedule);
  if (!Number.isInteger(year) || novemberElectionDay(year) < IN_FORCE || !electedIn(office, year)) {
    return [];
  }
  if (office.schedule === AZ_COURT_RETENTION) {
    // Ariz. Const. art. VI, sec. 38(B): on the ballot "at the next regular general election".
    return [
      {
        date: novemberElectionDay(year),
        kind: 'retention',
        party: null,
        dateCitation: GENERAL_DAY,
        electsOutright: false,
      },
    ];
  }
  return partisanContests(year);
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

const WINDOW = section(
  '16-311',
  '16/00311',
  "Any person desiring to become a candidate at a primary election for a political party and to have the person's name printed on the official ballot shall be a qualified elector of the party and, not less than one hundred twenty nor more than one hundred fifty days before the primary election, shall sign and cause to be filed a nomination paper",
);
const WINDOW_CLOSES_AT = section(
  '16-311',
  '16/00311',
  'The nomination paper of a candidate for superior court judge or for a county, district and precinct office for which the electors of a county or a subdivision of a county other than an incorporated city or town are entitled to vote shall be filed with the county elections officer not later than 5:00 p.m. on the last date for filing as prescribed by subsection A of this section.',
);
const PETITION_WINDOW = section(
  '16-314',
  '16/00314',
  "Any person desiring to become a candidate at any election and to have the person's name printed on the official ballot shall file, not less than one hundred twenty nor more than one hundred fifty days before the primary election and with the same officer as provided by section 16-311, a nomination petition in addition to the nomination paper required.",
);
const INDEPENDENT_WINDOW = section(
  '16-341',
  '16/00341',
  'Except for candidates for the office of presidential elector filed pursuant to this section, the petition shall be filed not less than one hundred twenty days nor more than one hundred fifty days before the primary election.',
);
const INDEPENDENT_WHERE = section(
  '16-341',
  '16/00341',
  'and other information required by this section shall be filed with the same officer with whom primary nomination papers and petitions are required to be filed as prescribed in section 16-311.',
);
const WRITE_IN_BEFORE_2025 = cite(
  'A.R.S. § 16-312(B) (before Laws 2025, ch. 18)',
  LAWS_2025_18,
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election and not later than 5:00 p.m. on the fortieth',
  IN_FORCE,
  '2025-09-25',
);
const WRITE_IN = section(
  '16-312',
  '16/00312',
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election and not later than 5:00 p.m. on the sixtieth day before the election, except that:',
  '2025-09-26',
);
const WRITE_IN_WHERE = section(
  '16-312',
  '16/00312',
  'The write-in filing procedure shall be in the same manner as prescribed in section 16-311.',
  '2027-01-01',
);
const SUPERIOR_PARTY_SIGNATURES = section(
  '16-322',
  '16/00322',
  'If for a candidate for a county office or superior court judge, at least one percent but not more than ten percent of the total number of qualified signers in the county or district, except that if for a candidate from a county with a population of two hundred thousand persons or more, at least one-fourth of one percent but not more than ten percent of the total number of qualified signers in the county or district.',
);
const LARGE_COUNTY_SIGNERS = 200_000;

/** The opening of a window "not more than one hundred fifty days before": a weekend day moves to the next business day, as the published calendars show it. */
function opening(anchor: IsoDate, days: number, holidays: StateHolidays): IsoDate {
  const unrolled = daysBefore(anchor, days);
  return roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
}

function superiorPartySignatures(office: OfficeRef): TrackOut['signatures'] {
  if (office.schedule !== AZ_COURT_SUPERIOR || office.population === null) {
    return null;
  }
  const percent = office.population >= LARGE_COUNTY_SIGNERS ? 0.25 : 1;
  return computed<SignatureRule>(
    { kind: 'percent_of_registered', percent },
    SUPERIOR_PARTY_SIGNATURES,
  );
}

/** The nomination paper and petition for a party's nomination at the primary. */
function partyPrimaryTrack(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const opens = opening(primary, WINDOW_OPENS_DAYS, holidays);
  const closes = daysBefore(primary, WINDOW_CLOSES_DAYS);
  return {
    track: 'party_primary',
    opensOn: computed(opens, WINDOW),
    closesOn: computed(closes, WINDOW),
    closesTime: computed(FIVE_PM, WINDOW_CLOSES_AT),
    petitionOpens: computed(opens, PETITION_WINDOW),
    petitionDue: computed(closes, PETITION_WINDOW),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: superiorPartySignatures(office),
    alternatives: [],
    whereToFile: computed('the county elections officer', WINDOW_CLOSES_AT),
    withdrawalDeadline: null,
  };
}

const NO_FEE: Citation = {
  citation: 'Ariz. Const. art. VII, § 14',
  sourceUrl: 'https://www.azleg.gov/const/7/14.htm',
  quote:
    'No fee shall ever be required in order to have the name of any candidate placed on the official ballot for any election or primary.',
  validFrom: '1912-02-14',
  validTo: null,
};

/** The nomination petition of a candidate nominated other than by primary, filed in the same window. */
function independentTrack(primary: IsoDate, holidays: StateHolidays): TrackOut {
  const opens = opening(primary, WINDOW_OPENS_DAYS, holidays);
  const due = computed(daysBefore(primary, WINDOW_CLOSES_DAYS), INDEPENDENT_WINDOW);
  return {
    track: 'independent',
    opensOn: computed(opens, INDEPENDENT_WINDOW),
    closesOn: due,
    closesTime: null,
    petitionOpens: computed(opens, INDEPENDENT_WINDOW),
    petitionDue: due,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: null,
    alternatives: [],
    whereToFile: computed('the county elections officer', INDEPENDENT_WHERE),
    withdrawalDeadline: null,
  };
}

/** The write-in candidate's nomination paper for the election `date`. */
function writeInTrack(date: IsoDate, holidays: StateHolidays): TrackOut {
  const current = date >= WRITE_IN.validFrom;
  const citation = current ? WRITE_IN : WRITE_IN_BEFORE_2025;
  const days = current ? WRITE_IN_CLOSES_DAYS : WRITE_IN_CLOSES_DAYS_BEFORE_2025;
  return {
    track: 'write_in',
    opensOn: computed(opening(date, WRITE_IN_OPENS_DAYS, holidays), citation),
    closesOn: computed(daysBefore(date, days), citation),
    closesTime: computed(FIVE_PM, citation),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, citation),
    alternatives: [],
    whereToFile:
      date >= WRITE_IN_WHERE.validFrom
        ? computed('the county elections officer', WRITE_IN_WHERE)
        : null,
    withdrawalDeadline: null,
  };
}

/**
 * A seat nominated at the primary: the nomination paper and petition and the write-in paper for the
 * primary; the independent's petition and the write-in paper for the general. A retention
 * question: none.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  assertTrackSet(office.trackSet);
  if (office.trackSet === AZ_COURT_RETENTION || contest.date < IN_FORCE) {
    return [];
  }
  const year = yearOf(contest.date);
  const primary = primaryDate(year).date;
  if (contest.kind === 'primary' && contest.date === primary) {
    return [partyPrimaryTrack(office, primary, holidays), writeInTrack(contest.date, holidays)];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    return [independentTrack(primary, holidays), writeInTrack(contest.date, holidays)];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322).

const CANVASS_FROM: IsoDate = '2024-02-09';
const COUNTY_PRIMARY_CANVASS = section(
  '16-642',
  '16/00642',
  '(a) For the primary election, not later than the second Monday after the election.',
  CANVASS_FROM,
);
const COUNTY_GENERAL_CANVASS = section(
  '16-642',
  '16/00642',
  '(b) For the general election, not later than the third Thursday after the election.',
  CANVASS_FROM,
);
const STATE_GENERAL_CANVASS = section(
  '16-642',
  '16/00642',
  '(b) For the general election, not later than the third Monday after the election.',
  CANVASS_FROM,
);

/**
 * A county court's contest is canvassed by the board of supervisors (A.R.S. 16-642(A)(1)); a justice
 * or judge of an appellate court, whose declaration is filed with the Secretary of State, by the
 * Secretary of State (16-642(A)(2)). The texts read are in force from Laws 2024, ch. 1; an earlier
 * contest has no date.
 */
function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { office, contest } = input;
  assertSchedule(office.schedule);
  if (contest.date < CANVASS_FROM) {
    return null;
  }
  const general = contest.kind === 'general' || contest.kind === 'retention';
  if (office.jurisdictionKind === 'state') {
    return general
      ? computed(addDays(contest.date, STATE_GENERAL_CANVASS_DAYS), STATE_GENERAL_CANVASS)
      : null;
  }
  if (general) {
    return computed(addDays(contest.date, COUNTY_GENERAL_CANVASS_DAYS), COUNTY_GENERAL_CANVASS);
  }
  if (contest.kind === 'primary') {
    return computed(addDays(contest.date, COUNTY_PRIMARY_CANVASS_DAYS), COUNTY_PRIMARY_CANVASS);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps of each track this part gives.

const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent', 'write_in'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: null };
}

/**
 * A superior court judge's or a justice of the peace's run plan: the nomination paper and petition
 * filed together with the county elections officer in the window before the primary (A.R.S.
 * 16-311(F), 16-314(A)); an independent's petition in the same window (16-341(C)).
 */
export const AZ_COURT_RUN_PLAN: RunPlanTemplate = {
  state: 'AZ',
  validFrom: IN_FORCE,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !AZ_COURT_RUN_PLAN_TYPES.includes(officeTypeId) ||
    (kind !== null && !RUN_PLAN_TRACKS.includes(kind)) ||
    on < AZ_COURT_RUN_PLAN.validFrom
  ) {
    return null;
  }
  return AZ_COURT_RUN_PLAN;
}

/** Arizona's courts family. */
export const azCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [...SCHEDULES],
  trackSets: [...TRACK_SETS],
  runPlanOfficeTypes: [...AZ_COURT_RUN_PLAN_TYPES],
  contests: (input) => contests(input),
  filingTracks: (input, holidays) => filingTracks(input, holidays),
  certificationDate: (input) => certificationDate(input),
  runPlan,
};
