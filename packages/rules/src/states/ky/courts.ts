// Kentucky's courts (D-950, D-951): the nonpartisan elections of the Supreme Court, the Court of
// Appeals, the circuit courts (their family court divisions included) and the district courts
// (Ky. Const. §§ 117 and 119). A judicial candidate files a petition for nomination with the
// Secretary of State from the first Wednesday after the first Monday in November of the year before
// the election to 4 p.m. on the first Friday following the first Monday in January (KRS 118A.060);
// the two who poll most at the May primary are nominated and the November regular election elects
// (KRS 118A.060(9), 118A.090(5)). A write-in candidate files a declaration of intent for the
// regular election (KRS 117.265).
import { MONDAY, TUESDAY, WEDNESDAY, FRIDAY } from '../../dates.ts';
import {
  addDays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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

/** The Supreme Court: each district every eighth year from the year KRS 21A.020 gives it. */
export const KY_COURT_SUPREME = 'ky_court_supreme';
/** The Court of Appeals: every eighth year, all fourteen judges (the State Board's schedules). */
export const KY_COURT_APPEALS = 'ky_court_appeals';
/** The circuit courts: every eighth year, every circuit judge (the State Board's schedules). */
export const KY_COURT_CIRCUIT = 'ky_court_circuit';
/** The district courts: every fourth year, every district judge (the State Board's schedules). */
export const KY_COURT_DISTRICT = 'ky_court_district';
/** The judicial candidate's petition for nomination (KRS 118A.060) and the write-in declaration. */
export const KY_COURT_JUDICIAL = 'ky_court_judicial';

const STATUTE = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';
const CONSTITUTION =
  'https://apps.legislature.ky.gov/Law/Constitution/Constitution/ViewConstitution?rsn=';
const ACTS = 'https://apps.legislature.ky.gov/law/acts/';
const SBE = 'https://elect.ky.gov/Resources/Documents/';

/** KRS 118.025 as 2021 Ky. Acts ch. 197 left it: the first text of the election dates the part reads. */
export const FIRST_SERVED_DATE: IsoDate = '2021-06-29';
/** The first contest year the part serves: the first primary after FIRST_SERVED_DATE. */
const FIRST_SERVED_YEAR = 2022;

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

// --- the election dates (KRS 118.025) ---

const PRIMARY_DATE = cite(
  'KRS 118.025(3)',
  `${STATUTE}51687`,
  'A primary for the nomination of candidates to be voted for at the next regular election shall be held on the first Tuesday after the third Monday in May of each year.',
  FIRST_SERVED_DATE,
);

/** The first Tuesday after the third Monday in May (KRS 118.025(3)). */
export function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 3), TUESDAY);
}

// --- the cycles ---

/** KRS 21A.020: the year each Supreme Court district first elected, every eighth year after. */
const SUPREME_FIRST_YEARS: Readonly<Record<string, number>> = {
  'supreme-court-justice-district-1': 1982,
  'supreme-court-justice-district-2': 1982,
  'supreme-court-justice-district-3': 1978,
  'supreme-court-justice-district-4': 1982,
  'supreme-court-justice-district-5': 1976,
  'supreme-court-justice-district-6': 1982,
  'supreme-court-justice-district-7': 1980,
};

const SUPREME_CYCLE = cite(
  'KRS 21A.020',
  `${STATUTE}20528`,
  'Elections for Justices of the Supreme Court shall be held at the regular elections, and every eight (8) years thereafter, as follows: (1) In the fifth district, in 1976; (2) In the third district, in 1978; (3) In the seventh district, in 1980; and (4) In the first, second, fourth and sixth districts, in 1982.',
  '1976-03-23',
);

const SCHEDULE_2021 = `${SBE}2021%20-%202030%20ELECTION%20SCHEDULE.pdf`;
const SCHEDULE_2026 = `${SBE}Election%20Schedule%202026-2036.pdf`;
const SCHEDULE_2021_NAME = 'State Board of Elections, Kentucky Election Schedule 2021-2030';
const SCHEDULE_2026_NAME = 'State Board of Elections, Kentucky Election Schedule 2026-2036';

const TERMS = cite(
  'Ky. Const. § 119',
  `${CONSTITUTION}136`,
  'Justices of the Supreme Court and judges of the Court of Appeals and circuit court shall severally hold their offices for terms of eight years, and judges of the district court for terms of four years.',
  '1976-01-01',
);

type Cycle = {
  /** A year the State Board's schedules mark. */
  readonly anchor: number;
  readonly every: number;
  /** The schedule rows that date the years 2021 to 2030 and 2026 to 2036. */
  readonly rows2021: string;
  readonly rows2026: string;
};

const CYCLES: Readonly<Record<string, Cycle>> = {
  [KY_COURT_APPEALS]: {
    anchor: 2030,
    every: 8,
    rows2021: 'JUDGE OF THE COURT OF APPEALS (8 Year Term) x x',
    rows2026: 'JUDGE OF THE COURT OF APPEALS (8 Year Term) X',
  },
  [KY_COURT_CIRCUIT]: {
    anchor: 2030,
    every: 8,
    rows2021: 'CIRCUIT JUDGE (8 Year Term) x x',
    rows2026: 'CIRCUIT JUDGE (8 Year Term) X',
  },
  [KY_COURT_DISTRICT]: {
    anchor: 2026,
    every: 4,
    rows2021: 'DISTRICT JUDGE (4 Year Term) x x x',
    rows2026: 'DISTRICT JUDGE (4 Year Term) X X X',
  },
};

/** The citation of a cycle year: the schedule that marks it, or after 2036 the term § 119 fixes. */
function cycleCitation(cycle: Cycle, year: number): Citation {
  if (year <= 2025) {
    return cite(
      `${SCHEDULE_2021_NAME}; Ky. Const. § 119`,
      SCHEDULE_2021,
      cycle.rows2021,
      FIRST_SERVED_DATE,
    );
  }
  if (year <= 2036) {
    return cite(
      `${SCHEDULE_2026_NAME}; Ky. Const. § 119`,
      SCHEDULE_2026,
      cycle.rows2026,
      FIRST_SERVED_DATE,
    );
  }
  return TERMS;
}

/**
 * The district courts whose counties or judges 2022 Ky. Acts ch. 129 changes from January 1, 2031
 * (KRS 24A.030, 24A.050 and 24A.090 as they read from that day): the 2030 election fills the new
 * districts' terms, which the fragment does not write yet (D-1000 item 4), so these keys get no
 * contest from 2030.
 */
export const DISTRICTS_CHANGED_2031: readonly string[] = [
  'district-judge-district-4',
  'district-judge-district-8',
  'district-judge-district-15',
  'district-judge-district-30',
  'district-judge-district-31',
  'district-judge-district-38',
  'district-judge-district-40',
  'district-judge-district-41',
  'district-judge-district-42',
  'district-judge-district-51',
  'district-judge-district-58',
  'district-judge-district-59',
];

/** The general's citation when the office is elected in `year`, else null. */
function electedIn(office: OfficeRef, year: number): Citation | null {
  if (office.schedule === KY_COURT_SUPREME) {
    const first = SUPREME_FIRST_YEARS[office.templateKey];
    return first !== undefined && (year - first) % 8 === 0 ? SUPREME_CYCLE : null;
  }
  const cycle = CYCLES[office.schedule];
  if (cycle === undefined) {
    throw new RangeError(`KY courts: unknown schedule ${office.schedule}`);
  }
  if ((((year - cycle.anchor) % cycle.every) + cycle.every) % cycle.every !== 0) {
    return null;
  }
  if (
    office.schedule === KY_COURT_DISTRICT &&
    year >= 2030 &&
    DISTRICTS_CHANGED_2031.includes(office.templateKey)
  ) {
    return null;
  }
  return cycleCitation(cycle, year);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const general = electedIn(office, year);
  if (general === null || year < FIRST_SERVED_YEAR) {
    return [];
  }
  // The judicial primary nominates the two who poll most; the regular election elects
  // (KRS 118A.060(9), 118A.090(5)). Neither carries a party (Ky. Const. § 117).
  return [
    {
      date: primaryDay(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DATE,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: general,
      electsOutright: false,
    },
  ];
}

// --- the petition for nomination (KRS 118A.060) ---

const FOUR_PM = '16:00';

type PetitionText = {
  readonly opens: Citation;
  readonly closes: Citation;
  readonly hour: Citation;
  readonly signatures: Citation;
  readonly secretary: Citation;
};

const OPENS =
  'Each candidate for nomination shall file a petition for nomination with the Secretary of State not earlier than the first Wednesday after the first Monday in November of the year preceding the year in which the office will appear on the ballot';
const CLOSES =
  'not later than the first Friday following the first Monday in January preceding the day fixed by law for holding the primary for the office.';
const HOUR =
  'The petition shall be filed no later than 4 p.m. local time at the place of filing when filed on the last date on which the papers are permitted to be filed.';
const SIGNERS =
  'The petition shall be sworn to before an officer authorized to administer an oath by the candidate and by not less than two (2) registered voters from the district or circuit from which he or she seeks nomination.';

function petitionText(url: string, validFrom: IsoDate, validTo: IsoDate | null): PetitionText {
  const at = (quote: string) => cite('KRS 118A.060(2)', url, quote, validFrom, validTo);
  return {
    opens: at(OPENS),
    closes: at(CLOSES),
    hour: at(HOUR),
    signatures: at(SIGNERS),
    secretary: at(OPENS),
  };
}

/**
 * KRS 118A.060(2) has read the same since 2019 Ky. Acts ch. 187 set the January Friday; the page
 * of the section in force until January 1, 2027 and the page of the section from that day.
 */
const PETITION: readonly Versioned<PetitionText>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: '2026-12-31',
    rule: petitionText(`${STATUTE}57005`, FIRST_SERVED_DATE, '2026-12-31'),
  },
  {
    validFrom: '2027-01-01',
    validTo: null,
    rule: petitionText(`${STATUTE}58248`, '2027-01-01', null),
  },
];

/** 2022 Ky. Acts ch. 1 (H.B. 172), § 1(1): the 2022 primary's filing deadline. */
const HB172_2022 = `${ACTS}22RS/documents/0001.pdf`;
const DEADLINE_2022 = cite(
  '2022 Ky. Acts ch. 1, § 1(1)',
  HB172_2022,
  'Notwithstanding any other provision of law, effective for the 2022 primary and for no other election, the filing deadline for candidates under KRS 83A.045, 118.125, 118.165, and 118A.060 shall be January 25, 2022.',
  '2022-01-06',
  '2022-05-17',
);
const HOUR_2022 = cite(
  '2022 Ky. Acts ch. 1, § 1(1)',
  HB172_2022,
  'All nomination papers shall be filed no later than 4 p.m. local time on the last date on which the papers may be filed.',
  '2022-01-06',
  '2022-05-17',
);

const FEE = cite(
  'KRS 118.255(1)',
  `${STATUTE}43797`,
  "two hundred dollars ($200) for a candidate for Commonwealth's attorney, the General Assembly, or the District Court, Circuit Court, Court of Appeals, or Supreme Court",
  '2015-01-01',
);
const WRITE_IN_FEE = cite(
  'KRS 118.255(1)',
  `${STATUTE}43797`,
  "and fifty dollars ($50) for a write-in candidate for office, to be paid by the candidate, or the candidate's representative, when the notification and declaration and petition or declaration of intent is filed.",
  '2015-01-01',
);
/** The first Wednesday after the first Monday in November of `year`. */
export function novemberFilingOpens(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), WEDNESDAY);
}

/** The first Friday following the first Monday in January of `year`. */
export function januaryFilingDeadline(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 1, MONDAY, 1), FRIDAY);
}

function petitionTrack(primary: IsoDate): TrackOut {
  const text = selectVersion(PETITION, primary);
  const year = yearOf(primary);
  const opens = novemberFilingOpens(year - 1);
  const in2022 = year === 2022;
  return {
    track: 'nonpartisan',
    opensOn: computed(opens, text.opens),
    closesOn: in2022
      ? computed('2022-01-25', DEADLINE_2022)
      : computed(januaryFilingDeadline(year), text.closes),
    closesTime: computed(FOUR_PM, in2022 ? HOUR_2022 : text.hour),
    // "Signatures for nomination papers shall not be affixed ... prior to" the first day of filing.
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 20_000 }, FEE),
    signatures: computed({ kind: 'fixed', count: 2 }, text.signatures),
    alternatives: [],
    whereToFile: computed('the Secretary of State', text.secretary),
    withdrawalDeadline: null,
  };
}

// --- the write-in declaration of intent (KRS 117.265(2)) ---

type WriteInText = {
  /** Which day the declaration is due by. */
  readonly due: 'fourth_friday_october' | 'certification_deadline';
  readonly opens: Citation;
  readonly closes: Citation;
  /** The presidential years' certification deadline (KRS 118.215(1)(c)); null before 2025-06-27. */
  readonly closesPresidential: Citation | null;
  readonly hour: Citation;
};

const WRITE_IN_OPENS =
  'The declaration of intent shall be filed no earlier than the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot, and no later than 4 p.m. local time at the place of filing when filed on the last date on which papers may be filed.';
const OCTOBER =
  'on or before the fourth Friday in October preceding the date of the regular election';

function octoberText(
  url: string,
  citation: string,
  validFrom: IsoDate,
  validTo: IsoDate,
): WriteInText {
  const at = (quote: string) => cite(citation, url, quote, validFrom, validTo);
  return {
    due: 'fourth_friday_october',
    opens: at(WRITE_IN_OPENS),
    closes: at(OCTOBER),
    closesPresidential: null,
    hour: at(WRITE_IN_OPENS),
  };
}

const WRITE_IN: readonly Versioned<WriteInText>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: '2024-04-26',
    rule: octoberText(
      `${ACTS}21RS/documents/0197.pdf`,
      'KRS 117.265(2) (2021 Ky. Acts ch. 197, § 35)',
      FIRST_SERVED_DATE,
      '2024-04-26',
    ),
  },
  {
    validFrom: '2024-04-27',
    validTo: '2025-06-26',
    rule: octoberText(
      `${ACTS}24RS/documents/0224.pdf`,
      'KRS 117.265(2) (2024 Ky. Acts ch. 224, § 9)',
      '2024-04-27',
      '2025-06-26',
    ),
  },
  {
    validFrom: '2025-06-27',
    validTo: null,
    rule: {
      due: 'certification_deadline',
      opens: cite('KRS 117.265(2)', `${STATUTE}56994`, WRITE_IN_OPENS, '2025-06-27'),
      closes: cite(
        'KRS 118.215(1)(b); KRS 117.265(2); KRS 118A.090(2)',
        `${STATUTE}56458`,
        '(b) Not later than the fourth Monday in August, except as provided in paragraph (c) of this subsection; and',
        '2025-06-27',
      ),
      closesPresidential: cite(
        'KRS 118.215(1)(c); KRS 117.265(2); KRS 118A.090(2)',
        `${STATUTE}56458`,
        '(c) Not later than the Monday after the Friday following the first Tuesday in September preceding a regular election, for those years in which there is an election for President and Vice President of the United States.',
        '2025-06-27',
      ),
      hour: cite('KRS 117.265(2)', `${STATUTE}56994`, WRITE_IN_OPENS, '2025-06-27'),
    },
  },
];

/**
 * The last day a write-in declaration may be filed for the regular election of `year`. No section
 * moves it off a weekend or a holiday: KRS 446.030 reaches a period of days, not a named weekday.
 */
export function writeInDeadline(text: WriteInText, year: number): IsoDate {
  if (text.due === 'fourth_friday_october') {
    return nthWeekdayOfMonth(year, 10, FRIDAY, 4);
  }
  if (year % 4 === 0) {
    const friday = firstWeekdayAfter(nthWeekdayOfMonth(year, 9, TUESDAY, 1), FRIDAY);
    return firstWeekdayAfter(friday, MONDAY);
  }
  return nthWeekdayOfMonth(year, 8, MONDAY, 4);
}

function writeInTrack(general: IsoDate): TrackOut {
  const text = selectVersion(WRITE_IN, general);
  const year = yearOf(general);
  const closes =
    text.closesPresidential !== null && year % 4 === 0 ? text.closesPresidential : text.closes;
  return {
    track: 'write_in',
    opensOn: computed(novemberFilingOpens(year - 1), text.opens),
    closesOn: computed(writeInDeadline(text, year), closes),
    closesTime: computed(FOUR_PM, text.hour),
    petitionOpens: null,
    petitionDue: null,
    // Judicial candidates file with the Secretary of State (KRS 118A.060); write-in fee is $50
    // (KRS 118.255(1)).
    fee: computed({ kind: 'fixed', cents: 5000 }, WRITE_IN_FEE),
    signatures: computed({ kind: 'none' }, text.opens),
    alternatives: [],
    whereToFile: computed('the Secretary of State', WRITE_IN_FEE),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== KY_COURT_JUDICIAL) {
    throw new RangeError(`KY courts: unknown track set ${office.trackSet}`);
  }
  if (yearOf(contest.date) < FIRST_SERVED_YEAR) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [petitionTrack(contest.date)];
  }
  if (contest.kind === 'general') {
    return [writeInTrack(contest.date)];
  }
  return [];
}

// --- certification (D-322) ---

const CERTIFICATION = cite(
  'KRS 118A.190(3)',
  `${STATUTE}27709`,
  'The State Board of Elections shall meet to count and tabulate the votes received by the different candidates as certified to the Secretary of State no later than the third Monday after the primary or regular election.',
  '2010-07-15',
);

/** The third Monday after the election: a Tuesday's first Monday after is six days on. */
const THIRD_MONDAY_AFTER_TUESDAY = 20;

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(contest.date, THIRD_MONDAY_AFTER_TUESDAY), CERTIFICATION);
}

// --- the run plan (PIPE-runplan-format) ---

const RUN_PLAN_TYPES = ['state-appellate-judge', 'trial-judge'] as const;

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

function runPlanTemplate(text: PetitionText, validFrom: IsoDate): RunPlanTemplate {
  const note = (quote: string): Note => ({
    quote,
    sourceUrl: text.closes.sourceUrl,
    ruleCitation: 'KRS 118A.060(2)',
  });
  return {
    state: 'KY',
    validFrom,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      // The two voters swear to the petition the candidate files: it is due with the filing.
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], note(SIGNERS)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(OPENS)),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
    // KRS 118A.060 asks for a sworn petition, whose officer's fee no read section fixes, and no
    // paid notice; no read section names child care.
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
  // A judge files the nonpartisan petition; a write-in candidate's plan is the generic one.
  if (track !== null && track !== 'nonpartisan') {
    return null;
  }
  const version = PETITION.find(
    (v) => v.validFrom <= on && (v.validTo === null || on <= v.validTo),
  );
  return version === undefined ? null : runPlanTemplate(version.rule, version.validFrom);
}

export const kyCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [KY_COURT_SUPREME, KY_COURT_APPEALS, KY_COURT_CIRCUIT, KY_COURT_DISTRICT],
  trackSets: [KY_COURT_JUDICIAL],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan,
};
