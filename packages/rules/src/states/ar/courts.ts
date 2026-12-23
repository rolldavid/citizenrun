// Arkansas's courts family part (D-950, D-951): the contests, filing tracks and run plans of the
// justices of the Supreme Court, the judges of the Court of Appeals, the circuit judges and the state
// district judges the fragment writes. Every judge is elected on the nonpartisan ballot: the
// nonpartisan general election on the preferential primary's day, which a majority wins, and the
// nonpartisan runoff at the November general election (D-329). Which even years a seat is elected in
// follows from its template's stagger groups (PIPE-expand step 8). A candidate pays the filing fee in
// the party filing period, from 3:00 p.m. on its first day to 3:00 p.m. on its last, or files a
// petition with the Secretary of State in place of the fee; a deadline that falls on a Saturday,
// Sunday or legal holiday moves to the next business day (D-330). No judge stands for retention.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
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
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** The one schedule and track set of every judicial office the fragment writes. */
export const AR_COURT_JUDICIAL = 'ar_court_judicial';

const STATE = 'AR';

// The State Board of Election Commissioners' handbooks for candidates, the Secretary of State's 2026
// election calendar and Act 405 of 2025 as the General Assembly publishes it: each states the rule
// it is cited for and names its section.
const HANDBOOK_2022 =
  'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf';
const HANDBOOK_2024 =
  'https://sbec.arkansas.gov/wp-content/uploads/2024_Running_for_Public_Office_for_UALR_8-23-23.pdf';
const HANDBOOK_2026 =
  'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf';
const CALENDAR_2026 =
  'https://www.sos.arkansas.gov/uploads/elections/2026_Election_Calendar_Rev._7-2026_.pdf';
const ACT_405_2025 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT405.pdf';

/**
 * The first year the part serves: the earliest published handbook its fixtures reproduce. The 2022
 * and 2024 cycles are served by the dates their handbooks publish, every cycle from 2026 by Act 405
 * of 2025.
 */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
const ACT_405_FROM: IsoDate = '2026-01-01';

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

/** The citation in force for one election year only. */
function ofYear(year: number, citation: string, sourceUrl: string, quote: string): Citation {
  return cite(citation, sourceUrl, quote, `${String(year)}-01-01`, `${String(year)}-12-31`);
}

// The nonpartisan general election and its runoff. 2022, a governor's year before Act 405 of 2025:
// the preferential primary four weeks before the general primary on the third Tuesday in June. 2024,
// a president's year, and every year from 2026: the first Tuesday after the first Monday in March.
const GENERAL_2022 = ofYear(
  2022,
  'Ark. Code §§ 7-7-203(b)(1), 7-10-102(b)(1)',
  HANDBOOK_2022,
  'May 24, 2022 Preferential Primary Election and Nonpartisan General Election',
);
const RUNOFF_2022 = ofYear(
  2022,
  'Ark. Code § 7-10-102(c)(2)',
  HANDBOOK_2022,
  'November 8, 2022 General Election and Nonpartisan General Runoff Election',
);
const GENERAL_2024 = ofYear(
  2024,
  'Ark. Code §§ 7-7-203(b)(2), 7-10-102(b)(1)',
  HANDBOOK_2024,
  'March 5, 2024 Preferential Primary Election and Nonpartisan General Election',
);
const RUNOFF_2024 = ofYear(
  2024,
  'Ark. Code § 7-10-102(c)(2)',
  HANDBOOK_2024,
  'November 5, 2024 General Election and Nonpartisan General Runoff Election',
);
const NONPARTISAN_GENERAL = cite(
  'Ark. Code § 7-10-102(b)(1)',
  CALENDAR_2026,
  'Preferential Primary Election Ark. Code § 7-7-203(b), Act 405 of 2025 Nonpartisan General Election Ark. Code § 7-10-102(b)(1)',
  ACT_405_FROM,
);
const NONPARTISAN_RUNOFF = cite(
  'Ark. Code § 7-10-102(c)(2)',
  CALENDAR_2026,
  'General Election Ark. Code § 7-5-102 Nonpartisan Runoff Election Ark. Code § 7-10-102(c)(2)',
  ACT_405_FROM,
);
/** Four weeks: the governor's-year preferential primary before the general primary (2022). */
const FOUR_WEEKS = 28;

// The fee period runs with the party filing period (§ 7-10-103(b)(2)(B)); the party filing period
// is published for 2022, 2024 and 2026 and set by Act 405 of 2025 from then on.
const FEE_PERIOD_RULE = cite(
  'Ark. Code § 7-10-103(b)(2)(B)',
  HANDBOOK_2026,
  'Must file a political practices pledge and pay the filing fee during the period beginning at 3:00 p.m. on the first day of the party filing period and ending at 3:00 p.m. on the last day of the party filing period.',
  SERVED_FROM,
);
const FEE_PERIOD_2022 = ofYear(
  2022,
  'Ark. Code §§ 7-7-203(c)(1), 7-10-103(b)(2)(B)',
  HANDBOOK_2022,
  'The filing period for nonpartisan judicial and prosecutorial candidates seeking election at the May 24, 2022 Nonpartisan General Election and running by means of paying a filing fee begins at 3:00 p.m. on February 22, 2022 and ends at 3:00 p.m. on March 1, 2022.',
);
const FEE_PERIOD_2024 = ofYear(
  2024,
  'Ark. Code §§ 7-7-203(c)(1), 7-10-103(b)(2)(B)',
  HANDBOOK_2024,
  'The filing period for nonpartisan judicial and prosecutorial candidates seeking election at the March 5, 2024 Nonpartisan General Election and running by means of paying a filing fee begins at 3:00 p.m. on November 6, 2023 and ends at 3:00 p.m. on November 14, 2023.',
);
const FEE_PERIOD_2026 = ofYear(
  2026,
  'Ark. Code §§ 7-7-203(c)(1), 7-10-103(b)(2)(B), 7-1-108',
  HANDBOOK_2026,
  'The filing period for nonpartisan judicial and prosecutorial candidates seeking election at the March 3, 2026 Nonpartisan General Election and running by means of paying a filing fee begins at 3:00 p.m. on November 3, 2025 and ends at 3:00 p.m. on November 12, 2025. * A.C.A. §7-1-108 – deadlines falling on a legal holiday',
);
const PARTY_FILING_ACT_405 = cite(
  'Ark. Code § 7-7-203(c)(1), as amended by Act 405 of 2025',
  ACT_405_2025,
  'beginning at 12:00 noon on the first Monday in November preceding the general primary election and ending at 12:00 noon on the eighth day thereafter.',
  ACT_405_FROM,
);
/** The period ends on the eighth day after the first Monday in November (2024 onward). */
const EIGHTH_DAY = 8;
/** In 2022 the period opened one week before March 1. */
const ONE_WEEK = 7;

const PETITION_WINDOW = cite(
  'Ark. Code § 7-10-103(c)(1)(A)(i)',
  HANDBOOK_2026,
  'A political practices pledge and the petition must be filed no earlier than noon 53 days before the first day of the party filing period under §7-7-203 and ending at noon 46 days before the first day of the party filing period.',
  SERVED_FROM,
);
const PETITION_CIRCULATION = cite(
  'Ark. Code § 7-10-103',
  HANDBOOK_2026,
  'The petition may not be circulated earlier than 60 days before the petition filing deadline.',
  SERVED_FROM,
);
const WHERE_TO_FILE = cite(
  'Ark. Code §§ 7-6-102, 7-10-103',
  HANDBOOK_2026,
  'Justice of the Supreme Court, Judge of the Court of Appeals, circuit judge, district judge, and prosecuting attorney file with the Secretary of State.',
  SERVED_FROM,
);
const PETITION_IN_LIEU = cite(
  'Ark. Code § 7-10-103(c)(1)(A)(i)',
  CALENDAR_2026,
  '12:00 Noon – Deadline for nonpartisan prosecutor and judicial candidates to file petitions for ballot access in the Nonpartisan Election without paying a filing fee.',
  SERVED_FROM,
);
/** The petition is due at noon 46 days before the party filing period's first day. */
const PETITION_DUE_DAYS_BEFORE_FILING = 46;
/** It may be circulated from 60 days before that deadline. */
const CIRCULATION_DAYS = 60;

/** The four judicial offices whose filing fee each handbook's schedule names. */
type FeeOffice =
  'chief_justice' | 'associate_justice' | 'court_of_appeals' | 'circuit' | 'district';

/**
 * The filing fee of each office for the 2022, 2024 and 2026 cycles: a share of the office's annual
 * salary, as each handbook's schedule states it in dollars. A later cycle's fee follows a salary not
 * yet set, so it is not given.
 */
const FEES: Readonly<
  Record<
    number,
    {
      readonly url: string;
      readonly note: string;
      readonly rows: Record<FeeOffice, readonly [number, string]>;
    }
  >
> = {
  2022: {
    url: HANDBOOK_2022,
    note: 'Independent Citizens Commission Resolution of 11/18/2020',
    rows: {
      chief_justice: [11_970, 'Chief Justice of the Supreme Court $199,344.17 $11,970'],
      associate_justice: [11_080, 'Associate Justice of the Supreme Court $184,588.43 $11,080'],
      court_of_appeals: [8_960, 'Judge of the Court of Appeals $179,123.33 $8,960'],
      circuit: [7_000, 'Circuit Judge $174,882.88 $7,000'],
      district: [4_600, 'State District Judge $153,022.52 $4,600'],
    },
  },
  2024: {
    url: HANDBOOK_2024,
    note: 'Independent Citizens Commission Resolution of 11/1/2022',
    rows: {
      chief_justice: [13_200, 'Chief Justice of the Supreme Court $219,902.60 $13,200'],
      associate_justice: [12_220, 'Associate Justice of the Supreme Court $203,625.03 $12,220'],
      court_of_appeals: [9_880, 'Judge of the Court of Appeals $197,596.42 $9,880'],
      circuit: [7_720, 'Circuit Judge $192,918.54 $7,720'],
      district: [5_070, 'State District Judge $168,803.82 $5,070'],
    },
  },
  2026: {
    url: HANDBOOK_2026,
    note: 'Independent Citizens Commission Resolution of 11/15/2024',
    rows: {
      chief_justice: [13_990, 'Chief Justice of the Supreme Court $233,096.76 $13,990'],
      associate_justice: [12_960, 'Associate Justice of the Supreme Court $215,842.53 $12,960'],
      court_of_appeals: [10_480, 'Judge of the Court of Appeals $209,452.21 $10,480'],
      circuit: [8_180, 'Circuit Judge $204,493.65 $8,180'],
      district: [5_370, 'State District Judge $178,932.05 $5,370'],
    },
  },
};

/** The office whose fee row applies, from the fragment's key prefixes and the office type. */
function feeOffice(office: OfficeRef): FeeOffice | null {
  const key = office.templateKey;
  if (key === 'supreme-court-chief-justice') {
    return 'chief_justice';
  }
  if (key.startsWith('supreme-court-justice-')) {
    return 'associate_justice';
  }
  if (key.startsWith('court-of-appeals-')) {
    return 'court_of_appeals';
  }
  if (key.startsWith('circuit-judge-')) {
    return 'circuit';
  }
  if (key.startsWith('state-district-judge-')) {
    return 'district';
  }
  return null;
}

function feeOf(office: OfficeRef, year: number): Computed<FeeRule> | null {
  const table = FEES[year];
  const which = feeOffice(office);
  if (table === undefined || which === null) {
    return null;
  }
  const [dollars, quote] = table.rows[which];
  return computed(
    { kind: 'fixed', cents: dollars * 100 },
    ofYear(
      year,
      `Ark. Code § 7-10-103(b); State Board of Election Commissioners Rules for Nonpartisan Office Filing Fees § 105; ${table.note}`,
      table.url,
      quote,
    ),
  );
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ar courts: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (id !== AR_COURT_JUDICIAL) {
    throw new RangeError(`ar courts: unknown ${kind} ${id}`);
  }
}

/** The nonpartisan general election of an even year: the preferential primary's day. */
export function nonpartisanGeneralDay(year: number): IsoDate {
  if (year === 2022) {
    return daysBefore(nthWeekdayOfMonth(year, 6, TUESDAY, 3), FOUR_WEEKS);
  }
  return addDays(nthWeekdayOfMonth(year, 3, MONDAY, 1), 1);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertKnown(office.schedule, 'schedule');
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const generalCitation =
    year === 2022 ? GENERAL_2022 : year === 2024 ? GENERAL_2024 : NONPARTISAN_GENERAL;
  const runoffCitation =
    year === 2022 ? RUNOFF_2022 : year === 2024 ? RUNOFF_2024 : NONPARTISAN_RUNOFF;
  return [
    {
      date: nonpartisanGeneralDay(year),
      kind: 'primary',
      party: null,
      dateCitation: generalCitation,
      // A majority at the nonpartisan general election elects; the November runoff is held only
      // without one (§ 7-10-102).
      electsOutright: true,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: runoffCitation,
      electsOutright: false,
    },
  ];
}

type FilingPeriod = {
  readonly opensOn: IsoDate;
  readonly closesOn: IsoDate;
  readonly citation: Citation;
};

/** The fee period for the nonpartisan general election of `year`, its end moved off a non-business day. */
function feePeriod(year: number, holidays: StateHolidays): FilingPeriod {
  if (year === 2022) {
    const march1 = `${String(year)}-03-01`;
    return {
      opensOn: daysBefore(march1, ONE_WEEK),
      closesOn: roll(march1, 'next_business_day', holidays(year)),
      citation: FEE_PERIOD_2022,
    };
  }
  const opensOn = nthWeekdayOfMonth(year - 1, 11, MONDAY, 1);
  return {
    opensOn,
    closesOn: roll(addDays(opensOn, EIGHTH_DAY), 'next_business_day', holidays(year - 1)),
    citation:
      year === 2024 ? FEE_PERIOD_2024 : year === 2026 ? FEE_PERIOD_2026 : PARTY_FILING_ACT_405,
  };
}

/**
 * The judicial candidate's filing (§ 7-10-103): the fee and pledge in the fee period with the
 * Secretary of State, or a petition in place of the fee, due at noon 46 days before the period's
 * first day and circulated from 60 days before that. The signature rule (3 percent of the votes for
 * Governor in the district, or 1 percent for a district judge, at most 10,000 or 2,000) has a cap no
 * signature kind holds, so it is not given.
 */
function nonpartisanTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const period = feePeriod(year, holidays);
  const statutoryDue = daysBefore(period.opensOn, PETITION_DUE_DAYS_BEFORE_FILING);
  const dueYear = Number(statutoryDue.slice(0, 4));
  return {
    track: 'nonpartisan',
    opensOn: computed(period.opensOn, period.citation),
    closesOn: computed(period.closesOn, period.citation),
    closesTime: computed('15:00', FEE_PERIOD_RULE),
    petitionOpens: computed(daysBefore(statutoryDue, CIRCULATION_DAYS), PETITION_CIRCULATION),
    petitionDue: computed(
      roll(statutoryDue, 'next_business_day', holidays(dueYear)),
      PETITION_WINDOW,
    ),
    fee: feeOf(office, year),
    signatures: computed({ kind: 'none' }, FEE_PERIOD_RULE),
    alternatives: [],
    whereToFile: computed('The Secretary of State', WHERE_TO_FILE),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  // Only the nonpartisan general election takes a filing; the November runoff takes none.
  if (year % 2 !== 0 || contest.kind !== 'primary') {
    return [];
  }
  return [nonpartisanTrack(office, year, holidays)];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchors and form
// kinds. No section read gives the campaign-finance registration a deadline, so the plan has no
// register_committee step.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function judicialRunPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      // The petition is the alternative to the fee (§ 7-10-103(c)(1)(A)(i)).
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        note(PETITION_IN_LIEU),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(FEE_PERIOD_RULE)),
      step('file_paperwork', 'always', 'closes_on', [], note(WHERE_TO_FILE)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: every type the fragment writes. */
export const AR_COURT_RUN_PLAN_TYPES = ['state-appellate-judge', 'trial-judge'] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    on < SERVED_FROM ||
    filer !== 'nonpartisan' ||
    !(AR_COURT_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)
  ) {
    return null;
  }
  return judicialRunPlan();
}

export const arCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [AR_COURT_JUDICIAL],
  trackSets: [AR_COURT_JUDICIAL],
  runPlanOfficeTypes: AR_COURT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // No canvass or certification section has been read, so no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
