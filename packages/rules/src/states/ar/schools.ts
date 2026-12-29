// Arkansas's school and education boards (D-950, D-951): the elected boards of directors of the
// school districts. From the 2026 election (Act 503 of 2025) every board member is elected at the
// preferential primary election of an even-numbered year, on the nonpartisan ballot, with a runoff
// at the November general election; candidates file a petition with the county clerk during the
// party filing period (Act 405 of 2025). Through 2024 each district's own policy chose the
// preferential primary or the general election, so no state date exists for those years and the
// schedule gives no contest before 2026; the filing rules of 2024 are kept for its published dates.
// The State Board of Education, the university and college boards and the superintendents are
// appointed or employed, not elected.
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

/** The board of directors elections: the preferential primary of each even year, from 2026. */
export const AR_SCHOOL_BOARD = 'ar_school_board';
/** A board candidate's petition, filed with the county clerk. */
export const AR_SCHOOL_PETITION = 'ar_school_petition';

const ACT_503_2025 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT503.pdf';
const ACT_405_2025 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT405.pdf';
const CALENDAR_2026 =
  'https://www.sos.arkansas.gov/uploads/elections/2026_Election_Calendar_Rev._6-2025_.pdf';
const HANDBOOK_2025 =
  'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf';

/** The first school election year the sources of this part were read for. */
const FIRST = '2024-01-01';
/** The last day of the district-choice regime: its elections were held through 2025. */
const DISTRICT_CHOICE_TO = '2025-12-31';
/** The first election year Act 503 of 2025 governs: every board member at the preferential primary. */
const ACT_503_FROM = '2026-01-01';
const ACT_503_FIRST_YEAR = 2026;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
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

const PREFERENTIAL_PRIMARY_DATE = cite(
  'Ark. Code §§ 6-14-111(a)(2), 7-7-203(b)',
  ACT_405_2025,
  'on the first Tuesday after the first Monday in March',
  ACT_503_FROM,
);
const RUNOFF_DATE = cite(
  'Ark. Code §§ 6-14-121(a)(3), 7-10-102(c)(2)',
  ACT_503_2025,
  'shall be held on the same date and at the same times and places as the November general election',
  ACT_503_FROM,
);

/** The preferential primary: the first Tuesday after the first Monday in March. */
function preferentialPrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 3, MONDAY, 1), TUESDAY);
}

function schoolContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== AR_SCHOOL_BOARD) {
    throw new RangeError(`ar schools: unknown schedule ${office.schedule}`);
  }
  // Before 2026 each district chose its date; from 2026 board members are elected in even years only.
  if (year < ACT_503_FIRST_YEAR || year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: preferentialPrimary(year),
      kind: 'general',
      party: null,
      dateCitation: PREFERENTIAL_PRIMARY_DATE,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general_runoff',
      party: null,
      dateCitation: RUNOFF_DATE,
      electsOutright: false,
    },
  ];
}

/** How the closing day is found for an election held with the preferential primary. */
type PartyPeriod = {
  readonly kind: 'party_period';
  /** Opens at noon on the first Monday in November of the year before; closes the eighth day after. */
  readonly window: Citation;
  readonly petitionOpens: Citation | null;
};
/** How the closing day is found for an election held with the November general (through 2024). */
type NinetyDays = {
  readonly kind: 'ninety_days';
  readonly window: Citation;
};

type Filing = {
  readonly primary: PartyPeriod;
  readonly november: NinetyDays | null;
};

const FILINGS: readonly Versioned<Filing>[] = [
  {
    validFrom: FIRST,
    validTo: DISTRICT_CHOICE_TO,
    rule: {
      primary: {
        kind: 'party_period',
        window: cite(
          'Ark. Code §§ 6-14-111(e)(1)(A), 7-7-203(c)(1)(B)',
          ACT_405_2025,
          'beginning at 12:00 noon on the first Monday in November preceding the general primary election and ending at 12:00 noon on the eighth day thereafter',
          FIRST,
          DISTRICT_CHOICE_TO,
        ),
        petitionOpens: null,
      },
      november: {
        kind: 'ninety_days',
        window: cite(
          'Ark. Code § 6-14-111(e)(1)(B) (before Act 503 of 2025)',
          ACT_503_2025,
          'During a one-week period ending at 12:00 noon ninety (90) days before a school election held in November',
          FIRST,
          DISTRICT_CHOICE_TO,
        ),
      },
    },
  },
  {
    validFrom: ACT_503_FROM,
    validTo: null,
    rule: {
      primary: {
        kind: 'party_period',
        window: cite(
          'Ark. Code §§ 6-14-111(e)(1)(A), 7-7-203(c)(1)',
          HANDBOOK_2025,
          'Candidates for School Board file during the party filing period which begins at noon on the first Monday in November of the year prior to the election and closes at noon eight days later.',
          ACT_503_FROM,
        ),
        petitionOpens: cite(
          'Ark. Code § 6-14-111(e)(1)',
          HANDBOOK_2025,
          'A petition may be circulated no earlier than 90 calendar days before the filing deadline for candidates set for above.',
          ACT_503_FROM,
        ),
      },
      november: null,
    },
  },
];

/** Ark. Code § 7-1-108, as the Secretary of State's calendar states it. */
const ROLL = cite(
  'Ark. Code § 7-1-108',
  CALENDAR_2026,
  'Deadlines that fall on a Saturday, Sunday, or legal holiday will advance to the next business day, per Ark. Code § 7-1-108.',
  FIRST,
);
const SIGNATURES = cite(
  'Ark. Code § 6-14-111',
  HANDBOOK_2025,
  'The petition must contain the names of at least 20 registered voters who are residents of the school district and, if applicable,',
  FIRST,
);
const WHERE_TO_FILE = computed(
  'the county clerk of the county in which the school district is domiciled for administrative purposes',
  cite(
    'Ark. Code § 6-14-111(a)(1)',
    ACT_503_2025,
    'All candidate filings under this subchapter shall be with the county clerk of the county in which the school district is domiciled for administrative purposes.',
    FIRST,
  ),
);

function calendarFor(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  return {
    state: 'AR',
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/** The closing day, moved off a weekend or legal holiday with § 7-1-108's citation when it moves. */
function closing(unrolled: IsoDate, window: Citation, holidays: StateHolidays): Computed<IsoDate> {
  const rolled = roll(unrolled, 'next_business_day', calendarFor(unrolled, holidays));
  return rolled === unrolled ? computed(unrolled, window) : computed(rolled, ROLL);
}

function track(
  opensOn: Computed<IsoDate> | null,
  closesOn: Computed<IsoDate>,
  window: Citation,
  petitionOpens: Computed<IsoDate> | null,
): TrackOut {
  return {
    track: 'nonpartisan',
    opensOn,
    closesOn,
    closesTime: computed('12:00', window),
    petitionOpens,
    petitionDue: null,
    fee: computed({ kind: 'none' }, SIGNATURES),
    signatures: computed({ kind: 'fixed', count: 20 }, SIGNATURES),
    alternatives: [],
    whereToFile: WHERE_TO_FILE,
    withdrawalDeadline: null,
  };
}

function schoolTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== AR_SCHOOL_PETITION) {
    throw new RangeError(`ar schools: unknown track set ${office.trackSet}`);
  }
  // Runoffs are contests, not tracks; odd years elected board members only through 2025 and on
  // dates this part does not hold.
  const year = yearOf(contest.date);
  if (contest.kind !== 'general' || year % 2 !== 0 || contest.date < FIRST) {
    return [];
  }
  const filing = selectVersion(FILINGS, contest.date);
  if (filing.november !== null && contest.date.slice(5, 7) === '11') {
    const { window } = filing.november;
    return [track(null, closing(daysBefore(contest.date, 90), window, holidays), window, null)];
  }
  const { window, petitionOpens } = filing.primary;
  const opens = nthWeekdayOfMonth(year - 1, 11, MONDAY, 1);
  const closesOn = closing(addDays(opens, 8), window, holidays);
  return [
    track(
      computed(opens, window),
      closesOn,
      window,
      petitionOpens === null ? null : computed(daysBefore(closesOn.value, 90), petitionOpens),
    ),
  ];
}

const CERTIFICATION = cite(
  'Ark. Code § 6-14-115(a)',
  CALENDAR_2026,
  'no later than the 15th calendar day after the Annual School Election (by law, not later than day 15; safe upper bound for pre-2025 10-day elections as well)',
  '2016-01-01',
);

/** The county board's last day to declare the results: the 15th calendar day after the election. */
function schoolCertification(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (
    office.schedule !== AR_SCHOOL_BOARD ||
    (contest.kind !== 'general' && contest.kind !== 'general_runoff')
  ) {
    return null;
  }
  return computed(addDays(contest.date, 15), CERTIFICATION);
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * The run plan of a school board candidate: the seven generic steps, with the petition filed with
 * the affidavit and the pledge, so `collect_signatures` is anchored to the closing day with the
 * statute's words.
 */
const SCHOOL_BOARD_PLAN: RunPlanTemplate = {
  state: 'AR',
  validFrom: FIRST,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'closes_on', ['petition'], {
      quote:
        "The petition, affidavit of eligibility, and the candidate's political practices pledge shall be filed with the county clerk as follows:",
      sourceUrl: ACT_503_2025,
      ruleCitation: 'Ark. Code § 6-14-111(e)(1)',
    }),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function schoolRunPlan(
  officeTypeId: string,
  trackKind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== 'school-board' || trackKind !== 'nonpartisan' || on < FIRST) {
    return null;
  }
  return SCHOOL_BOARD_PLAN;
}

export const arSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [AR_SCHOOL_BOARD],
  trackSets: [AR_SCHOOL_PETITION],
  runPlanOfficeTypes: ['school-board'],
  contests: ({ office, year }) => schoolContests(office, year),
  filingTracks: ({ office, contest }, holidays) => schoolTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => schoolCertification(office, contest),
  runPlan: schoolRunPlan,
};
