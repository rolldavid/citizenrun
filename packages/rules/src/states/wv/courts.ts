// West Virginia's courts (D-950, D-951): the justices of the Supreme Court of Appeals, the judges of
// the Intermediate Court of Appeals, the circuit judges, the family court judges and the magistrates
// are elected on a nonpartisan ballot by division at an election held on the day of the primary
// election (W. Va. Code §§ 3-5-6a to 3-5-6e), which decides the office (P5 item 14: one `general`
// contest on that day). A circuit judge's division in which no candidate has more than 30 percent of
// the votes goes to a runoff at the November general election, from 2024 (§ 3-1-17(d)). Every
// candidate files a certificate of announcement from the second Monday to the last Saturday in
// January (§ 3-5-7) with a fee of one percent of the office's salary (§ 3-5-8); a write-in candidate
// files a write-in certificate by the 49th day before the election (§ 3-6-4a). No judge stands in a
// retention election.
import {
  MONDAY,
  SATURDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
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
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** The justices of the Supreme Court of Appeals: 2016, 2020 and 2024 and every twelfth year after each (§ 3-1-16(b)). */
export const WV_COURT_SUPREME = 'wv_court_supreme';
/** The judges of the Intermediate Court of Appeals: 2024, 2026 and 2028 and every tenth year after each (§ 3-1-16(c)). */
export const WV_COURT_APPEALS = 'wv_court_appeals';
/** The circuit judges: 2016 and every eighth year, with a runoff from 2024 (§ 3-1-17(a), (d)). */
export const WV_COURT_CIRCUIT = 'wv_court_circuit';
/** The family court judges: 2024 and every eighth year (§ 51-2A-3(b)). */
export const WV_COURT_FAMILY = 'wv_court_family';
/** The magistrates: 2016 and every fourth year (§ 3-1-17(a)). */
export const WV_COURT_MAGISTRATE = 'wv_court_magistrate';
/** The certificate of announcement and the write-in certificate of every judicial candidate. */
export const WV_COURT_NONPARTISAN = 'wv_court_nonpartisan';
/**
 * A municipal judge a charter makes elective (§ 8-10-2(a)), on the municipality's own election day:
 * set by its agreement with the county commission or its charter (§ 8-5-5), never computed, so no
 * contest (D-330).
 */
export const WV_COURT_MUNICIPAL_LOCAL = 'wv_court_municipal_local';
/** The municipal judge's filing under the municipality's own rules: no track without a contest. */
export const WV_COURT_MUNICIPAL_LOCAL_FILING = 'wv_court_municipal_local_filing';

const SCHEDULES: readonly string[] = [
  WV_COURT_SUPREME,
  WV_COURT_APPEALS,
  WV_COURT_CIRCUIT,
  WV_COURT_FAMILY,
  WV_COURT_MAGISTRATE,
  WV_COURT_MUNICIPAL_LOCAL,
];

/** The office types this part answers the run plan of. */
export const WV_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/** The first nonpartisan judicial election (§§ 3-1-16(b), 3-1-17(a)). */
export const FIRST_JUDICIAL_YEAR = 2016;
const LAST_SERVED_YEAR = 2100;
/**
 * The earliest filing text the part cites: the Secretary of State's 2020 calendar states the same
 * certificate rules as the 2024 calendar, which the part cites for contests before 2025.
 */
export const FIRST_FILING_DATE: IsoDate = '2020-01-01';
/** The 2024 Regular Session's amendments to § 3-5-7 took effect on 1 January 2025 (§ 3-5-7(j)). */
const CURRENT_TEXT_FROM: IsoDate = '2025-01-01';
const LAST_TEXT_2024: IsoDate = '2024-12-31';
/** The circuit judges' runoff applies from the judicial election of 2024 (§ 3-1-17(d)). */
export const FIRST_RUNOFF_YEAR = 2024;

const CODE = 'https://code.wvlegislature.gov/';
/** The Secretary of State's 2024 elections calendar, as published at its own address. */
const CALENDAR_2024 =
  'https://sos.wv.gov/elections/Documents/West%20Virginia%20Election%20Calendar.pdf';
const GUIDE_2026 = 'https://sos.wv.gov/media/468/download?inline=';
const WRITE_IN_NO_FEE: Citation = {
  citation: 'W. Va. Code § 3-6-4a',
  sourceUrl: GUIDE_2026,
  quote: 'Write-in candidates are not required to pay a filing fee or collect signatures.',
  validFrom: FIRST_FILING_DATE,
  validTo: null,
};

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_FILING_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// --- the election ---

const SUPREME_YEARS = cite(
  'W. Va. Code § 3-1-16(b)',
  `${CODE}3-1-16/`,
  'At the time of the primary election to be held in the year 2016, and every twelfth year thereafter, there shall be elected one justice of the Supreme Court of Appeals, and at the time of the primary election to be held in 2020, and every 12th year thereafter, two justices of the Supreme Court of Appeals and at the time of the primary election to be held in 2024, and every twelfth year thereafter, two justices of the Supreme Court of Appeals.',
  '2016-01-01',
);
const APPEALS_YEARS = cite(
  'W. Va. Code § 3-1-16(c)',
  `${CODE}3-1-16/`,
  'At the time of the primary election to be held in the year 2024, and every tenth year thereafter, there shall be elected one judge to a seat of the Intermediate Court of Appeals; at the time of the primary election to be held in 2026, and every 10th year thereafter, one judge to a seat of the Intermediate Court of Appeals; and at the time of the primary election to be held in 2028, and every 10th year thereafter, one judge to a seat of the Intermediate Court of Appeals.',
  '2024-01-01',
);
const CIRCUIT_YEARS = cite(
  'W. Va. Code § 3-1-17(a)',
  `${CODE}3-1-17/`,
  'There shall be elected, at the time of the primary election to be held in 2016, and every eighth year thereafter, one judge of the circuit court of every judicial circuit entitled to one judge, and one judge for each numbered division of the judicial circuit in those judicial circuits entitled to two or more circuit judges;',
  '2016-01-01',
);
const CIRCUIT_RUNOFF = cite(
  'W. Va. Code § 3-1-17(d)',
  `${CODE}3-1-17/`,
  'Beginning with the judicial election in 2024, and in every judicial election thereafter, if no candidate in a division for judge of a circuit court receives more than 30 percent of the votes cast in the election, there shall be a runoff election at the subsequent general election between the two candidates who received the highest and next-highest number of votes cast in that division.',
  '2024-01-01',
);
const FAMILY_YEARS = cite(
  'W. Va. Code § 51-2A-3(c)',
  `${CODE}51-2A-3/`,
  'Family court judges taking office January 1, 2025, shall be elected at the regularly scheduled election(s) occurring in the year 2024, and shall serve for a term of eight years.',
  '2024-01-01',
);
const MAGISTRATE_YEARS = cite(
  'W. Va. Code § 3-1-17(a)',
  `${CODE}3-1-17/`,
  'and at the time of the primary election to be held in 2016, and in every fourth year thereafter, the number of magistrates prescribed by law for the county.',
  '2016-01-01',
);
const CHARLESTON_MUNICIPAL_JUDGE_YEARS = cite(
  'W. Va. Code § 3-1-31(a); Charleston City Charter § 35',
  `${CODE}3-1-31/`,
  'General elections shall be held in the several election precincts of the state on the Tuesday next after the first Monday in November of each even year.',
  '2018-01-01',
);

// --- the certificate of announcement ---

type Certificate = {
  readonly window: Citation;
  readonly hourSos: Citation;
  readonly hourCounty: Citation;
  readonly withdrawal: Citation;
  readonly whereSos: Citation;
  readonly whereCounty: Citation;
};

const CERTIFICATE: readonly Versioned<Certificate>[] = [
  {
    validFrom: FIRST_FILING_DATE,
    validTo: LAST_TEXT_2024,
    rule: {
      window: cite(
        'W. Va. Code § 3-5-7, as the Secretary of State’s 2024 elections calendar states it',
        CALENDAR_2024,
        'Not earlier than second Monday in January and not later than last Saturday in January preceding primary election, candidates for nomination or election in the Primary Election file certificates of announcement of candidacy and filing fee with:',
        FIRST_FILING_DATE,
        LAST_TEXT_2024,
      ),
      hourSos: cite(
        'W. Va. Code § 3-5-7, as the Secretary of State’s 2024 elections calendar states it',
        CALENDAR_2024,
        'Secretary of State: 9:00 a.m. until 11:59 p.m.',
        FIRST_FILING_DATE,
        LAST_TEXT_2024,
      ),
      hourCounty: cite(
        'W. Va. Code § 3-5-7, as the Secretary of State’s 2024 elections calendar states it',
        CALENDAR_2024,
        'Certificate of announcement received in filing office or, if mailed postmarked, before midnight.',
        FIRST_FILING_DATE,
        LAST_TEXT_2024,
      ),
      withdrawal: cite(
        'W. Va. Code § 3-5-11, as the Secretary of State’s 2024 elections calendar states it',
        CALENDAR_2024,
        'this statement must be received not later than the third Tuesday following the candidate filing deadline.',
        FIRST_FILING_DATE,
        LAST_TEXT_2024,
      ),
      whereSos: cite(
        'W. Va. Code § 3-5-7, as the Secretary of State\u2019s 2024 elections calendar states it',
        CALENDAR_2024,
        'The Secretary of State for statewide races, offices to be filled by voters of more than one county, and judicial offices, excluding magistrate;',
        FIRST_FILING_DATE,
        LAST_TEXT_2024,
      ),
      whereCounty: cite(
        'W. Va. Code § 3-5-7, as the Secretary of State\u2019s 2024 elections calendar states it',
        CALENDAR_2024,
        'The County Clerk if office is to be filled by voters of a single county, including magistrate; or',
        FIRST_FILING_DATE,
        LAST_TEXT_2024,
      ),
    },
  },
  {
    validFrom: CURRENT_TEXT_FROM,
    validTo: null,
    rule: {
      window: cite(
        'W. Va. Code § 3-5-7(c)',
        `${CODE}3-5-7/`,
        'The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January before the primary election day and not later than the last Saturday in January before the primary election day and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
        CURRENT_TEXT_FROM,
      ),
      hourSos: cite(
        'W. Va. Code § 3-5-7(c)',
        `${CODE}3-5-7/`,
        'Provided, That on the final day of a political filing period, the office of the Secretary of State shall be open from 9:00 a.m. until 11:59 p.m.',
        CURRENT_TEXT_FROM,
      ),
      hourCounty: cite(
        'W. Va. Code § 3-5-7(c)',
        `${CODE}3-5-7/`,
        'must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
        CURRENT_TEXT_FROM,
      ),
      withdrawal: cite(
        'W. Va. Code § 3-5-11(b)(1)',
        `${CODE}3-5-11/`,
        'For primary or special primary elections or nonpartisan elections held in conjunction with a primary election: The notarized statement of withdrawal must be received by the same officer with whom the certificate of announcement was filed by the close of business of that officer not later than the third Tuesday following the close of the candidate filing period.',
        CURRENT_TEXT_FROM,
      ),
      whereSos: cite(
        'W. Va. Code § 3-5-7(b)(1)',
        `${CODE}3-5-7/`,
        'Candidates for the House of Delegates, the State Senate, circuit judge, family court judge, and any other office or political position to be filled by the voters of more than one county shall file a certificate of announcement with the Secretary of State.',
        CURRENT_TEXT_FROM,
      ),
      whereCounty: cite(
        'W. Va. Code § 3-5-7(b)(2)',
        `${CODE}3-5-7/`,
        'Candidates for an office or political position to be filled by the voters of a single county or a subdivision of a county, except for candidates for the House of Delegates, State Senate, circuit judge or family court judge, shall file a certificate of announcement with the clerk the county commission.',
        CURRENT_TEXT_FROM,
      ),
    },
  },
];
const FEE_STATE = cite(
  'W. Va. Code § 3-5-8(a)(1)',
  `${CODE}3-5-8/`,
  'for Governor and for all other state elective offices shall pay a fee equivalent to one percent of the annual salary of the office for which the candidate announces:',
);
const FEE_CIRCUIT_FAMILY = cite(
  'W. Va. Code § 3-5-8(a)(2)',
  `${CODE}3-5-8/`,
  'A candidate for the office of judge of a circuit court and judge of a family court shall pay a fee equivalent to one percent of the total annual salary of the office for which the candidate announces;',
);
const FEE_MAGISTRATE = cite(
  'W. Va. Code § 3-5-8(a)(4)',
  `${CODE}3-5-8/`,
  'A candidate for sheriff, prosecuting attorney, circuit clerk, county clerk, assessor, member of the county commission and magistrate shall pay a fee equivalent to one percent of the annual salary, excluding any additional compensation or commission of the office for which the candidate announces.',
);
const DAY_MOVES = cite(
  'W. Va. Code § 2-2-2(a), as the Secretary of State’s 2026 elections calendar quotes it',
  'https://sos.wv.gov/media/467/download?inline=',
  'if that day or the last day falls on a Saturday, Sunday, legal holiday . . . the next day that is not a Saturday, Sunday, legal holiday . . . shall be deemed to be the one intended . . . .',
);

// --- the write-in certificate ---

const WRITE_IN = cite(
  'W. Va. Code § 3-6-4a(c)(1)',
  `${CODE}3-6-4a/`,
  'Except as provided in subdivision (2) of this subsection, the certificate of announcement for any office shall be received no later than the close of business on the forty-ninth day before the election at which the office is to be filled;',
);
const WRITE_IN_WHERE = cite(
  'W. Va. Code § 3-6-4a(b)',
  `${CODE}3-6-4a/`,
  'The certificate of announcement shall be filed with the filing officer for the political division of the office as prescribed in section seven, article five of this chapter.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The primary election day: the second Tuesday in May of an even year (§ 3-5-1). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 2);
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_JUDICIAL_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`WV courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (!SCHEDULES.includes(office.schedule)) {
    throw new RangeError(`WV courts: unknown schedule ${office.schedule}`);
  }
}

function since(year: number, first: number, every: number): boolean {
  return year >= first && (year - first) % every === 0;
}

/** The years and the citation of each schedule's elections, or null when the year elects no one. */
function electionCitation(schedule: string, year: number): Citation | null {
  switch (schedule) {
    case WV_COURT_SUPREME:
      return [2016, 2020, 2024].some((first) => since(year, first, 12)) ? SUPREME_YEARS : null;
    case WV_COURT_APPEALS:
      return [2024, 2026, 2028].some((first) => since(year, first, 10)) ? APPEALS_YEARS : null;
    case WV_COURT_CIRCUIT:
      return since(year, 2016, 8) ? CIRCUIT_YEARS : null;
    case WV_COURT_FAMILY:
      // § 51-2A-3(b): the judges "shall be elected at the regularly scheduled election(s) to be
      // held in the year 2024, and every eighth year thereafter".
      return since(year, 2024, 8) ? FAMILY_YEARS : null;
    case WV_COURT_MAGISTRATE:
      return since(year, 2016, 4) ? MAGISTRATE_YEARS : null;
    case WV_COURT_MUNICIPAL_LOCAL:
      return null;
    default:
      throw new RangeError(`WV courts: unknown schedule ${schedule}`);
  }
}

/** The judicial election on the primary day, which elects; a circuit judge's runoff in November. */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (
    office.schedule === WV_COURT_MUNICIPAL_LOCAL &&
    office.templateKey === 'charleston-municipal-judge'
  ) {
    if (!since(year, 2018, 4)) {
      return [];
    }
    return [
      {
        date: novemberElectionDay(year),
        kind: 'general',
        party: null,
        dateCitation: CHARLESTON_MUNICIPAL_JUDGE_YEARS,
        electsOutright: false,
      },
    ];
  }
  const citation = electionCitation(office.schedule, year);
  if (citation === null) {
    return [];
  }
  const out: ContestOut[] = [
    {
      date: primaryDay(year),
      kind: 'general',
      party: null,
      dateCitation: citation,
      electsOutright: false,
    },
  ];
  if (office.schedule === WV_COURT_CIRCUIT && year >= FIRST_RUNOFF_YEAR) {
    out.push({
      date: novemberElectionDay(year),
      kind: 'general_runoff',
      party: null,
      dateCitation: CIRCUIT_RUNOFF,
      electsOutright: false,
    });
  }
  return out;
}

function track(
  kind: TrackKind,
  fields: Partial<Omit<TrackOut, 'track' | 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>> &
    Pick<TrackOut, 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
    ...fields,
  };
}

/** A day the code fixes, moved off a Saturday, Sunday or legal holiday (§ 2-2-2(a)). */
function dayOrNext(
  unrolled: IsoDate,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const value = roll(unrolled, 'next_business_day', calendarOf(yearOf(unrolled), holidays));
  return computed(value, value === unrolled ? citation : DAY_MOVES);
}

/**
 * The state's holiday calendar of `year`; a year the calendar does not serve (a RangeError) lists
 * no holiday, so only a Saturday or a Sunday moves a day of that year.
 */
function calendarOf(year: number, holidays: StateHolidays): HolidayCalendar {
  try {
    return holidays(year);
  } catch (error) {
    if (error instanceof RangeError) {
      return { state: 'WV', year, holidays: [] };
    }
    throw error;
  }
}

function isMagistrate(office: OfficeRef): boolean {
  return office.schedule === WV_COURT_MAGISTRATE;
}

function feeCitation(office: OfficeRef): Citation {
  if (isMagistrate(office)) {
    return FEE_MAGISTRATE;
  }
  return office.schedule === WV_COURT_CIRCUIT || office.schedule === WV_COURT_FAMILY
    ? FEE_CIRCUIT_FAMILY
    : FEE_STATE;
}

function whereToFile(office: OfficeRef, rule: Certificate): Computed<string> {
  return isMagistrate(office)
    ? computed('the clerk of the county commission', rule.whereCounty)
    : computed('the Secretary of State', rule.whereSos);
}

/**
 * The certificate of announcement: from the second Monday to the last Saturday in January of the
 * election year, before midnight; the last Saturday is a filing day the code keeps the filing
 * offices open on, so it does not move.
 */
function certificate(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const rule = selectVersion(CERTIFICATE, election);
  const year = yearOf(election);
  const closes = nthWeekdayOfMonth(year, 1, SATURDAY, -1);
  const thirdTuesday = addDays(firstWeekdayAfter(closes, TUESDAY), 14);
  return track('nonpartisan', {
    opensOn: computed(nthWeekdayOfMonth(year, 1, MONDAY, 2), rule.window),
    closesOn: computed(closes, rule.window),
    closesTime: computed('23:59', isMagistrate(office) ? rule.hourCounty : rule.hourSos),
    fee: computed({ kind: 'percent_of_annual_pay', percent: 1 }, feeCitation(office)),
    signatures: computed<SignatureRule>({ kind: 'none' }, rule.window),
    whereToFile: whereToFile(office, rule),
    withdrawalDeadline: dayOrNext(thirdTuesday, rule.withdrawal, holidays),
  });
}

/** The write-in certificate: by the close of business on the 49th day before the election. */
function writeIn(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  return track('write_in', {
    closesOn: dayOrNext(daysBefore(election, 49), WRITE_IN, holidays),
    fee: computed<FeeRule>({ kind: 'none' }, WRITE_IN_NO_FEE),
    signatures: computed<SignatureRule>({ kind: 'none' }, WRITE_IN_NO_FEE),
    whereToFile: computed(
      whereToFile(office, selectVersion(CERTIFICATE, election)).value,
      WRITE_IN_WHERE,
    ),
  });
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === WV_COURT_MUNICIPAL_LOCAL_FILING) {
    return [];
  }
  if (office.trackSet !== WV_COURT_NONPARTISAN) {
    throw new RangeError(`WV courts: unknown track set ${office.trackSet}`);
  }
  // The runoff and any special contest take no new filing; nothing before the earliest text read.
  if (contest.kind !== 'general' || contest.date < FIRST_FILING_DATE) {
    return [];
  }
  return [certificate(office, contest.date, holidays), writeIn(office, contest.date, holidays)];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The generic steps in the generic order (03b section 4.14), with the code's words where needed. */
function template(validFrom: IsoDate, declarationNote: Note, fileNote: Note): RunPlanTemplate {
  return {
    state: 'WV',
    validFrom,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declarationNote),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', [], fileNote),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!WV_COURT_OFFICE_TYPES.includes(officeTypeId) || on < FIRST_FILING_DATE) {
    return null;
  }
  if (kind === 'nonpartisan') {
    const version = CERTIFICATE.find(
      (v) => v.validFrom <= on && (v.validTo === null || on <= v.validTo),
    );
    return version === undefined
      ? null
      : template(version.validFrom, note(version.rule.window), note(version.rule.whereSos));
  }
  if (kind === 'write_in') {
    return template(FIRST_FILING_DATE, note(WRITE_IN), note(WRITE_IN_WHERE));
  }
  return null;
}

export const wvCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: SCHEDULES,
  trackSets: [WV_COURT_NONPARTISAN, WV_COURT_MUNICIPAL_LOCAL_FILING],
  runPlanOfficeTypes: WV_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The board of canvassers begins on the fifth day after the election and certifies when its
  // canvass ends (§ 3-6-9); no section read gives a day by which the result is certified (D-322).
  certificationDate: ({ office }) => {
    assertSchedule(office);
    return null;
  },
  runPlan,
};
