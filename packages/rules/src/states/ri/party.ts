// Rhode Island's party family part (D-318, D-950): the members of each party's ward committees and
// town committees, elected at the party primary of every even year (R.I. Gen. Laws §§ 17-12-6,
// 17-15-7(b)) on the eighth Tuesday before the general election, or the Wednesday when that Tuesday
// follows Labor Day (§ 17-15-1 as P.L. 2026, ch. 13 left it). Candidates declare in the last Monday,
// Tuesday and Wednesday in June (§§ 17-12-8(c), 17-14-1) with the local board; a candidate the
// committee does not endorse files nomination papers with fifty signatures on the sixtieth day
// before the primary (§§ 17-14-7(h), 17-14-11(a)), while the committee's endorsed slate needs no
// papers (§ 17-14-4.1). The endorsement is no filing track, so the candidate's own declaration and
// papers are the one party_primary track and the run plan's collect_signatures step quotes
// § 17-14-4.1 (08 PIPE-rules-api; 03b section 4.14). Only the party's voters elect the committees,
// so no other track exists. A filing deadline on a Saturday, Sunday or holiday falls on the next
// business day (§ 17-1-7, D-330).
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
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'RI';

/** The ward and town committee primaries of every even year. */
export const RI_PARTY_COMMITTEE = 'ri_party_committee';
/** The declaration of candidacy and nomination papers of a ward or town committee candidate. */
export const RI_PARTY_COMMITTEE_TRACKS = 'ri_party_committee';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

/**
 * Texts the part serves from 2022 whose quoted words were in force on this day and are unchanged
 * since; the day each first took effect was not read.
 */
const IN_FORCE_BY: IsoDate = '2021-01-01';
/** P.L. 2019, ch. 202, § 3: the eighth-Tuesday primary takes effect on 1 January 2020. */
const EIGHTH_TUESDAY_FROM: IsoDate = '2020-01-01';
/** P.L. 2026, ch. 13 and 14, effective on passage, 20 April 2026: the Wednesday after Labor Day. */
const LABOR_DAY_RULE_FROM: IsoDate = '2026-04-20';
/** P.L. 2024, ch. 122 and 123: § 17-14-4 as read, effective 1 January 2025. */
const PAPERS_PREPARED_FROM: IsoDate = '2025-01-01';

/** Days from the eighth Tuesday back to the nomination papers' due day (§ 17-14-11(a)). */
const PAPERS_DAYS_BEFORE_PRIMARY = 60;
/** Signatures an unendorsed committee candidate's papers need (§ 17-14-7(h)). */
const UNENDORSED_SIGNERS = 50;
const FOUR_PM = '16:00';

const STATUTES = 'https://webserver.rilegislature.gov/Statutes/TITLE17';
const SECTION_17_1_7 = `${STATUTES}/17-1/17-1-7.htm`;
const SECTION_17_12_8 = `${STATUTES}/17-12/17-12-8.htm`;
const SECTION_17_14_1 = `${STATUTES}/17-14/17-14-1.htm`;
const SECTION_17_14_4 = `${STATUTES}/17-14/17-14-4.htm`;
const SECTION_17_14_4_1 = `${STATUTES}/17-14/17-14-4.1.htm`;
const SECTION_17_14_7 = `${STATUTES}/17-14/17-14-7.htm`;
const SECTION_17_14_11 = `${STATUTES}/17-14/17-14-11.htm`;
const SECTION_17_14_13 = `${STATUTES}/17-14/17-14-13.htm`;
const SECTION_17_14_15 = `${STATUTES}/17-14/17-14-15.htm`;
const SECTION_17_15_1 = `${STATUTES}/17-15/17-15-1.htm`;
const SECTION_17_15_7 = `${STATUTES}/17-15/17-15-7.htm`;
const SECTION_17_15_29 = `${STATUTES}/17-15/17-15-29.htm`;

function gl(
  url: string,
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation: `R.I. Gen. Laws § ${section}`, sourceUrl: url, quote, validFrom, validTo };
}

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
    validFrom: LABOR_DAY_RULE_FROM,
    validTo: null,
    rule: {
      laborDayWednesday: true,
      citation: gl(
        SECTION_17_15_1,
        '17-15-1',
        `${EIGHTH_TUESDAY_QUOTE} Provided, however, that if the eighth Tuesday is the day after Labor Day, then the primary election shall be held on the next day, the Wednesday, and in such occurrence, the dates for the primary candidate nomination, challenge, objection, hearing, withdrawal, vacancy, and certification processes established by §§ 17-14-11, 17-14-12, 17-15-38, and 17-19-7, including any ensuing statutory deadlines tied to those dates, shall be calculated as if the primary election were still held on the Tuesday.`,
        LABOR_DAY_RULE_FROM,
      ),
    },
  },
];

/** The ward, town and district committees are elected at the primary. */
export const ELECTED_AT_PRIMARY = gl(
  SECTION_17_15_7,
  '17-15-7(b)',
  'At the primary elections the members of ward, town, and district committees of the respective political parties shall be elected.',
  IN_FORCE_BY,
);
/** The plurality at the primary elects (D-329). */
export const ELECTED_BY_PLURALITY = gl(
  SECTION_17_15_29,
  '17-15-29',
  'Where there is more than one person to be elected to a particular office or place, those persons equaling that number of officers to be elected to the office or place receiving the largest number of votes, although less than a majority of all the votes cast for all the candidates for the office or place, shall be declared nominated or elected, as the case may be, unless otherwise provided by existing law.',
  IN_FORCE_BY,
);
/** A committee candidate declares in the June period of § 17-14-1. */
export const COMMITTEE_DECLARATIONS = gl(
  SECTION_17_12_8,
  '17-12-8(c)',
  'Candidates for ward, town, or district committee members shall file declarations of candidacy biennially, in every even year, in accordance with § 17-14-1.',
  IN_FORCE_BY,
);
/** The declaration period. */
export const DECLARATION_PERIOD = gl(
  SECTION_17_14_1,
  '17-14-1',
  'During the last consecutive Monday, Tuesday, and Wednesday in June in the even years',
  IN_FORCE_BY,
);
/** The last day's hour. */
export const DECLARATION_HOUR = gl(
  SECTION_17_14_1,
  '17-14-1',
  'file a declaration of their candidacy not later than four o’clock (4:00) p.m. of the last day for the filing',
  IN_FORCE_BY,
);
/** Where a local candidate files. */
export const WHERE_TO_FILE = gl(
  SECTION_17_14_1,
  '17-14-1',
  'with the secretary of state for congressional and statewide general offices, or with the local board of the place of the candidate’s voting residence for general assembly, or state committee or senatorial and representative district committee, or with the appropriate local board for local officers',
  IN_FORCE_BY,
);
/** The nomination papers' due day and hour. */
export const PAPERS_DUE = gl(
  SECTION_17_14_11,
  '17-14-11(a)',
  'Each nomination paper for party and independent candidates shall be submitted before four o’clock (4:00) p.m. on the sixtieth (60th) day before the primary to the local board of the city or town where the signers appear to be voters',
  EIGHTH_TUESDAY_FROM,
);
/** The local board prepares the papers after the endorsements. */
export const PAPERS_PREPARED = gl(
  SECTION_17_14_4,
  '17-14-4(a)',
  'Upon receipt of the declarations referred to in § 17-14-1, within two (2) business days of the final date for filing endorsements, the secretary of state for statewide candidates and the local board for general assembly and local candidates shall prepare nomination papers for each person who has filed a declaration of candidacy as provided in § 17-14-1.',
  PAPERS_PREPARED_FROM,
);
/** An unendorsed committee candidate's papers need fifty signatures. */
export const UNENDORSED_SIGNATURES = gl(
  SECTION_17_14_7,
  '17-14-7(h)',
  'The nomination papers of a candidate for party nomination for other offices covered by § 17-15-7, or for the election of delegates or for unendorsed party committee candidates, shall be signed, in the aggregate, by fifty (50) voters.',
  IN_FORCE_BY,
);
/** The committee's endorsed slate needs no papers: the route beside the candidate's own. */
export const ENDORSED_SLATE = gl(
  SECTION_17_14_4_1,
  '17-14-4.1',
  'In the case of endorsed candidates for membership on all party committees, including state, town, city, district, or ward committees, nomination papers shall not be necessary. In this case, the filing of the endorsed slate of candidates by the particular committee shall be sufficient to nominate the candidates. All nonendorsed candidates for membership on party committees shall be required to file declarations of candidacy and to obtain and file nomination papers in the same manner as other candidates for primary election.',
  IN_FORCE_BY,
);
/** Objections, and with them withdrawals, close the next business day after the papers' day. */
export const OBJECTIONS_DUE = gl(
  SECTION_17_14_13,
  '17-14-13',
  'All objections shall be filed in the office of the secretary of state or of the local board, as the case may be, by four o’clock (4:00) p.m. on the next business day after the last day fixed for filing nomination papers in the appropriate office as provided in this chapter.',
  IN_FORCE_BY,
);
/** A candidate withdraws within the time for objections. */
export const WITHDRAWAL = gl(
  SECTION_17_14_15,
  '17-14-15',
  'The certificate of withdrawal shall be filed in the office where the nomination papers were filed within the time prescribed by § 17-14-13 for filing objections to nomination papers',
  IN_FORCE_BY,
);
/** The filing-day rule of the election code. */
export const LAST_DAY_RULE = gl(
  SECTION_17_1_7,
  '17-1-7',
  'If any filing deadline falls on a Saturday, Sunday, or holiday, the deadline shall be construed to fall on the next subsequent business day',
  IN_FORCE_BY,
);

const LOCAL_BOARD =
  'The local board of canvassers of the city or town where the candidate is registered to vote';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE} party: no rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The eighth Tuesday before the general election: the day the deadlines count from. */
function primaryTuesday(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -56);
}

/**
 * The day of the party primaries of an even `year`: the eighth Tuesday before the general election
 * or, from P.L. 2026, ch. 13, the next day when that Tuesday is the day after Labor Day.
 */
export function committeePrimary(year: number): IsoDate {
  const tuesday = primaryTuesday(year);
  const rule = selectVersion(PRIMARY, tuesday);
  const dayAfterLaborDay = addDays(nthWeekdayOfMonth(year, 9, MONDAY, 1), 1);
  return rule.laborDayWednesday && tuesday === dayAfterLaborDay ? addDays(tuesday, 1) : tuesday;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== RI_PARTY_COMMITTEE) {
    throw new RangeError(`${STATE} party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  // One contest; the pipeline gives it the party of the office's party jurisdiction. The plurality
  // elects the committee members (§ 17-15-29, D-329).
  return [
    {
      date: committeePrimary(year),
      kind: 'primary',
      party: null,
      dateCitation: selectVersion(PRIMARY, primaryTuesday(year)).citation,
      electsOutright: true,
    },
  ];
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

/** A committee candidate's declaration and nomination papers (§§ 17-12-8(c), 17-14-1, 17-14-11). */
function committeeTrack(year: number, holidays: StateHolidays): TrackOut {
  // The last Monday, Tuesday and Wednesday that are all in June: the period closes on the last
  // Wednesday in June, from the 24th to the 30th.
  const closesDay = nthWeekdayOfMonth(year, 6, WEDNESDAY, -1);
  const closes = lastDay(closesDay, holidays, DECLARATION_PERIOD);
  // The deadlines count from the eighth Tuesday even when the primary is held the next day
  // (§ 17-15-1 as P.L. 2026, ch. 13 left it).
  const papersDue = lastDay(
    addDays(primaryTuesday(year), -PAPERS_DAYS_BEFORE_PRIMARY),
    holidays,
    PAPERS_DUE,
  );
  // The local board keeps a ward or town committee candidate's papers (§ 17-14-11(b)), so
  // objections and withdrawals close at the local board on the next business day (§§ 17-14-13,
  // 17-14-15).
  const withdrawal = computed(businessDaysAfter(papersDue.value, 1, holidays), WITHDRAWAL);
  // The final date for filing endorsements is the state committee's, the second day after the
  // last declaration day (§ 17-12-4); the papers are prepared within two business days of it.
  const endorsements = addDays(closes.value, 2);
  const petitionOpens =
    `${String(year)}-01-01` >= PAPERS_PREPARED_FROM
      ? computed(businessDaysAfter(endorsements, 2, holidays), PAPERS_PREPARED)
      : null;
  return {
    track: 'party_primary',
    opensOn: computed(addDays(closesDay, -2), DECLARATION_PERIOD),
    closesOn: closes,
    closesTime: computed(FOUR_PM, DECLARATION_HOUR),
    petitionOpens,
    petitionDue: papersDue,
    // Declaration and nomination papers only; chapter 17-14 charges no filing fee.
    fee: computed({ kind: 'none' }, DECLARATION_PERIOD),
    signatures: computed({ kind: 'fixed', count: UNENDORSED_SIGNERS }, UNENDORSED_SIGNATURES),
    alternatives: [],
    whereToFile: computed(LOCAL_BOARD, WHERE_TO_FILE),
    withdrawalDeadline: withdrawal,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== RI_PARTY_COMMITTEE_TRACKS) {
    throw new RangeError(`${STATE} party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  if (contest.kind !== 'primary' || year % 2 !== 0 || contest.date !== committeePrimary(year)) {
    return [];
  }
  return [committeeTrack(year, holidays)];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  citation: Citation | null = null,
): RunPlanTemplateStep {
  return {
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: citation === null ? null : note(citation),
  };
}

/**
 * The run plan of a ward or town committee candidate: the seven generic steps with their generic
 * `when` and form kinds; collect_signatures quotes § 17-14-4.1 (the committee's endorsed slate
 * needs no papers), and file_paperwork is anchored on the papers' due day, quoting § 17-14-11(a):
 * the papers filed with the local board after the June declaration are the last paper filed.
 */
const COMMITTEE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], ENDORSED_SLATE),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'petition_due', [], PAPERS_DUE),
    step('confirm_on_ballot', 'always', null, []),
  ],
  // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || track !== 'party_primary' || on < SERVED_FROM) {
    return null;
  }
  return COMMITTEE_PLAN;
}

export const riPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [RI_PARTY_COMMITTEE],
  trackSets: [RI_PARTY_COMMITTEE_TRACKS],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => {
    if (office.schedule !== RI_PARTY_COMMITTEE) {
      throw new RangeError(`${STATE} party: unknown schedule ${office.schedule}`);
    }
    assertServed(yearOf(contest.date));
    // The local board issues the certificates of election to party office once the recount period
    // has run (§ 17-15-30): no day the code fixes (D-322).
    return null;
  },
  runPlan,
};
