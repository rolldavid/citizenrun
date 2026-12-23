// Rhode Island's courts family part (D-950). No justice, judge or magistrate of a state court is
// elected or retained by the voters: the governor appoints them from the judicial nominating
// commission's lists (R.I. Const. art. X, § 4; R.I. Gen. Laws §§ 8-16.1-5, 8-16.1-6) and they hold
// office during good behavior (§ 8-16.1-7). The one elected judge is a town's judge of probate where
// the town elects one at the election of town officers (§ 8-9-4): Tiverton's. That office is
// nominated at the September party primary as a town official (§ 17-15-7(a)(8)) and elected at the
// biennial November election of the even years (§ 17-18-5). Candidates declare in the last Monday,
// Tuesday and Wednesday of June with the local board (§ 17-14-1) and file nomination papers with it
// on the sixtieth day before the primary (§ 17-14-11(a)); a filing deadline on a Saturday, Sunday or
// holiday falls on the next business day (§ 17-1-7, D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  WEDNESDAY,
  addDays,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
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

const STATE = 'RI';

/** A town's judge of probate elected every even year: the party primaries and the November election. */
export const RI_COURT_PROBATE = 'ri_court_probate';
/** The same office's filers: 50 signers for a party nomination (§ 17-14-7(h)). */
export const RI_COURT_PROBATE_TRACKS = 'ri_court_probate';

export const RI_COURT_SCHEDULES: readonly string[] = [RI_COURT_PROBATE];
export const RI_COURT_TRACK_SETS: readonly string[] = [RI_COURT_PROBATE_TRACKS];

/** The office types whose run plan this part answers: those the fragment has offices of. */
export const RI_COURT_RUN_PLAN_OFFICE_TYPES: readonly string[] = ['trial-judge'];

const STATUTES = 'https://webserver.rilegislature.gov/Statutes';
const CONSTITUTION = 'https://rilegislature.gov/riconstitution/Constitution';
const SECTION_8_9_4 = `${STATUTES}/TITLE8/8-9/8-9-4.htm`;
const SECTION_17_1_7 = `${STATUTES}/TITLE17/17-1/17-1-7.htm`;
const SECTION_17_14_1 = `${STATUTES}/TITLE17/17-14/17-14-1.htm`;
const SECTION_17_14_4 = `${STATUTES}/TITLE17/17-14/17-14-4.htm`;
const SECTION_17_14_7 = `${STATUTES}/TITLE17/17-14/17-14-7.htm`;
const SECTION_17_14_11 = `${STATUTES}/TITLE17/17-14/17-14-11.htm`;
const SECTION_17_14_15 = `${STATUTES}/TITLE17/17-14/17-14-15.htm`;
const SECTION_17_15_1 = `${STATUTES}/TITLE17/17-15/17-15-1.htm`;
const SECTION_17_18_5 = `${STATUTES}/TITLE17/17-18/17-18-5.htm`;

/**
 * Texts the module serves from 2022 whose quoted words were in force on this day and are unchanged
 * since; the day each first took effect was not read.
 */
const IN_FORCE_BY: IsoDate = '2021-01-01';
/** P.L. 2019, ch. 202, § 3: the eighth-Tuesday primary takes effect on 1 January 2020. */
const EIGHTH_TUESDAY_FROM: IsoDate = '2020-01-01';
/** P.L. 2026, ch. 13 and 14, effective on passage, 20 April 2026: the Wednesday after Labor Day. */
export const RI_COURT_LABOR_DAY_RULE_FROM: IsoDate = '2026-04-20';
/** P.L. 2024, ch. 122 and 123: § 17-14-4 as read, effective 1 January 2025. */
const PAPERS_PREPARED_FROM: IsoDate = '2025-01-01';

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function gl(
  url: string,
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation: `R.I. Gen. Laws § ${section}`, sourceUrl: url, quote, validFrom, validTo };
}

/** A text the part rests on for an office no voter elects; no contest or track carries it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The governor fills every vacancy of a state court from the nominating commission's list. */
export const JUDICIAL_SELECTION: Basis = {
  citation: 'R.I. Const. art. X, § 4',
  sourceUrl: `${CONSTITUTION}/C10.aspx`,
  quote:
    'The governor shall fill any vacancy of any judge of the Rhode Island Superior Court, Family Court, District, Workers’ Compensation Court, Administrative Adjudication Court, or any other state court which the general assembly may from time to time establish by nominating on the basis of merit, a person from a list submitted by the aforesaid judicial nominating commission, and by and with the advice and consent of the senate, shall appoint said person to the court where the vacancy occurs.',
};

/** The Supreme Court's justices are appointed with both houses' consent. */
export const SUPREME_COURT_SELECTION: Basis = {
  citation: 'R.I. Gen. Laws § 8-16.1-5(a)',
  sourceUrl: `${STATUTES}/TITLE8/8-16.1/8-16.1-5.htm`,
  quote:
    'The governor shall fill any vacancy of any justice of the Rhode Island supreme court by nominating one of the three (3) to five (5) highly qualified persons forwarded to him or her by the commission for the court.',
};

/** Every justice of the state courts holds office during good behavior: no retention vote. */
export const TENURE: Basis = {
  citation: 'R.I. Gen. Laws § 8-16.1-7',
  sourceUrl: `${STATUTES}/TITLE8/8-16.1/8-16.1-7.htm`,
  quote:
    'The justices of the supreme court, the superior court, the family court, the district court, the workers’ compensation court, and the traffic tribunal shall hold office during good behavior.',
};

/** The Family Court's magistrates are appointed by its chief judge. */
export const FAMILY_COURT_MAGISTRATES: Basis = {
  citation: 'R.I. Gen. Laws § 8-10-3.1(a)',
  sourceUrl: `${STATUTES}/TITLE8/8-10/8-10-3.1.htm`,
  quote:
    'The chief judge of the family court may appoint magistrates, with the advice and consent of the senate, to assist the court in the conduct of its business.',
};

/** Justices of the peace are never elected by the voters. */
export const JUSTICES_OF_THE_PEACE: Basis = {
  citation: 'R.I. Gen. Laws § 42-30-1',
  sourceUrl: `${STATUTES}/TITLE42/42-30/42-30-1.htm`,
  quote:
    'The town or city council of any town or city of this state may appoint and fix the terms of justices of the peace, and no justice of the peace shall be elected by the qualified electors in any town or city at any regular or special election held for the purpose of electing officers of the town or city, or otherwise.',
};

/** A town council or a town elects its judge of probate. */
export const PROBATE_JUDGE_ELECTION: Basis = {
  citation: 'R.I. Gen. Laws § 8-9-4',
  sourceUrl: SECTION_8_9_4,
  quote:
    'The town council of any town which may, at the regular meeting of the town, have delegated to its town council such power, shall elect a judge of probate for the town, and any city council or any town may at the election of town officers elect a judge of probate for the city or town;',
};

/** Every text of an appointed court office the part rests on, for its test. */
export const RI_COURTS_BASES: readonly Basis[] = [
  JUDICIAL_SELECTION,
  SUPREME_COURT_SELECTION,
  TENURE,
  FAMILY_COURT_MAGISTRATES,
  JUSTICES_OF_THE_PEACE,
  PROBATE_JUDGE_ELECTION,
];

const EIGHTH_TUESDAY_QUOTE =
  'A primary election for the nomination of candidates for each political party shall be held in each voting district in the manner provided in this chapter on the eighth Tuesday preceding biennial state elections.';

/** The primary: the eighth Tuesday before the general election (§ 17-15-1). */
type PrimaryRule = { readonly laborDayWednesday: boolean; readonly citation: Citation };
const PRIMARY: readonly Versioned<PrimaryRule>[] = [
  {
    validFrom: EIGHTH_TUESDAY_FROM,
    validTo: '2026-04-19',
    rule: {
      laborDayWednesday: false,
      citation: gl(
        SECTION_17_15_1,
        '17-15-1',
        EIGHTH_TUESDAY_QUOTE,
        EIGHTH_TUESDAY_FROM,
        '2026-04-19',
      ),
    },
  },
  {
    validFrom: RI_COURT_LABOR_DAY_RULE_FROM,
    validTo: null,
    rule: {
      laborDayWednesday: true,
      citation: gl(
        SECTION_17_15_1,
        '17-15-1',
        `${EIGHTH_TUESDAY_QUOTE} Provided, however, that if the eighth Tuesday is the day after Labor Day, then the primary election shall be held on the next day, the Wednesday, and in such occurrence, the dates for the primary candidate nomination, challenge, objection, hearing, withdrawal, vacancy, and certification processes established by §§ 17-14-11, 17-14-12, 17-15-38, and 17-19-7, including any ensuing statutory deadlines tied to those dates, shall be calculated as if the primary election were still held on the Tuesday.`,
        RI_COURT_LABOR_DAY_RULE_FROM,
      ),
    },
  },
];

/** The biennial November election of town officers. */
const LOCAL_ELECTION_DAY = gl(
  SECTION_17_18_5,
  '17-18-5',
  'A meeting of the electors of every city, town, senatorial district, representative district, and of every voting district shall be held biennially in the even years on the Tuesday next after the first Monday in November',
  IN_FORCE_BY,
);

const DECLARATION_PERIOD = gl(
  SECTION_17_14_1,
  '17-14-1',
  'During the last consecutive Monday, Tuesday, and Wednesday in June in the even years',
  IN_FORCE_BY,
);
const FOUR_PM = gl(
  SECTION_17_14_1,
  '17-14-1',
  'file a declaration of their candidacy not later than four o’clock (4:00) p.m. of the last day for the filing',
  IN_FORCE_BY,
);
const WHERE_TO_FILE = gl(
  SECTION_17_14_1,
  '17-14-1',
  'or with the appropriate local board for local officers',
  IN_FORCE_BY,
);
const PAPERS_DUE = gl(
  SECTION_17_14_11,
  '17-14-11(a)',
  'Each nomination paper for party and independent candidates shall be submitted before four o’clock (4:00) p.m. on the sixtieth (60th) day before the primary to the local board of the city or town where the signers appear to be voters',
  EIGHTH_TUESDAY_FROM,
);
const PAPERS_PREPARED = gl(
  SECTION_17_14_4,
  '17-14-4(a)',
  'Upon receipt of the declarations referred to in § 17-14-1, within two (2) business days of the final date for filing endorsements, the secretary of state for statewide candidates and the local board for general assembly and local candidates shall prepare nomination papers for each person who has filed a declaration of candidacy as provided in § 17-14-1.',
  PAPERS_PREPARED_FROM,
);
const WITHDRAWAL = gl(
  SECTION_17_14_15,
  '17-14-15',
  'The certificate of withdrawal shall be filed in the office where the nomination papers were filed within the time prescribed by § 17-14-13 for filing objections to nomination papers',
  IN_FORCE_BY,
);
/** The filing-day rule of the election code. */
export const RI_COURT_LAST_DAY_RULE = gl(
  SECTION_17_1_7,
  '17-1-7',
  'If any filing deadline falls on a Saturday, Sunday, or holiday, the deadline shall be construed to fall on the next subsequent business day',
  IN_FORCE_BY,
);

/** A party nomination to a town office: fifty signers (§ 17-14-7(h)); an independent: not stated. */
const PARTY_SIGNERS = gl(
  SECTION_17_14_7,
  '17-14-7(h)',
  'The nomination papers of a candidate for party nomination for other offices covered by § 17-15-7, or for the election of delegates or for unendorsed party committee candidates, shall be signed, in the aggregate, by fifty (50) voters.',
  IN_FORCE_BY,
);

const LOCAL_BOARD =
  'The local board of canvassers of the city or town where the candidate is registered to vote';

/** The parties of each primary: the Democratic and Republican parties (the statewide family's). */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

function assertServed(year: number, what: string): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE} courts: no ${what} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** The eighth Tuesday before the general election: the day the deadlines count from. */
function primaryTuesday(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -56);
}

/** The primary: the eighth Tuesday, or the Wednesday after it when it follows Labor Day. */
export function riCourtPrimaryDate(year: number): IsoDate {
  assertServed(year, 'primary');
  const tuesday = primaryTuesday(year);
  const rule = selectVersion(PRIMARY, tuesday);
  const dayAfterLaborDay = addDays(nthWeekdayOfMonth(year, 9, MONDAY, 1), 1);
  return rule.laborDayWednesday && tuesday === dayAfterLaborDay ? addDays(tuesday, 1) : tuesday;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== RI_COURT_PROBATE) {
    throw new RangeError(`${STATE} courts: unknown schedule ${office.schedule}`);
  }
  assertServed(year, 'contest');
  if (year % 2 !== 0) {
    return [];
  }
  const citation = selectVersion(PRIMARY, primaryTuesday(year)).citation;
  const date = riCourtPrimaryDate(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date,
      kind: 'primary',
      party,
      dateCitation: citation,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: LOCAL_ELECTION_DAY,
      electsOutright: false,
    },
  ];
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A filing deadline, moved off a Saturday, Sunday or holiday (§ 17-1-7). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

/** The business day `n` business days after `date`. */
function businessDaysAfter(date: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  let day = date;
  let left = n;
  while (left > 0) {
    day = addDays(day, 1);
    if (isBusinessDay(day, holidays(yearOf(day)))) {
      left -= 1;
    }
  }
  return day;
}

/** The declaration period: the last Monday, Tuesday and Wednesday in June that are all in June. */
function declarationPeriod(year: number): { opens: IsoDate; closes: IsoDate } {
  const closes = nthWeekdayOfMonth(year, 6, WEDNESDAY, -1);
  return { opens: addDays(closes, -2), closes };
}

const FOUR_PM_TIME = '16:00';

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== RI_COURT_PROBATE_TRACKS) {
    throw new RangeError(`${STATE} courts: unknown track set ${office.trackSet}`);
  }
  const kind: TrackKind | null =
    contest.kind === 'primary'
      ? 'party_primary'
      : contest.kind === 'general'
        ? 'independent'
        : null;
  if (kind === null) {
    return [];
  }
  const year = yearOf(contest.date);
  assertServed(year, office.trackSet);
  const period = declarationPeriod(year);
  const closes = lastDay(period.closes, holidays, DECLARATION_PERIOD);
  // The deadlines count from the eighth Tuesday even when the primary is held the next day
  // (§ 17-15-1 as P.L. 2026, ch. 13 left it).
  const papersDue = lastDay(addDays(primaryTuesday(year), -60), holidays, PAPERS_DUE);
  // A local candidate withdraws by the objections' day: the next business day after the papers'
  // last day (§§ 17-14-13, 17-14-15).
  const withdrawal = computed(businessDaysAfter(papersDue.value, 1, holidays), WITHDRAWAL);
  // The papers are prepared within two business days of the last day for endorsements, the second
  // day after the declarations close (§§ 17-12-4, 17-14-4(a)).
  const endorsements = addDays(closes.value, 2);
  const petitionOpens =
    contest.date >= PAPERS_PREPARED_FROM
      ? computed(businessDaysAfter(endorsements, 2, holidays), PAPERS_PREPARED)
      : null;
  // § 17-14-7 states no count for an independent candidate for a town office.
  const signatures: Computed<SignatureRule> | null =
    kind === 'party_primary' ? computed({ kind: 'fixed', count: 50 }, PARTY_SIGNERS) : null;
  return [
    {
      track: kind,
      opensOn: computed(period.opens, DECLARATION_PERIOD),
      closesOn: closes,
      closesTime: computed(FOUR_PM_TIME, FOUR_PM),
      petitionOpens,
      petitionDue: papersDue,
      // Declaration and nomination papers only; chapter 17-14 charges no filing fee.
      fee: computed({ kind: 'none' }, DECLARATION_PERIOD),
      signatures,
      alternatives: [],
      whereToFile: computed(LOCAL_BOARD, WHERE_TO_FILE),
      withdrawalDeadline: withdrawal,
    },
  ];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const RUN_PLAN_FROM: IsoDate = PAPERS_PREPARED_FROM;

const PAPERS_FILED_AFTER_DECLARATION: Note = {
  quote: PAPERS_DUE.quote,
  sourceUrl: SECTION_17_14_11,
  ruleCitation: 'R.I. Gen. Laws § 17-14-11(a)',
};

function steps(): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
    note: Note | null = null,
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note,
  });
  // The declaration closes in June with the local board; the nomination papers the local board
  // prepares after it are the last paper filed, with the local board.
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'petition_due', [], PAPERS_FILED_AFTER_DECLARATION),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !RI_COURT_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    track === null ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: steps(),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** Rhode Island's courts family: a town's elected judge of probate on the biennial November election. */
export const riCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: RI_COURT_SCHEDULES,
  trackSets: RI_COURT_TRACK_SETS,
  runPlanOfficeTypes: RI_COURT_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // §§ 17-22-5 and 17-22-6 have the state board certify "immediately" once the count is done, and
  // § 17-15-31 waits on the recount period; none gives a computable day.
  certificationDate: () => null,
  runPlan,
};
