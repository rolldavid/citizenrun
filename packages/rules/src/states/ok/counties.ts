// Oklahoma's counties family part (D-950, D-951): the contests, filing tracks and run plans of the
// county offices and district attorneys the fragment writes. Each recognized party nominates at
// the June primary, a runoff primary in August follows when no candidate has a majority, and the
// November general election elects (D-322). Which even years an office is elected in follows from
// its template's stagger groups (PIPE-expand step 8); the county commissioners, one entry per
// district, are elected in the years their template key gives (D-894). Party and independent
// candidates file in the same April filing period, with a fixed fee or a petition in lieu of it;
// a day of the period that falls on a Saturday, Sunday or state holiday moves to the next business
// day (D-330). The code counts no written-in name, so no write-in track is given. The board of
// county commissioners sets county pay within statutory limits and increments that depend on the
// county's assessed valuation, so the template's `county_pay` is local and this part gives no
// `countyPay` (D-317).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
  isBusinessDay,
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
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const OK_COUNTY_PARTISAN = 'ok_county_partisan';

const STATE = 'OK';

// The Oklahoma Statutes as the Legislature publishes them, the session law that moved the primary
// and the filing period, and the State Election Board's own filing packets.
const TITLE_19 = 'https://oklegislature.gov/OK_Statutes/CompleteTitles/os19.pdf';
const TITLE_26 = 'https://oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf';
const SB_375_2023 = 'https://www.oklegislature.gov/cf_pdf/2023-24%20ENR/SB/SB375%20ENR.PDF';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
/** Laws 2023, c. 329 (SB 375), emergency effective June 6, 2023, moved the primary and the period. */
const SB_375_FROM: IsoDate = '2023-06-06';
const BEFORE_SB_375: IsoDate = '2023-06-05';
const SB_375_FIRST_YEAR = 2024;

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

// The election dates (26 O.S. §§ 1-101 to 1-103).
const PRIMARY_BEFORE_SB_375 = cite(
  '26 O.S. § 1-102, before Laws 2023, c. 329',
  SB_375_2023,
  'A Primary Election shall be held on the last third Tuesday in June of each even-numbered year',
  SERVED_FROM,
  BEFORE_SB_375,
);
const PRIMARY = cite(
  '26 O.S. § 1-102',
  TITLE_26,
  'A Primary Election shall be held on the third Tuesday in June of each even-numbered year',
  SB_375_FROM,
);
const RUNOFF_PRIMARY = cite(
  '26 O.S. § 1-103',
  TITLE_26,
  'the two candidates receiving the highest number of votes at such election shall be placed on the official ballot as candidates for such nomination at a Runoff Primary Election to be held on the fourth Tuesday of August in the same year',
  SERVED_FROM,
);
const GENERAL_ELECTION = cite(
  '26 O.S. § 1-101',
  TITLE_26,
  'On the first Tuesday succeeding the first Monday of November, 1976, and every four (4) years thereafter, a General Election shall be held',
  SERVED_FROM,
);

// The county commissioners' years (19 O.S. § 131(C)): districts one and three from 1990, district
// two from 1996, each every four years.
const COMMISSIONERS_ONE_AND_THREE = cite(
  '19 O.S. § 131(C)',
  TITLE_19,
  'At the general election to be held in November 1990, and each four (4) years thereafter, there shall be elected in each county of the state two county commissioners, one from the first county commissioner district and one from the third county commissioner district',
  SERVED_FROM,
);
const COMMISSIONER_TWO = cite(
  '19 O.S. § 131(C)',
  TITLE_19,
  'At the general election to be held in November 1996, and each four (4) years thereafter, there shall be elected in each county of the state, one county commissioner from the second county commissioner district',
  SERVED_FROM,
);
const FOUR_YEARS = 4;

type KeyCycle = { readonly first: number; readonly citation: Citation };

/** The commissioner entries of the fragment, by template key, with the years § 131(C) gives them. */
const COMMISSIONER_CYCLES: ReadonlyMap<string, KeyCycle> = new Map([
  ['county-commissioner-district-1', { first: 1990, citation: COMMISSIONERS_ONE_AND_THREE }],
  ['county-commissioner-district-2', { first: 1996, citation: COMMISSIONER_TWO }],
  ['county-commissioner-district-3', { first: 1990, citation: COMMISSIONERS_ONE_AND_THREE }],
]);

// The filing period (26 O.S. § 5-110): the first Wednesday of April from SB 375, the second before
// it, from 8:00 a.m. to 5:00 p.m. on the next Friday; a day on a Saturday, Sunday or state holiday
// moves to the next business day (§ 3-101).
const FILING_BEFORE_SB_375 = cite(
  '26 O.S. § 5-110, before Laws 2023, c. 329',
  SB_375_2023,
  'no earlier than 8:00 a.m. on the second first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday',
  SERVED_FROM,
  BEFORE_SB_375,
);
const FILING = cite(
  '26 O.S. § 5-110',
  TITLE_26,
  'Declarations of Candidacy provided herein must be filed with the secretary of the appropriate election board no earlier than 8:00 a.m. on the first Wednesday of April of any even-numbered year and no later than 5:00 p.m. on the next succeeding Friday.',
  SB_375_FROM,
);
const FEE_COUNTY = cite(
  '26 O.S. § 5-112(A)(2)(i)',
  TITLE_26,
  'for candidates for county office, Three Hundred Dollars ($300.00)',
  SERVED_FROM,
);
const FEE_DISTRICT_ATTORNEY = cite(
  '26 O.S. § 5-112(A)(2)(h)',
  TITLE_26,
  'for candidates for District Attorney, Five Hundred Dollars ($500.00)',
  SERVED_FROM,
);
const PETITION_IN_LIEU = cite(
  '26 O.S. § 5-112(A)(1)',
  TITLE_26,
  "A petition supporting a candidate's filing signed by not fewer than two percent (2%) of the number of registered voters in the district, county or state, as appropriate for the office sought",
  SERVED_FROM,
);
const WHERE_COUNTY = cite(
  '26 O.S. § 5-103',
  TITLE_26,
  'Candidates for county office shall file Declarations of Candidacy with the secretary of the county election board in the county in which said candidates seek election.',
  SERVED_FROM,
);
const WHERE_DISTRICT_ATTORNEY = cite(
  '19 O.S. § 215.1',
  TITLE_19,
  'Filing for said office shall be accomplished by filing with the State Election Board.',
  SERVED_FROM,
);
const WITHDRAWAL_PRIMARY = cite(
  '26 O.S. § 5-115',
  TITLE_26,
  'shall be filed on or before 5:00 p.m. on the second business day following the close of the filing period prescribed by law',
  SERVED_FROM,
);
const WITHDRAWAL_GENERAL = cite(
  '26 O.S. § 5-116.1',
  TITLE_26,
  'shall be filed on or before 5:00 p.m. on the Friday following the date of the Runoff Primary Election',
  SERVED_FROM,
);
const RECOGNIZED_PARTY = cite(
  '26 O.S. § 5-104',
  TITLE_26,
  'Candidates may file for the nomination of a political party only if said party is recognized by the laws of the State of Oklahoma.',
  SERVED_FROM,
);
const PETITION_WITH_DECLARATION = cite(
  '26 O.S. § 5-112(A)',
  TITLE_26,
  'A declaration of candidacy must be accompanied by:',
  SERVED_FROM,
);
/** The filing period runs from a Wednesday to the next Friday. */
const WEDNESDAY_TO_FRIDAY = FRIDAY - WEDNESDAY;
/** The close of filing is followed by two business days for a primary withdrawal (§ 5-115). */
const WITHDRAWAL_BUSINESS_DAYS = 2;
/** The general election withdrawal is the Friday after the Tuesday runoff primary (§ 5-116.1). */
const TUESDAY_TO_FRIDAY = FRIDAY - TUESDAY;
const PERCENT_OF_REGISTERED = 2;
const COUNTY_FEE_CENTS = 30_000;
const DISTRICT_ATTORNEY_FEE_CENTS = 50_000;

/**
 * The recognized political parties, each nominating at its own primary and runoff primary: the
 * State Election Board's notices for 2022 and 2023, 2024 and 2025, and 2026 and 2027 name the
 * Democratic, Libertarian and Republican parties.
 */
const PRIMARY_PARTIES = ['democratic', 'libertarian', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ok counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (id !== OK_COUNTY_PARTISAN) {
    throw new RangeError(`ok counties: unknown ${kind} ${id}`);
  }
}

/** The primary of an even year: the last Tuesday in June before SB 375, the third from it. */
function primaryOf(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  return year < SB_375_FIRST_YEAR
    ? { date: nthWeekdayOfMonth(year, 6, TUESDAY, -1), citation: PRIMARY_BEFORE_SB_375 }
    : { date: nthWeekdayOfMonth(year, 6, TUESDAY, 3), citation: PRIMARY };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertKnown(office.schedule, 'schedule');
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const keyed = COMMISSIONER_CYCLES.get(office.templateKey);
  if (keyed !== undefined && (year - keyed.first) % FOUR_YEARS !== 0) {
    return [];
  }
  const primary = primaryOf(year);
  const runoff = nthWeekdayOfMonth(year, 8, TUESDAY, 4);
  const byParty = (date: IsoDate, kind: 'primary' | 'primary_runoff', citation: Citation) =>
    PRIMARY_PARTIES.map((party): ContestOut => ({
      date,
      kind,
      party,
      dateCitation: citation,
      electsOutright: false,
    }));
  return [
    ...byParty(primary.date, 'primary', primary.citation),
    ...byParty(runoff, 'primary_runoff', RUNOFF_PRIMARY),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      // A commissioner's general cites the section that gives its district's years (D-894).
      dateCitation: keyed?.citation ?? GENERAL_ELECTION,
      electsOutright: false,
    },
  ];
}

type FilingPeriod = {
  readonly opensOn: IsoDate;
  readonly closesOn: IsoDate;
  readonly citation: Citation;
};

/** The April filing period of `year`, each end moved off a non-business day (§ 3-101). */
function filingPeriod(year: number, holidays: StateHolidays): FilingPeriod {
  const before = year < SB_375_FIRST_YEAR;
  const wednesday = nthWeekdayOfMonth(year, 4, WEDNESDAY, before ? 2 : 1);
  const calendar = holidays(year);
  return {
    opensOn: roll(wednesday, 'next_business_day', calendar),
    closesOn: roll(addDays(wednesday, WEDNESDAY_TO_FRIDAY), 'next_business_day', calendar),
    citation: before ? FILING_BEFORE_SB_375 : FILING,
  };
}

/** The `n`th business day after `d`. */
function businessDaysAfter(d: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  let date = d;
  for (let left = n; left > 0;) {
    date = addDays(date, 1);
    if (isBusinessDay(date, holidays(Number(date.slice(0, 4))))) {
      left -= 1;
    }
  }
  return date;
}

function isDistrictAttorney(office: OfficeRef): boolean {
  return office.officeTypeId === 'district-attorney';
}

/**
 * One filer's track in the April period: the declaration with the fee of § 5-112(A)(2), or the
 * petition of § 5-112(A)(1) in its place, filed with the county election board's secretary or, for
 * a district attorney, the State Election Board.
 */
function filerTrack(
  track: 'party_primary' | 'independent',
  office: OfficeRef,
  period: FilingPeriod,
  withdrawal: Computed<IsoDate>,
): TrackOut {
  const attorney = isDistrictAttorney(office);
  return {
    track,
    opensOn: computed(period.opensOn, period.citation),
    closesOn: computed(period.closesOn, period.citation),
    closesTime: computed('17:00', period.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: attorney
      ? computed({ kind: 'fixed', cents: DISTRICT_ATTORNEY_FEE_CENTS }, FEE_DISTRICT_ATTORNEY)
      : computed({ kind: 'fixed', cents: COUNTY_FEE_CENTS }, FEE_COUNTY),
    signatures: computed({ kind: 'none' }, attorney ? FEE_DISTRICT_ATTORNEY : FEE_COUNTY),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_registered', percent: PERCENT_OF_REGISTERED },
          PETITION_IN_LIEU,
        ),
      },
    ],
    whereToFile: attorney
      ? computed('The Secretary of the State Election Board', WHERE_DISTRICT_ATTORNEY)
      : computed('The secretary of the county election board', WHERE_COUNTY),
    withdrawalDeadline: withdrawal,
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
  if (year % 2 !== 0) {
    return [];
  }
  const period = filingPeriod(year, holidays);
  if (contest.kind === 'primary') {
    const withdrawal = businessDaysAfter(period.closesOn, WITHDRAWAL_BUSINESS_DAYS, holidays);
    return [filerTrack('party_primary', office, period, computed(withdrawal, WITHDRAWAL_PRIMARY))];
  }
  if (contest.kind === 'general') {
    const runoff = nthWeekdayOfMonth(year, 8, TUESDAY, 4);
    const withdrawal = addDays(runoff, TUESDAY_TO_FRIDAY);
    return [filerTrack('independent', office, period, computed(withdrawal, WITHDRAWAL_GENERAL))];
  }
  // A runoff primary takes no filing.
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when` and form kinds.
// The petition in lieu of the fee goes in with the declaration, so its step is anchored on the
// close of filing. No section read gives the campaign-finance registration a deadline, so the plan
// has no register_committee step.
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

function runPlanFor(filer: 'party_primary' | 'independent', attorney: boolean): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'party_primary' ? note(RECOGNIZED_PARTY) : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'closes_on',
        ['petition'],
        note(PETITION_WITH_DECLARATION),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step(
        'pay_filing_fee',
        'fee',
        'closes_on',
        [],
        note(attorney ? FEE_DISTRICT_ATTORNEY : FEE_COUNTY),
      ),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        note(attorney ? WHERE_DISTRICT_ATTORNEY : WHERE_COUNTY),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: every type the fragment writes. */
export const OK_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'sheriff',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
  'district-attorney',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    on < SERVED_FROM ||
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(OK_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)
  ) {
    return null;
  }
  return runPlanFor(filer, officeTypeId === 'district-attorney');
}

export const okCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [OK_COUNTY_PARTISAN],
  trackSets: [OK_COUNTY_PARTISAN],
  runPlanOfficeTypes: OK_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The packets publish the certification days, but no canvass section has been read, so no date
  // is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
