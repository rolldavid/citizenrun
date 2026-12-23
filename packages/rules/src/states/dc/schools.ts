// The District of Columbia's school and education boards (D-950): the State Board of Education's
// at-large and ward members, elected on a nonpartisan ballot at the November general of even years,
// each seat in the years its cited stagger gives (by template key, D-894), and the nominating
// petition that is their one filing track, with its run plan. The public schools and the
// University are governed by appointed bodies, so they have no schedule here.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import { daysBefore, novemberElectionDay, roll } from '../../dates.ts';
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

const STATE = 'DC';

/** The November general of even years, at which every State Board of Education seat is elected. */
export const DC_SCHOOL_SBOE = 'dc_school_sboe';
/** A State Board of Education candidate's nominating petition. */
export const DC_SCHOOL_NONPARTISAN = 'dc_school_nonpartisan';

/** The template key of the at-large member (a `statewide` entry). */
export const SBOE_AT_LARGE_KEY = 'state-board-of-education-at-large';
/** The template key of a ward member (an entry of the District's city government type). */
export function sboeWardKey(ward: number): string {
  return `state-board-of-education-ward-${String(ward)}`;
}

const CODE = 'https://code.dccouncil.gov/us/dc/council/code/sections/';

/** The earliest contest this part's rules are fixtured for. */
const FROM: IsoDate = '2022-01-01';

function cite(citation: string, section: string, quote: string): Citation {
  return { citation, sourceUrl: `${CODE}${section}`, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** D.C. Code § 1-1001.10(a)(5): the State Board of Education's general election day. */
export const SBOE_ELECTION_DAY = cite(
  'D.C. Code § 1-1001.10(a)(5)',
  '1-1001.10',
  'General elections of members of the State Board of Education shall be held on the 1st Tuesday after the 1st Monday in November of each odd-numbered calendar year through 1987, and thereafter in each even-numbered calendar year, on the same day and month.',
);

/** D.C. Code § 38-2651(d)(3)(B)(i): the wards first elected to two-year terms in 2008. */
const WARDS_1_3_5_6_FIRST_TERM = cite(
  'D.C. Code § 38-2651(d)(3)(B)(i)',
  '38-2651',
  'The 4 members elected from Wards 1, 3, 5, and 6 shall serve 2- year terms, ending at noon, January 2, 2011.',
);

/** D.C. Code § 38-2651(d)(3)(B)(ii): the wards and the at-large member first elected to four-year terms in 2008. */
const WARDS_2_4_7_8_FIRST_TERM = cite(
  'D.C. Code § 38-2651(d)(3)(B)(ii)',
  '38-2651',
  'The 4 members elected from Wards 2, 4, 7, and 8 and the member elected at-large shall serve 4-year terms, ending at noon, January 2, 2013.',
);

/** D.C. Code § 38-2651(d)(1): every later term is four years. */
const FOUR_YEAR_TERM = cite(
  'D.C. Code § 38-2651(d)(1)',
  '38-2651',
  'Except as provided in paragraph (3)(B) of this subsection, the term of office of a member of the Board, including the at-large member, shall be 4 years.',
);

/** D.C. Code § 1-1001.08(n): the nominating petition's filing deadline. */
const PETITION_DUE = cite(
  'D.C. Code § 1-1001.08(n)',
  '1-1001.08',
  'Each candidate in a general or special election for member of the State Board of Education shall be nominated for such office by a nominating petition: (A) Filed with the Board not later than the 90th calendar day before the date of such general or special election;',
);

/** D.C. Code § 1-1001.08(n): the first day to circulate the petition and the first day to file it. */
const PETITION_WINDOW = cite(
  'D.C. Code § 1-1001.08(n)',
  '1-1001.08',
  'A nominating petition for a candidate in a general or special election for member of the State Board of Education may not be circulated for signatures before the 144th day preceding the date of such election and may not be filed with the Board before the 115th day preceding such date.',
);

/** D.C. Code § 1-1001.08(n): the signatures of a ward and of an at-large candidate. */
const PETITION_SIGNATURES = cite(
  'D.C. Code § 1-1001.08(n)',
  '1-1001.08',
  'signed by at least 200 qualified electors who are duly registered under § 1-1001.07, who reside in the school district or ward from which the candidate seeks election, or in the case of a candidate running at large, signed by at least 1,000 of the qualified electors in the District of Columbia registered under such § 1-1001.07.',
);
/** D.C. Code § 1-1001.08(q): 5:00 p.m. filing hour for any petition under this subchapter. */
const FILED_BY_HOUR = cite(
  'D.C. Code § 1-1001.08(q)',
  '1-1001.08',
  'Any petition required to be filed under this subchapter by a particular date must be filed no later than 5:00 p.m. on such date.',
);
const CALENDAR_2026 =
  'https://dcboe.org/getmedia/3a7e75bc-4a1b-4aa6-9fc3-f30163beb2b5/2026-Primary-Election-Calendar-Version-01262026.pdf';
const WITHDRAWAL: Citation = {
  citation: '3 DCMR § 603.4',
  sourceUrl: CALENDAR_2026,
  quote:
    'Last day for candidates to submit affidavits withdrawing their nominations so that their names are not printed on the official election ballot [3 DCMR § 603.4 (54 days before the election)].',
  validFrom: FROM,
  validTo: null,
};

/** D.C. Code § 1-1021.01: a date that falls on a weekend or a legal holiday moves to the next business day. */
export const TIMELINESS = cite(
  'D.C. Code § 1-1021.01',
  '1-1021.01',
  'For purposes of this or any other act administered by the Board of Elections and Ethics, if the final date for any action falls on a Saturday, Sunday, or legal holiday, such action shall be considered timely if taken on the next regular business day immediately thereafter;',
);

const CIRCULATE_DAYS = 144;
const FIRST_FILING_DAYS = 115;
const FILING_DEADLINE_DAYS = 90;
const WITHDRAWAL_DAYS = 54;
const WARD_SIGNATURES = 200;
const AT_LARGE_SIGNATURES = 1000;

type Cycle = {
  readonly first: number;
  readonly every: number;
  readonly citations: readonly Citation[];
};

/** Wards 1, 3, 5 and 6: two-year terms from 2008, so elected in 2010 and every fourth year after. */
const WARDS_1_3_5_6: Cycle = {
  first: 2010,
  every: 4,
  citations: [WARDS_1_3_5_6_FIRST_TERM, FOUR_YEAR_TERM],
};
/** Wards 2, 4, 7 and 8 and the at-large member: four-year terms from 2008. */
const WARDS_2_4_7_8_AT_LARGE: Cycle = {
  first: 2008,
  every: 4,
  citations: [WARDS_2_4_7_8_FIRST_TERM, FOUR_YEAR_TERM],
};

/** Each State Board of Education seat's cycle, by template key (D-894). */
export const SBOE_CYCLES: Readonly<Record<string, Cycle>> = {
  [SBOE_AT_LARGE_KEY]: WARDS_2_4_7_8_AT_LARGE,
  [sboeWardKey(1)]: WARDS_1_3_5_6,
  [sboeWardKey(2)]: WARDS_2_4_7_8_AT_LARGE,
  [sboeWardKey(3)]: WARDS_1_3_5_6,
  [sboeWardKey(4)]: WARDS_2_4_7_8_AT_LARGE,
  [sboeWardKey(5)]: WARDS_1_3_5_6,
  [sboeWardKey(6)]: WARDS_1_3_5_6,
  [sboeWardKey(7)]: WARDS_2_4_7_8_AT_LARGE,
  [sboeWardKey(8)]: WARDS_2_4_7_8_AT_LARGE,
};

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The District's holidays of the year before, the year and the year after, as one calendar. */
function calendarAround(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  return {
    state: STATE,
    year,
    holidays: [year - 1, year, year + 1].flatMap((y) => holidays(y).holidays),
  };
}

function sboeContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const cycle = SBOE_CYCLES[office.templateKey];
  // A key with no cited cycle gets no contest (D-923).
  if (cycle === undefined || year < cycle.first || (year - cycle.first) % cycle.every !== 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: SBOE_ELECTION_DAY,
      electsOutright: false,
    },
  ];
}

function signaturesFor(office: OfficeRef): Computed<SignatureRule> | null {
  if (office.templateKey === SBOE_AT_LARGE_KEY) {
    return computed({ kind: 'fixed', count: AT_LARGE_SIGNATURES }, PETITION_SIGNATURES);
  }
  if (Object.hasOwn(SBOE_CYCLES, office.templateKey)) {
    return computed({ kind: 'fixed', count: WARD_SIGNATURES }, PETITION_SIGNATURES);
  }
  return null;
}

function nonpartisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  // The State Board of Education is elected at the general only; no primary nominates for it.
  if (contest.kind !== 'general') {
    return [];
  }
  const closesOn = daysBefore(contest.date, FILING_DEADLINE_DAYS);
  // The 115th day before a Tuesday is a Saturday: the Board takes the first filings on the next
  // business day (D.C. Code § 1-1021.01).
  const firstFiling = daysBefore(contest.date, FIRST_FILING_DAYS);
  const opensOn = roll(firstFiling, 'next_business_day', calendarAround(firstFiling, holidays));
  const closes = computed(closesOn, PETITION_DUE);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opensOn, PETITION_WINDOW),
      closesOn: closes,
      closesTime: computed('17:00', FILED_BY_HOUR),
      petitionOpens: computed(daysBefore(contest.date, CIRCULATE_DAYS), PETITION_WINDOW),
      petitionDue: closes,
      // Petition-only filing; the District charges no filing fee.
      fee: computed({ kind: 'none' }, PETITION_DUE),
      signatures: signaturesFor(office),
      alternatives: [],
      whereToFile: computed('District of Columbia Board of Elections', PETITION_DUE),
      withdrawalDeadline: computed(daysBefore(contest.date, WITHDRAWAL_DAYS), WITHDRAWAL),
    },
  ];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** The generic steps in order; the petition is the filing paper, so it is due on `closes_on`. */
const NONPARTISAN_RUN_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: FROM,
  steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
    ...step,
    anchor: step.id === 'collect_signatures' ? 'closes_on' : step.anchor,
    formKinds: [...step.formKinds],
    note: step.id === 'collect_signatures' ? noteOf(PETITION_DUE) : null,
  })),
  // No section read sets a notary fee, a required notice or the use of campaign funds for care.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const STATE_EDUCATION_BOARD = 'state-education-board';

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== STATE_EDUCATION_BOARD || track !== 'nonpartisan' || on < FROM) {
    return null;
  }
  return NONPARTISAN_RUN_PLAN;
}

export const dcSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [DC_SCHOOL_SBOE],
  trackSets: [DC_SCHOOL_NONPARTISAN],
  runPlanOfficeTypes: [STATE_EDUCATION_BOARD],
  contests: ({ office, year }) => {
    if (office.schedule !== DC_SCHOOL_SBOE) {
      throw new RangeError(`dc schools: unknown schedule ${office.schedule}`);
    }
    return sboeContests(office, year);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet !== DC_SCHOOL_NONPARTISAN) {
      throw new RangeError(`dc schools: unknown track set ${office.trackSet}`);
    }
    return nonpartisanTracks(office, contest, holidays);
  },
  // D.C. Code § 1-1001.05(a)(11) ties certification to the federal absentee voting act and gives
  // no computable date (D-322).
  certificationDate: () => null,
  runPlan: schoolRunPlan,
};
