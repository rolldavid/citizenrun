// Mississippi's courts (D-950, D-951): the nonpartisan elections of the Supreme Court, the Court of
// Appeals, the circuit and chancery courts, the county courts and the justice courts. Every judge
// files a statement of intent and pays the assessment by 5:00 p.m. on February 1 of the election
// year, moved to the next business day when February 1 is a Saturday, Sunday or legal holiday, and
// not before January 1 (Miss. Code Ann. § 23-15-977). The judges stand at the November general
// election with no party, and a second election follows when no candidate has a majority
// (§ 23-15-981).
import { addDays, isBusinessDay, novemberElectionDay, roll, selectVersion } from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  ContestOut,
  ContestRef,
  Computed,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** Every even year: the Supreme Court and the Court of Appeals (§§ 23-15-991, 9-4-5). */
export const MS_COURT_APPELLATE = 'ms_court_appellate';
/** 1986 and every fourth year: the circuit and chancery courts (§ 23-15-1015). */
export const MS_COURT_TRIAL = 'ms_court_trial';
/** 2023 and every fourth year, nonpartisan from 2027: the justice courts (§§ 23-15-193, 9-11-2). */
export const MS_COURT_JUSTICE = 'ms_court_justice';
/** The judicial candidate's statement of intent (§ 23-15-977). */
export const MS_COURT_NONPARTISAN = 'ms_court_nonpartisan';

const BILLS = 'https://billstatus.ls.state.ms.us/documents';
const HB1048_2021 = `${BILLS}/2021/html/HB/1000-1099/HB1048SG.htm`;
const HB1035_2024 = `${BILLS}/2024/html/HB/1000-1099/HB1035SG.htm`;
const SB2144_2024 = `${BILLS}/2024/html/SB/2100-2199/SB2144SG.htm`;
const HB1_2026 = `${BILLS}/2026/html/HB/0001-0099/HB0001SG.htm`;
const SB2138_2026 = `${BILLS}/2026/html/SB/2100-2199/SB2138IN.htm`;
const HB1549_2024 = `${BILLS}/2024/html/HB/1500-1599/HB1549IN.htm`;
const HB1262_2024 = `${BILLS}/2024/html/HB/1200-1299/HB1262IN.htm`;
const HB1435_2024 = `${BILLS}/2024/html/HB/1400-1499/HB1435IN.htm`;

/**
 * The first contest date the part serves: § 23-15-977 as 2021 Laws, H.B. 1048 left it, in force from
 * 1 July 2021, is the earliest text of the qualifying rule that was read.
 */
export const FIRST_SERVED_DATE: IsoDate = '2021-07-01';
/** The justice court judges' first nonpartisan general election (2024 Laws, H.B. 1035; § 23-15-193). */
export const FIRST_JUSTICE_YEAR = 2027;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

// --- § 23-15-977, as each act left it ---

type QualifyingText = {
  readonly deadline: Citation;
  readonly roll: Citation;
  readonly opens: Citation;
  readonly feeAppellate: Citation;
  readonly feeCircuit: Citation;
  readonly feeCounty: Citation;
  readonly feeJustice: Citation | null;
  readonly stateBoard: Citation;
  readonly circuitClerk: Citation;
};

const S977 = 'Miss. Code Ann. § 23-15-977';
const DEADLINE =
  'February 1 of the year in which the general election for the judicial office is held';
const ROLL =
  'candidates shall file their intent to be a candidate and pay the proper assessment by 5:00 p.m. on the business day immediately following the Saturday, Sunday or legal holiday.';
const OPENS =
  'Candidates for judicial office may not file their intent to be a candidate and pay the proper assessment before January 1 of the year in which the election for the judicial office is held.';
const FEE_APPELLATE = 'and Court of Appeals judge, the sum of Two Hundred Dollars ($200.00).';
const FEE_CIRCUIT = 'circuit judge and chancellor, the sum of One Hundred Dollars ($100.00).';
const STATE_BOARD =
  'pay the proper assessment made pursuant to subsection (1) of this section to, the State Board of Election Commissioners.';
const CIRCUIT_CLERK = 'the circuit clerk of the proper county.';

function qualifyingText(
  url: string,
  validFrom: IsoDate,
  validTo: IsoDate | null,
  feeCounty: string,
  feeJustice: string | null,
): QualifyingText {
  const at = (subsection: string, quote: string) =>
    cite(`${S977}${subsection}`, url, quote, validFrom, validTo);
  return {
    deadline: at('(1)', DEADLINE),
    roll: at('(1)', ROLL),
    opens: at('(1)', OPENS),
    feeAppellate: at('(1)(a)', FEE_APPELLATE),
    feeCircuit: at('(1)(b)', FEE_CIRCUIT),
    feeCounty: at('(1)(c)', feeCounty),
    feeJustice: feeJustice === null ? null : at('(1)(d)', feeJustice),
    stateBoard: at('(2)', STATE_BOARD),
    circuitClerk: at('(3)', CIRCUIT_CLERK),
  };
}

const QUALIFYING: readonly Versioned<QualifyingText>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: '2024-06-30',
    rule: qualifyingText(
      HB1048_2021,
      FIRST_SERVED_DATE,
      '2024-06-30',
      'county judge and family court judge, the sum of Fifteen Dollars ($15.00).',
      null,
    ),
  },
  {
    validFrom: '2024-07-01',
    validTo: '2026-03-16',
    rule: qualifyingText(
      HB1035_2024,
      '2024-07-01',
      '2026-03-16',
      '(c) Candidates for county judge and family court judge, the sum of * * * One Hundred Dollars ($100.00).',
      'justice court judge, the sum of One Hundred Dollars ($100.00).',
    ),
  },
  {
    validFrom: '2026-03-17',
    validTo: null,
    rule: qualifyingText(
      HB1_2026,
      '2026-03-17',
      null,
      'county judge and family court judge, the sum of One Hundred Dollars ($100.00).',
      'justice court judge, the sum of One Hundred Dollars ($100.00).',
    ),
  },
];

// --- the election dates ---

const APPELLATE_DATE = cite(
  'Miss. Code Ann. § 23-15-991',
  SB2138_2026,
  'Concurrently with the regular election for representatives in Congress, held next preceding the expiration of the term of an incumbent, and likewise each eighth year thereafter, an election shall be held in the Supreme Court district from which such incumbent was elected',
  FIRST_SERVED_DATE,
);
const APPEALS_DATE = cite(
  'Miss. Code Ann. § 9-4-5(2)(c)',
  HB1262_2024,
  'In the year prior to the expiration of the term of an incumbent, and likewise each eighth year thereafter, an election shall be held in the manner provided in this section in the district from which the incumbent Court of Appeals judge was elected',
  FIRST_SERVED_DATE,
);

/**
 * The years in which each Court of Appeals district elects one of its two positions: the year before
 * the term § 9-4-5(2)(a) names for the position ends, and each eighth year after (§ 9-4-5(2)(c)).
 */
const APPEALS_FIRST_YEARS: Readonly<Record<string, readonly [number, number]>> = {
  'court-of-appeals-judge-district-1': [1998, 2002],
  'court-of-appeals-judge-district-2': [2002, 2000],
  'court-of-appeals-judge-district-3': [2000, 1998],
  'court-of-appeals-judge-district-4': [1998, 2002],
  'court-of-appeals-judge-district-5': [2002, 2000],
};

/** Whether the office's Court of Appeals district elects a position in `year`; null for another office. */
function appealsElects(templateKey: string, year: number): boolean | null {
  const firsts = APPEALS_FIRST_YEARS[templateKey];
  return firsts === undefined ? null : firsts.some((first) => (year - first) % 8 === 0);
}
const TRIAL_DATE = cite(
  'Miss. Code Ann. § 23-15-1015',
  HB1549_2024,
  'On Tuesday after the first Monday in November 1986, and every four (4) years thereafter and concurrently with the election for representatives in Congress, there shall be held an election in every county for judges of the several circuit and chancery court districts.',
  FIRST_SERVED_DATE,
);
const COUNTY_COURT_DATE = cite(
  'Miss. Code Ann. § 9-9-5(1)',
  HB1435_2024,
  'The county judge shall be elected by the qualified electors of his county at the time and in the manner as circuit judges are elected and he shall hold office for the same term.',
  FIRST_SERVED_DATE,
);
const JUSTICE_DATE = cite(
  'Miss. Code Ann. § 23-15-193(1)',
  HB1035_2024,
  'At the election in 2023, and every four (4) years thereafter, there shall be elected a Governor,',
  '2024-07-01',
);
const JUSTICE_RUNOFF = cite(
  'Miss. Code Ann. § 23-15-193(3)',
  HB1035_2024,
  'The provisions of Section 23-15-981 shall control the run-off elections of justice court judges.',
  '2024-07-01',
);

/** § 23-15-981: the second election three weeks after the general, four weeks from 2025. */
const RUNOFF: readonly Versioned<{ readonly days: number; readonly citation: Citation }>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: '2024-12-31',
    rule: {
      days: 21,
      citation: cite(
        'Miss. Code Ann. § 23-15-981',
        HB1035_2024,
        'shall be placed on the ballot for a second election to be held three (3) weeks later in accordance with appropriate procedures followed in other elections involving runoff candidates.',
        FIRST_SERVED_DATE,
        '2024-12-31',
      ),
    },
  },
  {
    validFrom: '2025-01-01',
    validTo: null,
    rule: {
      days: 28,
      citation: cite(
        'Miss. Code Ann. § 23-15-981',
        SB2144_2024,
        'four (4) weeks later in accordance with appropriate procedures followed in other elections involving runoff candidates.',
        '2025-01-01',
      ),
    },
  },
];

function generalAndRunoff(date: IsoDate, dateCitation: Citation): readonly ContestOut[] {
  const runoff = selectVersion(RUNOFF, date);
  return [
    { date, kind: 'general', party: null, dateCitation, electsOutright: false },
    {
      date: addDays(date, runoff.days),
      kind: 'general_runoff',
      party: null,
      dateCitation: runoff.citation,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const date = novemberElectionDay(year);
  if (date < FIRST_SERVED_DATE) {
    return [];
  }
  switch (office.schedule) {
    case MS_COURT_APPELLATE: {
      if (year % 2 !== 0) {
        return [];
      }
      const appeals = appealsElects(office.templateKey, year);
      if (appeals === null) {
        return generalAndRunoff(date, APPELLATE_DATE);
      }
      return appeals ? generalAndRunoff(date, APPEALS_DATE) : [];
    }
    case MS_COURT_TRIAL:
      if ((year - 1986) % 4 !== 0) {
        return [];
      }
      // A county judge is elected at the time circuit judges are (§ 9-9-5).
      return generalAndRunoff(
        date,
        office.jurisdictionKind === 'county' ? COUNTY_COURT_DATE : TRIAL_DATE,
      );
    case MS_COURT_JUSTICE: {
      if (year < FIRST_JUSTICE_YEAR || (year - 2023) % 4 !== 0) {
        return [];
      }
      const [general, runoff] = generalAndRunoff(date, JUSTICE_DATE);
      return general === undefined || runoff === undefined
        ? []
        : [general, { ...runoff, dateCitation: JUSTICE_RUNOFF }];
    }
    default:
      throw new RangeError(`MS courts: unknown schedule ${office.schedule}`);
  }
}

// --- the statement of intent ---

const FIVE_PM = '17:00';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The state's calendars of the year before, the year and the year after, as one calendar. */
function calendarAround(year: number, holidays: StateHolidays): HolidayCalendar {
  const first = holidays(year);
  return {
    state: first.state,
    year,
    holidays: [year - 1, year, year + 1].flatMap((y) => {
      try {
        return holidays(y).holidays;
      } catch (error) {
        if (error instanceof RangeError) {
          return []; // a year the state's calendar does not serve lists no holiday
        }
        throw error;
      }
    }),
  };
}

type Filer = 'appellate' | 'circuit' | 'county' | 'justice';

/** Which paragraph of § 23-15-977 the office's candidates pay under, and where they file. */
function filerOf(office: OfficeRef): Filer {
  if (office.officeTypeId === 'state-appellate-judge') {
    return 'appellate';
  }
  if (office.officeTypeId === 'justice-of-the-peace') {
    return 'justice';
  }
  if (office.officeTypeId === 'trial-judge') {
    // Circuit and chancery districts are statewide entries on a union of counties; a county court
    // judge is an office of the county.
    return office.jurisdictionKind === 'state' ? 'circuit' : 'county';
  }
  throw new RangeError(`MS courts: no judicial office of type ${office.officeTypeId}`);
}

function fixedFee(cents: number, citation: Citation | null): Computed<FeeRule> | null {
  return citation === null ? null : { value: { kind: 'fixed', cents }, citation };
}

/** The office created by 2026 Laws, H.B. 1 (Miss. Code Ann. § 9-5-13 from 2027). */
export const THIRD_CHANCERY_PLACE_THREE = 'chancellor-district-3-place-3';
/**
 * H.B. 1 section 2: the act was approved after January 23, 2026, so the 2026 candidates for Place
 * Three filed by 5:00 p.m. on May 1, 2026. The section gives no first day for filing.
 */
const PLACE_THREE_2026 = cite(
  '2026 Laws, H.B. 1, § 2',
  HB1_2026,
  'any candidate for the office of chancellor for Place Three of the Third Chancery Court District in Section 1 of this act that takes office from and after January 1, 2027, shall file their intent to be a candidate no later than 5:00 p.m. on May 1, 2026, and qualify as otherwise provided in Section 23-15-977 for candidates for judicial office.',
  '2026-03-17',
  '2026-12-31',
);

/** The judicial candidate's statement of intent and assessment (§ 23-15-977). */
function nonpartisanTrack(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const text = selectVersion(QUALIFYING, election);
  const year = yearOf(election);
  const calendar = calendarAround(year, holidays);
  const due = `${String(year)}-02-01`;
  const closes = roll(due, 'next_business_day', calendar);
  // The first day the statement may be filed is January 1, a legal holiday; the office takes it on
  // its next business day, as the Secretary of State's calendars of 2022, 2024 and 2026 show.
  const jan1 = `${String(year)}-01-01`;
  const opens = isBusinessDay(jan1, calendar) ? jan1 : roll(jan1, 'next_business_day', calendar);
  const filer = filerOf(office);
  const fee: Record<Filer, Computed<FeeRule> | null> = {
    appellate: fixedFee(20_000, text.feeAppellate),
    circuit: fixedFee(10_000, text.feeCircuit),
    county: fixedFee(text.feeJustice === null ? 1_500 : 10_000, text.feeCounty),
    justice: fixedFee(10_000, text.feeJustice),
  };
  const statewide = filer === 'appellate' || filer === 'circuit';
  if (office.templateKey === THIRD_CHANCERY_PLACE_THREE && year === 2026) {
    return {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: { value: '2026-05-01', citation: PLACE_THREE_2026 },
      closesTime: { value: FIVE_PM, citation: PLACE_THREE_2026 },
      petitionOpens: null,
      petitionDue: null,
      fee: fee[filer],
      signatures: { value: { kind: 'none' }, citation: PLACE_THREE_2026 },
      alternatives: [],
      whereToFile: {
        value: 'the State Board of Election Commissioners',
        citation: text.stateBoard,
      },
      withdrawalDeadline: null,
    };
  }
  return {
    track: 'nonpartisan',
    opensOn: { value: opens, citation: text.opens },
    closesOn: { value: closes, citation: closes === due ? text.deadline : text.roll },
    closesTime: { value: FIVE_PM, citation: closes === due ? text.deadline : text.roll },
    petitionOpens: null,
    petitionDue: null,
    fee: fee[filer],
    signatures: { value: { kind: 'none' }, citation: text.deadline },
    alternatives: [],
    whereToFile: statewide
      ? { value: 'the State Board of Election Commissioners', citation: text.stateBoard }
      : { value: 'the circuit clerk of the county', citation: text.circuitClerk },
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MS_COURT_NONPARTISAN) {
    throw new RangeError(`MS courts: unknown track set ${office.trackSet}`);
  }
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'general') {
    // A runoff is a second election of the general's candidates: no paper is filed for it.
    return [];
  }
  if (office.schedule === MS_COURT_JUSTICE && yearOf(contest.date) < FIRST_JUSTICE_YEAR) {
    return [];
  }
  return [nonpartisanTrack(office, contest.date, holidays)];
}

// --- the run plan (PIPE-runplan-format) ---

const RUN_PLAN_TYPES = ['state-appellate-judge', 'trial-judge', 'justice-of-the-peace'] as const;

type Note = NonNullable<RunPlanTemplateStep['note']>;

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Note | null = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

function runPlanTemplate(text: QualifyingText, validFrom: IsoDate): RunPlanTemplate {
  const intent: Note = {
    quote: OPENS,
    sourceUrl: text.deadline.sourceUrl,
    ruleCitation: S977,
  };
  return {
    state: 'MS',
    validFrom,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], intent),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    // § 23-15-977 asks for no notarized paper and no paid notice; no read section names child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < FIRST_SERVED_DATE) {
    return null;
  }
  // Judges file no party or independent papers: the nonpartisan statement is the only paper.
  if (track !== null && track !== 'nonpartisan') {
    return null;
  }
  const version = QUALIFYING.find(
    (v) => v.validFrom <= on && (v.validTo === null || on <= v.validTo),
  );
  return version === undefined ? null : runPlanTemplate(version.rule, version.validFrom);
}

// Certification (D-322). For the Supreme Court and the Court of Appeals the counties send their
// statements "within ten (10) days" and the State Board of Election Commissioners meets on a day the
// Secretary of State fixes "within ten (10) days after the receipt" (23-15-607): the last day of the
// two spans, the twentieth after the election, is the certification day. The chancery and circuit
// judges are declared by the Secretary of State "not longer than thirty (30) days after the election"
// (23-15-605, as 2025 H.B. 291 brings it forward). Justice court judges are county district offices,
// which the county election commission certifies.
const MSCODE = 'https://www.sos.ms.gov/sites/default/files/elections/MSCODE_Elections.pdf';
const HB291_2025 = `${BILLS}/2025/html/HB/0200-0299/HB0291SG.htm`;
const APPELLATE_DETERMINATION_DAYS = 20;
const APPELLATE_DETERMINATION = cite(
  'Miss. Code Ann. § 23-15-607',
  MSCODE,
  'the Secretary of State shall immediately notify each member of the State Board of Election Commissioners in writing to assemble at his or her office on a day to be fixed by him or her, to be within ten (10) days after the receipt by him or her of such statement',
  FIRST_SERVED_DATE,
);
const TRIAL_DECLARATION_DAYS = 30;
const TRIAL_DECLARATION = cite(
  'Miss. Code Ann. § 23-15-605',
  HB291_2025,
  'The Secretary of State, immediately after receiving the returns of an election, not longer than thirty (30) days after the election, shall sum up the whole number of votes given for each candidate other than candidates for state offices, legislative offices composed of one (1) county or less, county offices and county district offices',
  '2025-07-01',
);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    return null;
  }
  if (office.schedule === MS_COURT_APPELLATE) {
    return {
      value: addDays(contest.date, APPELLATE_DETERMINATION_DAYS),
      citation: APPELLATE_DETERMINATION,
    };
  }
  if (office.schedule === MS_COURT_TRIAL && contest.date >= TRIAL_DECLARATION.validFrom) {
    return { value: addDays(contest.date, TRIAL_DECLARATION_DAYS), citation: TRIAL_DECLARATION };
  }
  return null;
}

export const msCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [MS_COURT_APPELLATE, MS_COURT_TRIAL, MS_COURT_JUSTICE],
  trackSets: [MS_COURT_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // § 23-15-603 has the county election commissioners send their certified statements within ten
  // days and the Secretary of State tabulate them, with no day by which the result is final: no
  // certification date (D-322).
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
