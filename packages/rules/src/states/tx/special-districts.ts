// Texas's special districts (D-950, D-951): the election dates of the district boards the
// special-district fragment elects. A water district's directors are elected on the May uniform
// election date of each even year (Water Code § 49.103(b)); the drainage districts of Calhoun,
// Matagorda and Victoria counties elect theirs every odd year (§ 56.064(b)); a library district's
// trustees are elected on a uniform date its board chooses (Local Gov't Code § 326.043(b)), which no
// statute fixes, so that schedule gives no contest. Their candidates apply
// under Election Code ch. 144, the base's `tx_local` track set, so this part declares no track set.
import { addDays, novemberElectionDay, nthWeekdayOfMonth, roll, SATURDAY } from '../../dates.ts';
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
  TrackKind,
} from '../../types.ts';
import { TX_NOVEMBER_SPECIAL_DISTRICTS } from './november-districts.ts';

export { TX_NOVEMBER_SPECIAL_DISTRICTS };

const STATE = 'TX';
const CODES = 'https://tcss.legis.texas.gov/resources';
const WA_49 = `${CODES}/WA/htm/WA.49.htm`;
const WA_56 = `${CODES}/WA/htm/WA.56.htm`;
const EL_41 = `${CODES}/EL/htm/EL.41.htm`;
const EL_67 = `${CODES}/EL/htm/EL.67.htm`;

/** The May uniform election of each even year (Water Code § 49.103(b)). */
export const TX_DISTRICT_MAY_EVEN = 'tx_district_may_even';
/** The May uniform election of each odd year (Water Code § 56.064(b)). */
export const TX_DISTRICT_MAY_ODD = 'tx_district_may_odd';
/**
 * A uniform election date the board chooses (Local Gov't Code § 326.043(b)): the code names no
 * default, so no contest until a notice names the date (D-330).
 */
export const TX_DISTRICT_BOARD_CHOICE = 'tx_district_board_choice';

function cite(citation: string, sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

/** § 49.103 as Acts 2017, 85th Leg., Ch. 127 (H.B. 999) left it: "eff. September 1, 2017". */
const MAY_EVEN = cite(
  'Tex. Water Code § 49.103(b)',
  WA_49,
  'Unless a district holds its general election for officers on a date as otherwise provided by statute, after confirmation of a district, an election shall be held on the uniform election date, provided by Section 41.001, Election Code, in May of each even-numbered year to elect the appropriate number of directors.',
  '2017-09-01',
);
/** § 56.064 as Acts 1999, 76th Leg., ch. 222 left it: "eff. Sept. 1, 1999". */
const MAY_ODD = cite(
  'Tex. Water Code § 56.064(b)',
  WA_56,
  'Subsequent directors of the district are elected every two years on the first Saturday in May in each odd-numbered year, for a term of two years beginning on May 15 following the election.',
  '1999-09-01',
);
/** § 41.001(a)(3): November uniform election date for districts that moved from May. */
const NOVEMBER_UNIFORM = cite(
  'Tex. Elec. Code § 41.001(a)(3)',
  EL_41,
  '(3) the first Tuesday after the first Monday in November.',
  '2021-09-01',
);
/** § 67.003 as Acts 2017, 85th Leg., Ch. 992 (H.B. 929) left it: "eff. September 1, 2017". */
const LOCAL_CANVASS = cite(
  'Tex. Elec. Code § 67.003(b)',
  EL_67,
  "(b) Except as provided by Subsection (c), each local canvassing authority shall convene to conduct the local canvass at the time set by the canvassing authority's presiding officer not later than the 11th day after election day",
  '2017-09-01',
);
const LOCAL_CANVASS_GENERAL_DAY = cite(
  'Tex. Elec. Code § 67.003(c)',
  EL_67,
  '(c) In an election described by Section 65.051(a-1), the time for the local canvass may be set not later than the 14th day after election day.',
  '2017-09-01',
);

/** True when `office` is a verified Texas special district electing in November of even years. */
export function isTxNovemberSpecialDistrict(office: OfficeRef): boolean {
  return (
    office.jurisdictionKey != null && TX_NOVEMBER_SPECIAL_DISTRICTS.has(office.jurisdictionKey)
  );
}

/** The first Saturday in May (Election Code § 41.001(a)(1) and (2)). */
export function mayElectionDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, SATURDAY, 1);
}

function general(date: IsoDate, dateCitation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation, electsOutright: false };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case TX_DISTRICT_MAY_EVEN:
      if (year % 2 !== 0) {
        return [];
      }
      return isTxNovemberSpecialDistrict(office)
        ? [general(novemberElectionDay(year), NOVEMBER_UNIFORM)]
        : [general(mayElectionDay(year), MAY_EVEN)];
    case TX_DISTRICT_MAY_ODD:
      return year % 2 === 1 ? [general(mayElectionDay(year), MAY_ODD)] : [];
    case TX_DISTRICT_BOARD_CHOICE:
      return [];
    default:
      throw new RangeError(`tx special districts: unknown schedule ${office.schedule}`);
  }
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The calendars of `year` and the year after, for a roll that can cross December 31. */
function rollCalendar(year: number, holidays: StateHolidays): HolidayCalendar {
  return {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/**
 * The local canvass: the 11th day after election day (§ 67.003(b)), moved past a weekend or
 * holiday as § 1.006 moves the last day of a period, as the base does for the uniform dates.
 */
function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    return null;
  }
  const expected = contests(office, yearOf(contest.date));
  if (!expected.some((c) => c.date === contest.date)) {
    return null;
  }
  const year = yearOf(contest.date);
  const evenNov = year % 2 === 0 && contest.date === novemberElectionDay(year);
  return {
    value: roll(
      addDays(contest.date, evenNov ? 14 : 11),
      'next_business_day',
      rollCalendar(year, holidays),
    ),
    citation: evenNov ? LOCAL_CANVASS_GENERAL_DAY : LOCAL_CANVASS,
  };
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, each with its
// generic `when`, anchor and form kinds, the sworn application of § 141.031 on the declaration
// step and the campaign treasurer appointment of § 253.031 after it. A district candidate pays no
// fee and gathers no petition under ch. 144, so those steps stay hidden.
type Note = NonNullable<RunPlanTemplateStep['note']>;

/** § 141.031 as Acts 2021, 87th Leg., Ch. 1006 left it: "eff. September 1, 2021". */
const APPLICATION_TEXT_FROM: IsoDate = '2021-09-01';

const APPLICATION_SWORN: Note = {
  quote:
    '(2) be signed and sworn to before a person authorized to administer oaths in this state by the candidate and indicate the date that the candidate swears to the application;',
  sourceUrl: `${CODES}/EL/htm/EL.141.htm`,
  ruleCitation: 'Tex. Elec. Code § 141.031(a)(2)',
};
const FILED_WITH: Note = {
  quote:
    "Except as otherwise provided by law, an application for a place on the ballot must be filed with the secretary of the political subdivision's governing body or, if the governing body has no secretary, with the governing body's presiding officer.",
  sourceUrl: `${CODES}/EL/htm/EL.144.htm`,
  ruleCitation: 'Tex. Elec. Code § 144.004',
};
// Counted from the candidate's first contribution or expenditure, an event the data does not hold:
// no anchor (D-330).
const TREASURER_APPOINTMENT: Note = {
  quote:
    '(a) A candidate may not knowingly accept a campaign contribution or make or authorize a campaign expenditure at a time when a campaign treasurer appointment for the candidate is not in effect.',
  sourceUrl: `${CODES}/EL/htm/EL.253.htm`,
  ruleCitation: 'Tex. Elec. Code § 253.031(a)',
};

type Generic = Omit<RunPlanTemplateStep, 'offsetDays' | 'ruleCitation'>;

const STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: null },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'petition_due',
    formKinds: ['petition'],
    note: null,
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: APPLICATION_SWORN,
  },
  {
    id: 'register_committee',
    when: 'always',
    anchor: null,
    formKinds: ['finance_registration'],
    note: TREASURER_APPOINTMENT,
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: FILED_WITH },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
];

const PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: APPLICATION_TEXT_FROM,
  steps: STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
  })),
  // § 141.031(a)(2) lets any person authorized to administer oaths take the oath, so no notary fee
  // is a cost every filer pays. No statute read requires a paid notice or names a child care use.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** The office types of the fragment's boards. */
const RUN_PLAN_TYPES = ['water-district-board', 'special-district-other'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < APPLICATION_TEXT_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? PLAN : null;
}

export const txSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [TX_DISTRICT_MAY_EVEN, TX_DISTRICT_MAY_ODD, TX_DISTRICT_BOARD_CHOICE],
  trackSets: [],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  // The fragment's offices name the base's `tx_local`; no track set is this part's.
  filingTracks: ({ office }) => {
    throw new RangeError(`tx special districts: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
