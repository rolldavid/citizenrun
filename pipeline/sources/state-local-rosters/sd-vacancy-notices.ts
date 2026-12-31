// South Dakota winter Notice of Vacancy reader for townships, municipalities, and school districts
// (`sdpublicnotices.com` search grid previews and official county/auditor notice text).
//
// Under SDCL §§ 9-13-6, 13-7-5, and 8-3-1, South Dakota local bodies publish statutory Notices of
// Vacancy in winter (November–January, statutorily December 15–30) before their spring/June
// elections. Many notices explicitly name the sitting incumbent whose term expires ("Currently
// held by", "Presently held by", "Incumbent", or "<Name> <N>-year term").
//
// Strict guards enforced here:
// - Reads ONLY ASPX search grid previews (`GridView1`) or official county/auditor notice text;
//   never fetches individual detail pages.
// - Rejects truncated preview fragments touching an ellipsis (`...`), single-word surnames,
//   water/sanitary/conservation/fire districts, appointed advisory boards, and any contact PII.
// - Enforces strict winter notice-date and `termEnd` guards so notices from last winter (whose
//   terms already expired in 2026) are never seated and current winter incumbents always carry an
//   exact statutory `termEnd` (March township meeting or June municipal/school election).
import type { RunContext } from '../../lib/runner.ts';
import {
  buildAspxPerPageForm,
  buildAspxSearchForm,
  extractAspxFormFields,
  parseAspxGridRows,
} from '../notice-portals.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['sd-vacancy-notices', 'sd-public-notice-minutes'] as const;

export const SD_PUBLIC_NOTICES_URL = 'https://sdpublicnotices.com/';

export const SD_VACANCY_SEARCH_QUERIES = [
  'notice of vacancy',
  'will become vacant',
  'Currently held by',
  'Presently held by',
  'Incumbent',
] as const;

export const SD_MINUTES_SEARCH_QUERIES = [
  'town of',
  'town board',
  'trustees',
  'members present',
  'school board members present',
] as const;

/**
 * Verified South Dakota 2027 statutory petition-circulation and filing calendar:
 * - June 8, 2027 vote: municipalities circulate petitions starting Feb 8, school districts
 *   starting Jan 1; both close March 16 at 5:00 PM.
 * - November 2, 2027 vote: municipalities circulate petitions starting July 2, school districts
 *   starting June 1; both close August 17 at 5:00 PM.
 */
export const SD_FILING_CALENDAR_2027 = Object.freeze({
  june: Object.freeze({
    electionDate: '2027-06-08',
    municipalityPetitionStart: '2027-02-08',
    schoolPetitionStart: '2027-01-01',
    filingDeadlineDate: '2027-03-16',
    filingDeadlineTime: '17:00',
  }),
  november: Object.freeze({
    electionDate: '2027-11-02',
    municipalityPetitionStart: '2027-07-02',
    schoolPetitionStart: '2027-06-01',
    filingDeadlineDate: '2027-08-17',
    filingDeadlineTime: '17:00',
  }),
});

export type SdFilingCalendarValidation = {
  readonly electionDate: string;
  readonly expectedPetitionStart: string;
  readonly filingDeadlineDate: string;
  readonly filingDeadlineTime: string;
  readonly printedPetitionStart: string | null;
  readonly mismatch: boolean;
  readonly correctedPetitionStart: string;
};

/**
 * Verifies a notice's printed petition circulation start date against `SD_FILING_CALENDAR_2027`
 * and returns the statutory start date whenever a notice prints an erroneous date (for example,
 * a school district notice printing Feb 8 instead of Jan 1 on the June 8 cycle).
 */
export function validateSdFilingCalendar2027(
  unitKind: 'city' | 'town' | 'school_district',
  cycle: 'june' | 'november',
  printedPetitionStart: string | null = null,
): SdFilingCalendarValidation {
  const entry = SD_FILING_CALENDAR_2027[cycle];
  const expectedPetitionStart =
    unitKind === 'school_district' ? entry.schoolPetitionStart : entry.municipalityPetitionStart;
  const mismatch = printedPetitionStart !== null && printedPetitionStart !== expectedPetitionStart;
  return {
    electionDate: entry.electionDate,
    expectedPetitionStart,
    filingDeadlineDate: entry.filingDeadlineDate,
    filingDeadlineTime: entry.filingDeadlineTime,
    printedPetitionStart,
    mismatch,
    correctedPetitionStart: expectedPetitionStart,
  };
}

export const SD_VACANCY_NOTICES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SD',
  name: 'South Dakota Statutory Vacancy Notices',
  publisher: 'South Dakota News Media Association / Local Government Auditors',
  url: SD_PUBLIC_NOTICES_URL,
  hosts: ['sdpublicnotices.com'],
  form: 'html',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://sdpublicnotices.com/robots.txt',
    sentence:
      'Statutory public notices published under SDCL §§ 9-13-6 and 13-7-5; robots.txt allows / and reader parses search preview rows only.',
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'termEnd',
    'termYears',
    'selection',
    'asOf',
  ],
  notes:
    'Searches South Dakota winter Notice of Vacancy previews for sitting incumbents named with Currently held by, Presently held by, Incumbent, or term-line phrasing, enforcing winter cycle notice-date and statutory term-end guards.',
};

export const SD_PUBLIC_NOTICE_MINUTES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'SD',
  name: 'South Dakota Public Notice Meeting Minutes Previews',
  publisher: 'South Dakota News Media Association / Local Government Auditors',
  url: SD_PUBLIC_NOTICES_URL,
  hosts: ['sdpublicnotices.com'],
  form: 'html',
  cadence: 'weekly',
  coverage: 'partial',
  terms: {
    decision: 'allow',
    url: 'https://sdpublicnotices.com/robots.txt',
    sentence:
      'Statutory local board meeting minutes published under SDCL §§ 9-18-1 and 13-8-35; reader parses ASPX search grid preview rows only without opening individual notice detail pages.',
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection', 'asOf'],
  notes:
    'Reads South Dakota Public Notices GridView1 search previews for town board, trustee, council, and school board roll calls without opening detail pages, rejecting ellipsis-truncated fragments, single-word surnames, guests/staff, and school/town collisions.',
};

const ASPX_GRID_PREFIX = 'ctl00$ContentPlaceHolder1$WSExtendedGridNP1$GridView1$ctl01$';
const HTML_MAX_BYTES = 5_000_000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

const VACANCY_NOTICE_CUE_RE =
  /\b(?:notice\s+of\s+vacanc(?:y|ies)|will\s+become\s+vacant|due\s+to\s+the\s+expiration\s+of\s+(?:the\s+)?present\s+term|currently\s+held\s+by|presently\s+held\s+by|\bincumbent\b)/iu;

const EXCLUDED_BODY_RE =
  /\b(?:water\s+(?:development\s+|user\s+)?district|sanitary(?:\s+and\s+water)?\s+district|conservation\s+district|road\s+district|fire(?:\s+protection)?\s+district|ambulance\s+district|irrigation\s+district|drainage\s+district|watershed\s+district|planning\s+(?:board|commission)|zoning\s+(?:board|commission)|housing\s+authority|board\s+of\s+adjustment|library\s+(?:board|advisory))\b/iu;

const PETITION_CUTOFF_RE =
  /\b(?:circulation\s+of\s+nominating\s+petitions|nominating\s+petitions\s+may|petitions\s+may\s+be\s+(?:filed|obtained)|office\s+of\s+the\s+(?:finance\s+officer|business\s+manager|clerk|auditor)|for\s+more\s+information)\b/iu;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

const WORD_NUMBERS: Readonly<Record<string, number>> = Object.freeze({
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
});

const STOP_NAME_WORDS: ReadonlySet<string> = new Set([
  'notice',
  'vacancy',
  'municipality',
  'school',
  'district',
  'board',
  'council',
  'councilmember',
  'councilman',
  'councilwoman',
  'councilperson',
  'city',
  'town',
  'township',
  'term',
  'terms',
  'year',
  'years',
  'ward',
  'seat',
  'the',
  'following',
  'office',
  'offices',
  'trustee',
  'trustees',
  'member',
  'members',
  'alderman',
  'aldermen',
  'alderwoman',
  'mayor',
  'commissioner',
  'commissioners',
  'supervisor',
  'supervisors',
  'clerk',
  'treasurer',
  'auditor',
  'director',
  'directors',
  'president',
  'vice',
  'common',
  'large',
  'at-large',
  'circulation',
  'petitions',
  'nominating',
  'one',
  'two',
  'three',
  'four',
  'five',
  'will',
  'become',
  'vacant',
  'due',
  'expiration',
  'present',
  'presently',
  'currently',
  'held',
  'incumbent',
  'elective',
  'elected',
  'officer',
  'officers',
  'position',
  'positions',
  'south',
  'dakota',
  'county',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'finance',
  'business',
  'manager',
  'election',
  'independent',
  'area',
  'unexpired',
  'rural',
  'urban',
  'representative',
  'aldermanic',
  'public',
  'legal',
  'resignation',
  'regular',
  'annual',
  'general',
  'special',
  'for',
  'and',
  'from',
  'with',
  'under',
  'north',
  'south',
  'east',
  'west',
]);

export type SdVacancyUnitKind = 'city' | 'town' | 'township' | 'school_district';

export type SdVacancyUnit = {
  readonly name: string;
  readonly kind: SdVacancyUnitKind;
  readonly county: string | null;
};

export type SdVacancyNoticeInput = {
  readonly text: string;
  readonly publishedDate: string;
  readonly sourceUrl: string;
  readonly newspaper?: string | null;
  readonly noticeId?: string | null;
};

/** Computes the first Tuesday in March for `year` (SDCL § 8-3-1 annual township meeting day). */
export function sdTownshipMeetingDate(year: number): string {
  const march1Weekday = new Date(Date.UTC(year, 2, 1)).getUTCDay();
  const offset = (2 - march1Weekday + 7) % 7;
  const day = 1 + offset;
  return `${String(year)}-03-${String(day).padStart(2, '0')}`;
}

/**
 * Computes the first Tuesday after the first Monday in June for `year` (SDCL §§ 9-13-1, 13-7-10
 * combined municipal/school election day, e.g. `2027-06-08` for winter 2026–2027 notices).
 */
export function sdJuneElectionDate(year: number): string {
  const june1Weekday = new Date(Date.UTC(year, 5, 1)).getUTCDay();
  const firstMonday = 1 + ((1 - june1Weekday + 7) % 7);
  const firstTuesdayAfterFirstMonday = firstMonday + 1;
  return `${String(year)}-06-${String(firstTuesdayAfterFirstMonday).padStart(2, '0')}`;
}

/**
 * Computes the statutory `termEnd` for a winter South Dakota Notice of Vacancy published on
 * `publishedDate`.
 *
 * Only notices published during the winter vacancy-notice window (November 1 through February 29)
 * qualify:
 * - November–December of year `Y` -> election in spring/June of `Y + 1`
 * - January–February of year `Y` -> election in spring/June of `Y`
 *
 * Notices published outside November–February return `null`.
 */
export function sdVacancyTermEnd(
  publishedDate: string,
  unitKind: SdVacancyUnitKind,
): string | null {
  if (!ISO_DATE_RE.test(publishedDate)) return null;
  const year = Number(publishedDate.slice(0, 4));
  const month = Number(publishedDate.slice(5, 7));
  if (!Number.isInteger(year) || !Number.isInteger(month)) return null;

  let electionYear: number;
  if (month === 11 || month === 12) {
    electionYear = year + 1;
  } else if (month === 1 || month === 2) {
    electionYear = year;
  } else {
    return null;
  }

  return unitKind === 'township'
    ? sdTownshipMeetingDate(electionYear)
    : sdJuneElectionDate(electionYear);
}

/** Extracts an explicit "will become vacant on <Month> <Day>, <Year>" date when stated. */
export function extractExplicitVacantDate(text: string): string | null {
  const match =
    /\b(?:will\s+become\s+vacant|expir(?:es|ing|ation))\s+(?:on\s+)?([A-Z][a-z]+)\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (match === null) return null;
  const month = MONTHS[(match[1] ?? '').toLowerCase()];
  const day = match[2];
  const year = match[3];
  if (month === undefined || day === undefined || year === undefined) return null;
  return `${year}-${month}-${day.padStart(2, '0')}`;
}

/**
 * Enforces strict winter-notice freshness and expiration guards:
 * - Rejects notices published in the future relative to `readOn`.
 * - Rejects notices from prior winters whose computed `termEnd` is before `readOn` (e.g., winter
 *   2025–2026 notices naming incumbents whose terms ended in June 2026).
 * - Rejects notices with an explicit expiration/vacancy date earlier than `readOn`.
 */
export function isCurrentWinterVacancyNotice(
  publishedDate: string,
  termEnd: string,
  readOn: string,
  explicitVacantDate: string | null = null,
): boolean {
  if (!ISO_DATE_RE.test(publishedDate) || !ISO_DATE_RE.test(termEnd) || !ISO_DATE_RE.test(readOn)) {
    return false;
  }
  if (publishedDate > readOn) return false;
  if (termEnd < readOn) return false;
  if (explicitVacantDate !== null && explicitVacantDate < readOn) return false;
  return true;
}

function titleCaseWord(word: string): string {
  if (/^#?\d+(?:-\d+)?$/u.test(word)) return word;
  if (/^st\.?$/iu.test(word)) return 'St.';
  if (word.includes('-')) {
    return word
      .split('-')
      .map((p) => titleCaseWord(p))
      .join('-');
  }
  const lower = word.toLowerCase();
  if (lower === 'of' || lower === 'and') return lower;
  return `${lower.slice(0, 1).toUpperCase()}${lower.slice(1)}`;
}

function titleCaseUnitName(raw: string): string {
  return words(raw)
    .replace(/^Saint\s+/iu, 'St. ')
    .replace(/^St\s+/iu, 'St. ')
    .split(' ')
    .filter((w) => w !== '')
    .map((w, idx) => (idx === 0 && /^(?:of|and)$/iu.test(w) ? w : titleCaseWord(w)))
    .join(' ');
}

function extractCountyName(text: string): string | null {
  const match = /\b([A-Za-z][A-Za-z'-]+(?:\s+[A-Za-z][A-Za-z'-]+)?)\s+County\b/iu.exec(text);
  const raw = match?.[1]?.trim();
  if (raw === undefined || raw === '') return null;
  const cleaned = words(raw.replace(/^(?:in|of|for|the|each|south|dakota|sd|township)\s+/iu, ''));
  if (cleaned === '' || /^(?:the|in|of|for|each|south|dakota|sd)$/iu.test(cleaned)) {
    return null;
  }
  return `${titleCaseUnitName(cleaned)} County`;
}

/**
 * Classifies the South Dakota local governing unit named in a vacancy notice.
 * Rejects water development, sanitary, conservation, road, fire, ambulance, and appointed boards.
 */
export function parseSdVacancyUnit(rawText: string): SdVacancyUnit | null {
  const text = words(rawText);
  if (text === '' || EXCLUDED_BODY_RE.test(text)) return null;

  // 1. School District
  const schoolMatch =
    /\b([A-Z][A-Za-z0-9'.&/-]+(?:\s+[A-Z0-9][A-Za-z0-9'.&/-]+){0,6})\s+SCHOOL\s+DISTRICT(?:\s+(?:NO\.?\s*|#\s*)?(\d+-\d+))?/iu.exec(
      text,
    );
  if (schoolMatch?.[1] !== undefined) {
    let prefix = words(schoolMatch[1]).replace(
      /^.*\b(?:NOTICE\s+OF\s+VACANCY|OF\s+VACANCY|VACANCY|ON\s+SCHOOL\s+BOARD|SCHOOL\s+BOARD|SCHOOL\s+DISTRICT|OFFICERS\s+OF|FOR\s+THE|OF\s+THE|LEGAL\s+NOTICE|PUBLIC\s+NOTICE)\b[:–—,\s-]*/iu,
      '',
    );
    prefix = words(
      prefix
        .replace(/^(?:(?:ON\s+)?SCHOOL\s+BOARD\s+|(?:SOUTH\s+DAKOTA|SD|THE|ON|OF)\s+)+/iu, '')
        .replace(/^[:–—,\s-]+/u, ''),
    );
    if (prefix !== '' && !/^(?:THE|FOLLOWING|ON|PUBLIC|ANNUAL)$/iu.test(prefix)) {
      const distNum = schoolMatch[2];
      const name =
        distNum !== undefined
          ? `${titleCaseUnitName(prefix)} School District ${distNum}`
          : `${titleCaseUnitName(prefix)} School District`;
      return { name, kind: 'school_district', county: null };
    }
  }

  // 2. Township
  const townshipMatch =
    /\b(?:TOWNSHIP\s+OF\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})|([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})\s+TOWNSHIP)\b/iu.exec(
      text,
    );
  const rawTownship = townshipMatch?.[1] ?? townshipMatch?.[2];
  if (rawTownship !== undefined) {
    const cleaned = words(
      rawTownship.replace(
        /^.*?\b(?:NOTICE\s+OF\s+VACANCY|OF\s+VACANCY|VACANCY|ANNUAL\s+MEETING|MEETING|OFFICERS?|OF\s+THE|FOR\s+THE|THE|OF)\s+/iu,
        '',
      ),
    );
    if (cleaned !== '' && !/^(?:ANNUAL|EACH|EVERY|ORGANIZED|CIVIL|THE|NOTICE)$/iu.test(cleaned)) {
      return {
        name: `${titleCaseUnitName(cleaned)} township`,
        kind: 'township',
        county: extractCountyName(text),
      };
    }
  }

  // 3. Municipality (City or Town)
  const muniMatch =
    /\b(?:MUNICIPALITY\s+OF\s+(?:THE\s+)?(?:(CITY|TOWN)\s+OF\s+)?|(CITY|TOWN)\s+OF\s+)([A-Z][A-Za-z'.-]+(?:\s+(?!The\b|NOTICE\b|South\b|SD\b|and\b|will\b|following\b)[A-Za-z'.-]+){0,3}?)(?=\s*(?:,|\s+(?:South\s+Dakota|SD\b|The\s+following|NOTICE\b|will\s+become)|\s*$))/iu.exec(
      text,
    );
  if (muniMatch?.[3] !== undefined) {
    const explicitKind = (muniMatch[1] ?? muniMatch[2] ?? '').toLowerCase();
    const base = titleCaseUnitName(muniMatch[3]);
    if (base !== '' && !/^(?:The|Following|Notice|Vacancy|South Dakota)$/iu.test(base)) {
      const kind: 'city' | 'town' = explicitKind === 'town' ? 'town' : 'city';
      return { name: base, kind, county: null };
    }
  }

  return null;
}

function parseTermYearsFromClause(clause: string): number | null {
  const match =
    /\b(one|two|three|four|five|six|[1-6])\s*(?:\(\s*([1-6])\s*\)\s*)?[-\s]+year\s+term/iu.exec(
      clause,
    );
  if (match === null) return null;
  // Handle SD phrasing like "one (2) year term" where parenthetical digit is the term length
  if (match[2] !== undefined) {
    const paren = Number(match[2]);
    if (Number.isInteger(paren) && paren >= 1 && paren <= 6) return paren;
  }
  const first = (match[1] ?? '').toLowerCase();
  const num = WORD_NUMBERS[first] ?? Number(first);
  return Number.isInteger(num) && num >= 1 && num <= 6 ? num : null;
}

function extractSeatFromClause(clause: string): string | null {
  const ward = /\bWard\s+([IVX]+|\d+|One|Two|Three|Four|Five|Six)\b/iu.exec(clause);
  if (ward?.[1] !== undefined) return `Ward ${ward[1]}`;
  const seat = /\bSeat\s*#?\s*(\d+)\b/iu.exec(clause);
  if (seat?.[1] !== undefined) return `Seat ${seat[1]}`;
  if (/\bAt[-\s]?Large\b/iu.test(clause)) return 'At-Large';
  return null;
}

function inferOfficeAndBody(
  clause: string,
  unitKind: SdVacancyUnitKind,
): { readonly officeTitle: string; readonly bodyName: string | null } {
  if (unitKind === 'school_district') {
    return { officeTitle: 'School Board Member', bodyName: 'School Board' };
  }
  if (unitKind === 'township') {
    if (/\bclerk\b/iu.test(clause)) return { officeTitle: 'Township Clerk', bodyName: null };
    if (/\btreasurer\b/iu.test(clause)) {
      return { officeTitle: 'Township Treasurer', bodyName: null };
    }
    return { officeTitle: 'Township Supervisor', bodyName: 'Township Board of Supervisors' };
  }
  if (/\bmayor\b/iu.test(clause)) {
    return { officeTitle: 'Mayor', bodyName: null };
  }
  if (/\btrustee\b/iu.test(clause)) {
    return { officeTitle: 'Town Trustee', bodyName: 'Board of Trustees' };
  }
  if (/\bcommissioner\b/iu.test(clause)) {
    return { officeTitle: 'City Commissioner', bodyName: 'Board of Commissioners' };
  }
  if (/\balder(?:man|woman|person|men)\b/iu.test(clause)) {
    return { officeTitle: 'Alderman', bodyName: 'City Council' };
  }
  return { officeTitle: 'Council Member', bodyName: 'City Council' };
}

function isPlausiblePersonName(raw: string): boolean {
  const cleaned = words(raw);
  if (cleaned === '') return false;
  const tokens = cleaned.split(' ');
  if (tokens.length < 2 || tokens.length > 5) return false;
  for (const token of tokens) {
    const bare = token.replace(/^["'(]+|[",.)']+$/gu, '').toLowerCase();
    if (bare === '' || STOP_NAME_WORDS.has(bare)) return false;
  }
  const parsed = holderName(cleaned);
  return parsed !== null && parsed.first !== null && parsed.last !== null;
}

function isTruncatedFragment(fullText: string, matchEndIndex: number): boolean {
  const after = fullText.slice(matchEndIndex, matchEndIndex + 12);
  return /^\s*(?:\.{2,}|…)/u.test(after);
}

type ExtractedIncumbent = {
  readonly fullName: string;
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly termYears: number | null;
};

const PERSON_NAME_CAPTURE =
  "([A-Z][a-zA-Z'’-]+(?:\\s+(?:[A-Z]\\.|\"[A-Z][a-zA-Z]+\"))?(?:\\s+(?:Mc|Mac|O'|O’|Van\\s+|Vander\\s+|De\\s+|Von\\s+)?[A-Z][a-zA-Z'’-]+){1,2}(?:,?\\s+(?:Jr\\.?|Sr\\.?|II|III|IV))?)";

/**
 * Extracts sitting incumbents from a single South Dakota Notice of Vacancy body string.
 * Enforces ellipsis truncation guards, single-word surname rejection, stop-word rejection,
 * petition-section cutoff, and strict winter-cycle notice-date/term-end guards.
 */
export function parseSdVacancyNoticeText(
  notice: SdVacancyNoticeInput,
  readOn: string,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly skippedReason?: string;
} {
  const normalized = words(notice.text);
  if (normalized === '' || !VACANCY_NOTICE_CUE_RE.test(normalized)) {
    return { rows: [], droppedContact: 0, skippedReason: 'not_vacancy_notice' };
  }

  const unit = parseSdVacancyUnit(normalized);
  if (unit === null) {
    return { rows: [], droppedContact: 0, skippedReason: 'unmatched_or_excluded_unit' };
  }

  const termEnd = sdVacancyTermEnd(notice.publishedDate, unit.kind);
  if (termEnd === null) {
    return { rows: [], droppedContact: 0, skippedReason: 'outside_winter_window' };
  }

  const explicitVacantDate = extractExplicitVacantDate(normalized);
  if (!isCurrentWinterVacancyNotice(notice.publishedDate, termEnd, readOn, explicitVacantDate)) {
    return { rows: [], droppedContact: 0, skippedReason: 'stale_or_expired_notice' };
  }

  // Cut off before nominating-petition filing instructions to avoid finance officer / address text.
  const cutoffMatch = PETITION_CUTOFF_RE.exec(normalized);
  const body = cutoffMatch !== null ? normalized.slice(0, cutoffMatch.index) : normalized;

  const extracted: ExtractedIncumbent[] = [];
  const seenNames = new Set<string>();

  const addIfValid = (
    rawName: string,
    endIdx: number,
    contextClause: string,
    fullSlice: string,
  ) => {
    if (isTruncatedFragment(fullSlice, endIdx)) return;
    const cleaned = words(rawName).replace(/[.,;:)\]]+$/u, '');
    if (!isPlausiblePersonName(cleaned)) return;
    const key = cleaned.toLowerCase();
    if (seenNames.has(key)) return;
    seenNames.add(key);

    const { officeTitle, bodyName } = inferOfficeAndBody(contextClause, unit.kind);
    extracted.push({
      fullName: cleaned,
      officeTitle,
      bodyName,
      seat: extractSeatFromClause(contextClause),
      termYears: parseTermYearsFromClause(contextClause),
    });
  };

  // Pattern 1: "Currently held by <Name>[, <Name>...]" / "Presently held by <Name>[, <Name>...]"
  const heldByRe = /(?:currently|presently)\s+held\s+by\s*[:–—-]?\s*([^.;()\n]{3,140})/giu;
  for (const match of body.matchAll(heldByRe)) {
    const startIdx = match.index;
    const contextClause = body.slice(Math.max(0, startIdx - 110), startIdx + match[0].length);
    const tail = match[1] ?? '';
    const tailStart = startIdx + match[0].length - tail.length;
    const segments = tail.split(/\s*(?:,|and|&)\s*/iu);
    let cursor = 0;
    for (const seg of segments) {
      const segIdx = tail.indexOf(seg, cursor);
      cursor = segIdx >= 0 ? segIdx + seg.length : cursor + seg.length;
      const nameMatch = new RegExp(`^${PERSON_NAME_CAPTURE}`, 'u').exec(seg.trim());
      if (nameMatch?.[1] === undefined) continue;
      const endPos = tailStart + (segIdx >= 0 ? segIdx : 0) + nameMatch[0].length;
      addIfValid(nameMatch[1], endPos, contextClause, body);
    }
  }

  // Pattern 2: "Incumbent[: –-]* <Name>" / "(Incumbent <Name>)"
  const incumbentRe = new RegExp(`\\bincumbent\\b\\s*[:–—-]?\\s*${PERSON_NAME_CAPTURE}`, 'giu');
  for (const match of body.matchAll(incumbentRe)) {
    const startIdx = match.index;
    const contextClause = body.slice(Math.max(0, startIdx - 110), startIdx + match[0].length);
    const candidate = match[1];
    if (candidate === undefined) continue;
    addIfValid(candidate, startIdx + match[0].length, contextClause, body);
  }

  // Pattern 3 & 4: List items after "following school board members:" / "elective officer(s):"
  const listStartMatch =
    /\b(?:following\s+school\s+board\s+members?|following\s+(?:board\s+)?members?|elective\s+officers?|elected\s+officers?|municipal\s+offices?)\s*[:.]\s*/iu.exec(
      body,
    );
  if (listStartMatch !== null) {
    const listBody = body.slice(listStartMatch.index + listStartMatch[0].length);

    // Pattern 3a: "<Name>, <School Board Member / One Vacancy / N-year term>" or "<Name> <N>-year term"
    const nameThenTermRe = new RegExp(
      `\\b${PERSON_NAME_CAPTURE}(?:,\\s*(?:School\\s+Board\\s+Member|Board\\s+Member|Trustee|Alder(?:man|woman|person)|Council\\s*member|Mayor|Supervisor|One\\s+Vacancy\\s+for\\s+a\\s+[^.;]{3,40}|(?:one|two|three|four|five|[1-5])[-\\s]+year\\s+term)|\\s+(?:one|two|three|four|five|[1-5])[-\\s]+year\\s+term)`,
      'giu',
    );
    for (const match of listBody.matchAll(nameThenTermRe)) {
      const candidate = match[1];
      if (candidate === undefined) continue;
      addIfValid(candidate, match.index + match[0].length, match[0], listBody);
    }

    // Pattern 4: "<Office/Seat> - <Term> – <Name>"
    const termThenNameRe = new RegExp(
      `((?:Member(?:[-\\s]At[-\\s]Large)?|School\\s+Board\\s+Member|Trustee|Alder(?:man|woman|person)|Council\\s*(?:member|person)|Commissioner|Mayor|Supervisor)[^.\\n]{0,60}?year\\s+term\\s*[–—-]\\s*)${PERSON_NAME_CAPTURE}`,
      'giu',
    );
    for (const match of listBody.matchAll(termThenNameRe)) {
      const candidate = match[2];
      if (candidate === undefined) continue;
      addIfValid(candidate, match.index + match[0].length, match[0], listBody);
    }
  }

  if (extracted.length === 0) {
    return { rows: [], droppedContact: 0 };
  }

  const rawRows: DirectoryRow[] = [];
  for (const item of extracted) {
    const holder = holderName(item.fullName);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const quoteParts = [
      notice.newspaper ? `${notice.newspaper} (${notice.publishedDate})` : notice.publishedDate,
      unit.name,
      item.officeTitle,
      item.seat,
      holder.full,
      `term ends ${termEnd}`,
    ].filter((part): part is string => part !== null && part !== '');

    rawRows.push(
      directoryRow({
        directory: SD_VACANCY_NOTICES.key,
        unit: {
          state: 'SD',
          name: unit.name,
          kind: unit.kind,
          county: unit.county,
        },
        officeTitle: item.officeTitle,
        bodyName: item.bodyName,
        seat: item.seat,
        holder,
        termEnd,
        termYears: item.termYears,
        selection: 'elected',
        electionMonth: unit.kind === 'township' ? 3 : 6,
        sourceUrl: notice.sourceUrl,
        quote: quoteParts.join(' … '),
        readOn,
        asOf: notice.publishedDate,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact };
}

/**
 * Parses one ASPX `GridView1` search results HTML page from `sdpublicnotices.com` into
 * `DirectoryRow` records without fetching any individual `Details.aspx` page.
 */
export function parseSdVacancyGridHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly totalPages: number;
  readonly nextButtonName: string | null;
  readonly droppedContact: number;
  readonly noticesRead: number;
  readonly unread: number;
} {
  // Ensure block/line-break HTML elements separate words before cheerio `.text()` extraction.
  const spacedHtml = html.replace(/(<br\s*\/?>|<\/(?:div|p|td|tr|li|h[1-6]|span)>)/giu, '$1 ');
  const grid = parseAspxGridRows(spacedHtml);
  const nextMatch = /name="([^"]*btnNext[^"]*)"/iu.exec(html);
  const nextButtonName = nextMatch?.[1] ?? null;

  const rows: DirectoryRow[] = [];
  let droppedContact = 0;
  let unread = 0;

  for (const item of grid.rows) {
    if (item.publishedDate === null) {
      unread += 1;
      continue;
    }
    const parsed = parseSdVacancyNoticeText(
      {
        text: item.previewText,
        publishedDate: item.publishedDate,
        sourceUrl: opts.sourceUrl,
        newspaper: item.newspaper || null,
        noticeId: item.noticeId,
      },
      opts.readOn,
    );
    rows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
  }

  return {
    rows,
    totalPages: grid.totalPages,
    nextButtonName,
    droppedContact,
    noticesRead: grid.rows.length,
    unread,
  };
}

async function fetchHtml(
  ctx: RunContext,
  url: string,
  postBody?: URLSearchParams,
): Promise<
  | { readonly kind: 'ok'; readonly finalUrl: string; readonly html: string }
  | { readonly kind: 'failure'; readonly outcome: DirectoryRead }
> {
  const request =
    postBody !== undefined
      ? {
          url,
          class: 'adapter' as const,
          method: 'POST' as const,
          body: new Uint8Array(Buffer.from(postBody.toString(), 'utf8')),
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          maxBytes: HTML_MAX_BYTES,
          state: 'SD',
        }
      : {
          url,
          class: 'adapter' as const,
          maxBytes: HTML_MAX_BYTES,
          state: 'SD',
        };

  const result = await ctx.fetcher.fetch(request);
  if (result.kind === 'not_modified') {
    return {
      kind: 'failure',
      outcome: { kind: 'fetch_error', directory: SD_VACANCY_NOTICES.key, url },
    };
  }
  if (result.kind !== 'ok') {
    return {
      kind: 'failure',
      outcome: readFailure(SD_VACANCY_NOTICES.key, failureOf(url, result)),
    };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    return {
      kind: 'failure',
      outcome: { kind: 'fetch_error', directory: SD_VACANCY_NOTICES.key, url },
    };
  }
  return {
    kind: 'ok',
    finalUrl: result.finalUrl,
    html: Buffer.from(bytes).toString('utf8'),
  };
}

/**
 * Searches South Dakota Public Notices (`sdpublicnotices.com`) for winter Notice of Vacancy
 * previews naming sitting incumbents and returns normalized, deduplicated `DirectoryRow` records.
 */
export async function readSdVacancyNotices(
  ctx: RunContext,
  opts: {
    readonly days?: number;
    readonly maxPagesPerQuery?: number;
    readonly queries?: readonly string[];
  } = {},
): Promise<DirectoryRead> {
  const directory = SD_VACANCY_NOTICES.key;
  const days = opts.days ?? 45;
  const maxPagesPerQuery = Math.max(1, opts.maxPagesPerQuery ?? 6);
  const queries = opts.queries ?? SD_VACANCY_SEARCH_QUERIES;

  const deduped = new Map<string, DirectoryRow>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;

  for (const query of queries) {
    const landing = await fetchHtml(ctx, SD_PUBLIC_NOTICES_URL);
    if (landing.kind !== 'ok') {
      if (landing.outcome.kind === 'deferred' && documents === 0) return landing.outcome;
      if (landing.outcome.kind === 'refused') refused.push(SD_PUBLIC_NOTICES_URL);
      else failed.push(SD_PUBLIC_NOTICES_URL);
      continue;
    }

    const baseFields = extractAspxFormFields(landing.html);
    const searchForm = buildAspxSearchForm(baseFields, {
      query,
      matchType: 'EXACT',
      days,
    });
    const firstResults = await fetchHtml(ctx, landing.finalUrl, searchForm);
    if (firstResults.kind !== 'ok') {
      if (firstResults.outcome.kind === 'refused') refused.push(landing.finalUrl);
      else failed.push(landing.finalUrl);
      continue;
    }

    let currentUrl = firstResults.finalUrl;
    let currentHtml = firstResults.html;

    // Request 50 rows/page when the GridView dropdown is present.
    if (currentHtml.includes('GridView1') && currentHtml.includes('ddlPerPage')) {
      const perPageForm = buildAspxPerPageForm(extractAspxFormFields(currentHtml), 50);
      const resized = await fetchHtml(ctx, currentUrl, perPageForm);
      if (resized.kind === 'ok' && resized.html.includes('GridView1')) {
        currentUrl = resized.finalUrl;
        currentHtml = resized.html;
      }
    }

    for (let page = 1; page <= maxPagesPerQuery; page += 1) {
      documents += 1;
      const parsed = parseSdVacancyGridHtml(currentHtml, {
        sourceUrl: SD_PUBLIC_NOTICES_URL,
        readOn: ctx.today,
      });
      droppedContact += parsed.droppedContact;
      unread += parsed.unread;

      for (const row of parsed.rows) {
        const key = [
          row.unit.kind ?? '',
          row.unit.name.toLowerCase(),
          (row.officeTitle ?? '').toLowerCase(),
          (row.seat ?? '').toLowerCase(),
          (row.holder?.full ?? '').toLowerCase(),
          row.termEnd ?? '',
        ].join('|');
        const prev = deduped.get(key);
        if (prev === undefined || (row.asOf ?? '') > (prev.asOf ?? '')) {
          deduped.set(key, row);
        }
      }

      if (page >= parsed.totalPages || parsed.nextButtonName === null) break;

      const nextFields = extractAspxFormFields(currentHtml);
      nextFields[`${ASPX_GRID_PREFIX}ddlPerPage`] = '50';
      nextFields[`${parsed.nextButtonName}.x`] = '5';
      nextFields[`${parsed.nextButtonName}.y`] = '5';
      const nextPage = await fetchHtml(ctx, currentUrl, new URLSearchParams(nextFields));
      if (nextPage.kind !== 'ok' || !nextPage.html.includes('GridView1')) break;
      currentUrl = nextPage.finalUrl;
      currentHtml = nextPage.html;
    }
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: refused[0] ?? SD_PUBLIC_NOTICES_URL, status: null };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? SD_PUBLIC_NOTICES_URL };
  }

  const rows = [...deduped.values()].sort(
    (a, b) =>
      a.unit.name.localeCompare(b.unit.name) ||
      (a.officeTitle ?? '').localeCompare(b.officeTitle ?? '') ||
      (a.seat ?? '').localeCompare(b.seat ?? '') ||
      (a.holder?.full ?? '').localeCompare(b.holder?.full ?? ''),
  );

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}

// --- South Dakota Public Notice Minutes Previews (`sd-public-notice-minutes`) --------------------

const SD_MINUTES_INLINE_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const SD_MINUTES_INLINE_PHONE_RE =
  /(?:\(\s*(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\s*\)|(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|[2-9]\d{2})[\s.-]?\d{3}[\s.-]?\d{4}\b)/gu;
const SD_MINUTES_INLINE_PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+[A-Za-z0-9-]*/giu;
const SD_MINUTES_INLINE_STREET_RE =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[A-Za-z0-9'.-]+\s+){0,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike)\b\.?/giu;

function stripSdInlinePii(text: string): string {
  return text
    .replace(SD_MINUTES_INLINE_EMAIL_RE, ' ')
    .replace(SD_MINUTES_INLINE_PHONE_RE, ' ')
    .replace(SD_MINUTES_INLINE_PO_BOX_RE, ' ')
    .replace(SD_MINUTES_INLINE_STREET_RE, ' ');
}

const SD_MINUTES_STAFF_OR_GUEST_RE =
  /\b(?:guests?|visitors?|finance\s+officer|deputy\s+finance\s+officer|business\s+manager|superintendent|supt\.?|town\s+clerk|city\s+clerk|deputy\s+clerk|clerk[-\s/]+treasurer|clerk|treasurer|attorney|engineer|principal|assistant\s+principal|maintenance|public\s+works|utilities?\s+superintendent|police\s+chief|fire\s+chief|administrator|manager|secretary|recorder|reporter|staff)\b/iu;

const SD_MINUTES_ROLL_STOP_RE =
  /\b(?:absent\b|excused\b|others?\s+present|also\s+present|guests?\b|visitors?\b|staff\s+present|finance\s+officer|deputy\s+finance\s+officer|business\s+manager|superintendent|supt\.?|town\s+clerk|city\s+clerk|clerk\b|attorney\b|principal\b|motion\s+(?:by|to|was)|moved\s+by|called\s+(?:the\s+meeting\s+)?to\s+order|pledge\s+of\s+allegiance|approve(?:d)?\s+(?:the\s+)?agenda)\b/iu;

const SD_MINUTES_ROLE_PREFIX_RE =
  /^(?:(?:mayor|president|vice\s*president|board\s+president|chair(?:man|woman|person)?|vice\s*chair(?:man|woman|person)?|trustees?|council\s*(?:members?|persons?|m[ae]n|wom[ae]n)?|alder(?:m[ae]n|wom[ae]n|persons?)|board\s+members?|members?|commissioners?)\s*[:–—-]?\s*)+/iu;

const SD_MINUTES_ROLE_SUFFIX_RE =
  /(?:\s*[,(–—-]\s*(?:mayor|president|vice\s*president|board\s+president|chair(?:man|woman|person)?|vice\s*chair(?:man|woman|person)?|trustee|council\s*(?:member|person)?|alder(?:man|woman|person)|member|commissioner)\)?)+$/iu;

const SD_MINUTES_CUE_RE =
  /\b(?:members?\s+present|trustees?\s+present|board\s+members?\s+present|council\s+members?\s+present|roll\s+call|were\s+present|present\s*:|called\s+(?:the\s+)?(?:regular\s+|special\s+)?meeting\s+to\s+order|board\s+of\s+trustees|town\s+board|school\s+board)\b/iu;

/**
 * Classifies the local governing unit for a South Dakota public-notice minutes preview.
 * Strictly disambiguates school districts by their explicit district number (e.g., `49-1`, `06-1`)
 * so a school district or township never collides with a same-named town.
 */
export function parseSdMinutesUnit(rawText: string): SdVacancyUnit | null {
  const text = words(rawText);
  if (text === '' || EXCLUDED_BODY_RE.test(text)) return null;

  // 1. School District (check BEFORE Town/City so "Baltic School District 49-1" never becomes Town of Baltic)
  const schoolExplicit =
    /\b([A-Z][A-Za-z0-9'.&/-]+(?:\s+[A-Z0-9][A-Za-z0-9'.&/-]+){0,5})\s+School\s+District(?:\s+(?:No\.?\s*|#\s*)?(\d{1,2}-\d{1,2}))\b/iu.exec(
      text,
    );
  if (schoolExplicit?.[1] !== undefined && schoolExplicit[2] !== undefined) {
    const prefix = words(schoolExplicit[1])
      .replace(
        /^.*?\b(?:minutes\s+of(?:\s+the)?|proceedings\s+of(?:\s+the)?|regular\s+meeting\s+of(?:\s+the)?|special\s+meeting\s+of(?:\s+the)?|school\s+board\s+minutes|board\s+of\s+education|unofficial\s+minutes|official\s+minutes|public\s+notice|legal\s+notice|the)\b[:–—,\s-]*/iu,
        '',
      )
      .trim();
    if (prefix !== '' && !/^(?:the|regular|special|school|board)$/iu.test(prefix)) {
      return {
        name: `${titleCaseUnitName(prefix)} School District ${schoolExplicit[2]}`,
        kind: 'school_district',
        county: extractCountyName(text),
      };
    }
  }

  // School board notice with explicit district number separated from "School Board"
  // e.g. "Baltic School Board (49-1)" or "School District #06-1 Brookings"
  const schoolWithNumber =
    /\b([A-Z][A-Za-z'.&/-]+(?:\s+[A-Z][A-Za-z'.&/-]+){0,4})\s+School\s+Board(?:\s*(?:District\s*)?(?:No\.?\s*|#\s*|\(\s*)?(\d{1,2}-\d{1,2})\)?)?/iu.exec(
      text,
    );
  if (schoolWithNumber?.[1] !== undefined) {
    const prefix = words(schoolWithNumber[1])
      .replace(
        /^.*?\b(?:minutes\s+of(?:\s+the)?|proceedings\s+of(?:\s+the)?|regular\s+meeting\s+of(?:\s+the)?|special\s+meeting\s+of(?:\s+the)?|unofficial\s+minutes|official\s+minutes|the)\b[:–—,\s-]*/iu,
        '',
      )
      .trim();
    if (prefix !== '' && !/^(?:the|regular|special|school|board|minutes)$/iu.test(prefix)) {
      const numMatch =
        schoolWithNumber[2] ??
        /\b(?:District\s*(?:No\.?\s*|#\s*)?|#)(\d{1,2}-\d{1,2})\b/iu.exec(text)?.[1];
      // Require explicit district number for school board previews so they never collide with a town.
      if (numMatch === undefined) return null;
      return {
        name: `${titleCaseUnitName(prefix)} School District ${numMatch}`,
        kind: 'school_district',
        county: extractCountyName(text),
      };
    }
  }

  // If the text clearly refers to a school board/district without a disambiguating district number,
  // do NOT fall through to Town/City classification.
  if (/\b(?:school\s+board|school\s+district|board\s+of\s+education)\b/iu.test(text)) {
    return null;
  }

  // 2. Township
  const townshipMatch =
    /\b(?:Township\s+of\s+([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})|([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})\s+Township)\b/iu.exec(
      text,
    );
  const rawTownship = townshipMatch?.[1] ?? townshipMatch?.[2];
  if (rawTownship !== undefined) {
    const cleaned = words(
      rawTownship.replace(
        /^.*?\b(?:minutes\s+of(?:\s+the)?|proceedings\s+of(?:\s+the)?|annual\s+meeting|regular\s+meeting|board\s+of\s+supervisors|the|of)\s+/iu,
        '',
      ),
    );
    if (
      cleaned !== '' &&
      !/^(?:the|annual|organized|civil|notice|township|board)$/iu.test(cleaned)
    ) {
      return {
        name: `${titleCaseUnitName(cleaned)} township`,
        kind: 'township',
        county: extractCountyName(text),
      };
    }
  }

  // 3. Town or City ("Town of X", "X Town Board", "City of X", "X City Council")
  const townOrCityMatch =
    /\b(Town|City)\s+of\s+([A-Z][A-Za-z'.-]+(?:\s+(?!Town\b|City\b|Board\b|Council\b|Trustees\b|South\b|SD\b|Minutes\b|Regular\b|Special\b|Meeting\b|Commission\b)[A-Za-z'.-]+){0,2})/iu.exec(
      text,
    );
  if (townOrCityMatch?.[1] !== undefined && townOrCityMatch[2] !== undefined) {
    const kind: 'town' | 'city' = townOrCityMatch[1].toLowerCase() === 'town' ? 'town' : 'city';
    const base = titleCaseUnitName(townOrCityMatch[2]);
    if (base !== '' && !/^(?:The|Board|Council|Trustees|South Dakota|Minutes)$/iu.test(base)) {
      return { name: base, kind, county: extractCountyName(text) };
    }
  }

  const townBoardPrefix =
    /\b([A-Z][A-Za-z'.-]+(?:\s+[A-Z][A-Za-z'.-]+){0,2})\s+(Town\s+Board|Board\s+of\s+Trustees|City\s+Council|City\s+Commission)\b/iu.exec(
      text,
    );
  if (townBoardPrefix?.[1] !== undefined && townBoardPrefix[2] !== undefined) {
    const cleaned = words(townBoardPrefix[1]).replace(
      /^.*?\b(?:minutes\s+of(?:\s+the)?|proceedings\s+of(?:\s+the)?|regular\s+meeting|special\s+meeting|unofficial|official|the)\b[:–—,\s-]*/iu,
      '',
    );
    if (
      cleaned !== '' &&
      !/^(?:the|regular|special|minutes|proceedings|town|city)$/iu.test(cleaned)
    ) {
      const kind: 'town' | 'city' = /city/iu.test(townBoardPrefix[2]) ? 'city' : 'town';
      return { name: titleCaseUnitName(cleaned), kind, county: extractCountyName(text) };
    }
  }

  return null;
}

function inferSdMinutesOfficeAndBody(
  unitKind: SdVacancyUnitKind,
  text: string,
  memberRole: string | null,
): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} {
  if (unitKind === 'school_district') {
    return { officeTitle: 'School Board Member', bodyName: 'School Board', role: memberRole };
  }
  if (unitKind === 'township') {
    return {
      officeTitle: 'Township Supervisor',
      bodyName: 'Township Board of Supervisors',
      role: memberRole,
    };
  }
  if (unitKind === 'town') {
    if (memberRole === 'President') {
      return { officeTitle: 'Town Trustee', bodyName: 'Board of Trustees', role: 'President' };
    }
    return { officeTitle: 'Town Trustee', bodyName: 'Board of Trustees', role: memberRole };
  }
  if (memberRole === 'Mayor') {
    return { officeTitle: 'Mayor', bodyName: null, role: null };
  }
  if (/\bcity\s+commission\b/iu.test(text)) {
    return { officeTitle: 'City Commissioner', bodyName: 'City Commission', role: memberRole };
  }
  return { officeTitle: 'Council Member', bodyName: 'City Council', role: memberRole };
}

function extractSdMinutesMemberRole(raw: string): string | null {
  if (/\bmayor\b/iu.test(raw)) return 'Mayor';
  if (/\bvice\s*president\b/iu.test(raw)) return 'Vice President';
  if (/\bpresident\b/iu.test(raw)) return 'President';
  if (/\bvice\s*chair(?:man|woman|person)?\b/iu.test(raw)) return 'Vice Chair';
  if (/\bchair(?:man|woman|person)?\b/iu.test(raw)) return 'Chair';
  return null;
}

function parseSdMinutesRollCallMembers(
  previewText: string,
): readonly { readonly fullName: string; readonly role: string | null }[] {
  const rollCallPatterns = [
    /(?<!others\s)(?<!also\s)(?<!staff\s)\b(?:(?:school\s+)?board\s+|town\s+|city\s+|council\s+)?(?:members?|trustees?|alder(?:m[ae]n|persons?)|commissioners?)\s+present\s*(?:were|was|:|–|—|-)?\s*([^.\n]{4,280})/giu,
    /(?<!others\s)(?<!also\s)(?<!staff\s)\b(?:roll\s+call|present)\s*:\s*([^.\n]{4,280})/giu,
    /\b(?:trustees?|council\s*members?|alder(?:m[ae]n|persons?)|board\s+members?|members?)\s+([^.;\n]{6,220}?)\s+were\s+present\b/giu,
  ];

  const collected: { readonly fullName: string; readonly role: string | null }[] = [];
  const seen = new Set<string>();

  for (const re of rollCallPatterns) {
    for (const match of previewText.matchAll(re)) {
      const clause = match[1] ?? '';
      const clauseStart = match.index + match[0].length - clause.length;
      if (clause === '') continue;

      const beforeStop = clause.split(SD_MINUTES_ROLL_STOP_RE)[0] ?? '';
      const pieces = beforeStop.split(/[;]+|,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/iu);
      let cursor = 0;
      let hitStaff = false;

      for (const rawPiece of pieces) {
        const piece = rawPiece.trim();
        const relIdx = beforeStop.indexOf(rawPiece, cursor);
        cursor = relIdx >= 0 ? relIdx + rawPiece.length : cursor + rawPiece.length;
        if (piece === '') continue;

        // Reject any fragment touching the ASPX 300-char preview ellipsis cutoff (`...` or `…`).
        const endPos = clauseStart + (relIdx >= 0 ? relIdx : 0) + rawPiece.length;
        if (/(?:\.{2,}|…)/u.test(piece) || isTruncatedFragment(previewText, endPos)) {
          continue;
        }

        if (SD_MINUTES_STAFF_OR_GUEST_RE.test(piece)) {
          hitStaff = true;
          continue;
        }
        if (hitStaff) continue;

        const role = extractSdMinutesMemberRole(piece);
        const cleaned = words(
          piece
            .replace(/\([^)]*\)/gu, ' ')
            .replace(SD_MINUTES_ROLE_PREFIX_RE, '')
            .replace(SD_MINUTES_ROLE_SUFFIX_RE, '')
            .replace(/^[,;:\-–—\s]+|[,;:\-–—.\s]+$/gu, ''),
        );
        if (cleaned === '' || SD_MINUTES_STAFF_OR_GUEST_RE.test(cleaned)) continue;
        if (!isPlausiblePersonName(cleaned)) continue;

        const holder = holderName(cleaned);
        if (holder === null || holder.first === null || holder.last === null) continue;
        const key = holder.full.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        collected.push({ fullName: holder.full, role });
      }
    }
  }

  return collected;
}

/**
 * Extracts sitting board members from a single South Dakota Public Notices minutes preview snippet.
 * Strictly enforces ellipsis truncation rejection, single-word surname rejection, staff/guest
 * stripping, school-district number disambiguation, and immediate inline PII stripping.
 */
export function parseSdMinutesPreviewText(
  notice: SdVacancyNoticeInput,
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly droppedContact: number } {
  const sanitized = words(stripSdInlinePii(notice.text));
  if (sanitized === '' || !SD_MINUTES_CUE_RE.test(sanitized)) {
    return { rows: [], droppedContact: 0 };
  }
  if (!ISO_DATE_RE.test(notice.publishedDate) || notice.publishedDate > readOn) {
    return { rows: [], droppedContact: 0 };
  }

  const unit = parseSdMinutesUnit(sanitized);
  if (unit === null) {
    return { rows: [], droppedContact: 0 };
  }

  const members = parseSdMinutesRollCallMembers(sanitized);
  if (members.length === 0) {
    return { rows: [], droppedContact: 0 };
  }

  const rawRows: DirectoryRow[] = [];
  for (const member of members) {
    const holder = holderName(member.fullName);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const { officeTitle, bodyName, role } = inferSdMinutesOfficeAndBody(
      unit.kind,
      sanitized,
      member.role,
    );
    const quoteParts = [
      notice.newspaper ? `${notice.newspaper} (${notice.publishedDate})` : notice.publishedDate,
      unit.name,
      officeTitle,
      holder.full,
    ].filter((part) => part !== '');

    rawRows.push(
      directoryRow({
        directory: SD_PUBLIC_NOTICE_MINUTES.key,
        unit: {
          state: 'SD',
          name: unit.name,
          kind: unit.kind,
          county: unit.county,
        },
        officeTitle,
        bodyName,
        holder,
        role,
        selection: 'elected',
        sourceUrl: notice.sourceUrl,
        quote: quoteParts.join(' … '),
        readOn,
        asOf: notice.publishedDate,
      }),
    );
  }

  return cleanRows(rawRows);
}

/**
 * Parses one ASPX `GridView1` search results HTML page from `sdpublicnotices.com` for meeting
 * minutes roll calls without opening any individual `Details.aspx` notice detail page.
 */
export function parseSdMinutesGridHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly totalPages: number;
  readonly nextButtonName: string | null;
  readonly droppedContact: number;
  readonly noticesRead: number;
  readonly unread: number;
} {
  const spacedHtml = html.replace(/(<br\s*\/?>|<\/(?:div|p|td|tr|li|h[1-6]|span)>)/giu, '$1 ');
  const grid = parseAspxGridRows(spacedHtml);
  const nextMatch = /name="([^"]*btnNext[^"]*)"/iu.exec(html);
  const nextButtonName = nextMatch?.[1] ?? null;

  const rows: DirectoryRow[] = [];
  let droppedContact = 0;
  let unread = 0;

  for (const item of grid.rows) {
    if (item.publishedDate === null) {
      unread += 1;
      continue;
    }
    const parsed = parseSdMinutesPreviewText(
      {
        text: item.previewText,
        publishedDate: item.publishedDate,
        sourceUrl: opts.sourceUrl,
        newspaper: item.newspaper || null,
        noticeId: item.noticeId,
      },
      opts.readOn,
    );
    rows.push(...parsed.rows);
    droppedContact += parsed.droppedContact;
  }

  return {
    rows,
    totalPages: grid.totalPages,
    nextButtonName,
    droppedContact,
    noticesRead: grid.rows.length,
    unread,
  };
}

/**
 * Searches South Dakota Public Notices (`sdpublicnotices.com`) grid previews ONLY (never opening
 * individual notice detail pages) for town board, trustee, council, and school board roll calls.
 */
export async function readSdPublicNoticeMinutes(
  ctx: RunContext,
  opts: {
    readonly days?: number;
    readonly maxPagesPerQuery?: number;
    readonly queries?: readonly string[];
  } = {},
): Promise<DirectoryRead> {
  const directory = SD_PUBLIC_NOTICE_MINUTES.key;
  const days = opts.days ?? 45;
  const maxPagesPerQuery = Math.max(1, opts.maxPagesPerQuery ?? 6);
  const queries = opts.queries ?? SD_MINUTES_SEARCH_QUERIES;

  const deduped = new Map<string, DirectoryRow>();
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;

  for (const query of queries) {
    const landing = await fetchHtml(ctx, SD_PUBLIC_NOTICES_URL);
    if (landing.kind !== 'ok') {
      if (landing.outcome.kind === 'deferred' && documents === 0) {
        return { kind: 'deferred', directory };
      }
      if (landing.outcome.kind === 'refused') refused.push(SD_PUBLIC_NOTICES_URL);
      else failed.push(SD_PUBLIC_NOTICES_URL);
      continue;
    }

    const baseFields = extractAspxFormFields(landing.html);
    const searchForm = buildAspxSearchForm(baseFields, {
      query,
      matchType: 'EXACT',
      days,
    });
    const firstResults = await fetchHtml(ctx, landing.finalUrl, searchForm);
    if (firstResults.kind !== 'ok') {
      if (firstResults.outcome.kind === 'refused') refused.push(landing.finalUrl);
      else failed.push(landing.finalUrl);
      continue;
    }

    let currentUrl = firstResults.finalUrl;
    let currentHtml = firstResults.html;

    if (currentHtml.includes('GridView1') && currentHtml.includes('ddlPerPage')) {
      const perPageForm = buildAspxPerPageForm(extractAspxFormFields(currentHtml), 50);
      const resized = await fetchHtml(ctx, currentUrl, perPageForm);
      if (resized.kind === 'ok' && resized.html.includes('GridView1')) {
        currentUrl = resized.finalUrl;
        currentHtml = resized.html;
      }
    }

    for (let page = 1; page <= maxPagesPerQuery; page += 1) {
      documents += 1;
      const parsed = parseSdMinutesGridHtml(currentHtml, {
        sourceUrl: SD_PUBLIC_NOTICES_URL,
        readOn: ctx.today,
      });
      droppedContact += parsed.droppedContact;
      unread += parsed.unread;

      for (const row of parsed.rows) {
        const key = [
          row.unit.kind ?? '',
          row.unit.name.toLowerCase(),
          (row.officeTitle ?? '').toLowerCase(),
          (row.holder?.full ?? '').toLowerCase(),
        ].join('|');
        const prev = deduped.get(key);
        if (prev === undefined || (row.asOf ?? '') > (prev.asOf ?? '')) {
          deduped.set(key, row);
        }
      }

      if (page >= parsed.totalPages || parsed.nextButtonName === null) break;

      const nextFields = extractAspxFormFields(currentHtml);
      nextFields[`${ASPX_GRID_PREFIX}ddlPerPage`] = '50';
      nextFields[`${parsed.nextButtonName}.x`] = '5';
      nextFields[`${parsed.nextButtonName}.y`] = '5';
      const nextPage = await fetchHtml(ctx, currentUrl, new URLSearchParams(nextFields));
      if (nextPage.kind !== 'ok' || !nextPage.html.includes('GridView1')) break;
      currentUrl = nextPage.finalUrl;
      currentHtml = nextPage.html;
    }
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: refused[0] ?? SD_PUBLIC_NOTICES_URL, status: null };
    }
    return { kind: 'fetch_error', directory, url: failed[0] ?? SD_PUBLIC_NOTICES_URL };
  }

  const rows = [...deduped.values()].sort(
    (a, b) =>
      a.unit.name.localeCompare(b.unit.name) ||
      (a.officeTitle ?? '').localeCompare(b.officeTitle ?? '') ||
      (a.holder?.full ?? '').localeCompare(b.holder?.full ?? ''),
  );

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused,
    failed,
    unreadLines: [],
  };
}
