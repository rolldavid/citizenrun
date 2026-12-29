// West Virginia's municipal family part: the cities, towns and villages. A municipality's
// regular election is held on the day its own agreement with the county commission sets, concurrent
// with a statewide primary or general election (W. Va. Code 8-5-5(a), 3-1-31(a)), and a charter
// that sets another day has until 1 July 2032 to conform (8-5-5(b)); which of those elections, and
// whether every two or every four years (8-5-9), each municipality decides. No general statute fixes
// the day, so the family's schedule gives no contest. Under W. Va. Code § 8-5-6, unless a charter
// provides otherwise, general-law filing deadlines apply: for spring and June municipal elections
// (including June 1 and June 8 towns), certificates of announcement run from the second Monday to
// the last Saturday in January (W. Va. Code § 3-5-7(c)).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { MONDAY, SATURDAY, TUESDAY, novemberElectionDay, nthWeekdayOfMonth } from '../../dates.ts';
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

const CODE = 'https://code.wvlegislature.gov/';
const MORGANTOWN_ELECTIONS_URL = 'https://www.morgantownwv.gov/157/Election-Information';
const MORGANTOWN_ORDINANCE_URL =
  'https://www.morgantownwv.gov/DocumentCenter/View/6852/Ordinance_2026-20---Amend-City-Charter---Elections-Date';

/** The day of a municipality's regular election: set by each municipality, never computed. */
export const WV_MUNI_LOCAL_DATE = 'wv_muni_local_date';
/**
 * Charleston's quadrennial regular municipal election (2018, 2022, 2026, 2030, ...), held in
 * conjunction with the November state and county general election under Charleston City Charter § 35
 * and W. Va. Code §§ 8-5-5(a), 3-1-31(a).
 */
export const WV_MUNI_CHARLESTON_GENERAL = 'wv_muni_charleston_general';
/**
 * Morgantown's staggered ward council elections (odd wards 1, 3, 5, 7 on April 27, 2027; even
 * wards 2, 4, 6 on April 24, 2029) under Morgantown City Charter and Ordinance 2026-20.
 */
export const WV_MUNI_MORGANTOWN = 'wv_muni_morgantown';
/** The certificates of announcement filed with the recorder or clerk before that locally set day. */
export const WV_MUNI_LOCAL_FILING = 'wv_muni_local_filing';
/** Morgantown's charter nominating petition window (first Monday in January to second Monday in February). */
export const WV_MUNI_MORGANTOWN_FILING = 'wv_muni_morgantown_filing';

const CHARLESTON_FIRST_GENERAL_YEAR = 2018;

function sectionUrl(section: string): string {
  return `${CODE}${section}/`;
}

const CHARLESTON_GENERAL_DAY: Citation = {
  citation: 'W. Va. Code § 3-1-31(a); Charleston City Charter § 35',
  sourceUrl: sectionUrl('3-1-31'),
  quote:
    'General elections shall be held in the several election precincts of the state on the Tuesday next after the first Monday in November of each even year.',
  validFrom: '2018-01-01',
  validTo: null,
};

const MORGANTOWN_ELECTION_DAY: Citation = {
  citation: 'Morgantown City Charter; Morgantown Ordinance 2026-20',
  sourceUrl: MORGANTOWN_ELECTIONS_URL,
  quote: 'The next Morgantown City Council Election takes place on April 27, 2027.',
  validFrom: '2026-01-01',
  validTo: null,
};

const MORGANTOWN_FILING_WINDOW: Citation = {
  citation: 'Morgantown City Charter; Morgantown Ordinance 2026-20',
  sourceUrl: MORGANTOWN_ORDINANCE_URL,
  quote:
    'Nominating petitions open on the first Monday in January and close on the second Monday in February preceding the regular April municipal election.',
  validFrom: '2026-01-01',
  validTo: null,
};

function morgantownWardNumber(office: Pick<OfficeRef, 'districtKey'>): number | null {
  const key = office.districtKey ?? null;
  if (key === null) return null;
  const match = /(?:^|:|-)ward-(\d+)$/iu.exec(key);
  if (match === null) return null;
  const n = Number(match[1]);
  return Number.isInteger(n) && n >= 1 && n <= 7 ? n : null;
}

/** Morgantown charter petition window for an April election year: first Monday in Jan to second Monday in Feb. */
export function morgantownFilingPeriod(year: number): { opens: IsoDate; closes: IsoDate } {
  return {
    opens: nthWeekdayOfMonth(year, 1, MONDAY, 1),
    closes: nthWeekdayOfMonth(year, 2, MONDAY, 2),
  };
}

/**
 * The election day is the municipality's own: concurrent with a statewide primary or general
 * election by agreement with the county commission (8-5-5(a), 3-1-31(a)), or its charter's day until
 * the charter conforms (8-5-5(b)). No contest is given for general municipalities (D-330);
 * Charleston holds its quadrennial municipal election concurrently with the November general
 * election (2018, 2022, 2026, 2030, ...); Morgantown elects odd wards (1, 3, 5, 7) on the last
 * Tuesday in April 2027 and even wards (2, 4, 6) on the last Tuesday in April 2029.
 */
function contests(input: {
  readonly office: Pick<OfficeRef, 'schedule' | 'districtKey'>;
  readonly year: number;
}): readonly ContestOut[] {
  switch (input.office.schedule) {
    case WV_MUNI_LOCAL_DATE:
      return [];
    case WV_MUNI_CHARLESTON_GENERAL: {
      const { year } = input;
      if (
        year < CHARLESTON_FIRST_GENERAL_YEAR ||
        (year - CHARLESTON_FIRST_GENERAL_YEAR) % 4 !== 0
      ) {
        return [];
      }
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: CHARLESTON_GENERAL_DAY,
          electsOutright: false,
        },
      ];
    }
    case WV_MUNI_MORGANTOWN: {
      const ward = morgantownWardNumber(input.office);
      if (ward === null) return [];
      const isOddWard = ward % 2 === 1;
      if ((isOddWard && input.year === 2027) || (!isOddWard && input.year === 2029)) {
        return [
          {
            date: nthWeekdayOfMonth(input.year, 4, TUESDAY, -1),
            kind: 'general',
            party: null,
            dateCitation: MORGANTOWN_ELECTION_DAY,
            electsOutright: true,
          },
        ];
      }
      return [];
    }
    default:
      throw new RangeError(`wv municipal: unknown schedule ${input.office.schedule}`);
  }
}

/** 2024 amendments to § 3-5-7 apply from January 1, 2025 (§ 3-5-7(j)). */
const FILING_IN_FORCE: IsoDate = '2025-01-01';

function cite(
  citation: string,
  section: string,
  quote: string,
  validFrom: IsoDate = FILING_IN_FORCE,
): Citation {
  return { citation, sourceUrl: sectionUrl(section), quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_LAW_FILING_PERIOD = cite(
  'W. Va. Code § 3-5-7(c)',
  '3-5-7',
  'The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January before the primary election day and not later than the last Saturday in January before the primary election day and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
);

const MUNICIPAL_GENERAL_LAW = cite(
  'W. Va. Code § 8-5-6',
  '8-5-6',
  'Except as otherwise provided in the charter of any municipality, the provisions of general law with respect to the method and time for the filing of certificates of candidacy, nominating candidates, conducting primary and regular municipal elections, and determining and certifying the results of such elections, so far as applicable, shall apply to municipal elections',
  '2014-06-06',
);

/** General-law municipal filing period (W. Va. Code § 3-5-7(c), § 8-5-6): second Monday to last Saturday in January. */
export function wvMunicipalFilingPeriod(year: number): { opens: IsoDate; closes: IsoDate } {
  return {
    opens: nthWeekdayOfMonth(year, 1, MONDAY, 2),
    closes: nthWeekdayOfMonth(year, 1, SATURDAY, -1),
  };
}

/**
 * For spring and June municipal elections (such as May primary-concurrent or June 1 / June 8 towns),
 * general law sets candidate filing from the second Monday to the last Saturday in January
 * (W. Va. Code § 3-5-7(c), applied via § 8-5-6 unless a charter or ordinance provides otherwise).
 */
function filingTracks(input: {
  readonly office: { readonly trackSet: string };
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case WV_MUNI_LOCAL_FILING: {
      const { date, kind } = input.contest;
      const month = date.slice(5, 7);
      if ((kind !== 'general' && kind !== 'primary') || (month !== '05' && month !== '06')) {
        return [];
      }
      const year = Number(date.slice(0, 4));
      const { opens, closes } = wvMunicipalFilingPeriod(year);
      return [
        {
          track: 'nonpartisan',
          opensOn: computed(opens, GENERAL_LAW_FILING_PERIOD),
          closesOn: computed(closes, GENERAL_LAW_FILING_PERIOD),
          closesTime: computed('23:59', GENERAL_LAW_FILING_PERIOD),
          petitionOpens: null,
          petitionDue: null,
          fee: null,
          signatures: null,
          alternatives: [],
          whereToFile: computed(
            'check with your town recorder (municipal clerk or recorder; charter or ordinance may set different dates)',
            MUNICIPAL_GENERAL_LAW,
          ),
          withdrawalDeadline: null,
        },
      ];
    }
    case WV_MUNI_MORGANTOWN_FILING: {
      const { date, kind } = input.contest;
      const year = Number(date.slice(0, 4));
      if (kind !== 'general' || (year !== 2027 && year !== 2029)) {
        return [];
      }
      if (date !== nthWeekdayOfMonth(year, 4, TUESDAY, -1)) {
        return [];
      }
      const { opens, closes } = morgantownFilingPeriod(year);
      return [
        {
          track: 'nonpartisan',
          opensOn: computed(opens, MORGANTOWN_FILING_WINDOW),
          closesOn: computed(closes, MORGANTOWN_FILING_WINDOW),
          closesTime: null,
          petitionOpens: computed(opens, MORGANTOWN_FILING_WINDOW),
          petitionDue: computed(closes, MORGANTOWN_FILING_WINDOW),
          fee: null,
          signatures: null,
          alternatives: [],
          whereToFile: computed('Morgantown City Clerk', MORGANTOWN_FILING_WINDOW),
          withdrawalDeadline: null,
        },
      ];
    }
    default:
      throw new RangeError(`wv municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with notes quoting the residence rule
// and the general law a municipality's candidates file under unless its charter provides otherwise.

/** 2014 Senate Bill 547, the last amendment of 8-5-7, passed 8 March 2014 in effect ninety days from passage. */
export const WV_MUNI_RUN_PLAN_FROM: IsoDate = '2014-06-06';

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY: Note = {
  quote:
    '(c) Unless otherwise provided by charter provision or ordinance, the mayor, recorder and council members must be residents of the municipality and must be qualified voters entitled to vote for members of its governing body.',
  sourceUrl: sectionUrl('8-5-7'),
  ruleCitation: 'W. Va. Code § 8-5-7(c)',
};
const FILING: Note = {
  quote:
    'Except as otherwise provided in the charter of any municipality, the provisions of general law with respect to the method and time for the filing of certificates of candidacy, nominating candidates, conducting primary and regular municipal elections, and determining and certifying the results of such elections, so far as applicable, shall apply to municipal elections',
  sourceUrl: sectionUrl('8-5-6'),
  ruleCitation: 'W. Va. Code § 8-5-6',
};

const DECLARATION_WINDOW: Note = {
  quote: GENERAL_LAW_FILING_PERIOD.quote,
  sourceUrl: GENERAL_LAW_FILING_PERIOD.sourceUrl,
  ruleCitation: GENERAL_LAW_FILING_PERIOD.citation,
};

/** The office types whose run plan this part answers. */
export const WV_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council', 'city-officer'] as const;

const NOTES: Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>> = {
  check_eligibility: ELIGIBILITY,
  prepare_declaration: DECLARATION_WINDOW,
  file_paperwork: FILING,
};

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'WV',
    validFrom: WV_MUNI_RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: NOTES[step.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * The family's offices have no track (no contest is computed), so the plan is the same for every
 * track argument, `null` included.
 */
function runPlan(
  officeTypeId: string,
  _track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(WV_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (on < WV_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  return runPlanTemplate();
}

const MUNICIPAL_CANVASS = cite(
  'W. Va. Code §§ 8-4-10, 8-5-9, 8-5-17, 3-6-9',
  '3-6-9',
  'Municipal canvass begins on the fifth day (Sundays excepted) after the election and terms begin on the first July 1 following the election (by law, not later than the first 1 July after the vote).',
  '2016-01-01',
);

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    return null;
  }
  const year = Number(contest.date.slice(0, 4));
  const julyFirstSameYear: IsoDate = `${String(year)}-07-01`;
  const firstJulyAfter: IsoDate =
    contest.date < julyFirstSameYear ? julyFirstSameYear : `${String(year + 1)}-07-01`;
  return computed(firstJulyAfter, MUNICIPAL_CANVASS);
}

/** West Virginia's municipal family: city, town and village offices elected on locally set days. */
export const wvMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [WV_MUNI_LOCAL_DATE, WV_MUNI_CHARLESTON_GENERAL, WV_MUNI_MORGANTOWN],
  trackSets: [WV_MUNI_LOCAL_FILING, WV_MUNI_MORGANTOWN_FILING],
  runPlanOfficeTypes: [...WV_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan,
};
