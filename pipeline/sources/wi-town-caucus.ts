// Wisconsin town and village caucus notices, caucus minutes, and April spring election results
// (Wis. Stat. 8.05(1), 60.30, 61.23, 5.02(21)).
//
// Wisconsin towns and villages that do not use nomination papers nominate candidates at a January
// caucus held between January 2 and January 21 (Wis. Stat. 8.05(1)(a)). A caucus nominee is a
// candidate for the April spring election ballot — never an elected winner or seated incumbent,
// even when only one person is nominated. Winners are seated after the April canvass on the
// statutory first day of the term (the third Tuesday in April for town board members, town clerks,
// town treasurers, village presidents, and village trustees; May 1 for other village officers;
// June 1 for assessors).
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { TUESDAY, nthWeekdayOfMonth } from '@citizenrun/rules';
import type { RunContext } from '../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './state-local-rosters/types.ts';
import type { DirectoryRead, DirectoryRow } from './state-local-rosters/types.ts';

export const SOURCE_IDS = ['wi-town-notices'] as const;
export const WI_TOWN_CAUCUS_KEY = SOURCE_IDS[0];

export type WiTownCaucusPageSpec = {
  readonly url: string;
  readonly expectedUnit: {
    readonly kind: 'town' | 'village';
    readonly name: string;
    readonly county: string;
  };
};

/** Verified Wisconsin town notice pages registered under `wi-town-notices` in `data/sources.yaml`. */
export const WI_TOWN_CAUCUS_PAGES: readonly WiTownCaucusPageSpec[] = Object.freeze([
  {
    url: 'https://tn.siren.wi.gov/elections/',
    expectedUnit: { kind: 'town', name: 'Siren', county: 'Burnett' },
  },
  {
    url: 'https://townofnevawi.gov/elections/',
    expectedUnit: { kind: 'town', name: 'Neva', county: 'Langlade' },
  },
]);

/** Statutory caucus establishment window for a Wisconsin spring election (Wis. Stat. 8.05(1)(a)). */
export type WisconsinCaucusWindow = {
  readonly electionYear: number;
  readonly opensOn: string;
  readonly closesOn: string;
  readonly springElectionDate: string;
  readonly noticeCheckOpensOn: string;
  readonly noticeCheckClosesOn: string;
  readonly minutesCheckClosesOn: string;
  readonly aprilResultsOpensOn: string;
  readonly aprilResultsClosesOn: string;
};

export type WisconsinCaucusOfficeKind =
  | 'town-board'
  | 'town-clerk'
  | 'town-treasurer'
  | 'town-constable'
  | 'village-president'
  | 'village-trustee'
  | 'village-clerk'
  | 'village-treasurer'
  | 'village-constable'
  | 'assessor';

export type WisconsinMunicipalityUnit = {
  readonly kind: 'town' | 'village';
  readonly name: string;
  readonly county: string | null;
  readonly ambiguousWithoutCounty: boolean;
  readonly unitKey: string | null;
};

export type WisconsinCaucusNoticeStatus = 'found' | 'stale_year' | 'ask_clerk';

export type WisconsinCaucusNoticeResult = {
  readonly status: WisconsinCaucusNoticeStatus;
  readonly guidance: string | null;
  readonly url: string;
  readonly targetYear: number;
  readonly unit: WisconsinMunicipalityUnit | null;
  readonly caucusDate: string | null;
  readonly caucusTime: string | null;
  readonly inStatutoryWindow: boolean;
  readonly forTargetYear: boolean;
  readonly location: string | null;
  readonly officesUp: readonly string[];
  readonly excludedCountySupervisors: number;
};

export type WisconsinCaucusNominee = {
  readonly office: string;
  readonly officeKind: WisconsinCaucusOfficeKind;
  readonly name: string;
  /** A caucus nominee is always a candidate for the April ballot, never yet elected. */
  readonly role: 'candidate';
  readonly status: 'filed';
  readonly elected: false;
  readonly soleNominee: boolean;
  readonly ballotDisplay: 'the only name on the ballot' | 'contested_on_ballot';
  readonly springElectionDate: string;
  readonly earliestSeatingDate: string;
};

export type WisconsinCaucusMinutesResult = {
  readonly status: 'found' | 'stale_year' | 'no_nominees';
  readonly url: string;
  readonly targetYear: number;
  readonly unit: WisconsinMunicipalityUnit | null;
  readonly caucusDate: string | null;
  readonly inStatutoryWindow: boolean;
  readonly nominees: readonly WisconsinCaucusNominee[];
  readonly excludedCountySupervisors: number;
  readonly rejectedPiiCount: number;
};

export type WisconsinTownResultRow = {
  readonly office: string;
  readonly officeKind: WisconsinCaucusOfficeKind;
  readonly candidateName: string;
  readonly votes: number | null;
  readonly winner: boolean;
  readonly termStartDate: string;
  readonly seatNow: boolean;
};

export type WisconsinTownSpringResults = {
  readonly url: string;
  readonly targetYear: number;
  readonly checkedOn: string;
  readonly unit: WisconsinMunicipalityUnit | null;
  readonly isCanvassed: boolean;
  readonly results: readonly WisconsinTownResultRow[];
  readonly emptyPageAction: 'keep_incumbent' | 'none';
  readonly fallbackToTownSite: boolean;
  readonly excludedCountySupervisors: number;
  readonly rejectedPiiCount: number;
};

export type WisconsinCaucusCheckAction =
  | {
      readonly action: 'check_caucus_notice_daily';
      readonly cadence: 'daily';
      readonly fallbackGuidance: 'Ask the municipal clerk';
    }
  | {
      readonly action: 'check_caucus_minutes_weekly';
      readonly cadence: 'weekly';
      readonly fallbackSource: 'county_ballot_list';
    }
  | {
      readonly action: 'fallback_county_ballot_list';
      readonly cadence: 'weekly';
      readonly fallbackGuidance: 'Ask the municipal clerk';
    }
  | {
      readonly action: 'check_april_results_daily';
      readonly cadence: 'daily';
      readonly source: 'county_results' | 'town_site';
    }
  | {
      readonly action: 'seat_on_term_start';
      readonly earliestSeatingDate: string;
    }
  | {
      readonly action: 'wait_for_term_start';
      readonly earliestSeatingDate: string;
    }
  | {
      readonly action: 'idle';
    };

/**
 * Wisconsin town names that exist in multiple counties and therefore require county
 * disambiguation before matching a notice or minutes document to a jurisdiction.
 */
export const AMBIGUOUS_WI_TOWN_NAMES: ReadonlySet<string> = new Set([
  'adams',
  'albion',
  'alma',
  'almond',
  'alto',
  'amherst',
  'ashland',
  'aurora',
  'avon',
  'baldwin',
  'baraboo',
  'beaver',
  'belmont',
  'beloit',
  'berlin',
  'black creek',
  'bloomfield',
  'brighton',
  'brooklyn',
  'burlington',
  'caledonia',
  'center',
  'chester',
  'cleveland',
  'clinton',
  'columbus',
  'concord',
  'dayton',
  'delavan',
  'eagle',
  'eaton',
  'eden',
  'eldorado',
  'farmington',
  'fayette',
  'florence',
  'forest',
  'franklin',
  'fremont',
  'fulton',
  'garfield',
  'geneva',
  'georgetown',
  'germantown',
  'grant',
  'green valley',
  'greenfield',
  'greenwood',
  'hamilton',
  'harmony',
  'hartford',
  'herman',
  'highland',
  'jackson',
  'jefferson',
  'kingston',
  'lafayette',
  'lake',
  'lebanon',
  'leeds',
  'leon',
  'liberty',
  'lima',
  'lincoln',
  'linden',
  'lisbon',
  'lowell',
  'lyndon',
  'madison',
  'manchester',
  'maple',
  'maple grove',
  'marion',
  'medina',
  'melrose',
  'milton',
  'monroe',
  'montpelier',
  'montrose',
  'naples',
  'newport',
  'newton',
  'oak grove',
  'oakland',
  'oregon',
  'orion',
  'osceola',
  'palmyra',
  'perry',
  'pierce',
  'plainfield',
  'pleasant valley',
  'plymouth',
  'polk',
  'porter',
  'portland',
  'prairie',
  'preston',
  'princeton',
  'quincy',
  'randolph',
  'richfield',
  'richland',
  'richmond',
  'ridgeway',
  'ripon',
  'rock',
  'rockland',
  'rome',
  'rose',
  'rubicon',
  'scott',
  'seneca',
  'sharon',
  'shelby',
  'sherman',
  'somerset',
  'spring brook',
  'spring green',
  'spring valley',
  'springfield',
  'stanton',
  'sterling',
  'stockholm',
  'sullivan',
  'summit',
  'sumner',
  'troy',
  'union',
  'utica',
  'vernon',
  'vienna',
  'warren',
  'washington',
  'waterford',
  'watertown',
  'waukesha',
  'wayne',
  'westfield',
  'weston',
  'wheatland',
  'wheaton',
  'wilson',
  'winchester',
  'windsor',
  'wood',
  'york',
]);

const MONTHS: Readonly<Record<string, number>> = {
  january: 1,
  jan: 1,
  february: 2,
  feb: 2,
  march: 3,
  mar: 3,
  april: 4,
  apr: 4,
  may: 5,
  june: 6,
  jun: 6,
  july: 7,
  jul: 7,
  august: 8,
  aug: 8,
  september: 9,
  sep: 9,
  sept: 9,
  october: 10,
  oct: 10,
  november: 11,
  nov: 11,
  december: 12,
  dec: 12,
};

const COUNTY_SUPERVISOR_RE =
  /\bcounty\s+(?:board\s+(?:of\s+)?)?supervisors?\b|\bcounty\s+board\b/iu;

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/gu;
const STREET_ADDRESS_RE =
  /\b(?:[NSEW]\d{1,5}[NSEW]?\d{0,5}|\d{1,5})\s+[A-Za-z0-9'.-]+(?:\s+[A-Za-z0-9'.-]+){0,3}\s+(?:St(?:reet)?|Rd|Road|Ave(?:nue)?|Dr(?:ive)?|Ln|Lane|Ct|Court|Way|Blvd|Hwy|Highway|Cty|County\s+Rd|Trl|Trail|Cir(?:cle)?)\.?\b/giu;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isRealIsoDate(value: string): boolean {
  if (!IsoDateSchema.safeParse(value).success) return false;
  const [y, m, d] = value.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function makeIsoDate(year: number, month: number, day: number): string | null {
  const iso = `${String(year).padStart(4, '0')}-${pad2(month)}-${pad2(day)}`;
  return isRealIsoDate(iso) ? iso : null;
}

function slugPart(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '');
}

function toTitleCase(value: string): string {
  return value
    .trim()
    .split(/\s+/u)
    .filter(Boolean)
    .map((word) => {
      if (/^st\.?$/iu.test(word)) return 'St.';
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

function stripHtmlAndDecode(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<\/?(?:p|div|li|tr|br|h[1-6]|section|article|td|th)\b[^>]*>/giu, '\n')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&rsquo;|&#8217;/giu, "'")
    .replace(/&ldquo;|&rdquo;|&#8220;|&#8221;/giu, '"')
    .replace(/&ndash;|&mdash;|&#8211;|&#8212;/giu, ' - ')
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n[ \t]+/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

/** First Tuesday in April (Wis. Stat. 5.02(21)). */
export function wiSpringElectionDate(electionYear: number): string {
  return nthWeekdayOfMonth(electionYear, 4, TUESDAY, 1);
}

/** Third Tuesday in April (Wis. Stat. 60.30(4)(b), 61.23(1)). */
export function wiThirdTuesdayApril(electionYear: number): string {
  return nthWeekdayOfMonth(electionYear, 4, TUESDAY, 3);
}

/** Statutory first day of the term for a Wisconsin town or village office elected in April. */
export function wiTownTermStartDate(
  electionYear: number,
  officeKind: WisconsinCaucusOfficeKind,
): string {
  switch (officeKind) {
    case 'town-board':
    case 'town-clerk':
    case 'town-treasurer':
    case 'village-president':
    case 'village-trustee':
      return wiThirdTuesdayApril(electionYear);
    case 'village-clerk':
    case 'village-treasurer':
    case 'village-constable':
    case 'town-constable':
      return `${String(electionYear)}-05-01`;
    case 'assessor':
      return `${String(electionYear)}-06-01`;
  }
}

/** Statutory January 2–21 caucus window and monitoring windows for `electionYear`. */
export function wiCaucusMonitoringWindows(electionYear: number): WisconsinCaucusWindow {
  const springDate = wiSpringElectionDate(electionYear);
  const dayNum = Number(springDate.slice(8, 10));
  const aprilResultsOpensOn = `${String(electionYear)}-04-${pad2(dayNum + 1)}`;
  return {
    electionYear,
    opensOn: `${String(electionYear)}-01-02`,
    closesOn: `${String(electionYear)}-01-21`,
    springElectionDate: springDate,
    noticeCheckOpensOn: `${String(electionYear - 1)}-12-28`,
    noticeCheckClosesOn: `${String(electionYear)}-01-21`,
    minutesCheckClosesOn: `${String(electionYear)}-01-28`,
    aprilResultsOpensOn,
    aprilResultsClosesOn: wiThirdTuesdayApril(electionYear),
  };
}

/** True when `isoDate` falls within the statutory January 2–21 caucus window of its year. */
export function isWithinWisconsinCaucusWindow(isoDate: string): boolean {
  if (!isRealIsoDate(isoDate)) return false;
  const year = isoDate.slice(0, 4);
  return isoDate >= `${year}-01-02` && isoDate <= `${year}-01-21`;
}

/**
 * Resolves a Wisconsin town or village identity, preserving town-vs-city distinction and requiring
 * county disambiguation for multi-county town names.
 */
export function disambiguateWisconsinUnit(input: {
  readonly kind: 'town' | 'village';
  readonly name: string;
  readonly county?: string | null;
}): WisconsinMunicipalityUnit {
  const cleanedName = toTitleCase(
    input.name
      .replace(/^(?:the\s+)?(?:town|village)\s+of\s+/iu, '')
      .replace(/\s+(?:town|village)$/iu, '')
      .replace(/[.,;:]+$/gu, ''),
  );
  const cleanedCounty =
    input.county != null && input.county.trim() !== ''
      ? toTitleCase(input.county.replace(/\s+county$/iu, '').replace(/[.,;:]+$/gu, ''))
      : null;
  const normalizedName = cleanedName.toLowerCase();
  const ambiguousWithoutCounty =
    input.kind === 'town' && AMBIGUOUS_WI_TOWN_NAMES.has(normalizedName) && cleanedCounty === null;
  const unitKey = ambiguousWithoutCounty
    ? null
    : cleanedCounty !== null
      ? `wi:${input.kind}:${slugPart(cleanedName)}:${slugPart(cleanedCounty)}`
      : `wi:${input.kind}:${slugPart(cleanedName)}`;
  return {
    kind: input.kind,
    name: cleanedName,
    county: cleanedCounty,
    ambiguousWithoutCounty,
    unitKey,
  };
}

const UNIT_NAME_STOP = new Set([
  'the',
  'caucus',
  'notice',
  'meeting',
  'annual',
  'spring',
  'election',
  'elections',
  'board',
  'hall',
  'clerk',
  'wisconsin',
  'wi',
  'will',
  'shall',
  'is',
  'are',
  'on',
  'in',
  'at',
  'for',
  'to',
  'hereby',
  'gives',
  'county',
]);

function extractUnitFromText(
  text: string,
  expectedUnit?: {
    readonly kind: 'town' | 'village';
    readonly name: string;
    readonly county?: string | null;
  },
): WisconsinMunicipalityUnit | null {
  const countyMatch =
    /\b([A-Z][a-z]+(?:\.?[ \t]+[A-Z][a-z]+)?)[ \t]+County(?:,?[ \t]+(?:WI|Wisconsin))?\b/u.exec(
      text,
    );
  const detectedCounty = countyMatch?.[1]?.trim() ?? null;

  if (expectedUnit !== undefined) {
    return disambiguateWisconsinUnit({
      kind: expectedUnit.kind,
      name: expectedUnit.name,
      county: expectedUnit.county ?? detectedCounty,
    });
  }

  const unitMatch =
    /\b(Town|Village)[ \t]+of[ \t]+([A-Z][A-Za-z'.-]+(?:[ \t]+[A-Z][A-Za-z'.-]+){0,3})\b/u.exec(
      text,
    );
  if (unitMatch === null) return null;
  const kind = unitMatch[1]?.toLowerCase() as 'town' | 'village';
  const rawWords = (unitMatch[2] ?? '').split(/\s+/u);
  const kept: string[] = [];
  for (const word of rawWords) {
    if (kept.length > 0 && UNIT_NAME_STOP.has(word.toLowerCase().replace(/[.,;:]+$/gu, ''))) {
      break;
    }
    kept.push(word);
  }
  if (kept.length === 0) return null;
  return disambiguateWisconsinUnit({
    kind,
    name: kept.join(' '),
    county: detectedCounty,
  });
}

function parseCaucusDate(text: string, targetYear: number): string | null {
  // 1. Explicit ISO date YYYY-MM-DD.
  const isoRe = /\b(20\d{2})-(\d{2})-(\d{2})\b/gu;
  for (const m of text.matchAll(isoRe)) {
    const iso = makeIsoDate(Number(m[1]), Number(m[2]), Number(m[3]));
    if (iso !== null && iso.slice(5, 7) === '01') return iso;
  }

  // 2. Full month/day/year near caucus or general text: "January 16, 2027", "Jan. 11, 2027".
  const monthDayYearRe =
    /\b(Jan(?:uary|\.)?|Feb(?:ruary|\.)?|Mar(?:ch|\.)?|Apr(?:il|\.)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/giu;
  const candidates: string[] = [];
  for (const m of text.matchAll(monthDayYearRe)) {
    const monthKey = (m[1] ?? '').toLowerCase().replace(/\.$/u, '');
    const month = MONTHS[monthKey];
    const day = Number(m[2]);
    const year = Number(m[3]);
    if (month !== undefined) {
      const iso = makeIsoDate(year, month, day);
      if (iso !== null) candidates.push(iso);
    }
  }
  const janTarget = candidates.find(
    (d) => d.startsWith(`${String(targetYear)}-01-`) && isWithinWisconsinCaucusWindow(d),
  );
  if (janTarget !== undefined) return janTarget;
  const anyJan = candidates.find((d) => d.slice(5, 7) === '01');
  if (anyJan !== undefined) return anyJan;

  // 3. Numeric US date: 01/15/2026 or 1/16/27 or 01-15-26.
  const numericRe = /\b(0?1)[/-](\d{1,2})[/-](20\d{2}|\d{2})\b/gu;
  for (const m of text.matchAll(numericRe)) {
    const rawYear = m[3] ?? '';
    const year = rawYear.length === 2 ? 2000 + Number(rawYear) : Number(rawYear);
    const iso = makeIsoDate(year, Number(m[1]), Number(m[2]));
    if (iso !== null) return iso;
  }

  // 4. Month + day without year ONLY when the document explicitly names a 4-digit caucus year
  // (e.g. "2027 Town Caucus ... Jan 16 at 10am") so undated recurring event templates are ignored.
  const explicitYearMatch =
    /\b(20\d{2})\s+(?:town|village|municipal)?\s*caucus\b|\bcaucus\b[^.\n]{0,40}\b(20\d{2})\b/iu.exec(
      text,
    );
  const explicitYear = explicitYearMatch?.[1] ?? explicitYearMatch?.[2];
  if (explicitYear !== undefined) {
    const monthDayRe = /\b(Jan(?:uary|\.)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/giu;
    for (const m of text.matchAll(monthDayRe)) {
      const iso = makeIsoDate(Number(explicitYear), 1, Number(m[2]));
      if (iso !== null) return iso;
    }
  }

  return null;
}

function parseCaucusTime(text: string): string | null {
  const m = /\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/iu.exec(text);
  if (m === null) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2] ?? '0');
  const meridiem = (m[3] ?? '').toLowerCase().replace(/\./gu, '');
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null;
  if (meridiem === 'pm' && hour !== 12) hour += 12;
  if (meridiem === 'am' && hour === 12) hour = 0;
  return `${pad2(hour)}:${pad2(minute)}`;
}

function sanitizeLocation(raw: string): string | null {
  const cleaned = raw
    .replace(/(?:,\s*|\s+)(?:call|phone|tel|email|contact)\b.*$/iu, '')
    .replace(EMAIL_RE, '')
    .replace(PHONE_RE, '')
    .replace(STREET_ADDRESS_RE, '')
    .replace(/\.(?:\s+.*)?$/u, '')
    .replace(/(?:,\s*){2,}/gu, ', ')
    .replace(/\s*[,;|-]+\s*$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned.length < 3 || looksPersonal(cleaned)) return null;
  return cleaned;
}

function parseLocation(text: string): string | null {
  const patterns = [
    /\b(?:held\s+at|location\s*:|place\s*:|at\s+the)\s+([^\n]{3,140})/iu,
    /\b([A-Z][A-Za-z'.-]+(?:[ \t]+[A-Z][A-Za-z'.-]+){0,4}[ \t]+(?:Town[ \t]+Hall|Village[ \t]+Hall|Municipal[ \t]+(?:Building|Center)|Community[ \t]+Center|Fire[ \t]+Station))\b/u,
  ];
  for (const re of patterns) {
    const m = re.exec(text);
    if (m?.[1] !== undefined) {
      const loc = sanitizeLocation(m[1]);
      if (loc !== null) return loc;
    }
  }
  return null;
}

type OfficeMatchRule = {
  readonly pattern: RegExp;
  readonly label: string;
  readonly kind: WisconsinCaucusOfficeKind;
};

const WI_CAUCUS_OFFICE_RULES: readonly OfficeMatchRule[] = [
  {
    pattern: /\b(?:town\s+)?(?:board\s+)?chair(?:person|man|woman)?\b/iu,
    label: 'Town Board Chairperson',
    kind: 'town-board',
  },
  {
    pattern: /\b(?:town\s+)?(?:board\s+)?supervisor(?:\s*(?:#|no\.?\s*|seat\s*)?([1-4]))?\b/iu,
    label: 'Town Supervisor',
    kind: 'town-board',
  },
  {
    pattern: /\b(?:town\s+)?clerk\s*\/\s*treasurer\b/iu,
    label: 'Town Clerk/Treasurer',
    kind: 'town-clerk',
  },
  {
    pattern: /\b(?:town\s+)?clerk\b/iu,
    label: 'Town Clerk',
    kind: 'town-clerk',
  },
  {
    pattern: /\b(?:town\s+)?treasurer\b/iu,
    label: 'Town Treasurer',
    kind: 'town-treasurer',
  },
  {
    pattern: /\b(?:town\s+)?constable\b/iu,
    label: 'Town Constable',
    kind: 'town-constable',
  },
  {
    pattern: /\bvillage\s+president\b/iu,
    label: 'Village President',
    kind: 'village-president',
  },
  {
    pattern: /\bvillage\s+trustees?\b/iu,
    label: 'Village Trustee',
    kind: 'village-trustee',
  },
  {
    pattern: /\bvillage\s+clerk\b/iu,
    label: 'Village Clerk',
    kind: 'village-clerk',
  },
  {
    pattern: /\bvillage\s+treasurer\b/iu,
    label: 'Village Treasurer',
    kind: 'village-treasurer',
  },
  {
    pattern: /\b(?:town|village)\s+assessor\b/iu,
    label: 'Assessor',
    kind: 'assessor',
  },
];

function classifyOfficeLine(
  line: string,
  unitKind: 'town' | 'village',
): { readonly label: string; readonly kind: WisconsinCaucusOfficeKind } | null {
  if (COUNTY_SUPERVISOR_RE.test(line)) return null;
  // Numbered supervisor seats stay distinct: Supervisor 1, Supervisor 2, etc.
  const numberedSup =
    /\b(?:town\s+)?(?:board\s+)?supervisor\s*(?:#|no\.?\s*|seat\s*)?([1-4])\b/iu.exec(line);
  if (numberedSup?.[1] !== undefined) {
    return { label: `Town Supervisor ${numberedSup[1]}`, kind: 'town-board' };
  }
  for (const rule of WI_CAUCUS_OFFICE_RULES) {
    if (!rule.pattern.test(line)) continue;
    if (unitKind === 'village') {
      if (rule.kind === 'town-clerk') return { label: 'Village Clerk', kind: 'village-clerk' };
      if (rule.kind === 'town-treasurer') {
        return { label: 'Village Treasurer', kind: 'village-treasurer' };
      }
      if (rule.kind === 'town-constable') {
        return { label: 'Village Constable', kind: 'village-constable' };
      }
    }
    return { label: rule.label, kind: rule.kind };
  }
  return null;
}

const NAME_STOP_WORDS = new Set([
  'town',
  'village',
  'city',
  'county',
  'board',
  'chair',
  'chairperson',
  'chairman',
  'supervisor',
  'trustee',
  'president',
  'clerk',
  'treasurer',
  'constable',
  'assessor',
  'caucus',
  'motion',
  'seconded',
  'second',
  'carried',
  'nominated',
  'nominate',
  'nominee',
  'nominees',
  'candidate',
  'candidates',
  'none',
  'vacant',
  'incumbent',
  'present',
  'minutes',
  'meeting',
  'spring',
  'election',
  'results',
  'official',
  'votes',
  'vote',
  'write',
  'in',
  'total',
  'ballot',
  'office',
  'offices',
  'for',
  'the',
  'of',
  'and',
  'by',
  'to',
  'at',
]);

function cleanCandidateName(raw: string): { readonly name: string | null; readonly pii: boolean } {
  if (EMAIL_RE.test(raw) || PHONE_RE.test(raw) || STREET_ADDRESS_RE.test(raw)) {
    EMAIL_RE.lastIndex = 0;
    PHONE_RE.lastIndex = 0;
    STREET_ADDRESS_RE.lastIndex = 0;
    return { name: null, pii: true };
  }
  EMAIL_RE.lastIndex = 0;
  PHONE_RE.lastIndex = 0;
  STREET_ADDRESS_RE.lastIndex = 0;

  const trimmed = raw
    .replace(/\((?:incumbent|nominated|unopposed|elected|winner|write-in)[^)]*\)/giu, '')
    .replace(/\b(?:was\s+nominated|nominated|unopposed|incumbent|elected|winner)\b.*$/iu, '')
    .replace(/\s*[-–—:,;]\s*\d+\s*(?:votes?)?\s*$/iu, '')
    .replace(/^[-•*–—\s]+|[-•*–—.,;:\s]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '') return { name: null, pii: false };
  if (looksPersonal(trimmed)) return { name: null, pii: true };
  const parts = trimmed.split(/\s+/u);
  if (parts.length < 2 || parts.length > 4) return { name: null, pii: false };
  if (parts.some((p) => !/^[A-Z][A-Za-z'.-]*$/u.test(p))) return { name: null, pii: false };
  if (parts.some((p) => NAME_STOP_WORDS.has(p.toLowerCase().replace(/\.$/u, '')))) {
    return { name: null, pii: false };
  }
  return { name: trimmed, pii: false };
}

/**
 * Extracts caucus date, time, place, and explicitly listed offices from a Wisconsin town or
 * village caucus notice. Returns `status: 'ask_clerk'` when no dated notice for `targetYear` is
 * found, and `status: 'stale_year'` when an older caucus notice remains posted online.
 */
export function extractWisconsinCaucusNotice(input: {
  readonly text: string;
  readonly url: string;
  readonly targetYear: number;
  readonly expectedUnit?: {
    readonly kind: 'town' | 'village';
    readonly name: string;
    readonly county?: string | null;
  };
}): WisconsinCaucusNoticeResult {
  const plain = stripHtmlAndDecode(input.text);
  const unit = extractUnitFromText(plain, input.expectedUnit);
  const lines = plain
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  let excludedCountySupervisors = 0;
  for (const line of lines) {
    if (COUNTY_SUPERVISOR_RE.test(line)) excludedCountySupervisors += 1;
  }

  if (!/\bcaucus\b/iu.test(plain)) {
    return {
      status: 'ask_clerk',
      guidance: 'Ask the municipal clerk',
      url: input.url,
      targetYear: input.targetYear,
      unit,
      caucusDate: null,
      caucusTime: null,
      inStatutoryWindow: false,
      forTargetYear: false,
      location: null,
      officesUp: [],
      excludedCountySupervisors,
    };
  }

  const caucusDate = parseCaucusDate(plain, input.targetYear);
  if (caucusDate === null) {
    return {
      status: 'ask_clerk',
      guidance: 'Ask the municipal clerk',
      url: input.url,
      targetYear: input.targetYear,
      unit,
      caucusDate: null,
      caucusTime: parseCaucusTime(plain),
      inStatutoryWindow: false,
      forTargetYear: false,
      location: parseLocation(plain),
      officesUp: [],
      excludedCountySupervisors,
    };
  }

  const parsedYear = Number(caucusDate.slice(0, 4));
  const forTargetYear = parsedYear === input.targetYear;
  const inStatutoryWindow = isWithinWisconsinCaucusWindow(caucusDate);
  const unitKind = unit?.kind ?? 'town';
  const officesUp: string[] = [];
  for (const line of lines) {
    if (COUNTY_SUPERVISOR_RE.test(line)) continue;
    // Skip clerk signature lines ("Submitted by Town Clerk") that are not offices up for nomination.
    if (/\b(?:submitted|posted|dated|published|signed)\s+by\b/iu.test(line)) continue;
    // Check numbered supervisors first, then distinct office mentions on the line.
    const numMatches = [
      ...line.matchAll(
        /\b(?:town\s+)?(?:board\s+)?supervisor\s*(?:#|no\.?\s*|seat\s*)?([1-4])\b/giu,
      ),
    ];
    for (const nm of numMatches) {
      if (nm[1] === undefined) continue;
      const label = `Town Supervisor ${nm[1]}`;
      if (!officesUp.includes(label)) officesUp.push(label);
    }
    const strippedLine = line.replace(
      /\b(?:town\s+)?(?:board\s+)?supervisor\s*(?:#|no\.?\s*|seat\s*)?[1-4]\b/giu,
      '',
    );
    for (const rule of WI_CAUCUS_OFFICE_RULES) {
      if (!rule.pattern.test(strippedLine)) continue;
      const mapped = classifyOfficeLine(rule.label, unitKind);
      if (mapped !== null && !officesUp.includes(mapped.label)) {
        officesUp.push(mapped.label);
      }
    }
  }

  return {
    status: forTargetYear ? 'found' : 'stale_year',
    guidance: forTargetYear ? null : 'Ask the municipal clerk',
    url: input.url,
    targetYear: input.targetYear,
    unit,
    caucusDate,
    caucusTime: parseCaucusTime(plain),
    inStatutoryWindow,
    forTargetYear,
    location: parseLocation(plain),
    officesUp: forTargetYear ? officesUp : [],
    excludedCountySupervisors,
  };
}

/**
 * Extracts caucus nominees from Wisconsin town or village caucus minutes (HTML or PDF text).
 * Every nominee is returned as a `filed` candidate for the April spring election ballot — never
 * seated at the caucus, even when unopposed.
 */
export function extractWisconsinCaucusMinutes(input: {
  readonly text: string;
  readonly url: string;
  readonly targetYear: number;
  readonly expectedUnit?: {
    readonly kind: 'town' | 'village';
    readonly name: string;
    readonly county?: string | null;
  };
}): WisconsinCaucusMinutesResult {
  const plain = stripHtmlAndDecode(input.text);
  const unit = extractUnitFromText(plain, input.expectedUnit);
  const caucusDate = parseCaucusDate(plain, input.targetYear);
  const inStatutoryWindow = caucusDate !== null && isWithinWisconsinCaucusWindow(caucusDate);

  if (caucusDate !== null && Number(caucusDate.slice(0, 4)) !== input.targetYear) {
    return {
      status: 'stale_year',
      url: input.url,
      targetYear: input.targetYear,
      unit,
      caucusDate,
      inStatutoryWindow,
      nominees: [],
      excludedCountySupervisors: 0,
      rejectedPiiCount: 0,
    };
  }

  if (unit?.ambiguousWithoutCounty) {
    return {
      status: 'no_nominees',
      url: input.url,
      targetYear: input.targetYear,
      unit,
      caucusDate,
      inStatutoryWindow,
      nominees: [],
      excludedCountySupervisors: 0,
      rejectedPiiCount: 0,
    };
  }

  const unitKind = unit?.kind ?? 'town';
  const lines = plain
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  let currentOffice: { readonly label: string; readonly kind: WisconsinCaucusOfficeKind } | null =
    null;
  let excludedCountySupervisors = 0;
  let rejectedPiiCount = 0;
  const rawNominees: {
    readonly office: string;
    readonly officeKind: WisconsinCaucusOfficeKind;
    readonly name: string;
  }[] = [];
  const seen = new Set<string>();

  const pushNominee = (
    office: { readonly label: string; readonly kind: WisconsinCaucusOfficeKind },
    candidateText: string,
  ): void => {
    const cleaned = cleanCandidateName(candidateText);
    if (cleaned.pii) {
      rejectedPiiCount += 1;
      return;
    }
    if (cleaned.name === null) return;
    const key = `${office.label}|${cleaned.name.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    rawNominees.push({ office: office.label, officeKind: office.kind, name: cleaned.name });
  };

  for (const line of lines) {
    if (COUNTY_SUPERVISOR_RE.test(line)) {
      excludedCountySupervisors += 1;
      currentOffice = null;
      continue;
    }

    // Inline prose: "Alex Fixture was nominated for Town Board Chairperson"
    const proseMatch =
      /^([A-Z][A-Za-z'.-]+(?:\s+(?!was\b|nominated\b)[A-Z][A-Za-z'.-]+){1,3})\s+(?:was\s+)?nominated\s+(?:for|as)\s+(.+)$/iu.exec(
        line,
      );
    if (proseMatch?.[1] !== undefined && proseMatch[2] !== undefined) {
      const office = classifyOfficeLine(proseMatch[2], unitKind);
      if (office !== null) {
        currentOffice = office;
        pushNominee(office, proseMatch[1]);
      }
      continue;
    }

    // Motion prose: "Nominated for Town Supervisor 1: Jordan Fixture, Taylor Fixture"
    const colonIdx = line.indexOf(':');
    const dashMatch = /\s+[-–—]\s+/u.exec(line);
    if (colonIdx > 0) {
      const left = line.slice(0, colonIdx).trim();
      const right = line.slice(colonIdx + 1).trim();
      const office = classifyOfficeLine(left, unitKind);
      if (office !== null) {
        currentOffice = office;
        for (const chunk of right.split(/\s*(?:,|;| and )\s*/iu)) {
          pushNominee(office, chunk);
        }
        continue;
      }
    } else if (dashMatch !== null) {
      const left = line.slice(0, dashMatch.index).trim();
      const right = line.slice(dashMatch.index + dashMatch[0].length).trim();
      const office = classifyOfficeLine(left, unitKind);
      if (office !== null) {
        currentOffice = office;
        for (const chunk of right.split(/\s*(?:,|;| and )\s*/iu)) {
          pushNominee(office, chunk);
        }
        continue;
      }
    }

    // Section heading line naming an office, followed by bullet/nominee lines.
    const headingOffice = classifyOfficeLine(line, unitKind);
    if (headingOffice !== null && line.length <= 60) {
      currentOffice = headingOffice;
      continue;
    }

    if (currentOffice !== null) {
      for (const chunk of line.split(/\s*(?:,|;)\s*/u)) {
        pushNominee(currentOffice, chunk);
      }
    }
  }

  const countsByOffice = new Map<string, number>();
  for (const row of rawNominees) {
    countsByOffice.set(row.office, (countsByOffice.get(row.office) ?? 0) + 1);
  }
  const springElectionDate = wiSpringElectionDate(input.targetYear);
  const nominees: WisconsinCaucusNominee[] = rawNominees.map((row) => {
    const soleNominee = (countsByOffice.get(row.office) ?? 0) === 1;
    return {
      office: row.office,
      officeKind: row.officeKind,
      name: row.name,
      role: 'candidate',
      status: 'filed',
      elected: false,
      soleNominee,
      ballotDisplay: soleNominee ? 'the only name on the ballot' : 'contested_on_ballot',
      springElectionDate,
      earliestSeatingDate: wiTownTermStartDate(input.targetYear, row.officeKind),
    };
  });

  return {
    status: nominees.length > 0 ? 'found' : 'no_nominees',
    url: input.url,
    targetYear: input.targetYear,
    unit,
    caucusDate,
    inStatutoryWindow,
    nominees,
    excludedCountySupervisors,
    rejectedPiiCount,
  };
}

/**
 * Extracts April spring election results from a Wisconsin town or village website (or verifies
 * whether a county results file contains any town contests). Never empties an incumbent seat when
 * no contests are printed, and never seats a winner before the statutory first day of the term
 * after canvass.
 */
export function extractWisconsinTownSpringResults(input: {
  readonly text: string;
  readonly url: string;
  readonly targetYear: number;
  readonly checkedOn: string;
  readonly expectedUnit?: {
    readonly kind: 'town' | 'village';
    readonly name: string;
    readonly county?: string | null;
  };
}): WisconsinTownSpringResults {
  const plain = stripHtmlAndDecode(input.text);
  const unit = extractUnitFromText(plain, input.expectedUnit);
  const unitKind = unit?.kind ?? 'town';
  const isCanvassed =
    /\b(?:official\s+(?:results|canvass|election\s+results)|board\s+of\s+canvassers|certified)\b/iu.test(
      plain,
    );
  const lines = plain
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  let currentOffice: { readonly label: string; readonly kind: WisconsinCaucusOfficeKind } | null =
    null;
  let excludedCountySupervisors = 0;
  let rejectedPiiCount = 0;
  const rawRows: {
    readonly office: string;
    readonly officeKind: WisconsinCaucusOfficeKind;
    readonly candidateName: string;
    readonly votes: number | null;
    readonly explicitWinner: boolean;
  }[] = [];

  for (const line of lines) {
    if (COUNTY_SUPERVISOR_RE.test(line)) {
      excludedCountySupervisors += 1;
      currentOffice = null;
      continue;
    }

    const voteMatch =
      /^[-•*\s]*(.+?)\s*(?:[-–—:]|\s)\s*(\d{1,6})\s*(?:votes?)?\s*(?:\((elected|winner)\))?$/iu.exec(
        line,
      );
    if (currentOffice !== null && voteMatch?.[1] !== undefined && voteMatch[2] !== undefined) {
      const cleaned = cleanCandidateName(voteMatch[1]);
      if (cleaned.pii) {
        rejectedPiiCount += 1;
        continue;
      }
      if (cleaned.name !== null) {
        rawRows.push({
          office: currentOffice.label,
          officeKind: currentOffice.kind,
          candidateName: cleaned.name,
          votes: Number(voteMatch[2]),
          explicitWinner: voteMatch[3] !== undefined || /\b(?:elected|winner)\b/iu.test(line),
        });
        continue;
      }
    }

    const office = classifyOfficeLine(line, unitKind);
    if (office !== null) {
      currentOffice = office;
      const colonIdx = line.indexOf(':');
      if (colonIdx > 0) {
        const rest = line.slice(colonIdx + 1).trim();
        for (const entry of rest.split(/\s*,\s*/u)) {
          const inlineVote = /^(.+?)\s*(?:[-–—:]|\s)\s*(\d{1,6})\s*(?:votes?)?$/iu.exec(
            entry.trim(),
          );
          if (inlineVote?.[1] !== undefined && inlineVote[2] !== undefined) {
            const cleaned = cleanCandidateName(inlineVote[1]);
            if (cleaned.pii) {
              rejectedPiiCount += 1;
            } else if (cleaned.name !== null) {
              rawRows.push({
                office: office.label,
                officeKind: office.kind,
                candidateName: cleaned.name,
                votes: Number(inlineVote[2]),
                explicitWinner: /\b(?:elected|winner)\b/iu.test(entry),
              });
            }
          }
        }
      }
    }
  }

  if (rawRows.length === 0 || unit?.ambiguousWithoutCounty) {
    return {
      url: input.url,
      targetYear: input.targetYear,
      checkedOn: input.checkedOn,
      unit,
      isCanvassed,
      results: [],
      emptyPageAction: 'keep_incumbent',
      fallbackToTownSite: true,
      excludedCountySupervisors,
      rejectedPiiCount,
    };
  }

  const topVotesByOffice = new Map<string, number>();
  for (const row of rawRows) {
    if (row.votes !== null) {
      const prev = topVotesByOffice.get(row.office) ?? -1;
      if (row.votes > prev) topVotesByOffice.set(row.office, row.votes);
    }
  }

  const results: WisconsinTownResultRow[] = rawRows.map((row) => {
    const top = topVotesByOffice.get(row.office);
    const topCount = rawRows.filter((r) => r.office === row.office && r.votes === top).length;
    const winner =
      row.explicitWinner ||
      (row.votes !== null && top !== undefined && row.votes === top && topCount === 1);
    const termStartDate = wiTownTermStartDate(input.targetYear, row.officeKind);
    return {
      office: row.office,
      officeKind: row.officeKind,
      candidateName: row.candidateName,
      votes: row.votes,
      winner,
      termStartDate,
      seatNow: winner && isCanvassed && input.checkedOn >= termStartDate,
    };
  });

  return {
    url: input.url,
    targetYear: input.targetYear,
    checkedOn: input.checkedOn,
    unit,
    isCanvassed,
    results,
    emptyPageAction: 'none',
    fallbackToTownSite: false,
    excludedCountySupervisors,
    rejectedPiiCount,
  };
}

/**
 * Operational schedule helper for Wisconsin town and village caucuses and April spring results:
 * - Dec 28 to Jan 21: check known town/village pages daily for caucus notices ("Ask the municipal clerk" when absent).
 * - Jan 2 to Jan 28: check known town/village sites weekly for caucus minutes, falling back to county ballot lists after Jan 28.
 * - Apr 7 to Apr 20: check county April results daily; when a county file has 0 town contests, check the town site directly.
 * - Seat winners only on or after the statutory term start (third Tuesday in April).
 */
export function wiCaucusCheckAction(input: {
  readonly today: string;
  readonly targetYear: number;
  readonly hasCaucusNotice: boolean;
  readonly hasCaucusMinutes: boolean;
  readonly hasAprilResult: boolean;
  readonly countyResultHasTownContests: boolean;
  readonly officeKind?: WisconsinCaucusOfficeKind;
}): WisconsinCaucusCheckAction {
  const w = wiCaucusMonitoringWindows(input.targetYear);
  const termStart = wiTownTermStartDate(input.targetYear, input.officeKind ?? 'town-board');

  if (input.today >= w.noticeCheckOpensOn && input.today <= w.noticeCheckClosesOn) {
    if (!input.hasCaucusNotice) {
      return {
        action: 'check_caucus_notice_daily',
        cadence: 'daily',
        fallbackGuidance: 'Ask the municipal clerk',
      };
    }
    if (input.today >= w.opensOn && !input.hasCaucusMinutes) {
      return {
        action: 'check_caucus_minutes_weekly',
        cadence: 'weekly',
        fallbackSource: 'county_ballot_list',
      };
    }
  }

  if (input.today > w.noticeCheckClosesOn && input.today <= w.minutesCheckClosesOn) {
    if (!input.hasCaucusMinutes) {
      return {
        action: 'check_caucus_minutes_weekly',
        cadence: 'weekly',
        fallbackSource: 'county_ballot_list',
      };
    }
  }

  if (input.today > w.minutesCheckClosesOn && input.today < w.aprilResultsOpensOn) {
    if (!input.hasCaucusMinutes) {
      return {
        action: 'fallback_county_ballot_list',
        cadence: 'weekly',
        fallbackGuidance: 'Ask the municipal clerk',
      };
    }
  }

  if (input.today >= w.aprilResultsOpensOn && input.today <= w.aprilResultsClosesOn) {
    if (!input.hasAprilResult) {
      return {
        action: 'check_april_results_daily',
        cadence: 'daily',
        source: input.countyResultHasTownContests ? 'county_results' : 'town_site',
      };
    }
    return input.today >= termStart
      ? { action: 'seat_on_term_start', earliestSeatingDate: termStart }
      : { action: 'wait_for_term_start', earliestSeatingDate: termStart };
  }

  if (input.today > w.aprilResultsClosesOn && input.hasAprilResult) {
    return input.today >= termStart
      ? { action: 'seat_on_term_start', earliestSeatingDate: termStart }
      : { action: 'wait_for_term_start', earliestSeatingDate: termStart };
  }

  return { action: 'idle' };
}

export type WisconsinCaucusCalendarEntry = {
  readonly caucusDate: string;
  readonly eventUrl: string;
  readonly title: string;
  readonly inStatutoryWindow: boolean;
  readonly unit: WisconsinMunicipalityUnit | null;
};

export type WisconsinNomineeBallotReconciliation = {
  readonly nominee: WisconsinCaucusNominee;
  readonly ballotProofStatus: 'confirmed_on_ballot' | 'caucus_nominee_pending_declaration';
  readonly matchedCountySourceUrl: string | null;
};

/**
 * Extracts January caucus dates from town event calendar pages and calendar URLs containing the
 * word `caucus` (for example `/event/caucus/2027-01-08`), giving the caucus date before a formal
 * posted notice appears.
 */
export function extractWisconsinCaucusCalendarEntries(input: {
  readonly htmlOrUrls: string;
  readonly baseUrl: string;
  readonly targetYear: number;
  readonly expectedUnit?: {
    readonly kind: 'town' | 'village';
    readonly name: string;
    readonly county?: string | null;
  };
}): readonly WisconsinCaucusCalendarEntry[] {
  const plain = stripHtmlAndDecode(input.htmlOrUrls);
  const unit = extractUnitFromText(plain, input.expectedUnit);
  const out: WisconsinCaucusCalendarEntry[] = [];
  const seen = new Set<string>();

  const pushIfValid = (rawUrl: string, titleText: string, dateHint: string | null): void => {
    const dateFromUrl = /\/(20\d{2}-\d{2}-\d{2})(?:\/|\?|$)/u.exec(rawUrl)?.[1] ?? null;
    const caucusDate = dateFromUrl ?? dateHint;
    if (caucusDate === null || !isRealIsoDate(caucusDate)) return;
    if (Number(caucusDate.slice(0, 4)) !== input.targetYear) return;
    let resolvedUrl = input.baseUrl;
    try {
      resolvedUrl = new URL(rawUrl, input.baseUrl).href;
    } catch {
      resolvedUrl = input.baseUrl;
    }
    const key = `${caucusDate}|${resolvedUrl}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      caucusDate,
      eventUrl: resolvedUrl,
      title: titleText.trim() || 'Town Caucus',
      inStatutoryWindow: isWithinWisconsinCaucusWindow(caucusDate),
      unit,
    });
  };

  // Match anchor tags whose href or text references a caucus event.
  const anchorRe = /<a\b[^>]*href\s*=\s*['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/giu;
  for (const m of input.htmlOrUrls.matchAll(anchorRe)) {
    const href = m[1] ?? '';
    const linkText = stripHtmlAndDecode(m[2] ?? '');
    if (!/\bcaucus\b/iu.test(href) && !/\bcaucus\b/iu.test(linkText)) continue;
    pushIfValid(href, linkText, parseCaucusDate(linkText, input.targetYear));
  }

  // Match bare calendar event URLs (e.g. https://town.example.wi.gov/event/caucus/2027-01-08).
  const bareUrlRe = /https?:\/\/[^\s"'<>]*caucus[^\s"'<>]*/giu;
  for (const m of input.htmlOrUrls.matchAll(bareUrlRe)) {
    const url = m[0];
    pushIfValid(url, 'Town Caucus', parseCaucusDate(url, input.targetYear));
  }

  return out.sort((a, b) => a.caucusDate.localeCompare(b.caucusDate));
}

function normalizePersonKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z\s]+/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Reconciles Wisconsin caucus nominees against a county clerk's combined candidate listing.
 * A caucus nominee is NOT confirmed on the April ballot until their declaration of candidacy is
 * filed and reflected on the county ballot list.
 */
export function reconcileCaucusNomineesWithCountyList(
  nominees: readonly WisconsinCaucusNominee[],
  countyBallotEntries: readonly {
    readonly candidateName: string;
    readonly officeTitle: string;
    readonly sourceUrl: string;
  }[],
): readonly WisconsinNomineeBallotReconciliation[] {
  const byName = new Map<string, string>();
  for (const entry of countyBallotEntries) {
    const key = normalizePersonKey(entry.candidateName);
    if (key !== '' && !byName.has(key)) {
      byName.set(key, entry.sourceUrl);
    }
  }
  return nominees.map((nominee) => {
    const matchedUrl = byName.get(normalizePersonKey(nominee.name)) ?? null;
    return {
      nominee,
      ballotProofStatus:
        matchedUrl !== null ? 'confirmed_on_ballot' : 'caucus_nominee_pending_declaration',
      matchedCountySourceUrl: matchedUrl,
    };
  });
}

function wiCaucusTargetYear(today: string): number {
  const year = Number(today.slice(0, 4));
  const mmdd = today.slice(5, 10);
  return mmdd >= '12-28' ? year + 1 : year;
}

const MAX_WI_CAUCUS_PAGE_BYTES = 2_000_000;

/**
 * Reads verified Wisconsin town caucus notices, caucus minutes, and April spring election results
 * during the statutory windows (Dec 28 – Jan 28 for caucus notices/minutes; Apr 7 – May 10 for
 * canvassed April results).
 *
 * Safety rules enforced strictly:
 * - Caucus nominees are candidates for the April ballot and are NEVER emitted as seated
 *   officeholders (`DirectoryRow` holders).
 * - April winners are emitted as seated `DirectoryRow` holders ONLY when `isCanvassed` is true
 *   and `ctx.today >= row.termStartDate` (`row.seatNow === true`).
 * - Contact PII is scrubbed in memory through `cleanRows` and `withoutContact`.
 */
export async function readWiTownCaucus(
  ctx: RunContext,
  opts: {
    readonly pages?: readonly WiTownCaucusPageSpec[];
    readonly targetYear?: number;
  } = {},
): Promise<DirectoryRead> {
  const pages = opts.pages ?? WI_TOWN_CAUCUS_PAGES;
  const targetYear = opts.targetYear ?? wiCaucusTargetYear(ctx.today);
  const w = wiCaucusMonitoringWindows(targetYear);
  const inNoticeOrMinutesWindow =
    ctx.today >= w.noticeCheckOpensOn && ctx.today <= w.minutesCheckClosesOn;
  const inAprilWindow =
    ctx.today >= w.aprilResultsOpensOn && ctx.today <= `${String(targetYear)}-05-10`;

  if (!inNoticeOrMinutesWindow && !inAprilWindow) {
    return {
      kind: 'ok',
      directory: WI_TOWN_CAUCUS_KEY,
      rows: [],
      counts: countsOf([], 0, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
    };
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  let documents = 0;
  let droppedPii = 0;

  for (const page of pages) {
    const res = await fetchBody(ctx, page.url, {
      class: 'adapter',
      state: 'WI',
      maxBytes: MAX_WI_CAUCUS_PAGE_BYTES,
    });
    if (res.kind !== 'ok') {
      if (res.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }

    documents += 1;
    const text = Buffer.from(res.bytes).toString('utf8');

    if (inNoticeOrMinutesWindow) {
      const notice = extractWisconsinCaucusNotice({
        text,
        url: res.finalUrl,
        targetYear,
        expectedUnit: page.expectedUnit,
      });
      const minutes =
        ctx.today >= w.opensOn
          ? extractWisconsinCaucusMinutes({
              text,
              url: res.finalUrl,
              targetYear,
              expectedUnit: page.expectedUnit,
            })
          : null;
      if (minutes !== null) droppedPii += minutes.rejectedPiiCount;

      const nextAction = wiCaucusCheckAction({
        today: ctx.today,
        targetYear,
        hasCaucusNotice: notice.status === 'found',
        hasCaucusMinutes: minutes !== null && minutes.status === 'found',
        hasAprilResult: false,
        countyResultHasTownContests: false,
      });
      const unitLabel = `${page.expectedUnit.name} ${page.expectedUnit.kind} (${page.expectedUnit.county} County)`;
      if (notice.status === 'found' && notice.caucusDate !== null) {
        unreadLines.push(
          `${unitLabel}: caucus notice ${notice.caucusDate} (${String(notice.officesUp.length)} offices, ${String(minutes?.nominees.length ?? 0)} filed nominees, action=${nextAction.action})`,
        );
      } else {
        unreadLines.push(`${unitLabel}: ${notice.status} (${nextAction.action})`);
      }
      continue;
    }

    if (inAprilWindow) {
      const spring = extractWisconsinTownSpringResults({
        text,
        url: res.finalUrl,
        targetYear,
        checkedOn: ctx.today,
        expectedUnit: page.expectedUnit,
      });
      droppedPii += spring.rejectedPiiCount;
      if (spring.unit === null || spring.unit.ambiguousWithoutCounty) continue;

      for (const row of spring.results) {
        if (!row.seatNow) continue;
        const holder = holderName(row.candidateName);
        if (holder === null || holder.first === null || holder.last === null) continue;
        allRows.push(
          directoryRow({
            directory: WI_TOWN_CAUCUS_KEY,
            unit: {
              state: 'WI',
              kind: spring.unit.kind === 'town' ? 'township' : 'city',
              name:
                spring.unit.kind === 'town'
                  ? `${spring.unit.name} town`
                  : `${spring.unit.name} village`,
              county: spring.unit.county,
            },
            officeTitle: row.office,
            holder,
            termStart: row.termStartDate,
            selection: 'elected',
            electionMonth: 4,
            sourceUrl: res.finalUrl,
            quote: words(`${spring.unit.name} | ${row.office} | ${holder.full}`),
            readOn: ctx.today,
            asOf: row.termStartDate,
          }),
        );
      }
    }
  }

  if (documents === 0 && failed.length > 0 && refused.length === 0) {
    return readFailure(WI_TOWN_CAUCUS_KEY, {
      kind: 'fetch_error',
      url: pages[0]?.url ?? 'https://tn.siren.wi.gov/elections/',
    });
  }

  const cleaned = cleanRows(allRows);
  const safeUnread = withoutContact(unreadLines);
  return {
    kind: 'ok',
    directory: WI_TOWN_CAUCUS_KEY,
    rows: cleaned.rows,
    counts: countsOf(
      cleaned.rows,
      documents,
      droppedPii + cleaned.droppedContact,
      safeUnread.length,
    ),
    refused,
    failed,
    unreadLines: safeUnread,
  };
}
