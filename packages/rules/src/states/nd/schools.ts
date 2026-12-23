// North Dakota's school and education family part (D-950): the school boards and the
// Superintendent of Public Instruction.
// A school board holds its annual election on a day it sets between April 1 and June 30, or with a
// city's election (N.D.C.C. § 15.1-09-22), so no year's date is computed: `nd_school_board` gives
// no contest (D-330). A candidate files a signed statement naming the position, with a statement of
// interests, with the school district business manager by 4 p.m. of the sixty-fourth day before
// the election (§ 15.1-09-08); there is no petition, and a school write-in candidate files nothing
// (§ 16.1-12-02.2). The board canvasses on the thirteenth day after (§ 15.1-09-15).
// The Superintendent of Public Instruction is elected on the no-party ballot (§ 16.1-11-08) in the
// years of the presidential cycle: the June primary nominates two (§ 16.1-11-37) and the general
// elects. A candidate files a nominating petition of at least three hundred signers with the
// Secretary of State before 4 p.m. of the sixty-fourth day before the primary (§ 16.1-11-06); a
// write-in candidate files a certificate by 4 p.m. on the twenty-first day before either election
// (§ 16.1-12-02.2(1)); a no-party office has no independent nomination (§ 16.1-12-02). A day that
// falls on a Saturday or a holiday moves to the next business day (§ 1-03-05).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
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

/** A school board's annual election on the day the board sets: no contest. Also its track set. */
export const ND_SCHOOL_BOARD = 'nd_school_board';
/** The Superintendent of Public Instruction: 2024 and every fourth year. */
export const ND_SCHOOL_SUPERINTENDENT = 'nd_school_superintendent';
/** The Superintendent's nominating petition and write-in certificates. */
export const ND_SCHOOL_STATEWIDE = 'nd_school_statewide';

/** The office types whose run plan this part answers. */
export const ND_SCHOOL_RUN_PLAN_TYPES = ['school-board', 'state-education-board'] as const;

const STATE = 'ND';
/** The holiday calendars begin in 2021; the earliest fixture is the 2022 calendar. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const RULES_FROM: IsoDate = '2022-01-01';
const SUPERINTENDENT_FIRST = 2024;
const EVERY_FOURTH = 4;
const FILING_DAYS_BEFORE = 64;
const WRITE_IN_DAYS_BEFORE = 21;
const WITHDRAWAL_DAYS_AFTER = 2;
const BOARD_CANVASS_DAYS_AFTER = 13;
const STATE_CANVASS_DAYS_AFTER = 17;
const NO_PARTY_SIGNATURES = 300;
const FOUR_PM = '16:00';

const T15_1C09 = 'https://ndlegis.gov/cencode/t15-1c09.pdf';
const T16_1C11 = 'https://ndlegis.gov/cencode/t16-1c11.pdf';
const T16_1C12 = 'https://ndlegis.gov/cencode/t16-1c12.pdf';
const T16_1C13 = 'https://ndlegis.gov/cencode/t16-1c13.pdf';
const T16_1C15 = 'https://ndlegis.gov/cencode/t16-1c15.pdf';
const CONST_A05 = 'https://ndlegis.gov/constit/a05.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = RULES_FROM,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY = cite(
  'N.D.C.C. § 16.1-11-01',
  T16_1C11,
  'On the second Tuesday in June of every general election year, a primary election must be held for the nomination of candidates for the following offices in the years of their regular election: United States senators, member of the United States house of representatives, members of the legislative assembly, elected state officials, judges of the supreme court and district court, county officers, and county commissioners.',
);
const GENERAL = cite(
  'N.D.C.C. § 16.1-13-01',
  T16_1C13,
  'The general election must be held in all the election districts of this state on the first Tuesday after the first Monday in November of each even-numbered year.',
);
/** The Superintendent's four-year term, which puts the office in every fourth year (Const. art. V, § 5). */
export const ND_SUPERINTENDENT_YEARS = cite(
  'N.D. Const. art. V, § 5',
  CONST_A05,
  'Terms of office of the elected officials except the public service commissioners are four years, except that in 2004 the agriculture commissioner, attorney general, secretary of state, and tax commissioner are elected to a term of two years.',
);
const NO_PARTY_PETITION = cite(
  'N.D.C.C. § 16.1-11-06(1)',
  T16_1C11,
  '1. Every candidate for United States senator, United States representative, a state office, including the office of state senator or state representative, and judges of the supreme and district courts shall present to the secretary of state, between the first date candidates may begin circulating nominating petitions according to this chapter and before four p.m. of the sixty-fourth day before any primary election, either:',
);
const NO_PARTY_SIGNERS = cite(
  'N.D.C.C. § 16.1-11-06(1)(b)(3)(c)',
  T16_1C11,
  '(c) If the office is under the no-party designation, at least three hundred signatures.',
);
const CIRCULATION = cite(
  'N.D.C.C. § 16.1-11-15',
  T16_1C11,
  'No nominating petition provided for in sections 16.1-11-06 and 16.1-11-11 may be circulated or signed prior to January first preceding the primary election.',
);
const PRIMARY_WITHDRAWAL = cite(
  'N.D.C.C. § 16.1-11-12(3)',
  T16_1C11,
  "3. A candidate whose name was placed on the ballot under this section may have the candidate's name removed from the ballot by submitting a written request to the appropriate filing officer within forty-eight hours after the filing deadline under sections 16.1-11-06 and 16.1-11-11.",
);
const AFFIDAVIT = cite(
  'N.D.C.C. § 16.1-11-10',
  T16_1C11,
  'The affidavit may be filed electronically, through the mail, or by personal delivery. However, the affidavit must be in the possession of the appropriate filing officer before four p.m. on the sixty-fourth day before the primary election.',
);
const STATEWIDE_WRITE_IN = cite(
  'N.D.C.C. § 16.1-12-02.2(1)',
  T16_1C12,
  '1. An individual who intends to be a write-in candidate for president of the United States or for statewide or judicial district office at any election shall file a certificate of write-in candidacy with the secretary of state by four p.m. on the twenty-first day before the election.',
);
const STATE_CANVASS = cite(
  'N.D.C.C. § 16.1-15-35',
  T16_1C15,
  'Not later than seventeen days next following a primary, general, or special election, the state canvassing board shall meet at the office of the secretary of state for the purpose of canvassing and ascertaining the result of the election.',
);
const BOARD_STATEMENT = cite(
  'N.D.C.C. § 15.1-09-08',
  T15_1C09,
  "An individual seeking election to the board of a school district shall prepare and sign a document stating the individual's name and the position for which that individual is a candidate.",
);
const BOARD_DEADLINE = cite(
  'N.D.C.C. § 15.1-09-08',
  T15_1C09,
  'Whether or not the election is held in conjunction with a statewide election, all statements of interest must be filed with the school district business manager, or mailed to and in the possession of the business manager, by four p.m. of the sixty-fourth day before the election.',
);
const BOARD_WINDOW = cite(
  'N.D.C.C. § 15.1-09-22(1)',
  T15_1C09,
  '1. The board of a school district shall hold an election each year between April first and June thirtieth to fill all vacancies, including those caused by the expiration of terms of office.',
);
const BOARD_CANVASS = cite(
  'N.D.C.C. § 15.1-09-15',
  T15_1C09,
  'On the thirteenth day after the election, the school board shall meet to canvass all election returns and shall declare the result of an election and, in the case of a tie, within three days from the determination of a winner.',
);

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`nd schools: no rules for ${String(year)}`);
  }
}

/** The second Tuesday in June (§ 16.1-11-01). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

/** A day the law fixes, moved off a Saturday, Sunday or holiday to the next business day (§ 1-03-05). */
function moved(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case ND_SCHOOL_BOARD:
      // The board sets the day between April 1 and June 30 (§ 15.1-09-22): no default (D-330).
      return [];
    case ND_SCHOOL_SUPERINTENDENT:
      assertServed(year);
      if (mod(year - SUPERINTENDENT_FIRST, EVERY_FOURTH) !== 0) {
        return [];
      }
      return [
        {
          date: primaryDate(year),
          kind: 'primary',
          party: null,
          dateCitation: PRIMARY,
          electsOutright: false,
        },
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: GENERAL,
          electsOutright: false,
        },
      ];
    default:
      throw new RangeError(`nd schools: unknown schedule ${office.schedule}`);
  }
}

/** The Superintendent's no-party nominating petition, filed with the Secretary of State. */
function petitionTrack(year: number, holidays: StateHolidays): TrackOut {
  const januaryFirst: IsoDate = `${String(year)}-01-01`;
  const due = computed(
    moved(daysBefore(primaryDate(year), FILING_DAYS_BEFORE), holidays),
    NO_PARTY_PETITION,
  );
  return {
    track: 'nonpartisan',
    opensOn: computed(moved(januaryFirst, holidays), NO_PARTY_PETITION),
    closesOn: due,
    closesTime: computed(FOUR_PM, NO_PARTY_PETITION),
    petitionOpens: computed(januaryFirst, CIRCULATION),
    petitionDue: due,
    // Petition-only filing; no filing fee is required under N.D.C.C. § 16.1-11-06.
    fee: computed({ kind: 'none' }, NO_PARTY_PETITION),
    signatures: computed({ kind: 'fixed', count: NO_PARTY_SIGNATURES }, NO_PARTY_SIGNERS),
    alternatives: [],
    whereToFile: computed('Secretary of State', NO_PARTY_PETITION),
    withdrawalDeadline: computed(addDays(due.value, WITHDRAWAL_DAYS_AFTER), PRIMARY_WITHDRAWAL),
  };
}

/** A write-in candidate's certificate for one election (§ 16.1-12-02.2(1)). */
function writeInTrack(election: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(
      moved(daysBefore(election, WRITE_IN_DAYS_BEFORE), holidays),
      STATEWIDE_WRITE_IN,
    ),
    closesTime: computed(FOUR_PM, STATEWIDE_WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, STATEWIDE_WRITE_IN),
    signatures: computed({ kind: 'none' }, STATEWIDE_WRITE_IN),
    alternatives: [],
    whereToFile: computed('Secretary of State', STATEWIDE_WRITE_IN),
    withdrawalDeadline: null,
  };
}

/** Whether `date` is a day § 15.1-09-22(1) allows for a school board's annual election. */
function inBoardWindow(date: IsoDate): boolean {
  const monthDay = date.slice(5);
  return monthDay >= '04-01' && monthDay <= '06-30';
}

/** A school board candidate's statement, filed with the business manager (§ 15.1-09-08). */
function boardTrack(election: IsoDate, holidays: StateHolidays): TrackOut {
  const due = computed(moved(daysBefore(election, FILING_DAYS_BEFORE), holidays), BOARD_DEADLINE);
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: due,
    closesTime: computed(FOUR_PM, BOARD_DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    // Statement-only filing; no filing fee is required under N.D.C.C. § 15.1-09-08.
    fee: computed({ kind: 'none' }, BOARD_STATEMENT),
    // A signed statement, not a petition.
    signatures: computed({ kind: 'none' }, BOARD_STATEMENT),
    alternatives: [],
    whereToFile: computed('the school district business manager', BOARD_DEADLINE),
    // No section read sets a withdrawal deadline for a school board candidate.
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  switch (office.trackSet) {
    case ND_SCHOOL_BOARD:
      // Only a board's annual election in the window of § 15.1-09-22(1) has a computable deadline.
      return contest.kind === 'general' && inBoardWindow(contest.date)
        ? [boardTrack(contest.date, holidays)]
        : [];
    case ND_SCHOOL_STATEWIDE: {
      assertServed(yearOf(contest.date));
      if (contest.kind === 'primary') {
        return [
          petitionTrack(yearOf(contest.date), holidays),
          writeInTrack(contest.date, holidays),
        ];
      }
      return contest.kind === 'general' ? [writeInTrack(contest.date, holidays)] : [];
    }
    default:
      throw new RangeError(`nd schools: unknown track set ${office.trackSet}`);
  }
}

function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (office.trackSet === ND_SCHOOL_BOARD) {
    // An election held under an agreement with a city or county is canvassed as the agreement
    // says (§ 15.1-09-15); the thirteenth day is the board's own canvass.
    return contest.kind === 'general' && inBoardWindow(contest.date)
      ? computed(moved(addDays(contest.date, BOARD_CANVASS_DAYS_AFTER), holidays), BOARD_CANVASS)
      : null;
  }
  if (
    office.trackSet === ND_SCHOOL_STATEWIDE &&
    (contest.kind === 'primary' || contest.kind === 'general')
  ) {
    assertServed(yearOf(contest.date));
    return computed(
      moved(addDays(contest.date, STATE_CANVASS_DAYS_AFTER), holidays),
      STATE_CANVASS,
    );
  }
  return null;
}

// The run plans (PIPE-runplan-format): the generic steps with their generic `when`, anchor and
// form kinds, and the sections a candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const BOARD_ELECTORS: Note = {
  quote: 'The voters of a school district shall elect school board members at large.',
  sourceUrl: T15_1C09,
  ruleCitation: 'N.D.C.C. § 15.1-09-01(4)',
};
const SUPERINTENDENT_ELIGIBILITY: Note = {
  quote:
    'To be eligible to hold an elective office established by this article, a person must be a qualified elector of this state, must be at least twenty-five years of age on the day of the election, and must have been a resident of this state for the five years preceding election to office.',
  sourceUrl: CONST_A05,
  ruleCitation: 'N.D. Const. art. V, § 4',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function plan(steps: readonly RunPlanTemplateStep[]): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: steps.map((s) => ({ ...s, formKinds: [...s.formKinds] })),
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A school board candidate: no petition, a signed statement and a statement of interests. */
const BOARD_STEPS: readonly RunPlanTemplateStep[] = [
  step('check_eligibility', 'always', null, [], BOARD_ELECTORS),
  step('choose_ballot_line', 'partisan', null, [], null),
  step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
  step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(BOARD_STATEMENT)),
  step('pay_filing_fee', 'fee', 'closes_on', [], null),
  step('file_paperwork', 'always', 'closes_on', [], noteOf(BOARD_DEADLINE)),
  step('confirm_on_ballot', 'always', null, [], null),
];

/** The Superintendent's petition and affidavit, filed with the Secretary of State. */
const SUPERINTENDENT_PETITION_STEPS: readonly RunPlanTemplateStep[] = [
  step('check_eligibility', 'always', null, [], SUPERINTENDENT_ELIGIBILITY),
  step('choose_ballot_line', 'partisan', null, [], null),
  step('collect_signatures', 'signatures', 'petition_due', ['petition'], noteOf(NO_PARTY_SIGNERS)),
  step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(AFFIDAVIT)),
  step('pay_filing_fee', 'fee', 'closes_on', [], null),
  step('file_paperwork', 'always', 'closes_on', [], noteOf(NO_PARTY_PETITION)),
  step('confirm_on_ballot', 'always', null, [], null),
];

/** The Superintendent's write-in certificate. */
const SUPERINTENDENT_WRITE_IN_STEPS: readonly RunPlanTemplateStep[] = [
  step('check_eligibility', 'always', null, [], SUPERINTENDENT_ELIGIBILITY),
  step('choose_ballot_line', 'partisan', null, [], null),
  step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
  step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(STATEWIDE_WRITE_IN)),
  step('pay_filing_fee', 'fee', 'closes_on', [], null),
  step('file_paperwork', 'always', 'closes_on', [], noteOf(STATEWIDE_WRITE_IN)),
  step('confirm_on_ballot', 'always', null, [], null),
];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RULES_FROM) {
    return null;
  }
  if (officeTypeId === 'school-board' && track === 'nonpartisan') {
    return plan(BOARD_STEPS);
  }
  if (officeTypeId === 'state-education-board' && track === 'nonpartisan') {
    return plan(SUPERINTENDENT_PETITION_STEPS);
  }
  if (officeTypeId === 'state-education-board' && track === 'write_in') {
    return plan(SUPERINTENDENT_WRITE_IN_STEPS);
  }
  return null;
}

/** The citation of the window a school board's election day lies in (§ 15.1-09-22(1)). */
export const ND_SCHOOL_BOARD_WINDOW: Citation = BOARD_WINDOW;

export const ndSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [ND_SCHOOL_BOARD, ND_SCHOOL_SUPERINTENDENT],
  trackSets: [ND_SCHOOL_BOARD, ND_SCHOOL_STATEWIDE],
  runPlanOfficeTypes: [...ND_SCHOOL_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
