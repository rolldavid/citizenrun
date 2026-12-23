// Arizona's municipal family part (D-950, D-951): the even-year consolidated candidate elections of
// cities and towns (A.R.S. 16-204(E), with the 2024 date of Laws 2024, ch. 1, and the July date of
// Laws 2026, ch. 1), the nomination paper and petition of a nonpartisan candidate (16-311(B), (F);
// 16-314(A)), the write-in nomination paper (16-312(B), each version in force for the contest,
// D-330) and the canvass by the governing body (16-642(A)(3)). A city or town that elects at the
// primary by majority (9-821.01(D)) does so by its own ordinance or charter; only a unit whose own
// publication says so takes the majority schedules. A charter city that holds its elections on
// other dates (Phoenix, Tucson) takes the local schedule and no contest (D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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
import { cycleOf, inCycle } from '../../cycles.ts';

const ARS = 'https://www.azleg.gov/ars/';
const LAWS_2019_CH_246 = 'https://www.azleg.gov/legtext/54leg/1R/laws/0246.htm';
const LAWS_2021_CH_318 = 'https://www.azleg.gov/legtext/55leg/1R/laws/0318.htm';
const LAWS_2024_CH_1 = 'https://www.azleg.gov/legtext/56leg/2R/laws/0001.htm';

/** Every even year: the consolidated primary and general (16-204(E)). */
export const AZ_MUNI_EVEN = 'az_muni_even';
/** As AZ_MUNI_EVEN, where the unit's own publication says a primary majority elects (9-821.01(D)). */
export const AZ_MUNI_EVEN_MAJORITY = 'az_muni_even_majority';
/** The even years divisible by four, with a primary majority electing. */
export const AZ_MUNI_PRESIDENTIAL_MAJORITY = 'az_muni_presidential_majority';
/** An office on the consolidated dates whose election years no cited source gives (D-923). */
export const AZ_MUNI_UNANCHORED = 'az_muni_unanchored';
/** A charter city's own election dates, which no section of the code gives: no contest (D-330). */
export const AZ_MUNI_LOCAL = 'az_muni_local';
/** The nomination paper and petition of a nonpartisan city or town candidate, and the write-in paper. */
export const AZ_MUNI_NONPARTISAN = 'az_muni_nonpartisan';
/** A charter city's own filing rules, which no section of the code gives: no track. */
export const AZ_MUNI_CHARTER = 'az_muni_charter';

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

// ---------------------------------------------------------------------------------------------
// Contests.

/** Laws 2019, ch. 246 took effect on the session's general effective date, 27 August 2019. */
export const FROM_2019 = '2019-08-27';
/** Laws 2024, ch. 1, an emergency measure, was approved on 9 February 2024. */
export const FROM_2024 = '2024-02-09';
/** Laws 2026, ch. 1, an emergency measure, was approved on 6 February 2026. */
export const FROM_2026 = '2026-02-06';

export const PRIMARY_AUGUST = cite(
  'A.R.S. § 16-204(E)(1) (Laws 2019, ch. 246)',
  LAWS_2019_CH_246,
  'Beginning in 2020 and later, the election shall be held on the first Tuesday in August.',
  FROM_2019,
  '2026-02-05',
);
export const PRIMARY_2024 = cite(
  'Laws 2024, ch. 1, § 20',
  LAWS_2024_CH_1,
  'Notwithstanding section 16-204, Arizona Revised Statutes, as amended by this act, and any other law, the 2024 primary election shall be held on July 30, 2024.',
  FROM_2024,
  '2024-12-31',
);
export const PRIMARY_JULY = cite(
  'A.R.S. § 16-204(E)(1)',
  `${ARS}16/00204.htm`,
  'Beginning in 2026 and later, the second to last Tuesday in July.',
  FROM_2026,
);
const GENERAL = cite(
  'A.R.S. § 16-204(E)(2)',
  `${ARS}16/00204.htm`,
  'The first Tuesday after the first Monday in November. If the political subdivision holds a general election or a runoff election, the second election held shall be held on this date.',
  FROM_2019,
);

/** The first election year of the 2019 text; earlier years have no version read. */
const FIRST_YEAR = 2020;

function isEvenYear(year: number): boolean {
  return Number.isInteger(year) && year >= FIRST_YEAR && year % 2 === 0;
}

/** The consolidated first election of `year` and the text that dates it. */
export function primaryOf(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  if (year === 2024) {
    return { date: '2024-07-30', citation: PRIMARY_2024 };
  }
  if (year >= 2026) {
    const last = nthWeekdayOfMonth(year, 7, TUESDAY, -1);
    return { date: daysBefore(last, 7), citation: PRIMARY_JULY };
  }
  return { date: nthWeekdayOfMonth(year, 8, TUESDAY, 1), citation: PRIMARY_AUGUST };
}

function evenYearContests(year: number, primaryElects: boolean): readonly ContestOut[] {
  const primary = primaryOf(year);
  return [
    {
      date: primary.date,
      kind: 'primary',
      party: null,
      dateCitation: primary.citation,
      electsOutright: primaryElects,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case AZ_MUNI_EVEN:
      return isEvenYear(year) ? evenYearContests(year, false) : [];
    case AZ_MUNI_EVEN_MAJORITY:
      return isEvenYear(year) ? evenYearContests(year, true) : [];
    case AZ_MUNI_PRESIDENTIAL_MAJORITY:
      return isEvenYear(year) && year % 4 === 0 ? evenYearContests(year, true) : [];
    case AZ_MUNI_UNANCHORED: {
      // Only a derived cycle's even years (D-942); else none (D-923).
      const cycle = cycleOf(office, undefined);
      return cycle !== undefined && isEvenYear(year) && inCycle(cycle, year)
        ? evenYearContests(year, false)
        : [];
    }
    case AZ_MUNI_LOCAL:
      return [];
    default:
      throw new RangeError(`az municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The nomination paper and petition (16-311(B), (F); 16-314(A)), filed for the first election.

const NONPARTISAN_WINDOW = cite(
  'A.R.S. § 16-311(B)',
  `${ARS}16/00311.htm`,
  "Any person desiring to become a candidate at any nonpartisan election and to have the person's name printed on the official ballot shall be at the time of filing a qualified elector of the county, city, town or district and, not less than one hundred twenty nor more than one hundred fifty days before the election, shall sign and cause to be filed a nomination paper",
  FROM_2019,
);
const CITY_CLERK = cite(
  'A.R.S. § 16-311(F)',
  `${ARS}16/00311.htm`,
  'The nomination paper of a candidate for a city or town office shall be filed with the city or town clerk not later than 5:00 p.m. on the last date for filing.',
  FROM_2019,
);
const PETITION = cite(
  'A.R.S. § 16-314(A)',
  `${ARS}16/00314.htm`,
  "Any person desiring to become a candidate at any election and to have the person's name printed on the official ballot shall file, not less than one hundred twenty nor more than one hundred fifty days before the primary election and with the same officer as provided by section 16-311, a nomination petition in addition to the nomination paper required.",
  FROM_2019,
);
const LAST_DAY_HOLIDAY = cite(
  'A.R.S. § 1-303',
  `${ARS}1/00303.htm`,
  'When anything of a secular nature, other than a work of necessity or charity, is provided or agreed to be done upon a day named or within a time named, and the day or the last day thereof falls on a holiday, it may be performed on the next ensuing business day with effect as though performed on the appointed day.',
  FROM_2019,
);

const CLERK = 'the city or town clerk';

const NO_FEE: Citation = {
  citation: 'Ariz. Const. art. VII, § 14',
  sourceUrl: 'https://www.azleg.gov/const/7/14.htm',
  quote:
    'No fee shall ever be required in order to have the name of any candidate placed on the official ballot for any election or primary.',
  validFrom: '1912-02-14',
  validTo: null,
};

function emptyTrack(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The last day moved off a holiday (1-303); the 120th day before a Tuesday is always a Monday. */
function lastDay(unrolled: IsoDate, base: Citation, holidays: StateHolidays): Computed<IsoDate> {
  const moved = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return computed(moved, moved === unrolled ? base : LAST_DAY_HOLIDAY);
}

/**
 * The 150th to the 120th day before the first election. No section moves the first day, which is
 * always a Saturday; the clerks' calendars disagree on whether filing opens then or on the Monday.
 */
function nominationTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const closesOn = lastDay(daysBefore(contest.date, 120), NONPARTISAN_WINDOW, holidays);
  return {
    ...emptyTrack('nonpartisan', closesOn),
    opensOn: computed(daysBefore(contest.date, 150), NONPARTISAN_WINDOW),
    closesTime: computed('17:00', CITY_CLERK),
    petitionDue: computed(closesOn.value, PETITION),
    // Signature count is a share of qualified signers in the municipality; not modeled.
    signatures: null,
    whereToFile: computed(CLERK, CITY_CLERK),
  };
}

// ---------------------------------------------------------------------------------------------
// The write-in nomination paper (16-312(B)), chosen by the contest's date.

/** The 2021 session's general effective date. */
const WRITE_IN_40_FROM = '2021-09-29';
/** Laws 2025, ch. 18 took effect on the 2025 session's general effective date. */
export const WRITE_IN_60_FROM = '2025-09-26';

const WRITE_IN_40 = cite(
  'A.R.S. § 16-312(B) (Laws 2021, ch. 318)',
  LAWS_2021_CH_318,
  'A write-in candidate shall file the nomination paper not later than 5:00 p.m. on the fortieth day before the election, except that:',
  WRITE_IN_40_FROM,
  '2025-09-25',
);
export const WRITE_IN_60 = cite(
  'A.R.S. § 16-312(B)',
  `${ARS}16/00312.htm`,
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election and not later than 5:00 p.m. on the sixtieth day before the election, except that:',
  WRITE_IN_60_FROM,
);

type WriteInRule = { readonly citation: Citation; readonly days: number; readonly opens: boolean };

const WRITE_IN_VERSIONS: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: WRITE_IN_40_FROM,
    validTo: '2025-09-25',
    rule: { citation: WRITE_IN_40, days: 40, opens: false },
  },
  {
    validFrom: WRITE_IN_60_FROM,
    validTo: null,
    rule: { citation: WRITE_IN_60, days: 60, opens: true },
  },
];

/** The write-in paper of a contest, or none before the first version read. */
function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut | null {
  if (contest.date < WRITE_IN_40_FROM) {
    return null;
  }
  const { citation, days, opens } = selectVersion(WRITE_IN_VERSIONS, contest.date);
  const closesOn = lastDay(daysBefore(contest.date, days), citation, holidays);
  return {
    ...emptyTrack('write_in', closesOn),
    opensOn: opens ? computed(daysBefore(contest.date, 150), citation) : null,
    closesTime: computed('17:00', citation),
    signatures: computed({ kind: 'none' }, citation),
    whereToFile: computed(CLERK, CITY_CLERK),
  };
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  if (office.trackSet === AZ_MUNI_CHARTER) {
    return [];
  }
  if (office.trackSet !== AZ_MUNI_NONPARTISAN) {
    throw new RangeError(`az municipal: unknown track set ${office.trackSet}`);
  }
  const writeIn = (): TrackOut[] => {
    const track = writeInTrack(contest, holidays);
    return track === null ? [] : [track];
  };
  switch (contest.kind) {
    case 'primary':
      return [nominationTrack(contest, holidays), ...writeIn()];
    case 'general':
      return writeIn();
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the governing body canvasses not more than twenty days after the election.

const CANVASS = cite(
  'A.R.S. § 16-642(A)(3)',
  `${ARS}16/00642.htm`,
  'The governing body of a city, town or special district shall meet and canvass the election not less than six days and not more than twenty days following the election.',
  FROM_2024,
);

function certificationDate(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): Computed<IsoDate> | null {
  const { office, contest } = input;
  if (office.schedule === AZ_MUNI_LOCAL || contest.date < CANVASS.validFrom) {
    return null;
  }
  switch (contest.kind) {
    case 'primary':
    case 'general':
      return computed(addDays(contest.date, 20), CANVASS);
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps; the paper is filed with the clerk.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  note: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'AZ',
  validFrom: FROM_2019,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], {
      quote: CITY_CLERK.quote,
      sourceUrl: CITY_CLERK.sourceUrl,
      ruleCitation: CITY_CLERK.citation,
    }),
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
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || track !== 'nonpartisan') {
    return null;
  }
  return on < RUN_PLAN.validFrom ? null : RUN_PLAN;
}

/** Arizona's municipal family: the even-year consolidated elections and their nomination papers. */
export const azMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [
    AZ_MUNI_EVEN,
    AZ_MUNI_EVEN_MAJORITY,
    AZ_MUNI_PRESIDENTIAL_MAJORITY,
    AZ_MUNI_UNANCHORED,
    AZ_MUNI_LOCAL,
  ],
  trackSets: [AZ_MUNI_NONPARTISAN, AZ_MUNI_CHARTER],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
