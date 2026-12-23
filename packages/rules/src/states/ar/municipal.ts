// Arkansas's municipal family part (D-950): the municipal elections of every city and incorporated
// town with the mayor-council form of government. Municipal officers are elected at the general
// election in November of an even-numbered year, with a general runoff four weeks later where no
// candidate wins. A candidate who runs without a party files a petition, a political practices
// pledge and an affidavit of eligibility with the county clerk during the one-week period ending at
// noon ninety days before the general election (Ark. Code 14-42-206(b)).
//
// The Arkansas Code is published on no government host, so every rule is cited to the State Board
// of Election Commissioners' and Secretary of State's candidate handbook of the cycle ("Running for
// Public Office") or to the Secretary of State's election calendar, each of which names the section
// (D-331). A council's request for party primaries (14-42-206(a)), a city manager or city
// administrator form of government and an ordinance that makes an office appointive are local
// exceptions left to notices (D-330).
//
// Council members serve two-year terms outside the largest cities, so a council is elected at every
// general election. Every other municipal office has a four-year term whose election years each city
// sets by when it was first elected: those offices are elected only in the years of their
// result-derived cycle (D-923, D-942).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import { addDays, daysBefore, novemberElectionDay, selectVersion } from '../../dates.ts';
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

/** The 2022 edition of "Running for Public Office", on the Secretary of State's host. */
export const HANDBOOK_2022 =
  'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf';
/** The 2024 edition of "Running for Public Office", on the State Board of Election Commissioners' host. */
export const HANDBOOK_2024 =
  'https://sbec.arkansas.gov/wp-content/uploads/2024_Running_for_Public_Office_for_UALR_8-23-23.pdf';
/** The 2026 edition of "Running for Public Office", on the State Board of Election Commissioners' host. */
export const HANDBOOK_2026 =
  'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf';
/** The Secretary of State's 2026 election calendar, revised July 2026. */
export const CALENDAR_2026 =
  'https://www.sos.arkansas.gov/uploads/elections/2026_Election_Calendar_Rev._7-2026_.pdf';

/** Every even year: the councils of cities under 50,000 and of towns, elected for two years. */
export const AR_MUNI_BIENNIAL = 'ar_muni_biennial';
/** The four-year offices: elected only in the years of the office's result-derived cycle. */
export const AR_MUNI_QUADRENNIAL = 'ar_muni_quadrennial';
/** The petition of a candidate for municipal office in a mayor-council city or town. */
export const AR_MUNI_MAYOR_COUNCIL = 'ar_muni_mayor_council';

/** The general runoff is held four weeks after the general election. */
const RUNOFF_DAYS_AFTER = 28;
/** The filing period is one week long and ends ninety days before the general election. */
const FILING_DAYS_BEFORE = 90;
const FILING_WEEK = 7;
/** Petition signatures are collected no more than ninety days before the petition is filed. */
const CIRCULATION_DAYS = 90;
/** The first year whose cited text the module holds. */
const FIRST_YEAR = 2022;

type CycleRule = {
  readonly general: Citation;
  readonly runoff: Citation;
  readonly filing: Citation;
  /** The ninety-day circulation rule, where the cycle's text states it. */
  readonly circulation: Citation | null;
  readonly firstClass: Citation;
  readonly secondClassAndTowns: Citation;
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

const FIRST_CLASS_QUOTE =
  'In cities of the first class, the petition must be signed by not fewer than 30 electors of the ward or city in which the election is to be held.';
const SECOND_CLASS_QUOTE =
  'In cities of the second class or incorporated towns the petition must be signed by not fewer than 10 electors of the ward or city in which the election is to be held.';
const SIGNATURES = 'Ark. Code 14-42-206(b)(3)(A)';
const FILING = 'Ark. Code 14-42-206(b)(1)';
const GENERAL = 'Ark. Code 7-5-102';
const RUNOFF = 'Ark. Code 7-5-106';

function cycleRule(
  from: IsoDate,
  to: IsoDate | null,
  quotes: {
    readonly general: readonly [string, string];
    readonly runoff: readonly [string, string];
    readonly filing: readonly [string, string];
    readonly circulation: readonly [string, string] | null;
    readonly signatures: string;
  },
): Versioned<CycleRule> {
  const at = ([url, quote]: readonly [string, string], citation: string) =>
    cite(citation, url, quote, from, to);
  return {
    validFrom: from,
    validTo: to,
    rule: {
      general: at(quotes.general, GENERAL),
      runoff: at(quotes.runoff, RUNOFF),
      filing: at(quotes.filing, FILING),
      circulation: quotes.circulation === null ? null : at(quotes.circulation, SIGNATURES),
      firstClass: at([quotes.signatures, FIRST_CLASS_QUOTE], SIGNATURES),
      secondClassAndTowns: at([quotes.signatures, SECOND_CLASS_QUOTE], SIGNATURES),
    },
  };
}

/** Each cycle's rules, cited to the handbook of that cycle (and the 2026 calendar). */
const CYCLES: readonly Versioned<CycleRule>[] = [
  cycleRule('2022-01-01', '2023-12-31', {
    general: [
      HANDBOOK_2022,
      'November 8, 2022 General Election and Nonpartisan General Runoff Election',
    ],
    runoff: [HANDBOOK_2022, 'December 6, 2022 General Runoff Election'],
    filing: [
      HANDBOOK_2022,
      'Must file a petition, political practices pledge, and an affidavit of eligibility with the county clerk during a one week period ending 90 days before the general election by noon',
    ],
    circulation: null,
    signatures: HANDBOOK_2022,
  }),
  cycleRule('2024-01-01', '2025-12-31', {
    general: [HANDBOOK_2024, 'November 5, 2024 Annual School Election and Municipal Elections'],
    runoff: [
      HANDBOOK_2024,
      'December 3, 2024 School Runoff Election and Municipal Runoff Elections',
    ],
    filing: [
      HANDBOOK_2024,
      'Must file a petition, political practices pledge, and an affidavit of eligibility with the county clerk during a one week period ending 90 days before the general election by noon.',
    ],
    circulation: [
      HANDBOOK_2024,
      'The petition signatures must be collected no more than 90 days before the filing of the petition.',
    ],
    signatures: HANDBOOK_2024,
  }),
  cycleRule('2026-01-01', null, {
    general: [CALENDAR_2026, 'General Election Ark. Code § 7-5-102'],
    runoff: [CALENDAR_2026, 'General Runoff Election (County and Municipal) Ark. Code § 7-5-106'],
    filing: [
      HANDBOOK_2026,
      'Must file a petition, political practices pledge, and an affidavit of eligibility with the county clerk during a one week period ending 90 days before the general election by noon.',
    ],
    circulation: [
      HANDBOOK_2026,
      'The petition signatures must be collected no more than 90 days before the filing of the petition.',
    ],
    signatures: HANDBOOK_2026,
  }),
];

function ruleOf(year: number): CycleRule | null {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year % 2 !== 0) {
    return null;
  }
  return selectVersion(CYCLES, novemberElectionDay(year));
}

// ---------------------------------------------------------------------------------------------
// Contests.

/** The general election and its runoff of an even year, or none before the first cited year. */
export function municipalContests(year: number): readonly ContestOut[] {
  const rule = ruleOf(year);
  if (rule === null) {
    return [];
  }
  const general = novemberElectionDay(year);
  return [
    {
      date: general,
      kind: 'general',
      party: null,
      dateCitation: rule.general,
      electsOutright: false,
    },
    {
      date: addDays(general, RUNOFF_DAYS_AFTER),
      kind: 'general_runoff',
      party: null,
      dateCitation: rule.runoff,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case AR_MUNI_BIENNIAL:
      return municipalContests(input.year);
    case AR_MUNI_QUADRENNIAL: {
      // Only a derived cycle's years, which fall on general elections (D-942); else none (D-923).
      const cycle = cycleOf(input.office, undefined);
      return cycle !== undefined && inCycle(cycle, input.year) ? municipalContests(input.year) : [];
    }
    default:
      throw new RangeError(`ar municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing: the petition, filed with the county clerk during the week ending at noon ninety days
// before the general election. The week's days are always Wednesdays (a Tuesday election less
// ninety days), on which no holiday falls from late July to mid August, so no date moves.

/** The last day of the filing period: ninety days before the general election. */
export function filingDeadline(year: number): IsoDate {
  return daysBefore(novemberElectionDay(year), FILING_DAYS_BEFORE);
}

/** The petition's signatures by the class of the city: first class, or second class and towns. */
function signatures(office: OfficeRef, rule: CycleRule): Computed<SignatureRule> | null {
  if (office.templateKey.startsWith('ar-muni-first-class-')) {
    return computed({ kind: 'fixed', count: 30 }, rule.firstClass);
  }
  if (
    office.templateKey.startsWith('ar-muni-second-class-') ||
    office.templateKey.startsWith('ar-muni-town-')
  ) {
    return computed({ kind: 'fixed', count: 10 }, rule.secondClassAndTowns);
  }
  return null;
}

function petitionTrack(office: OfficeRef, contest: ContestRef): TrackOut | null {
  const year = Number(contest.date.slice(0, 4));
  const rule = ruleOf(year);
  if (rule === null || contest.date !== novemberElectionDay(year)) {
    return null;
  }
  const closes = filingDeadline(year);
  const due = computed(closes, rule.filing);
  return {
    track: 'independent',
    opensOn: computed(daysBefore(closes, FILING_WEEK), rule.filing),
    closesOn: due,
    closesTime: computed('12:00', rule.filing),
    petitionOpens:
      rule.circulation === null
        ? null
        : computed(daysBefore(closes, CIRCULATION_DAYS), rule.circulation),
    petitionDue: due,
    // Petition-only filing; no filing fee is required for a municipal petition candidate.
    fee: computed({ kind: 'none' }, rule.filing),
    signatures: signatures(office, rule),
    alternatives: [],
    whereToFile: computed('the county clerk', rule.filing),
    withdrawalDeadline: null,
  };
}

/** The petition puts the name on the general election ballot; a runoff takes no papers. */
function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  if (input.office.trackSet !== AR_MUNI_MAYOR_COUNCIL) {
    throw new RangeError(`ar municipal: unknown track set ${input.office.trackSet}`);
  }
  if (input.contest.kind !== 'general') {
    return [];
  }
  const track = petitionTrack(input.office, input.contest);
  return track === null ? [] : [track];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with where the petition is filed.

const FILE_WITH_CLERK: NonNullable<RunPlanTemplateStep['note']> = {
  quote:
    'Must file a petition, political practices pledge, and an affidavit of eligibility with the county clerk during a one week period ending 90 days before the general election by noon.',
  sourceUrl: HANDBOOK_2026,
  ruleCitation: FILING,
};

/** The office types whose run plan this part answers. */
export const AR_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council', 'city-officer'] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['independent'];
const RUN_PLAN_FROM: IsoDate = '2022-01-01';

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'AR',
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

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(AR_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return runPlanTemplate();
}

/** Arkansas's municipal family: the municipal elections and the petition that reaches the ballot. */
export const arMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [AR_MUNI_BIENNIAL, AR_MUNI_QUADRENNIAL],
  trackSets: [AR_MUNI_MAYOR_COUNCIL],
  runPlanOfficeTypes: [...AR_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // The canvass and certification sections were read in no government print: no date (D-322).
  certificationDate: () => null,
  runPlan,
};
