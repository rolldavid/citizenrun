// Kentucky's municipal family part (D-950): the elections of the mayors and legislative bodies of
// the state's cities, of the Louisville/Jefferson County consolidated local government and of the
// Lexington-Fayette urban county government.
//
// City officers are elected at the regular election in November of an even-numbered year. A city's
// elections are partisan unless its legislative body chose nonpartisan city elections by ordinance
// (KRS 83A.050(1)), a local exception left to notices (D-330), as is a nonpartisan city's ordinance
// that forgoes the nonpartisan primary (KRS 83A.045(2)(b)). A legislative body member serves two
// years (KRS 83A.040(4)), so the body is elected at every regular election; a mayor serves four
// (KRS 83A.040(1)), in years each city set when it was first elected, so a mayor is elected only in
// the years of the office's result-derived cycle (D-923, D-942).
//
// A nonpartisan primary is held only when more than two candidates (twice the seats, for members
// elected at large) file (KRS 83A.170(6)): it is not a contest, and a nonpartisan
// candidate's papers are filed for the regular election by the primary's deadline.
//
// The consolidated local government's mayor and council are elected in nonpartisan elections from
// 2025 (KRS 67C.103(5), 67C.105(2)(a)). The urban county government's elections are set by its
// charter, which was read on no government host: its offices get the general election of their
// result-derived cycle and no filing track (D-923).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { kyLocalCertification } from '../statutory-certification.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  WEDNESDAY,
  firstWeekdayAfter,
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
  LocalTime,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** The State Board of Elections' 2022 election calendar. */
export const CALENDAR_2022 =
  'https://elect.ky.gov/Resources/Documents/2022%20Election%20Calendar.pdf';
/** The State Board of Elections' 2024 election calendar. */
export const CALENDAR_2024 =
  'https://elect.ky.gov/Resources/Documents/2024%20Election%20Calendar.pdf';
/** The State Board of Elections' 2026 election calendar. */
export const CALENDAR_2026 =
  'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar.pdf';
/** KRS 83A.045, partisan and nonpartisan city elections, on the Legislative Research Commission's host. */
export const KRS_83A_045 = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=53991';
/** KRS 83A.170, nonpartisan primaries. */
export const KRS_83A_170 = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=57011';
/** KRS 64.012, the county clerk's fees. */
export const KRS_64_012 = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=57720';
/** KRS 67C.105, the consolidated local government's mayor. */
export const KRS_67C_105 = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=55789';

/** Every even year: the two-year legislative bodies of the cities. */
export const KY_MUNI_BIENNIAL = 'ky_muni_biennial';
/** The cities' four-year mayors: elected only in the years of the office's derived cycle. */
export const KY_MUNI_QUADRENNIAL = 'ky_muni_quadrennial';
/** The consolidated local government's mayor and council: nonpartisan, from 2026, on a derived cycle. */
export const KY_MUNI_METRO = 'ky_muni_metro';
/** The urban county government's offices: the general election of the derived cycle only. */
export const KY_MUNI_URBAN_COUNTY = 'ky_muni_urban_county';
/** A partisan city office: the party primary's papers and an independent's petition. */
export const KY_MUNI_PARTISAN = 'ky_muni_partisan';
/** A nonpartisan city office: the nominating petition, filed by the primary's deadline. */
export const KY_MUNI_NONPARTISAN = 'ky_muni_nonpartisan';
/** A nonpartisan city office whose city waives the primary (KRS 83A.045(2)(b)): filed by early June. */
export const KY_MUNI_NONPARTISAN_NO_PRIMARY = 'ky_muni_nonpartisan_no_primary';
/** The urban county government's offices: no filing rule read on a government host. */
export const KY_MUNI_URBAN_COUNTY_FILING = 'ky_muni_urban_county_filing';

/** The parties that nominate by primary (KRS 83A.045(1)(a), KRS 118). */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;
/** The first year whose cited calendar the module holds. */
const FIRST_YEAR = 2022;
/** The first regular election of the consolidated local government's nonpartisan elections. */
const METRO_FIRST_YEAR = 2026;
const FOUR_PM: LocalTime = '16:00';

type CycleRule = {
  readonly primary: Citation;
  readonly general: Citation;
  /** The first day signatures may be affixed and papers filed. */
  readonly opens: Citation;
  /** The deadline of candidates who must run in a primary (and of nonpartisan candidates). */
  readonly primaryFiling: Citation;
  /** Set where the calendar moved the primary filing deadline for one year only. */
  readonly primaryFilingOverride: IsoDate | null;
  /** The deadline of independent candidates. */
  readonly juneFiling: Citation;
  /** The deadline of nonpartisan city candidates whose city waives the primary (KRS 83A.045(2)(b)). */
  readonly nonpartisanNoPrimaryFiling: Citation;
  readonly closingHour: Citation;
  readonly whereToFile: Citation;
  readonly nonpartisanSignatures: Citation;
};

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const CLOSING_HOUR =
  'All nomination papers shall be filed no later than 4 p.m. local time when filed on the last day on which the papers are permitted to be filed';
const WHERE_TO_FILE =
  'A candidate for party nomination to city office shall file his or her nomination papers with the county clerk of the county';
const NONPARTISAN_SIGNATURES =
  'file a petition of nomination, which shall be in the form prescribed by the State Board of Elections signed by at least two (2) registered voters in the city';

function cycleRule(
  from: IsoDate,
  to: IsoDate | null,
  calendar: string,
  quotes: {
    readonly primary: string;
    readonly general: string;
    readonly opens: string;
    readonly primaryFiling: string;
    readonly juneFiling: string;
  },
  primaryFilingOverride: IsoDate | null = null,
): Versioned<CycleRule> {
  const at = (citation: string, quote: string) => cite(citation, calendar, quote, from, to);
  return {
    validFrom: from,
    validTo: to,
    rule: {
      primary: at('KRS 118.025(3)', quotes.primary),
      general: at('Ky. Const. sec. 148; KRS 118.025(4)', quotes.general),
      opens: at('KRS 83A.045(1)(a), (1)(b) and (2)(a)', quotes.opens),
      primaryFiling: at('KRS 83A.045(1)(a) and (2)(a)', quotes.primaryFiling),
      primaryFilingOverride,
      juneFiling: at('KRS 83A.045(1)(b)', quotes.juneFiling),
      nonpartisanNoPrimaryFiling: at('KRS 83A.045(2)(b)', quotes.juneFiling),
      closingHour: cite('KRS 83A.045(1)(a)', KRS_83A_045, CLOSING_HOUR, from, to),
      whereToFile: cite('KRS 83A.045(1)(a)', KRS_83A_045, WHERE_TO_FILE, from, to),
      nonpartisanSignatures: cite('KRS 83A.170(3)', KRS_83A_170, NONPARTISAN_SIGNATURES, from, to),
    },
  };
}

const JUNE_FILING =
  'Candidate filing deadline: last day to file any petition, certificate, statement, or nomination papers that must be filed by the first Tuesday after the first Monday in June preceding the election for the office sought.';

/** Each cycle's dates, cited to the State Board of Elections' calendar of that cycle. */
const CYCLES: readonly Versioned<CycleRule>[] = [
  cycleRule(
    '2022-01-01',
    '2023-12-31',
    CALENDAR_2022,
    {
      primary: 'Primary Election Day (first Tuesday after third Monday in May)',
      general: 'General Election Day (first Tuesday after first Monday in November).',
      opens:
        'Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2022 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).',
      primaryFiling:
        'Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement –of- candidacy form with the same office at which nomination papers are filed (changed by HB 172).',
      juneFiling: JUNE_FILING,
    },
    // HB 172 moved the 2022 deadline to Tuesday, January 25 ("For 2022 ONLY").
    '2022-01-25',
  ),
  cycleRule('2024-01-01', '2025-12-31', CALENDAR_2024, {
    primary: 'Primary Election Day (first Tuesday after third Monday in May)',
    general: 'General Election Day (first Tuesday after first Monday in November).',
    opens:
      'Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2023 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).',
    primaryFiling:
      'Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement –of- candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).',
    juneFiling: JUNE_FILING,
  }),
  cycleRule('2026-01-01', null, CALENDAR_2026, {
    primary: 'Primary Election Day (first Tuesday after third Monday in May)',
    general: 'General Election Day (first Tuesday after first Monday in November).',
    opens:
      'Earliest date for the affixing of signatures on candidate filing forms for an office on the ballot in 2026 (not prior to the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot).',
    primaryFiling:
      'Candidate filing deadline: last day to file nomination papers for candidates who must run in primary to file a statement of candidacy form with the same office at which nomination papers are filed (first Friday following the first Monday in January).',
    juneFiling: JUNE_FILING,
  }),
];

/** The consolidated local government's nonpartisan elections, from the 2024 act effective 2025. */
const METRO_NONPARTISAN = cite(
  'KRS 67C.105(2)(a)',
  KRS_67C_105,
  'The mayor shall be nominated and elected in nonpartisan elections for a term of four (4) years in the same election years as other local government officials as regulated by the regular election laws of the Commonwealth.',
  '2025-01-01',
  null,
);

function ruleOf(year: number): CycleRule | null {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year % 2 !== 0) {
    return null;
  }
  return selectVersion(CYCLES, novemberElectionDay(year));
}

// ---------------------------------------------------------------------------------------------
// Dates, as KRS 83A.045 and KRS 118.025 state them.

/** The primary: the first Tuesday after the third Monday in May. */
export function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 3), TUESDAY);
}

/** The first day papers may be signed and filed: the first Wednesday after the first Monday in November of the year before. */
export function filingOpens(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year - 1, 11, MONDAY, 1), WEDNESDAY);
}

/** The deadline of a candidate who must run in a primary: the first Friday following the first Monday in January. */
export function primaryFilingDeadline(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 1, MONDAY, 1), FRIDAY);
}

/** An independent's deadline before any roll: the first Tuesday after the first Monday in June. */
export function juneFilingDeadline(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

// ---------------------------------------------------------------------------------------------
// Contests.

function general(year: number, rule: CycleRule): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: rule.general,
    electsOutright: false,
  };
}

/**
 * The contests of a city office in an even year from 2022: a partisan office's party primaries
 * and the regular election; a nonpartisan office's regular election only (its primary is held
 * only when more candidates file than KRS 83A.170(6) allows, so it is not a contest).
 */
export function cityContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const rule = ruleOf(year);
  if (rule === null) {
    return [];
  }
  if (office.partisan !== true) {
    return [general(year, rule)];
  }
  const primary = primaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: rule.primary,
      electsOutright: false,
    })),
    general(year, rule),
  ];
}

function onDerivedCycle(office: OfficeRef, year: number): boolean {
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year);
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case KY_MUNI_BIENNIAL:
      return cityContests(office, year);
    case KY_MUNI_QUADRENNIAL:
      // Only a derived cycle's years (D-942); without one, none (D-923).
      return onDerivedCycle(office, year) ? cityContests(office, year) : [];
    case KY_MUNI_METRO: {
      const rule = ruleOf(year);
      if (rule === null || year < METRO_FIRST_YEAR || !onDerivedCycle(office, year)) {
        return [];
      }
      return [{ ...general(year, rule), dateCitation: METRO_NONPARTISAN }];
    }
    case KY_MUNI_URBAN_COUNTY: {
      const rule = ruleOf(year);
      return rule !== null && onDerivedCycle(office, year) ? [general(year, rule)] : [];
    }
    default:
      throw new RangeError(`ky municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (KRS 83A.045): papers are filed with the county clerk from the first Wednesday after the
// first Monday in November of the year before, by 4 p.m. on the last day. The January Friday (5 to
// 11 January) and the November Wednesday (3 to 9 November) meet no holiday of KRS 2.110(1); the
// June Tuesday (2 to 8 June) meets 3 June, Confederate Memorial Day, when 2 June is a Monday, and
// then advances to the next business day (KRS 446.030(1)(a)).

function track(
  kind: TrackKind,
  year: number,
  rule: CycleRule,
  closes: Computed<IsoDate>,
  signatures: TrackOut['signatures'],
): TrackOut {
  const opens = computed(filingOpens(year), rule.opens);
  return {
    track: kind,
    opensOn: opens,
    closesOn: closes,
    closesTime: computed(FOUR_PM, rule.closingHour),
    petitionOpens: opens,
    petitionDue: closes,
    fee: feeOf(year),
    signatures,
    alternatives: [],
    whereToFile: computed('the county clerk', rule.whereToFile),
    withdrawalDeadline: null,
  };
}

/**
 * The county clerk's filing fee (KRS 118.255(2) sends a candidate who files with the clerk to KRS
 * 64.012): fifty dollars for an office its list does not name, as a city office. The text read is
 * the one in force from 15 July 2026, so the fee is given from the 2028 cycle, whose papers open in
 * November 2027; the text in force for earlier cycles was not read.
 */
const CLERK_FEE = cite(
  'KRS 64.012(1)(v)',
  KRS_64_012,
  `(v) Filing notification and declaration and petition of candidates for other office ${'.'.repeat(96)}$50.00`,
  '2026-07-15',
  null,
);
const FEE_FROM_YEAR = 2028;

function feeOf(year: number): TrackOut['fee'] {
  return year >= FEE_FROM_YEAR ? computed({ kind: 'fixed', cents: 5000 }, CLERK_FEE) : null;
}

const PARTY_SIGNERS = cite(
  'KRS 118.125(2)',
  'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=57000',
  'It shall be signed by the candidate and by not less than two (2) registered voters who, at the time of signing, are of the same party as the candidate and from the district or jurisdiction from which the candidate seeks nomination.',
  '2022-01-01',
  null,
);

function primaryClose(year: number, rule: CycleRule): Computed<IsoDate> {
  return computed(rule.primaryFilingOverride ?? primaryFilingDeadline(year), rule.primaryFiling);
}

function filingTracks(
  input: {
    readonly office: OfficeRef;
    readonly contest: ContestRef;
  },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  if (office.trackSet === KY_MUNI_URBAN_COUNTY_FILING) {
    return [];
  }
  if (
    office.trackSet !== KY_MUNI_PARTISAN &&
    office.trackSet !== KY_MUNI_NONPARTISAN &&
    office.trackSet !== KY_MUNI_NONPARTISAN_NO_PRIMARY
  ) {
    throw new RangeError(`ky municipal: unknown track set ${office.trackSet}`);
  }
  const year = Number(contest.date.slice(0, 4));
  const rule = ruleOf(year);
  if (rule === null) {
    return [];
  }
  if (office.trackSet === KY_MUNI_NONPARTISAN) {
    if (contest.kind !== 'general' || contest.date !== novemberElectionDay(year)) {
      return [];
    }
    return [
      track(
        'nonpartisan',
        year,
        rule,
        primaryClose(year, rule),
        computed({ kind: 'fixed', count: 2 }, rule.nonpartisanSignatures),
      ),
    ];
  }
  if (office.trackSet === KY_MUNI_NONPARTISAN_NO_PRIMARY) {
    if (contest.kind !== 'general' || contest.date !== novemberElectionDay(year)) {
      return [];
    }
    return [
      track(
        'nonpartisan',
        year,
        rule,
        computed(
          roll(juneFilingDeadline(year), 'next_business_day', holidays(year)),
          rule.nonpartisanNoPrimaryFiling,
        ),
        computed({ kind: 'fixed', count: 2 }, rule.nonpartisanSignatures),
      ),
    ];
  }
  if (contest.kind === 'primary' && contest.date === primaryDay(year)) {
    return [
      track(
        'party_primary',
        year,
        rule,
        primaryClose(year, rule),
        computed({ kind: 'fixed', count: 2 }, PARTY_SIGNERS),
      ),
    ];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    return [
      track(
        'independent',
        year,
        rule,
        computed(
          roll(juneFilingDeadline(year), 'next_business_day', holidays(year)),
          rule.juneFiling,
        ),
        computed({ kind: 'fixed', count: 2 }, rule.nonpartisanSignatures),
      ),
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with where the papers are filed.

const FILE_WITH_CLERK: NonNullable<RunPlanTemplateStep['note']> = {
  quote: WHERE_TO_FILE,
  sourceUrl: KRS_83A_045,
  ruleCitation: 'KRS 83A.045(1)(a)',
};

/** The office types whose run plan this part answers. */
export const KY_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent', 'nonpartisan'];
const RUN_PLAN_FROM: IsoDate = '2022-01-01';

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(KY_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return {
    state: 'KY',
    validFrom: RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: step.id === 'file_paperwork' ? FILE_WITH_CLERK : null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** Kentucky's municipal family: city, consolidated and urban county elections and their papers. */
export const kyMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [KY_MUNI_BIENNIAL, KY_MUNI_QUADRENNIAL, KY_MUNI_METRO, KY_MUNI_URBAN_COUNTY],
  trackSets: [
    KY_MUNI_PARTISAN,
    KY_MUNI_NONPARTISAN,
    KY_MUNI_NONPARTISAN_NO_PRIMARY,
    KY_MUNI_URBAN_COUNTY_FILING,
  ],
  runPlanOfficeTypes: [...KY_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => kyLocalCertification(contest),
  runPlan,
};
