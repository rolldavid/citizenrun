// Wyoming's school and education family part (PIPE-rules-api; D-950): the boards of trustees of the
// school districts and the community college districts, and the Superintendent of Public
// Instruction.
// The trustees of both kinds of district are elected at the general election of every even year
// (W.S. 22-22-102(a)) on the nonpartisan ballot (22-6-125(a)), never at a primary. A candidate files
// an application for election with the county clerk not more than ninety nor less than seventy days
// before the election (22-22-202(a)), with no fee (22-5-208(c)) and no petition; 22-2-110(b)(ii)
// counts "not less than" seventy days as seventy-one.
// The Superintendent of Public Instruction is elected with the Governor (Wyo. Const. art. 4, § 11;
// 22-2-105(a)(ii)) on the partisan ballot (22-6-117(a)(iv)): a party's candidate files an
// application for nomination 96 to 81 days before the primary (22-5-209) with the Secretary of
// State (22-5-206(a)) and a fee of $300 (22-5-208(a)(ii)); an independent files a petition not
// less than seventy days before the general (22-5-307). 22-2-110(a) moves a period's first day back
// and its last day forward off a Saturday, Sunday or full legal holiday.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { wyLocalCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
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
const CONSTITUTION = 'https://wyoleg.gov/statutes/compress/title97.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The school district trustees: the general election of every even year (22-22-102(a)). */
export const WY_SCHOOL_TRUSTEE = 'wy_school_trustee';
/** The community college district trustees: the same election (22-22-102(a)). */
export const WY_SCHOOL_COLLEGE = 'wy_school_college';
/** The Superintendent of Public Instruction: the primary and general of every fourth year. */
export const WY_SCHOOL_SUPERINTENDENT = 'wy_school_superintendent';

/** A school or college trustee's application for election with the county clerk. */
export const WY_SCHOOL_NONPARTISAN = 'wy_school_nonpartisan';
/** The Superintendent's application for nomination at a party primary; the independent petition. */
export const WY_SCHOOL_PARTISAN = 'wy_school_partisan';

/** The office types whose run plan this part answers. */
export const WY_SCHOOL_RUN_PLAN_TYPES: readonly string[] = [
  'school-board',
  'community-college-board',
  'state-education-board',
];

/** The first year the part serves: the earliest calendar read (2020) gives the same window. */
const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves; the texts quoted stood then. */
const TEXT_FROM: IsoDate = '2020-01-01';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE} schools: no rules for ${String(year)}`);
  }
}

function cite(section: string, quote: string, sourceUrl: string = TITLE_22): Citation {
  return { citation: section, sourceUrl, quote, validFrom: TEXT_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Election days (22-2-104, 22-22-102).

const PRIMARY_DAY = cite(
  'W.S. 22-2-104(b)',
  '(b) A primary election shall be held at the regular polling places for each precinct on the first Tuesday after the third Monday in August in general election years for the nomination of candidates for partisan and nonpartisan offices to be filled at the succeeding general election and for the election of major party precinct committeemen and committeewomen.',
);
const GENERAL_DAY = cite(
  'W.S. 22-2-104(a)',
  '(a) A general election shall be held for all the precincts of this state on the Tuesday next following the first Monday in November of each even-numbered year.',
);
const TRUSTEE_DAY = cite(
  'W.S. 22-22-102(a)',
  '(a) The election of members of the board of trustees of each school district and community college district shall be held at the regular polling places for each district on the Tuesday next following the first Monday in November in general election years, except as otherwise provided by law.',
);

/** The first Tuesday after the third Monday in August (22-2-104(b)). */
export function wySchoolPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 3), TUESDAY);
}

/** The Tuesday next following the first Monday in November (22-2-104(a), 22-22-102(a)). */
export function wySchoolGeneralDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

/**
 * The major parties whose primary ballots each primary had. The Secretary of State's "Total Ballots
 * Cast" summaries of the 2022 and 2026 primaries count Republican and Democratic ballots; from 2027
 * the Secretary of State's list of political parties names the Republican, Democratic and
 * Constitution parties as major parties, and every major party takes part in the primary (22-5-202).
 */
const PUBLISHED_PRIMARY_PARTIES = ['democratic', 'republican'] as const;
const CURRENT_MAJOR_PARTIES = ['constitution', 'democratic', 'republican'] as const;
const LAST_PUBLISHED_PRIMARY_YEAR = 2026;

function primaryParties(year: number): readonly string[] {
  return year <= LAST_PUBLISHED_PRIMARY_YEAR ? PUBLISHED_PRIMARY_PARTIES : CURRENT_MAJOR_PARTIES;
}

/** 22-2-105(a)(ii): "At the general election in 1974 and in every fourth (4th) year thereafter". */
const SUPERINTENDENT_FIRST_YEAR = 1974;
const SUPERINTENDENT_TERM = 4;

function superintendentContests(year: number): readonly ContestOut[] {
  if (mod(year - SUPERINTENDENT_FIRST_YEAR, SUPERINTENDENT_TERM) !== 0) {
    return [];
  }
  const primary = wySchoolPrimaryDay(year);
  return [
    ...primaryParties(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: wySchoolGeneralDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case WY_SCHOOL_TRUSTEE:
    case WY_SCHOOL_COLLEGE:
      assertServed(year);
      // No primary: a trustee is nominated by application (22-22-202) and elected at the general.
      return isEven(year)
        ? [
            {
              date: wySchoolGeneralDay(year),
              kind: 'general',
              party: null,
              dateCitation: TRUSTEE_DAY,
              electsOutright: false,
            },
          ]
        : [];
    case WY_SCHOOL_SUPERINTENDENT:
      assertServed(year);
      return superintendentContests(year);
    default:
      throw new RangeError(`${STATE} schools: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (22-2-110, 22-5-204 to 22-5-209, 22-5-301 to 22-5-307, 22-22-202).

const TRUSTEE_APPLICATION = cite(
  'W.S. 22-22-202(a)',
  '(a) A qualified elector may be nominated for the office of school district trustee or member of a community college board by filing an application for election in the office of the county clerk not more than ninety (90) nor less than seventy (70) days prior to the election.',
);
/** 22-22-202(a)'s window in days before the election: always a Wednesday and a Monday. */
const TRUSTEE_OPENS_DAYS = 90;
/** 22-2-110(b)(ii): "not less than" seventy days is counted as seventy-one. */
const TRUSTEE_CLOSES_DAYS = 71;
const TRUSTEE_NO_FEE = cite(
  'W.S. 22-5-208(c)',
  '(c) A filing fee shall not be required of candidates for special district director, school district trustee, community college trustee, precinct committeeman or precinct committeewoman.',
);

const WINDOW = cite(
  'W.S. 22-5-209',
  'An application for nomination shall be filed not more than ninety-six (96) days and not later than eighty-one (81) days next preceding the primary election.',
);
/** The application's window in days before the primary: always a Thursday and a Friday. */
const OPENS_DAYS = 96;
const CLOSES_DAYS = 81;
const STATEWIDE_FEE = cite(
  'W.S. 22-5-208(a)(ii)',
  '(ii) Three hundred dollars ($300.00) for offices to be voted for by electors of the entire state except as provided in paragraph (iii) of this subsection;',
);
const STATEWIDE_FEE_CENTS = 30_000;
const WHERE_TO_FILE = cite(
  'W.S. 22-5-206(a)',
  '(a) Nomination applications for United States senators and representatives in congress, state offices, members of the legislature, circuit court judges, and state district court judges shall be filed in the office of the secretary of state.',
);

const INDEPENDENT_DUE = cite(
  'W.S. 22-5-307',
  'Petitions filed with the secretary of state and with the county clerk shall be filed not less than seventy (70) days before a general election.',
);
/** 22-2-110(b)(ii): seventy days plus one before the general. */
const INDEPENDENT_DAYS = 71;
const PETITION_CIRCULATION = cite(
  'W.S. 22-5-305(a)',
  '(a) A petition shall be circulated for signatures only during the calendar year in which the election for the office sought is to be held.',
);
const INDEPENDENT_WHERE = cite(
  'W.S. 22-5-306(a)',
  '(a) Petitions for nomination of independent candidates shall be filed in the office prescribed for nomination by primary election for such office.',
);

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

/** The holidays of the date's year: every date this part rolls lies between May and August. */
function calendarOf(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  return holidays(yearOf(date));
}

/**
 * 22-2-110(a): the first day of a period that falls on a Saturday, Sunday or full legal holiday
 * moves to the preceding day that is none of them; the last day to the next.
 */
function firstDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'previous_business_day', calendarOf(date, holidays));
}
function lastDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarOf(date, holidays));
}

/** A trustee's application for election with the county clerk (22-22-202(a)). */
function trusteeApplication(ctx: FilingContext): TrackOut {
  const election = ctx.contest.date;
  return {
    track: 'nonpartisan',
    opensOn: computed(
      firstDay(daysBefore(election, TRUSTEE_OPENS_DAYS), ctx.holidays),
      TRUSTEE_APPLICATION,
    ),
    closesOn: computed(
      lastDay(daysBefore(election, TRUSTEE_CLOSES_DAYS), ctx.holidays),
      TRUSTEE_APPLICATION,
    ),
    // 22-22-202 states no hour.
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, TRUSTEE_NO_FEE),
    // An application, not a petition.
    signatures: computed({ kind: 'none' }, TRUSTEE_APPLICATION),
    alternatives: [],
    whereToFile: computed('the county clerk', TRUSTEE_APPLICATION),
    // No section read sets a day for a trustee candidate to withdraw.
    withdrawalDeadline: null,
  };
}

/** The Superintendent's application for nomination at the primary (22-5-204, 22-5-209). */
function partyPrimary(ctx: FilingContext): TrackOut {
  const primary = ctx.contest.date;
  return {
    track: 'party_primary',
    opensOn: computed(firstDay(daysBefore(primary, OPENS_DAYS), ctx.holidays), WINDOW),
    closesOn: computed(lastDay(daysBefore(primary, CLOSES_DAYS), ctx.holidays), WINDOW),
    closesTime: computed(
      '17:00',
      cite(
        'Wyoming Secretary of State, 2025-2026 Election Calendar (W.S. 22-5-209)',
        'Thu May 14, 2026 Candidate Filing - Primary Election (Begins; ends at 5:00 PM, Fri, May 29) Candidate Filing - Applications for nomination for primary election. W.S. 22-5-209',
        'https://sos.wyo.gov/Elections/Docs/2026/2026_Election_Calendar.pdf',
      ),
    ),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: STATEWIDE_FEE_CENTS }, STATEWIDE_FEE),
    signatures: computed({ kind: 'none' }, WINDOW),
    alternatives: [],
    whereToFile: computed('the Secretary of State', WHERE_TO_FILE),
    // 22-5-220 lets a candidate withdraw before the primary and fixes no day of its own.
    withdrawalDeadline: null,
  };
}

/**
 * An independent candidate's petition (22-5-301 to 22-5-307): circulated from January 1 of the
 * election year and filed not less than seventy days before the general. A statewide office's
 * signatures are 2% of the vote for representative in Congress (22-5-304(a)), a base the signature
 * rule cannot state, so they are not given.
 */
function independent(ctx: FilingContext): TrackOut {
  const general = ctx.contest.date;
  return {
    track: 'independent',
    opensOn: null,
    closesOn: computed(
      lastDay(daysBefore(general, INDEPENDENT_DAYS), ctx.holidays),
      INDEPENDENT_DUE,
    ),
    closesTime: null,
    petitionOpens: computed(`${String(yearOf(general))}-01-01`, PETITION_CIRCULATION),
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: STATEWIDE_FEE_CENTS }, STATEWIDE_FEE),
    signatures: null,
    alternatives: [],
    whereToFile: computed('the Secretary of State', INDEPENDENT_WHERE),
    withdrawalDeadline: null,
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  switch (ctx.office.trackSet) {
    case WY_SCHOOL_NONPARTISAN:
      assertServed(yearOf(ctx.contest.date));
      // Only the general elects a trustee; a write-in files nothing before it (22-16-106).
      return ctx.contest.kind === 'general' ? [trusteeApplication(ctx)] : [];
    case WY_SCHOOL_PARTISAN:
      assertServed(yearOf(ctx.contest.date));
      switch (ctx.contest.kind) {
        case 'primary':
          return [partyPrimary(ctx)];
        case 'general':
          return [independent(ctx)];
        // A write-in files nothing before the election (22-16-106); no runoff exists
        // (22-2-117(a)); special elections are never generated.
        case 'primary_runoff':
        case 'general_runoff':
        case 'special':
        case 'retention':
          return [];
      }
      return [];
    default:
      throw new RangeError(`${STATE} schools: unknown track set ${ctx.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322). The county canvassing board meets "at a time and place designated by the
// county clerk, but no later than the first Friday following the election" (22-16-103(c)(i)), and
// the state canvassing board at the time the Secretary of State sets (22-16-118): no day is fixed,
// so none is given.

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  return wyLocalCertification(contest);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order, with the campaign
// committee's statement of formation after the declaration.

/** The first day of the earliest filing period the quoted sections serve. */
const RUN_PLAN_FROM: IsoDate = '2020-01-01';

const COMMITTEE = cite(
  'W.S. 22-25-101(b)',
  "(b) A political action committee and a candidate's campaign committee, except those formed under federal law, shall file a statement of formation within ten (10) days after formation.",
);
const TRUSTEE_ELIGIBILITY = cite(
  'W.S. 22-22-201(a)',
  '(a) A qualified elector resident in a school district is eligible to hold the office of school district trustee in the school district, but only from the trustee residence area in which he resides if the district is divided into residence areas.',
);
const COLLEGE_ELIGIBILITY = cite(
  'W.S. 22-22-201(b)',
  '(b) A qualified elector resident in a community college district may be elected to the district board of the community college district, but only from the subdistrict in which he resides if the district is divided into subdistricts.',
);
const SUPERINTENDENT_ELIGIBILITY = cite(
  'Wyo. Const. art. 4, § 11',
  'There shall be chosen by the qualified electors of the state at the times and places of choosing members of the legislature, a secretary of state, auditor, treasurer, and superintendent of public instruction, who shall have attained the age of twenty-five (25) years respectively, shall be citizens of the United States, and shall have the qualifications of state electors.',
  CONSTITUTION,
);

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

function plan(steps: readonly RunPlanTemplateStep[]): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: steps.map((s) => ({ ...s, formKinds: [...s.formKinds] })),
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A trustee: no petition and no fee, one application filed with the county clerk. */
function trusteeSteps(eligibility: Citation): readonly RunPlanTemplateStep[] {
  return [
    step('check_eligibility', 'always', null, [], note(eligibility)),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(TRUSTEE_APPLICATION)),
    step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], null),
    step('confirm_on_ballot', 'always', null, [], null),
  ];
}

/**
 * The Superintendent: a party's application or an independent's petition, filed with the Secretary
 * of State. An independent's petition is filed on the petition's last day (22-5-307), so the
 * signatures step anchors there.
 */
const SUPERINTENDENT_STEPS: readonly RunPlanTemplateStep[] = [
  step('check_eligibility', 'always', null, [], note(SUPERINTENDENT_ELIGIBILITY)),
  step('choose_ballot_line', 'partisan', null, [], null),
  step('collect_signatures', 'signatures', 'closes_on', ['petition'], note(INDEPENDENT_DUE)),
  step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
  step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
  step('pay_filing_fee', 'fee', 'closes_on', [], null),
  step('file_paperwork', 'always', 'closes_on', [], null),
  step('confirm_on_ballot', 'always', null, [], null),
];

const TRUSTEE_TRACKS: ReadonlySet<TrackKind | null> = new Set<TrackKind | null>([
  null,
  'nonpartisan',
]);
const SUPERINTENDENT_TRACKS: ReadonlySet<TrackKind | null> = new Set<TrackKind | null>([
  null,
  'party_primary',
  'independent',
]);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM) {
    return null;
  }
  if (officeTypeId === 'school-board' && TRUSTEE_TRACKS.has(track)) {
    return plan(trusteeSteps(TRUSTEE_ELIGIBILITY));
  }
  if (officeTypeId === 'community-college-board' && TRUSTEE_TRACKS.has(track)) {
    return plan(trusteeSteps(COLLEGE_ELIGIBILITY));
  }
  if (officeTypeId === 'state-education-board' && SUPERINTENDENT_TRACKS.has(track)) {
    return plan(SUPERINTENDENT_STEPS);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const wySchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [WY_SCHOOL_TRUSTEE, WY_SCHOOL_COLLEGE, WY_SCHOOL_SUPERINTENDENT],
  trackSets: [WY_SCHOOL_NONPARTISAN, WY_SCHOOL_PARTISAN],
  runPlanOfficeTypes: WY_SCHOOL_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
