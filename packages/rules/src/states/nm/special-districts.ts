// New Mexico's special districts (D-950, D-951). Every board this family writes is elected at the
// regular local election of the Local Election Act: the first Tuesday after the first Monday in
// November of each odd-numbered year (1-22-3 (A)), the first of them in November 2019. Candidates
// file a declaration of candidacy with the county clerk on the seventieth day before it (1-22-7 (A),
// 1-1-5.9 (C)), write-in candidates on the sixty-third day (1-22-8.1 (C)), and a candidate may
// withdraw until the sixty-third day (1-10-6 (D)); a deadline on a weekend or state holiday moves to
// the next business day (1-1-22). The flood control authorities' directors are nominated by
// petitions of fifty qualified electors (72-16-11, 72-19-11).
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'NM';
const CHAPTER_1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';
const CHAPTER_72 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18575/1/document.do';

/** The regular local election of every odd-numbered year (1-22-3 (A)). */
export const NM_DISTRICT_LOCAL = 'nm_district_local';
/** The flood control authorities' declarations with their nominating petitions (72-16-11, 72-19-11). */
export const NM_DISTRICT_FLOOD_PETITION = 'nm_district_flood_petition';

/**
 * The first regular local election, of 2019, which the transition provision compiled after
 * 73-26-1 names (D-330): no earlier contest is generated.
 */
export const FIRST_REGULAR_LOCAL_ELECTION: IsoDate = '2019-11-05';

/** The Albuquerque Metropolitan Arroyo Flood Control Authority's directors' template key. */
const AMAFCA_KEY = 'amafca-directors';

function cite(url: string, citation: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: url,
    quote,
    validFrom: FIRST_REGULAR_LOCAL_ELECTION,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ELECTION_DATE = cite(
  CHAPTER_1,
  'NMSA 1978, § 1-22-3(A)',
  'A regular local election shall be held on the first Tuesday after the first Monday in November of each odd-numbered year.',
);
const DECLARATION = cite(
  CHAPTER_1,
  'NMSA 1978, § 1-22-7(A)',
  'A candidate for a position that will be filled at a regular local election shall file a declaration of candidacy with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the seventieth day before the date of the regular local election.',
);
const PETITION_WITH_DECLARATION = cite(
  CHAPTER_1,
  'NMSA 1978, § 1-22-7(D)',
  'Each declaration of candidacy shall be accompanied by a nominating petition containing at least the number of signatures as required by law for the specific office.',
);
const WRITE_IN = cite(
  CHAPTER_1,
  'NMSA 1978, § 1-22-8.1(C)',
  'A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of intent to be a write-in candidate. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third day preceding the date of the election.',
);
const WITHDRAWAL = cite(
  CHAPTER_1,
  'NMSA 1978, § 1-10-6(D)',
  "A candidate's name shall not be printed on the ballot if at least seventy days before a general election, sixty-three days before a primary election or regular local election or seven days after the filing day for declarations of candidacy for any other election: (1) the candidate files with the proper filing officer a signed and notarized statement of withdrawal as a candidate in that election;",
);
const FILING_OFFICER = cite(
  CHAPTER_1,
  'NMSA 1978, § 1-1-5.9(C)',
  'C. declarations of candidacy and candidate qualification documents by all other candidates, the county clerk of the county in which the candidate resides.',
);
const QUALIFIED = cite(
  CHAPTER_1,
  'NMSA 1978, § 1-22-3(B)',
  "No person shall become a candidate in a regular local election unless the person physically resides within the boundaries of the district or districted area in which the person desires to be elected or to represent and the person's record of voter registration shows that the person is both a qualified elector of the state and was registered to vote in the area to be elected to represent on the date the proclamation calling a local election is filed in the office of the secretary of state.",
);
const AMAFCA_PETITION = cite(
  CHAPTER_72,
  'NMSA 1978, § 72-16-11',
  'Each nomination of any candidate shall be signed by not less than fifty qualified electors who reside within the district for which the candidate has been nominated,',
);
const SSCAFCA_PETITION = cite(
  CHAPTER_72,
  'NMSA 1978, § 72-19-11',
  'Each nomination of any candidate shall be signed by not less than fifty qualified electors, regardless of whether or not nominated,',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The holidays of a day's year: every deadline of this part falls in August or September. */
function calendarFor(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  return { state: STATE, year, holidays: holidays(year).holidays };
}

/** 1-1-22: a deadline on a weekend or state-recognized holiday moves to the next business day. */
function lastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', calendarFor(d, holidays));
}

/** The first Tuesday after the first Monday in November (1-22-3 (A)). */
export function regularLocalElection(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== NM_DISTRICT_LOCAL) {
    throw new RangeError(`nm special districts: unknown schedule ${office.schedule}`);
  }
  const date = regularLocalElection(year);
  if (year % 2 === 0 || date < FIRST_REGULAR_LOCAL_ELECTION) {
    return [];
  }
  return [
    { date, kind: 'general', party: null, dateCitation: ELECTION_DATE, electsOutright: false },
  ];
}

function isRegularLocalElection(contest: ContestRef): boolean {
  const year = yearOf(contest.date);
  return (
    contest.kind === 'general' &&
    year % 2 === 1 &&
    contest.date >= FIRST_REGULAR_LOCAL_ELECTION &&
    contest.date === regularLocalElection(year)
  );
}

function petitionOf(office: OfficeRef): Citation {
  return office.templateKey === AMAFCA_KEY ? AMAFCA_PETITION : SSCAFCA_PETITION;
}

function tracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
  withPetition: boolean,
): readonly TrackOut[] {
  if (!isRegularLocalElection(contest)) {
    return [];
  }
  const filingDay = computed(lastDay(daysBefore(contest.date, 70), holidays), DECLARATION);
  const writeInDay = computed(lastDay(daysBefore(contest.date, 63), holidays), WRITE_IN);
  const petition = withPetition ? petitionOf(office) : null;
  const declaration: TrackOut = {
    track: 'nonpartisan',
    opensOn: filingDay,
    closesOn: filingDay,
    closesTime: computed('17:00', DECLARATION),
    petitionOpens: null,
    // 1-22-7 (D): the petition is filed with the declaration.
    petitionDue: petition === null ? null : computed(filingDay.value, PETITION_WITH_DECLARATION),
    // Local Election Act declarations carry no statutory filing fee.
    fee: computed({ kind: 'none' }, DECLARATION),
    signatures:
      petition === null ? null : computed<SignatureRule>({ kind: 'fixed', count: 50 }, petition),
    alternatives: [],
    whereToFile: computed(
      'the county clerk of the county in which the candidate resides',
      FILING_OFFICER,
    ),
    withdrawalDeadline: computed(lastDay(daysBefore(contest.date, 63), holidays), WITHDRAWAL),
  };
  const writeIn: TrackOut = {
    track: 'write_in',
    opensOn: writeInDay,
    closesOn: writeInDay,
    closesTime: computed('17:00', WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed(
      'the county clerk of the county in which the candidate resides',
      FILING_OFFICER,
    ),
    withdrawalDeadline: null,
  };
  return [declaration, writeIn];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, with the cited words
// where a step needs them. No registration step: the Campaign Reporting Act was not read for this
// family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function plan(steps: readonly Generic[]): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FIRST_REGULAR_LOCAL_ELECTION,
    steps: steps.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      offsetDays: 0,
      ruleCitation: null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A special-district board candidate: one declaration, with its petition, on the filing day. */
const LOCAL_ELECTION_PLAN = plan([
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: note(QUALIFIED) },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'closes_on',
    formKinds: ['petition'],
    note: note(PETITION_WITH_DECLARATION),
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: note(DECLARATION),
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  {
    id: 'file_paperwork',
    when: 'always',
    anchor: 'closes_on',
    formKinds: [],
    note: note(FILING_OFFICER),
  },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
]);

const RUN_PLAN_TYPES = [
  'water-district-board',
  'hospital-district-board',
  'soil-water-conservation-board',
  'special-district-other',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (track !== null && track !== 'nonpartisan' && track !== 'write_in') {
    return null;
  }
  if (!(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return on < FIRST_REGULAR_LOCAL_ELECTION ? null : LOCAL_ELECTION_PLAN;
}

export const nmSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [NM_DISTRICT_LOCAL],
  trackSets: [NM_DISTRICT_LOCAL, NM_DISTRICT_FLOOD_PETITION],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => {
    switch (office.trackSet) {
      case NM_DISTRICT_LOCAL:
        return tracks(office, contest, holidays, false);
      case NM_DISTRICT_FLOOD_PETITION:
        return tracks(office, contest, holidays, true);
      default:
        throw new RangeError(`nm special districts: unknown track set ${office.trackSet}`);
    }
  },
  // Each county canvassing board declares its results within a window, not on one day, and the
  // state canvass was not read for this family: no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
