// Texas's municipal family part (D-950): the election years of the cities whose own publications the
// fragment cites, and the city governing bodies whose day each city sets. Filing for every city
// office is the base's `tx_local` track set (Election Code §§ 143.006, 143.007), which this part
// does not redeclare. Statute text is read from the Legislature's own statutes host.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { addDays, novemberElectionDay, roll } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
} from '../../types.ts';

/**
 * A city's general election for officers on the day the city sets: a general-law city holds it on
 * an authorized uniform election date (Local Gov't Code §§ 22.003, 23.023(a), 24.023(b)) and a
 * home-rule city's governing body sets it (§ 26.042), so which of the May and November dates, and
 * in which years, is each city's own (D-330). No contest is given.
 */
export const TX_MUNI_LOCAL_DATE = 'tx_muni_local_date';
/**
 * The November uniform election date (Election Code § 41.001(a)(3)) in the years a city's own
 * publication gives its offices, by template key (D-894).
 */
export const TX_MUNI_CHARTER_NOVEMBER = 'tx_muni_charter_november';

const ELECTION_CODE = 'https://tcss.legis.texas.gov/resources/EL/htm';
const CH67 = `${ELECTION_CODE}/EL.67.htm`;

function cite(citation: string, sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

// ---------------------------------------------------------------------------------------------
// The years of the cities the fragment names, by template-key prefix.

/** Elected in the listed years, or in `first + k × every` (k ≥ 0) from `first`. */
type CityYears =
  | {
      readonly prefix: string;
      readonly kind: 'cycle';
      readonly first: number;
      readonly every: number;
      readonly citation: Citation;
    }
  | {
      readonly prefix: string;
      readonly kind: 'years';
      readonly years: readonly number[];
      readonly citation: Citation;
    };

/**
 * Houston: the City Secretary's official results of the joint general and special elections of
 * 7 November 2023 hold the mayor, the controller and the sixteen council seats, and the city's
 * council page states that they are elected every four years. The day from which the page is cited
 * is the first day of 2023, the first year whose published results the fixtures reproduce.
 */
const HOUSTON_EVERY_FOUR_YEARS = cite(
  'City of Houston, City Council (official page)',
  'https://www.houstontx.gov/council/',
  'Sixteen Council Members, along with the Mayor and City Controller, are elected every four years.',
  '2023-01-01',
);
/**
 * San Antonio: the City Clerk's candidate page names the next general election, the first after
 * the general election of 3 May 2025 and its runoff; the page names no year after it. Cited from
 * the day it was read.
 */
const SAN_ANTONIO_NEXT_GENERAL = cite(
  'City of San Antonio, Office of the City Clerk, Candidate Information',
  'https://www.sa.gov/Directory/Departments/OCC/Government/Elections-Campaign-Finance/Candidate',
  'The Next General Election will be held November 6, 2029.',
  '2026-12-09',
);
/**
 * Dallas: City Council Resolution 25-1776 (November 12, 2025) moved general elections for the
 * Mayor (4-year term) and all 14 City Council districts (2-year terms) to the November uniform
 * election date in odd-numbered years, beginning November 2, 2027.
 */
const DALLAS_NOVEMBER_ELECTIONS = cite(
  'City of Dallas, City Secretary, Resolution 25-1776 (Nov. 12, 2025)',
  'https://dallascityhall.com/government/citysecretary/elections/Pages/elections.aspx',
  'Dallas City Council Resolution 25-1776 moved general elections for the Mayor and 14 City Council districts to the November uniform election date in odd-numbered years, beginning November 2, 2027.',
  '2025-11-12',
);

export const TX_MUNI_CITY_YEARS: readonly CityYears[] = [
  {
    prefix: 'houston-',
    kind: 'cycle',
    first: 2023,
    every: 4,
    citation: HOUSTON_EVERY_FOUR_YEARS,
  },
  { prefix: 'san-antonio-', kind: 'years', years: [2029], citation: SAN_ANTONIO_NEXT_GENERAL },
  {
    prefix: 'dallas-council',
    kind: 'cycle',
    first: 2027,
    every: 2,
    citation: DALLAS_NOVEMBER_ELECTIONS,
  },
  {
    prefix: 'dallas-mayor',
    kind: 'cycle',
    first: 2027,
    every: 4,
    citation: DALLAS_NOVEMBER_ELECTIONS,
  },
];

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The cited citation of the office's year, or null when the office is not elected that year. */
function citedYear(office: OfficeRef, year: number): Citation | null | undefined {
  const city = TX_MUNI_CITY_YEARS.find((c) => office.templateKey.startsWith(c.prefix));
  if (city === undefined) {
    return undefined;
  }
  const day = novemberElectionDay(year);
  if (day < city.citation.validFrom) {
    return null;
  }
  if (city.kind === 'years') {
    return city.years.includes(year) ? city.citation : null;
  }
  return year >= city.first && (year - city.first) % city.every === 0 ? city.citation : null;
}

/** Whether `year` is one of a result-derived cycle's years (D-942 O-A). */
function inDerivedCycle(office: OfficeRef, year: number): boolean {
  const cycle = office.derivedCycle;
  if (cycle === null || !Number.isInteger(cycle.every) || cycle.every < 1) {
    return false;
  }
  return (year - cycle.first) % cycle.every === 0;
}

/**
 * A key the table names is elected in its cited years, the general citing the source of those
 * years (D-894). Any other key on this schedule is elected in its result-derived cycle's years
 * (D-942), and with none it has no contest (D-923).
 */
function charterNovember(office: OfficeRef, year: number): readonly ContestOut[] {
  const date = novemberElectionDay(year);
  const cited = citedYear(office, year);
  if (cited === null) {
    return [];
  }
  if (cited === undefined) {
    const cycle = office.derivedCycle;
    if (cycle === null || !inDerivedCycle(office, year)) {
      return [];
    }
    return [
      { date, kind: 'general', party: null, dateCitation: cycle.citation, electsOutright: false },
    ];
  }
  return [{ date, kind: 'general', party: null, dateCitation: cited, electsOutright: false }];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case TX_MUNI_LOCAL_DATE:
      return [];
    case TX_MUNI_CHARTER_NOVEMBER:
      return charterNovember(input.office, input.year);
    default:
      throw new RangeError(`tx municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification: the local canvass (§ 67.003), moved off a weekend or holiday by § 1.006(a).

const LOCAL_CANVASS = cite(
  'Tex. Elec. Code § 67.003(b)',
  CH67,
  "(b) Except as provided by Subsection (c), each local canvassing authority shall convene to conduct the local canvass at the time set by the canvassing authority's presiding officer not later than the 11th day after election day",
  '2017-09-01',
);
const LOCAL_CANVASS_GENERAL_DAY = cite(
  'Tex. Elec. Code § 67.003(c)',
  CH67,
  '(c) In an election described by Section 65.051(a-1), the time for the local canvass may be set not later than the 14th day after election day.',
  '2017-09-01',
);
const LOCAL_CANVASS_DAYS = 11;
const GENERAL_DAY_CANVASS_DAYS = 14;

/**
 * The last day of the local canvass of a general on this part's November schedule: the 11th day
 * after, or the 14th when it is held on the general election day of an even year (§ 67.003(c)),
 * moved to the next business day (§ 1.006(a)). The local-date schedule has no contest.
 */
function certificationDate(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  const { office, contest } = input;
  if (office.schedule !== TX_MUNI_CHARTER_NOVEMBER || contest.kind !== 'general') {
    return null;
  }
  const year = yearOf(contest.date);
  if (contest.date !== novemberElectionDay(year)) {
    return null;
  }
  const onGeneralDay = year % 2 === 0;
  const last = addDays(contest.date, onGeneralDay ? GENERAL_DAY_CANVASS_DAYS : LOCAL_CANVASS_DAYS);
  return {
    value: roll(last, 'next_business_day', holidays(yearOf(last))),
    citation: onGeneralDay ? LOCAL_CANVASS_GENERAL_DAY : LOCAL_CANVASS,
  };
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): a home-rule city's other elected officers file as its
// mayor and council do, under the charter's application rules (§ 143.005).

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(quote: string, chapter: string, ruleCitation: string): Note {
  return { quote, sourceUrl: `${ELECTION_CODE}/EL.${chapter}.htm`, ruleCitation };
}

/** § 143.005 as Acts 2023, 88th Leg., Ch. 644 left it: "eff. September 1, 2023". */
export const TX_MUNI_RUN_PLAN_FROM: IsoDate = '2023-09-01';

const CITY_APPLICATION = note(
  "(a) A city charter may prescribe requirements in connection with a candidate's application for a place on the ballot for an office of a home-rule city.",
  '143',
  'Tex. Elec. Code § 143.005(a)',
);
const CITY_FEE = note(
  '(c) If a city charter requires candidates to pay a filing fee, the amount of the fee and an alternative procedure to payment of the fee shall be prescribed by the charter or by ordinance under charter authorization.',
  '143',
  'Tex. Elec. Code § 143.005(c)',
);
// Counted from the candidate's first contribution or expenditure, an event the data does not hold:
// no anchor (D-330).
const TREASURER_APPOINTMENT = note(
  '(a) A candidate may not knowingly accept a campaign contribution or make or authorize a campaign expenditure at a time when a campaign treasurer appointment for the candidate is not in effect.',
  '253',
  'Tex. Elec. Code § 253.031(a)',
);

/** The office types whose run plan this part answers. */
export const TX_MUNI_RUN_PLAN_TYPES = ['city-officer'] as const;

function runPlanSteps(): RunPlanTemplateStep[] {
  const notes: Partial<Record<RunPlanTemplateStep['id'], Note>> = {
    prepare_declaration: CITY_APPLICATION,
    pay_filing_fee: CITY_FEE,
  };
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    out.push({ ...step, formKinds: [...step.formKinds], note: notes[step.id] ?? null });
    if (step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: TREASURER_APPOINTMENT,
      });
    }
  }
  return out;
}

/** A city officer's nonpartisan application; no other track files for a city office (§ 143.002). */
function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(TX_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind !== 'nonpartisan' ||
    on < TX_MUNI_RUN_PLAN_FROM
  ) {
    return null;
  }
  return {
    state: 'TX',
    validFrom: TX_MUNI_RUN_PLAN_FROM,
    steps: runPlanSteps(),
    // § 141.031(a)(2) lets any person authorized to administer oaths take the oath, so no notary
    // fee is a cost every filer pays; no statute read requires a paid notice or names child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** Texas's municipal family: cities' election years by key, and the cities that set their own day. */
export const txMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [TX_MUNI_LOCAL_DATE, TX_MUNI_CHARTER_NOVEMBER],
  trackSets: [],
  runPlanOfficeTypes: [...TX_MUNI_RUN_PLAN_TYPES],
  contests,
  // The part declares no track set: every city office files on the base's `tx_local`.
  filingTracks: (input) => {
    throw new RangeError(`tx municipal: unknown track set ${input.office.trackSet}`);
  },
  certificationDate,
  runPlan,
};
