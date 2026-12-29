// Wisconsin's municipal family part (D-950): city, village and town offices are elected at the
// spring election on the first Tuesday in April (Wis. Stat. 5.02(21)). A city's candidates file
// nomination papers circulated from December 1 and filed by 5 p.m. on the first Tuesday in January,
// or the next day if that Tuesday is a holiday (8.10(2)(a)), with their declarations of candidacy
// (8.21(1)). Towns and villages nominate by caucus (January 2 to January 21 under 8.05(1)(a))
// unless they provide for nomination papers (8.05(3)(a), (4)(a)), which circulate from December 1
// and close at 5 p.m. on the first Tuesday in January (8.10(2)(a)). Both routes are exposed for
// town and village offices so candidates see both the caucus window and the nomination-papers
// deadline. The spring primary is held only when more than twice the seats
// file (8.11(1)(d), (1m)(d)), so it is not a contest. A city's officers other than the mayor and
// the alderpersons are chosen by a method each city sets (62.09(3)(b)), so no city officer is
// given here.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, addDays, isBusinessDay, nthWeekdayOfMonth } from '../../dates.ts';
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
import { statutePage } from './statutes.ts';

const APRIL = 4;
const JANUARY = 1;
const DECEMBER = 12;
/** The first circulation day of the 2021 spring election, the earliest the fixtures cover (D-330). */
const IN_FORCE = '2020-12-01';

/** A city office at the spring election of every year: the city sets which years are whose. */
export const WI_MUNI_CITY = 'wi_muni_city';
/** A village's president, clerk, treasurer and constable (61.19). */
export const WI_MUNI_VILLAGE_OFFICERS = 'wi_muni_village_officers';
/** A village's trustees, some elected each year (61.20). */
export const WI_MUNI_VILLAGE_TRUSTEES = 'wi_muni_village_trustees';
/** A town's board, clerk and treasurer, elected in odd-numbered years (60.30(1)(a)). */
export const WI_MUNI_TOWN = 'wi_muni_town';
/** A staggered 4- or 5-member town board, electing supervisors in both odd and even years (60.21(1)). */
export const WI_MUNI_TOWN_STAGGERED = 'wi_muni_town_staggered';
/** Nomination papers and the declaration of candidacy for a city office (8.10(2)(a), 8.21). */
export const WI_MUNI_PAPERS = 'wi_muni_papers';
/** Nomination by caucus (January 2 to January 21, 8.05(1)(a)) or optional nomination papers (8.05(3), (4)). */
export const WI_MUNI_CAUCUS = 'wi_muni_caucus';

/**
 * The counties with a population of 750,000 or more, whose villages elect their officers in
 * even-numbered years (61.19): Milwaukee County, the only Wisconsin county the Census Bureau's
 * government units listing loaded by the pipeline gives over 750,000 (D-1004).
 */
const COUNTIES_OF_750000: ReadonlySet<string> = new Set(['55079']);

function cite(
  citation: string,
  section: string,
  quote: string,
  validFrom: IsoDate = IN_FORCE,
): Citation {
  return { citation, sourceUrl: statutePage(section), quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const SPRING_ELECTION = cite(
  'Wis. Stat. 5.02(21)',
  '5.02',
  '“Spring election” means the election held on the first Tuesday in April to elect judicial, educational and municipal officers',
);
const TOWN_YEARS = cite(
  'Wis. Stat. 60.30(1)(a)',
  '60.30',
  'At the annual spring election in odd-numbered years, each town shall elect:',
);
const TOWN_STAGGERED_YEARS = cite(
  'Wis. Stat. 60.21(1)',
  '60.21',
  'If the number is increased to 5, the town shall elect 3 supervisors in odd-numbered years and 2 supervisors in even-numbered years.',
);
const VILLAGE_YEARS = cite(
  'Wis. Stat. 61.19',
  '61.19',
  'At the annual spring election in each village in odd-numbered years, except as otherwise provided herein, there shall be chosen: A president, a clerk, a treasurer, an assessor if election of the assessor is provided and a constable.',
);
const VILLAGE_YEARS_LARGE_COUNTY = cite(
  'Wis. Stat. 61.19',
  '61.19',
  'In villages in counties having a population of 750,000 or more, the officers named shall be elected for a term of 2 years on the first Tuesday of April of each even-numbered year.',
);
const TRUSTEE_YEARS = cite(
  'Wis. Stat. 61.20(1)',
  '61.20',
  'Villages shall have 6 trustees, except as provided otherwise in sub. (3), whose term of office shall be 2 years, 3 of whom shall be elected each year.',
);

/** The first Tuesday in April: the spring election (5.02(21)). */
export function springElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, APRIL, TUESDAY, 1);
}

function spring(year: number, dateCitation: Citation): ContestOut {
  return {
    date: springElectionDate(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: false,
  };
}

function isOdd(year: number): boolean {
  return Number.isInteger(year) && Math.abs(year % 2) === 1;
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case WI_MUNI_CITY:
      return [spring(year, SPRING_ELECTION)];
    case WI_MUNI_VILLAGE_TRUSTEES:
      return [spring(year, TRUSTEE_YEARS)];
    case WI_MUNI_TOWN:
      return isOdd(year) ? [spring(year, TOWN_YEARS)] : [];
    case WI_MUNI_TOWN_STAGGERED:
      return [spring(year, TOWN_STAGGERED_YEARS)];
    case WI_MUNI_VILLAGE_OFFICERS: {
      const largeCounty = office.countyGeoid !== null && COUNTIES_OF_750000.has(office.countyGeoid);
      if (largeCounty) {
        return isOdd(year) ? [] : [spring(year, VILLAGE_YEARS_LARGE_COUNTY)];
      }
      return isOdd(year) ? [spring(year, VILLAGE_YEARS)] : [];
    }
    default:
      throw new RangeError(`wi municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Nomination papers (8.10).

const PAPERS = cite(
  'Wis. Stat. 8.10(2)(a)',
  '8.10',
  'Nomination papers for offices to be filled at the spring election may be circulated no sooner than December 1 preceding the election and may be filed no later than 5 p.m. on the first Tuesday in January preceding the election, or the next day if Tuesday is a holiday, except as authorized in this paragraph.',
);
const TOWN_VILLAGE_PAPERS = cite(
  'Wis. Stat. 8.05(3)(a), (4)(a), 8.10(2)(a)',
  '8.10',
  'Nomination papers for offices to be filled at the spring election may be circulated no sooner than December 1 preceding the election and may be filed no later than 5 p.m. on the first Tuesday in January preceding the election, or the next day if Tuesday is a holiday, except as authorized in this paragraph.',
);
const CAUCUS_WINDOW = cite(
  'Wis. Stat. 8.05(1)(a)',
  '8.05',
  'The date of the caucus may be established between January 2 and January 21.',
);
const WHERE_TO_FILE = cite(
  'Wis. Stat. 8.10(6)(c)',
  '8.10',
  'For city offices and other offices voted for exclusively within the municipality, except the office of county supervisor, in the office of the municipal clerk or board of election commissioners.',
);
const ALDERPERSON_SIGNATURES = cite(
  'Wis. Stat. 8.10(3)(j), (k)',
  '8.10',
  'For city offices in 4th class cities, not less than 50 nor more than 100 for city-wide offices and not less than 20 nor more than 40 electors for alderpersons elected from aldermanic districts.',
);

/** The template key of the alderpersons each city's districts elect (data/templates/wi/municipal.yaml). */
const ALDERPERSONS_KEY = 'wi-muni-city-alderpersons';
/** 62.05(1)(a): a city of 150,000 or more may be a 1st class city, whose alderpersons need more. */
const FIRST_CLASS_POPULATION = 150_000;
/** 8.10(3)(j) and (k): the same range for an aldermanic district in a 2nd, 3rd or 4th class city. */
const ALDERPERSON_RANGE: SignatureRule = { kind: 'range', min: 20, max: 40 };
/** 8.10(2)(a): "no later than 5 p.m.". */
const CLOSING_TIME = '17:00';

/**
 * The signatures a city office needs (8.10(3)). An alderperson of an aldermanic district needs 20 to
 * 40 in every city below the 1st class, and a city under 150,000 cannot be one (62.05(1)). A
 * city-wide office's range depends on the city's class, which passes only on the mayor's
 * proclamation (62.05(2)), so it is not known yet.
 */
function signaturesOf(office: OfficeRef): Computed<SignatureRule> | null {
  if (
    office.state === 'WI' &&
    office.templateKey === ALDERPERSONS_KEY &&
    office.officeTypeId === 'city-council' &&
    office.jurisdictionKind === 'city' &&
    office.schedule === WI_MUNI_CITY &&
    // Expansion binds these seats to an exact district of the council. A city boundary,
    // a polling ward or a parent fallback cannot identify an aldermanic district.
    /^ward:55[0-9]{5}:(?:aldermanic-)?district-[1-9][0-9]*$/u.test(office.districtKey ?? '') &&
    office.population !== null &&
    office.population > 0 &&
    office.population < FIRST_CLASS_POPULATION
  ) {
    return computed(ALDERPERSON_RANGE, ALDERPERSON_SIGNATURES);
  }
  return null;
}

/** The first Tuesday in January before the election, or the next day if it is a holiday. */
export function papersDeadline(electionYear: number, holidays: StateHolidays): IsoDate {
  const tuesday = nthWeekdayOfMonth(electionYear, JANUARY, TUESDAY, 1);
  return isBusinessDay(tuesday, holidays(electionYear)) ? tuesday : addDays(tuesday, 1);
}

/** Statutory caucus establishment window for a town or village spring election (Wis. Stat. 8.05(1)(a)). */
export type CaucusWindow = {
  readonly opensOn: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly citation: Citation;
};

/** Both filing routes available to Wisconsin towns and villages: caucus window and nomination papers. */
export type TownVillageDualRoutes = {
  readonly caucus: CaucusWindow;
  readonly nominationPapers: TrackOut;
};

/** Statutory January 2 to January 21 caucus window for `electionYear` (Wis. Stat. 8.05(1)(a)). */
export function caucusWindow(electionYear: number): CaucusWindow {
  const year = String(electionYear);
  return {
    opensOn: computed(`${year}-01-02`, CAUCUS_WINDOW),
    closesOn: computed(`${year}-01-21`, CAUCUS_WINDOW),
    citation: CAUCUS_WINDOW,
  };
}

const TOWN_VILLAGE_WHERE_TO_FILE = computed(
  'the municipal clerk (or town/village caucus between January 2 and January 21, date set by the board)',
  WHERE_TO_FILE,
);

function papersTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
  papersCitation: Citation = PAPERS,
  whereToFile: Computed<string> = computed('the municipal clerk', WHERE_TO_FILE),
): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const due = computed(papersDeadline(year, holidays), papersCitation);
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: due,
    closesTime: computed(CLOSING_TIME, papersCitation),
    petitionOpens: computed(`${String(year - 1)}-${String(DECEMBER)}-01`, papersCitation),
    petitionDue: due,
    fee: computed({ kind: 'none' }, papersCitation),
    signatures: signaturesOf(office),
    alternatives: [],
    whereToFile,
    withdrawalDeadline: null,
  };
}

/** Both statutory routes for a Wisconsin town or village spring contest: caucus (Jan 2–21) and nomination papers (5 p.m. first Tuesday in January). */
export function townVillageFilingRoutes(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TownVillageDualRoutes | null {
  if (office.trackSet !== WI_MUNI_CAUCUS || contest.kind !== 'general') {
    return null;
  }
  const year = Number(contest.date.slice(0, 4));
  return {
    caucus: caucusWindow(year),
    nominationPapers: papersTrack(
      office,
      contest,
      holidays,
      TOWN_VILLAGE_PAPERS,
      TOWN_VILLAGE_WHERE_TO_FILE,
    ),
  };
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  switch (office.trackSet) {
    case WI_MUNI_PAPERS:
      return contest.kind === 'general' ? [papersTrack(office, contest, holidays)] : [];
    case WI_MUNI_CAUCUS:
      // Towns and villages nominate either by caucus (January 2 to 21, 8.05(1)(a)) or by
      // nomination papers when adopted under 8.05(3)(a) or (4)(a), due at 5 p.m. on the first
      // Tuesday in January (8.10(2)(a)). Expose the nomination-papers deadline track so candidates
      // do not miss the earlier filing cutoff; the caucus window is documented in whereToFile,
      // caucusWindow, townVillageFilingRoutes, and the run plan.
      return contest.kind === 'general'
        ? [papersTrack(office, contest, holidays, TOWN_VILLAGE_PAPERS, TOWN_VILLAGE_WHERE_TO_FILE)]
        : [];
    default:
      throw new RangeError(`wi municipal: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the municipal board of canvassers' timing turns on the provisional and
// absentee ballots of each election (7.53), so no date is computed.

function certificationDate(): Computed<IsoDate> | null {
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format): nomination papers with the declaration, and the caucus.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

const DECLARATION = cite(
  'Wis. Stat. 8.21(1)',
  '8.21',
  'A candidate shall file the declaration with the officer or agency with which nomination papers are filed for the office that the candidate seeks, or if nomination papers are not required, with the clerk or board of election commissioners of the jurisdiction in which the candidate seeks office.',
);
const CAUCUS = cite(
  'Wis. Stat. 8.05(1)(a)',
  '8.05',
  'When nomination papers are not used, there shall be a caucus to nominate candidates.',
);
const REGISTRATION_PAPERS = cite(
  'Wis. Stat. 8.10(5), 8.30(2)',
  '8.10',
  'If a candidate has not filed a registration statement under s. 11.0202 (1) (a) at the time he or she files nomination papers, the candidate shall file the statement with the papers.',
);
const REGISTRATION_CAUCUS = cite(
  'Wis. Stat. 8.05(1)(j)4, 8.30(2)',
  '8.05',
  'Upon receipt of the declaration of candidacy and registration statement of each qualified candidate, and upon filing of a statement of economic interests by each candidate for municipal judge, the municipal clerk, or the county clerk if the judge is elected under s. 755.01 (4), shall place the name of the candidate on the ballot.',
);

const RUN_PLAN_OFFICE_TYPES = [
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
];
/** Plans are given from the same day as the citations. */
const RUN_PLAN_FROM: IsoDate = IN_FORCE;

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/**
 * The papers plan: the nomination papers are filed with the declaration by the same 5 p.m. deadline
 * (8.10(2)(a), 8.21(1)). The caucus plan (no track): the caucus window falls between January 2 and
 * January 21 (8.05(1)(a)), and towns/villages using nomination papers follow the 5 p.m. deadline
 * (8.05(3)(a), (4)(a), 8.10(2)(a)).
 */
function plan(caucus: boolean): RunPlanTemplate {
  return {
    state: 'WI',
    validFrom: RUN_PLAN_FROM,
    steps: [
      // The collection step is hidden when the signature count is unknown.
      step('check_eligibility', 'always', null, [], caucus ? note(CAUCUS_WINDOW) : note(PAPERS)),
      step('choose_ballot_line', 'partisan', null, [], caucus ? note(CAUCUS) : null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], note(PAPERS)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(DECLARATION)),
      step(
        'register_committee',
        'always',
        'closes_on',
        ['finance_registration'],
        caucus ? note(REGISTRATION_CAUCUS) : note(REGISTRATION_PAPERS),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], note(WHERE_TO_FILE)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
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
  if (on < RUN_PLAN_FROM || !RUN_PLAN_OFFICE_TYPES.includes(officeTypeId)) {
    return null;
  }
  if (track === null) {
    return plan(true);
  }
  return track === 'nonpartisan' ? plan(false) : null;
}

/** Wisconsin's municipal family: city, village and town offices at the spring election. */
export const wiMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [
    WI_MUNI_CITY,
    WI_MUNI_VILLAGE_OFFICERS,
    WI_MUNI_VILLAGE_TRUSTEES,
    WI_MUNI_TOWN,
    WI_MUNI_TOWN_STAGGERED,
  ],
  trackSets: [WI_MUNI_PAPERS, WI_MUNI_CAUCUS],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
