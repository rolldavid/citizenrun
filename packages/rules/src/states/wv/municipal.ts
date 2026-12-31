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

const MORGANTOWN_MAY_PRIMARY_DATE_ELECTION: Citation = {
  citation: 'Morgantown City Charter; Morgantown Ordinance 2026-20; W. Va. Code § 3-5-1',
  sourceUrl: MORGANTOWN_ORDINANCE_URL,
  quote:
    'Beginning in 2030 for odd-numbered wards and 2032 for even-numbered wards, regular four-year general municipal council elections are held on the West Virginia state primary election date (second Tuesday in May under W. Va. Code § 3-5-1), with no party primary and no directly elected mayor.',
  validFrom: '2026-01-01',
  validTo: null,
};

const MORGANTOWN_CERTIFICATE_WINDOW: Citation = {
  citation: 'Morgantown City Charter § 7.02(b); Morgantown Ordinance 2026-20',
  sourceUrl: MORGANTOWN_ORDINANCE_URL,
  quote:
    'Certificates of announcement open on the second Monday in January and close on the last Saturday in January preceding the regular municipal election.',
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

const MORGANTOWN_DESIGNATED_OFFICIAL =
  'the filing official designated by Morgantown City Charter and Ordinance 2026-20';

function morgantownWardNumber(office: Pick<OfficeRef, 'districtKey'>): number | null {
  const key = office.districtKey ?? null;
  if (key === null) return null;
  const match = /(?:^|:|-)ward-(\d+)$/iu.exec(key);
  if (match === null) return null;
  const n = Number(match[1]);
  return Number.isInteger(n) && n >= 1 && n <= 7 ? n : null;
}

/** Morgantown Ordinance 2026-20 bridge and post-2030 ward term window. */
export type MorgantownWardTerm = {
  readonly ward: number;
  readonly electionDate: IsoDate;
  readonly isBridgeTerm: boolean;
  readonly termYears: 3 | 4;
  readonly termStart: IsoDate;
  readonly termEnd: IsoDate;
  readonly citation: Citation;
};

/**
 * Returns the Morgantown Ordinance 2026-20 election date and term window for a council ward in `year`:
 * - 2027 odd wards (1, 3, 5, 7): 2027-04-27, 3-year bridge term (2027-07-01..2030-06-30)
 * - 2029 even wards (2, 4, 6): 2029-04-24, 3-year bridge term (2029-07-01..2032-06-30)
 * - 2030+ odd wards (2030, 2034, ...) & 2032+ even wards (2032, 2036, ...): 4-year general
 *   municipal contests on the WV state May primary date (2nd Tuesday in May, W. Va. Code § 3-5-1).
 */
export function morgantownWardTerm(ward: number, year: number): MorgantownWardTerm | null {
  if (!Number.isInteger(ward) || ward < 1 || ward > 7) return null;
  const isOddWard = ward % 2 === 1;
  if (isOddWard && year === 2027) {
    return {
      ward,
      electionDate: nthWeekdayOfMonth(2027, 4, TUESDAY, -1),
      isBridgeTerm: true,
      termYears: 3,
      termStart: '2027-07-01',
      termEnd: '2030-06-30',
      citation: MORGANTOWN_ELECTION_DAY,
    };
  }
  if (!isOddWard && year === 2029) {
    return {
      ward,
      electionDate: nthWeekdayOfMonth(2029, 4, TUESDAY, -1),
      isBridgeTerm: true,
      termYears: 3,
      termStart: '2029-07-01',
      termEnd: '2032-06-30',
      citation: MORGANTOWN_ELECTION_DAY,
    };
  }
  if (isOddWard && year >= 2030 && (year - 2030) % 4 === 0) {
    return {
      ward,
      electionDate: nthWeekdayOfMonth(year, 5, TUESDAY, 2),
      isBridgeTerm: false,
      termYears: 4,
      termStart: `${String(year)}-07-01`,
      termEnd: `${String(year + 4)}-06-30`,
      citation: MORGANTOWN_MAY_PRIMARY_DATE_ELECTION,
    };
  }
  if (!isOddWard && year >= 2032 && (year - 2032) % 4 === 0) {
    return {
      ward,
      electionDate: nthWeekdayOfMonth(year, 5, TUESDAY, 2),
      isBridgeTerm: false,
      termYears: 4,
      termStart: `${String(year)}-07-01`,
      termEnd: `${String(year + 4)}-06-30`,
      citation: MORGANTOWN_MAY_PRIMARY_DATE_ELECTION,
    };
  }
  return null;
}

/** Morgantown Charter § 7.02(b) certificate of announcement window: second Monday to last Saturday in January. */
export function morgantownCertificatePeriod(year: number): { opens: IsoDate; closes: IsoDate } {
  return {
    opens: nthWeekdayOfMonth(year, 1, MONDAY, 2),
    closes: nthWeekdayOfMonth(year, 1, SATURDAY, -1),
  };
}

/** Morgantown charter nominating petition window: first Monday in Jan to second Monday in Feb. */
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
 * election (2018, 2022, 2026, 2030, ...); Morgantown elects odd wards (1, 3, 5, 7) on April 27,
 * 2027 (3-year bridge) and even wards (2, 4, 6) on April 24, 2029 (3-year bridge), transitioning
 * in 2030 (odd) and 2032 (even) to 4-year general contests on the WV state May primary date
 * (2nd Tuesday in May, W. Va. Code § 3-5-1) with no party primary and no directly elected mayor.
 */
function contests(input: {
  readonly office: Pick<OfficeRef, 'schedule' | 'districtKey' | 'officeTypeId'>;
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
      // Morgantown has no directly elected mayor under its council-manager charter.
      if (input.office.officeTypeId === 'mayor') return [];
      const ward = morgantownWardNumber(input.office);
      if (ward === null) return [];
      const term = morgantownWardTerm(ward, input.year);
      if (term === null) return [];
      return [
        {
          date: term.electionDate,
          kind: 'general',
          party: null,
          dateCitation: term.citation,
          electsOutright: true,
        },
      ];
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

// ---------------------------------------------------------------------------------------------
// West Virginia Municipal Exceptions (CR-80): Resolved BEFORE generic WV_MUNI_LOCAL_FILING fallback.

export type CaponBridgeContestSpec = {
  readonly contestId: string;
  readonly office: 'Mayor' | 'Council' | 'Recorder';
  readonly seats: number;
  readonly isUnexpired: boolean;
  readonly termStart: IsoDate | null;
  readonly electionDate: '2027-06-08';
};

export type CaponBridgeFilingSchedule = {
  readonly electionDate: '2027-06-08';
  readonly timeZone: 'America/New_York';
  readonly whereToFile: 'Capon Bridge Town Clerk';
  readonly inPersonWeekdays: {
    readonly from: '2027-01-11';
    readonly to: '2027-01-29';
    readonly hours: '09:00-17:00';
    readonly excludesHolidays: true;
  };
  readonly inPersonSaturday: {
    readonly date: '2027-01-30';
    readonly hours: '09:00-23:59';
  };
  readonly uspsPostmarkCutoff: {
    readonly date: '2027-01-30';
    readonly beforeTime: '23:59';
  };
  readonly fee: null;
  readonly indigentPetitionAlternative: {
    readonly signaturesPerDollar: 4;
    readonly signerRequirement: 'registered town voters';
  };
  readonly contests: readonly CaponBridgeContestSpec[];
};

const CAPON_BRIDGE_NOTICE_CITATION: Citation = {
  citation: 'Town of Capon Bridge 2027 Election Notice; W. Va. Code §§ 3-5-7(c), 3-5-8a, 8-5-6',
  sourceUrl: sectionUrl('3-5-8a'),
  quote:
    'Regular municipal election June 8, 2027 for Mayor (full), Council (3 full seats), Council (1 unexpired seat), and Recorder (1 unexpired seat). Filing with Capon Bridge Town Clerk weekdays Jan 11–29 (09:00–17:00 excl. holidays), Saturday Jan 30 (09:00–23:59), or USPS postmarked before midnight Jan 30; indigent petition alternative of 4 registered town voter signatures per $1 of filing fee.',
  validFrom: '2026-01-01',
  validTo: null,
};

export const CAPON_BRIDGE_2027_NOTICE: CaponBridgeFilingSchedule = Object.freeze({
  electionDate: '2027-06-08',
  timeZone: 'America/New_York',
  whereToFile: 'Capon Bridge Town Clerk',
  inPersonWeekdays: Object.freeze({
    from: '2027-01-11',
    to: '2027-01-29',
    hours: '09:00-17:00',
    excludesHolidays: true,
  }),
  inPersonSaturday: Object.freeze({
    date: '2027-01-30',
    hours: '09:00-23:59',
  }),
  uspsPostmarkCutoff: Object.freeze({
    date: '2027-01-30',
    beforeTime: '23:59',
  }),
  fee: null,
  indigentPetitionAlternative: Object.freeze({
    signaturesPerDollar: 4,
    signerRequirement: 'registered town voters',
  }),
  contests: Object.freeze<readonly CaponBridgeContestSpec[]>([
    {
      contestId: 'capon-bridge-2027-mayor-full',
      office: 'Mayor',
      seats: 1,
      isUnexpired: false,
      termStart: '2027-07-01',
      electionDate: '2027-06-08',
    },
    {
      contestId: 'capon-bridge-2027-council-full',
      office: 'Council',
      seats: 3,
      isUnexpired: false,
      termStart: '2027-07-01',
      electionDate: '2027-06-08',
    },
    {
      contestId: 'capon-bridge-2027-council-unexpired',
      office: 'Council',
      seats: 1,
      isUnexpired: true,
      termStart: null,
      electionDate: '2027-06-08',
    },
    {
      contestId: 'capon-bridge-2027-recorder-unexpired',
      office: 'Recorder',
      seats: 1,
      isUnexpired: true,
      termStart: null,
      electionDate: '2027-06-08',
    },
  ]),
});

const HARPERS_FERRY_ART_103: Citation = {
  citation: 'Town of Harpers Ferry Codified Ordinances Art. 103; W. Va. Code § 8-5-6',
  sourceUrl: sectionUrl('8-5-6'),
  quote:
    'Harpers Ferry municipal elections are nonpartisan under Art. 103; the Recorder serves as chief election official; filing fee is 0.5% of annual salary; 5 council seats are distinct from the 7-member governing body (5 council, Mayor, Recorder).',
  validFrom: '2025-01-01',
  validTo: null,
};

export type WvMunicipalException =
  | {
      readonly municipality: 'capon-bridge';
      readonly action: 'notice_override';
      readonly notice: CaponBridgeFilingSchedule;
      readonly suppressGenericFallback: true;
    }
  | {
      readonly municipality: 'lewisburg';
      readonly action: 'hold_conflicting_rules';
      readonly reason: 'conflicting_convention_rules';
      readonly suppressGenericFallback: true;
    }
  | {
      readonly municipality: 'beverly';
      readonly action: 'fixed_printed_date';
      readonly printedElectionDate: '2027-05-05';
      readonly weekday: 'Wednesday';
      readonly rollToTuesday: false;
      readonly suppressGenericFallback: true;
    }
  | {
      readonly municipality: 'clendenin';
      readonly action: 'date_only_override';
      readonly electionDate: '2027-06-08';
      readonly filingWindowVerified: false;
      readonly suppressGenericFallback: true;
    }
  | {
      readonly municipality: 'harpers-ferry';
      readonly action: 'charter_override';
      readonly partisan: false;
      readonly ordinanceArticle: 'Art. 103';
      readonly chiefElectionOfficial: 'Recorder';
      readonly feePercentAnnualSalary: 0.5;
      readonly councilSeats: 5;
      readonly governingBodySize: 7;
      readonly suppressGenericFallback: true;
    }
  | {
      readonly municipality: 'flatwoods';
      readonly action: 'term_end_only_hold';
      readonly termEnd: '2029-06-30';
      readonly electionDate: null;
      readonly deriveElectionFromTermEnd: false;
      readonly suppressGenericFallback: true;
    };

const WV_MUNI_EXCEPTION_PATTERNS: readonly (readonly [RegExp, WvMunicipalException])[] = [
  [
    /\bcapon[-_ ]?bridge\b/iu,
    {
      municipality: 'capon-bridge',
      action: 'notice_override',
      notice: CAPON_BRIDGE_2027_NOTICE,
      suppressGenericFallback: true,
    },
  ],
  [
    /\blewisburg\b/iu,
    {
      municipality: 'lewisburg',
      action: 'hold_conflicting_rules',
      reason: 'conflicting_convention_rules',
      suppressGenericFallback: true,
    },
  ],
  [
    /\bbeverly\b/iu,
    {
      municipality: 'beverly',
      action: 'fixed_printed_date',
      printedElectionDate: '2027-05-05',
      weekday: 'Wednesday',
      rollToTuesday: false,
      suppressGenericFallback: true,
    },
  ],
  [
    /\bclendenin\b/iu,
    {
      municipality: 'clendenin',
      action: 'date_only_override',
      electionDate: '2027-06-08',
      filingWindowVerified: false,
      suppressGenericFallback: true,
    },
  ],
  [
    /\bharpers[-_ ]?ferry\b/iu,
    {
      municipality: 'harpers-ferry',
      action: 'charter_override',
      partisan: false,
      ordinanceArticle: 'Art. 103',
      chiefElectionOfficial: 'Recorder',
      feePercentAnnualSalary: 0.5,
      councilSeats: 5,
      governingBodySize: 7,
      suppressGenericFallback: true,
    },
  ],
  [
    /\bflatwoods\b/iu,
    {
      municipality: 'flatwoods',
      action: 'term_end_only_hold',
      termEnd: '2029-06-30',
      electionDate: null,
      deriveElectionFromTermEnd: false,
      suppressGenericFallback: true,
    },
  ],
];

/**
 * Resolves a West Virginia municipal exception guard by municipality slug, name, templateKey, or
 * jurisdiction/district identifier BEFORE falling back to generic `WV_MUNI_LOCAL_FILING`.
 */
export function resolveWvMunicipalException(
  identifier: string | null | undefined,
): WvMunicipalException | null {
  if (!identifier) return null;
  for (const [pattern, exception] of WV_MUNI_EXCEPTION_PATTERNS) {
    if (pattern.test(identifier)) return exception;
  }
  return null;
}

function officeExceptionOf(
  office: Pick<OfficeRef, 'trackSet'> &
    Partial<Pick<OfficeRef, 'jurisdictionKey' | 'templateKey' | 'districtKey'>>,
): WvMunicipalException | null {
  return (
    resolveWvMunicipalException(office.jurisdictionKey) ??
    resolveWvMunicipalException(office.templateKey) ??
    resolveWvMunicipalException(office.districtKey)
  );
}

/**
 * For spring and June municipal elections (such as May primary-concurrent or June 1 / June 8 towns),
 * resolves named municipal exception guards first (Capon Bridge 2027 notice, Lewisburg, Beverly,
 * Clendenin, Harpers Ferry, Flatwoods) before applying general-law candidate filing from the second
 * Monday to the last Saturday in January (W. Va. Code § 3-5-7(c), applied via § 8-5-6 unless a
 * charter or ordinance provides otherwise).
 */
function filingTracks(input: {
  readonly office: Pick<OfficeRef, 'trackSet'> &
    Partial<Pick<OfficeRef, 'jurisdictionKey' | 'templateKey' | 'districtKey' | 'officeTypeId'>>;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case WV_MUNI_LOCAL_FILING: {
      const { date, kind } = input.contest;
      const exception = officeExceptionOf(input.office);
      if (exception !== null) {
        if (exception.municipality === 'capon-bridge') {
          if (kind !== 'general' || date !== '2027-06-08') return [];
          return [
            {
              track: 'nonpartisan',
              opensOn: computed('2027-01-11', CAPON_BRIDGE_NOTICE_CITATION),
              closesOn: computed('2027-01-30', CAPON_BRIDGE_NOTICE_CITATION),
              closesTime: computed('23:59', CAPON_BRIDGE_NOTICE_CITATION),
              petitionOpens: null,
              petitionDue: null,
              fee: null,
              signatures: null,
              alternatives: [
                {
                  kind: 'petition_in_lieu_of_fee',
                  signatures: computed({ kind: 'fixed', count: 4 }, CAPON_BRIDGE_NOTICE_CITATION),
                },
              ],
              whereToFile: computed(
                CAPON_BRIDGE_2027_NOTICE.whereToFile,
                CAPON_BRIDGE_NOTICE_CITATION,
              ),
              withdrawalDeadline: null,
            },
          ];
        }
        if (exception.municipality === 'harpers-ferry') {
          const month = date.slice(5, 7);
          if (kind !== 'general' || (month !== '05' && month !== '06')) return [];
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
              fee: computed({ kind: 'percent_of_annual_pay', percent: 0.5 }, HARPERS_FERRY_ART_103),
              signatures: null,
              alternatives: [],
              whereToFile: computed(
                'Harpers Ferry Recorder (chief election official under Art. 103)',
                HARPERS_FERRY_ART_103,
              ),
              withdrawalDeadline: null,
            },
          ];
        }
        // Lewisburg (conflicting convention rules), Beverly (fixed Wed 2027-05-05), Clendenin
        // (date-only 2027-06-08), and Flatwoods (term end 2029-06-30 only) never fall through to
        // generic WV_MUNI_LOCAL_FILING.
        return [];
      }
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
      if (input.office.officeTypeId === 'mayor') return [];
      const { date, kind } = input.contest;
      const year = Number(date.slice(0, 4));
      if (kind !== 'general') return [];

      // 2027 and 2029 bridge elections (last Tuesday in April): separate certificate of
      // announcement window (§ 7.02(b): 2nd Mon – last Sat in Jan) from nominating petition
      // window (1st Mon in Jan – 2nd Mon in Feb).
      if ((year === 2027 || year === 2029) && date === nthWeekdayOfMonth(year, 4, TUESDAY, -1)) {
        const cert = morgantownCertificatePeriod(year);
        const petition = morgantownFilingPeriod(year);
        return [
          {
            track: 'nonpartisan',
            opensOn: computed(cert.opens, MORGANTOWN_CERTIFICATE_WINDOW),
            closesOn: computed(cert.closes, MORGANTOWN_CERTIFICATE_WINDOW),
            closesTime: null,
            petitionOpens: computed(petition.opens, MORGANTOWN_FILING_WINDOW),
            petitionDue: computed(petition.closes, MORGANTOWN_FILING_WINDOW),
            fee: null,
            signatures: null,
            alternatives: [],
            whereToFile: computed(MORGANTOWN_DESIGNATED_OFFICIAL, MORGANTOWN_FILING_WINDOW),
            withdrawalDeadline: null,
          },
        ];
      }

      // 2030+ general municipal elections on the WV state May primary date (2nd Tuesday in May):
      // certificate of announcement (2nd Mon – last Sat in Jan) + nominating petition window.
      if (year >= 2030 && year % 2 === 0 && date === nthWeekdayOfMonth(year, 5, TUESDAY, 2)) {
        const cert = morgantownCertificatePeriod(year);
        const petition = morgantownFilingPeriod(year);
        return [
          {
            track: 'nonpartisan',
            opensOn: computed(cert.opens, MORGANTOWN_CERTIFICATE_WINDOW),
            closesOn: computed(cert.closes, MORGANTOWN_CERTIFICATE_WINDOW),
            closesTime: null,
            petitionOpens: computed(petition.opens, MORGANTOWN_MAY_PRIMARY_DATE_ELECTION),
            petitionDue: computed(petition.closes, MORGANTOWN_MAY_PRIMARY_DATE_ELECTION),
            fee: null,
            signatures: null,
            alternatives: [],
            whereToFile: computed(
              MORGANTOWN_DESIGNATED_OFFICIAL,
              MORGANTOWN_MAY_PRIMARY_DATE_ELECTION,
            ),
            withdrawalDeadline: null,
          },
        ];
      }

      return [];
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
