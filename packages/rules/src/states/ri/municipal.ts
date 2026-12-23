// Rhode Island's municipal family part (D-950): city and town offices chosen at the biennial
// November election of the even years (R.I. Gen. Laws § 17-18-5) after the September party primary
// that nominates mayors, council members and the other city and town officials (§§ 17-15-1,
// 17-15-7). A four-year office takes the schedule of the years it is elected in. Candidates declare
// in the last Monday, Tuesday and Wednesday of June (§ 17-14-1) with the local board, and file their
// nomination papers with it on the sixtieth day before the primary (§ 17-14-11(a)); the signatures
// a city office needs depend on the city (§ 17-14-7(f)), so each city with its own count has its
// own track set. A filing deadline on a Saturday, Sunday or holiday falls on the next business day
// (§ 17-1-7, D-330).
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

/** Partisan offices elected every even year: the party primaries and the November election. */
export const RI_MUNI_PARTISAN = 'ri_muni_partisan';
/** Partisan four-year offices elected in 2022 and every fourth year after it. */
export const RI_MUNI_PARTISAN_2022 = 'ri_muni_partisan_2022';
/** Partisan four-year offices elected in 2024 and every fourth year after it. */
export const RI_MUNI_PARTISAN_2024 = 'ri_muni_partisan_2024';
/** Nonpartisan offices elected every even year: the November election only. */
export const RI_MUNI_NONPARTISAN = 'ri_muni_nonpartisan';
/** Nonpartisan four-year offices elected in 2022 and every fourth year after it. */
export const RI_MUNI_NONPARTISAN_2022 = 'ri_muni_nonpartisan_2022';
/** Nonpartisan four-year offices elected in 2024 and every fourth year after it. */
export const RI_MUNI_NONPARTISAN_2024 = 'ri_muni_nonpartisan_2024';

/** A town office or a city ward office, partisan: 50 signers for a party nomination (§ 17-14-7(h)). */
export const RI_MUNI_PARTISAN_TRACKS = 'ri_muni_partisan';
/** A partisan office of a city at large: 200 signers (§ 17-14-7(f)). */
export const RI_MUNI_CITY_PARTISAN = 'ri_muni_city_partisan';
/** A partisan office of Providence at large: 500 signers (§ 17-14-7(f)). */
export const RI_MUNI_PROVIDENCE_PARTISAN = 'ri_muni_providence_partisan';
/** A nonpartisan town or ward office: no signature count is stated for it. */
export const RI_MUNI_NONPARTISAN_TRACKS = 'ri_muni_nonpartisan';
/** A nonpartisan office of a city at large: 200 signers (§ 17-14-7(f)). */
export const RI_MUNI_CITY_NONPARTISAN = 'ri_muni_city_nonpartisan';
/** A nonpartisan office of Newport at large: 100 signers (§ 17-14-7(f)). */
export const RI_MUNI_NEWPORT_NONPARTISAN = 'ri_muni_newport_nonpartisan';
/** A citywide nonpartisan office of Woonsocket: 100 signers (§ 17-14-7(f)). */
export const RI_MUNI_WOONSOCKET_NONPARTISAN = 'ri_muni_woonsocket_nonpartisan';

// A placeholder with no established council cycle or nomination method.
export const RI_MUNI_UNRESOLVED = 'ri_muni_unresolved';

export const RI_MUNI_SCHEDULES: readonly string[] = [
  RI_MUNI_PARTISAN,
  RI_MUNI_PARTISAN_2022,
  RI_MUNI_PARTISAN_2024,
  RI_MUNI_NONPARTISAN,
  RI_MUNI_NONPARTISAN_2022,
  RI_MUNI_NONPARTISAN_2024,
  RI_MUNI_UNRESOLVED,
];

export const RI_MUNI_TRACK_SETS: readonly string[] = [
  RI_MUNI_PARTISAN_TRACKS,
  RI_MUNI_CITY_PARTISAN,
  RI_MUNI_PROVIDENCE_PARTISAN,
  RI_MUNI_NONPARTISAN_TRACKS,
  RI_MUNI_CITY_NONPARTISAN,
  RI_MUNI_NEWPORT_NONPARTISAN,
  RI_MUNI_WOONSOCKET_NONPARTISAN,
  RI_MUNI_UNRESOLVED,
];

/** The office types whose run plan this part answers: those the fragment has offices of. */
export const RI_MUNI_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'mayor',
  'city-council',
  'township-board',
  'township-officer',
];

const STATUTES = 'https://webserver.rilegislature.gov/Statutes/TITLE17';
const SECTION_17_1_7 = `${STATUTES}/17-1/17-1-7.htm`;
const SECTION_17_14_1 = `${STATUTES}/17-14/17-14-1.htm`;
const SECTION_17_14_4 = `${STATUTES}/17-14/17-14-4.htm`;
const SECTION_17_14_7 = `${STATUTES}/17-14/17-14-7.htm`;
const SECTION_17_14_11 = `${STATUTES}/17-14/17-14-11.htm`;
const SECTION_17_14_15 = `${STATUTES}/17-14/17-14-15.htm`;
const SECTION_17_15_1 = `${STATUTES}/17-15/17-15-1.htm`;
const SECTION_17_18_5 = `${STATUTES}/17-18/17-18-5.htm`;

/**
 * Texts the module serves from 2022 whose quoted words were in force on this day and are unchanged
 * since; the day each first took effect was not read.
 */
const IN_FORCE_BY: IsoDate = '2021-01-01';
/** P.L. 2019, ch. 202, § 3: the eighth-Tuesday primary takes effect on 1 January 2020. */
const EIGHTH_TUESDAY_FROM: IsoDate = '2020-01-01';
/** P.L. 2026, ch. 13 and 14, effective on passage, 20 April 2026: the Wednesday after Labor Day. */
export const RI_MUNI_LABOR_DAY_RULE_FROM: IsoDate = '2026-04-20';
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
    validFrom: RI_MUNI_LABOR_DAY_RULE_FROM,
    validTo: null,
    rule: {
      laborDayWednesday: true,
      citation: gl(
        SECTION_17_15_1,
        '17-15-1',
        `${EIGHTH_TUESDAY_QUOTE} Provided, however, that if the eighth Tuesday is the day after Labor Day, then the primary election shall be held on the next day, the Wednesday, and in such occurrence, the dates for the primary candidate nomination, challenge, objection, hearing, withdrawal, vacancy, and certification processes established by §§ 17-14-11, 17-14-12, 17-15-38, and 17-19-7, including any ensuing statutory deadlines tied to those dates, shall be calculated as if the primary election were still held on the Tuesday.`,
        RI_MUNI_LABOR_DAY_RULE_FROM,
      ),
    },
  },
];

/** The biennial November election of city and town officers. */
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
export const RI_MUNI_LAST_DAY_RULE = gl(
  SECTION_17_1_7,
  '17-1-7',
  'If any filing deadline falls on a Saturday, Sunday, or holiday, the deadline shall be construed to fall on the next subsequent business day',
  IN_FORCE_BY,
);

const CITY_AT_LARGE_QUOTE =
  'The nomination papers of a candidate for party nomination or an independent candidate for any local office to be filled by the voters of any city at large shall be signed, in the aggregate, by at least two hundred (200) voters of the city';

/** The signers each track set's nomination papers need, by track; absent: not stated (null). */
type Signers = { readonly count: number; readonly paragraph: string; readonly quote: string };
const CITY_AT_LARGE: Signers = { count: 200, paragraph: '(f)', quote: CITY_AT_LARGE_QUOTE };
const SIGNERS: Readonly<Record<string, Partial<Record<TrackKind, Signers>>>> = {
  [RI_MUNI_PARTISAN_TRACKS]: {
    party_primary: {
      count: 50,
      paragraph: '(h)',
      quote:
        'The nomination papers of a candidate for party nomination for other offices covered by § 17-15-7, or for the election of delegates or for unendorsed party committee candidates, shall be signed, in the aggregate, by fifty (50) voters.',
    },
  },
  [RI_MUNI_CITY_PARTISAN]: { party_primary: CITY_AT_LARGE, independent: CITY_AT_LARGE },
  [RI_MUNI_PROVIDENCE_PARTISAN]: {
    party_primary: {
      count: 500,
      paragraph: '(f)',
      quote:
        'and provided, further that in the city of Providence, at least five hundred (500) signatures shall be required.',
    },
    independent: {
      count: 500,
      paragraph: '(f)',
      quote:
        'and provided, further that in the city of Providence, at least five hundred (500) signatures shall be required.',
    },
  },
  [RI_MUNI_NONPARTISAN_TRACKS]: {},
  [RI_MUNI_CITY_NONPARTISAN]: { nonpartisan: CITY_AT_LARGE },
  [RI_MUNI_NEWPORT_NONPARTISAN]: {
    nonpartisan: {
      count: 100,
      paragraph: '(f)',
      quote:
        'provided that in the city of Newport, for at-large candidates or candidates for school committee, at least one hundred (100) signatures shall be required',
    },
  },
  [RI_MUNI_WOONSOCKET_NONPARTISAN]: {
    nonpartisan: {
      count: 100,
      paragraph: '(f)',
      quote:
        'provided, further, that in the city of Woonsocket, for candidates for citywide nonpartisan office, including city council, mayor, and candidates for school committee, if elected, at least one hundred (100) signatures shall be required',
    },
  },
};

const PARTISAN_TRACK_SETS: ReadonlySet<string> = new Set([
  RI_MUNI_PARTISAN_TRACKS,
  RI_MUNI_CITY_PARTISAN,
  RI_MUNI_PROVIDENCE_PARTISAN,
]);

const LOCAL_BOARD =
  'The local board of canvassers of the city or town where the candidate is registered to vote';

/** The parties of each primary: the Democratic and Republican parties (the statewide family's). */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

function assertServed(year: number, what: string): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE} municipal: no ${what} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

/** The eighth Tuesday before the general election: the day the deadlines count from. */
function primaryTuesday(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -56);
}

/** The primary: the eighth Tuesday, or the Wednesday after it when it follows Labor Day. */
export function riMuniPrimaryDate(year: number): IsoDate {
  assertServed(year, 'primary');
  const tuesday = primaryTuesday(year);
  const rule = selectVersion(PRIMARY, tuesday);
  const dayAfterLaborDay = addDays(nthWeekdayOfMonth(year, 9, MONDAY, 1), 1);
  return rule.laborDayWednesday && tuesday === dayAfterLaborDay ? addDays(tuesday, 1) : tuesday;
}

type Cycle = { readonly partisan: boolean; readonly first: number; readonly every: 2 | 4 };
const CYCLES: Readonly<Record<string, Cycle>> = {
  [RI_MUNI_PARTISAN]: { partisan: true, first: 2022, every: 2 },
  [RI_MUNI_PARTISAN_2022]: { partisan: true, first: 2022, every: 4 },
  [RI_MUNI_PARTISAN_2024]: { partisan: true, first: 2024, every: 4 },
  [RI_MUNI_NONPARTISAN]: { partisan: false, first: 2022, every: 2 },
  [RI_MUNI_NONPARTISAN_2022]: { partisan: false, first: 2022, every: 4 },
  [RI_MUNI_NONPARTISAN_2024]: { partisan: false, first: 2024, every: 4 },
};

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === RI_MUNI_UNRESOLVED) return [];
  const cycle = CYCLES[office.schedule];
  if (cycle === undefined) {
    throw new RangeError(`${STATE} municipal: unknown schedule ${office.schedule}`);
  }
  assertServed(year, 'contest');
  if ((year - cycle.first) % cycle.every !== 0) {
    return [];
  }
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: LOCAL_ELECTION_DAY,
    electsOutright: false,
  };
  if (!cycle.partisan) {
    return [general];
  }
  const citation = selectVersion(PRIMARY, primaryTuesday(year)).citation;
  const date = riMuniPrimaryDate(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date,
      kind: 'primary',
      party,
      dateCitation: citation,
      electsOutright: false,
    })),
    general,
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

function trackKindFor(trackSet: string, contest: ContestRef): TrackKind | null {
  if (PARTISAN_TRACK_SETS.has(trackSet)) {
    return contest.kind === 'primary'
      ? 'party_primary'
      : contest.kind === 'general'
        ? 'independent'
        : null;
  }
  return contest.kind === 'general' ? 'nonpartisan' : null;
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === RI_MUNI_UNRESOLVED) return [];
  const signersOf = SIGNERS[office.trackSet];
  if (signersOf === undefined) {
    throw new RangeError(`${STATE} municipal: unknown track set ${office.trackSet}`);
  }
  const kind = trackKindFor(office.trackSet, contest);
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
  const signers = signersOf[kind];
  const signatures: Computed<SignatureRule> | null =
    signers === undefined
      ? null
      : computed(
          { kind: 'fixed', count: signers.count },
          gl(SECTION_17_14_7, `17-14-7${signers.paragraph}`, signers.quote, IN_FORCE_BY),
        );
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

const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent', 'nonpartisan'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !RI_MUNI_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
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

/** Rhode Island's municipal family: city and town offices on the biennial November election. */
export const riMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: RI_MUNI_SCHEDULES,
  trackSets: RI_MUNI_TRACK_SETS,
  runPlanOfficeTypes: RI_MUNI_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // §§ 17-22-5 and 17-22-6 have the state board certify "immediately" once the count is done, and
  // § 17-15-31 waits on the recount period; none gives a computable day.
  certificationDate: () => null,
  runPlan,
};
