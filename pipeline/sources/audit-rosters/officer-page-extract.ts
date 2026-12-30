// Unified audit and budget officer-page extractor for local governments and special districts.
// Reads the first 30 pages (or certificate/roll-call pages) of PDF audit/budget filings and
// officer worksheets of XLSX workbooks, enforces mandatory post-election freshness
// (`asOfDate >= lastElectionDate` or explicit `termEnd > today`), rejects appointed boards and
// receiverships, and strips all personal contact data immediately in memory.
import { execFile } from 'node:child_process';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { looksPersonal } from '@citizenrun/shared';
import { extractPdfText } from '../../crawlers/text-pdf.ts';
import { readSheetsSync } from '../../lib/xlsx-sync.ts';
import {
  directoryRow,
  holderName,
  rowCarriesContact,
  words,
  type DirectoryRow,
  type DirectoryUnit,
  type HolderName,
} from '../state-local-rosters/types.ts';

const execFileAsync = promisify(execFile);
const DEFAULT_OCR_LONG_SIDE_PX = 1700;
const DEFAULT_OCR_TIMEOUT_MS = 30_000;

/** Maximum number of front-matter pages scanned in an audit or budget PDF. */
export const MAX_OFFICER_PAGES = 30;
/** Front-matter window used when scanning full audit reports (including back-matter board pages). */
export const AUDIT_FRONT_WINDOW = 45;
/** Back-matter window used when scanning full audit reports (e.g. CA school audits pages 67–102). */
export const AUDIT_BACK_WINDOW = 60;
/** Default ceiling on distinct board holders extracted from a single filing. */
export const DEFAULT_MAX_BOARD_SIZE = 25;

export type FreshnessReason = 'term_end_future' | 'as_of_post_election';

export type AuditRejectionReason =
  | 'appointed_board'
  | 'stale_pre_election'
  | 'no_officer_page'
  | 'no_valid_officers'
  | 'board_overflow'
  | 'state_mismatch';

export type AuditOfficerExtractOptions = {
  /** Source/directory key recorded on emitted DirectoryRow values. */
  readonly directory: string;
  /** Target local government unit. */
  readonly unit: DirectoryUnit;
  /** HTTPS URL of the filing or index page. */
  readonly sourceUrl: string;
  /** Current run date (`YYYY-MM-DD`). */
  readonly today: string;
  /** Explicit report as-of / fiscal-year-end date (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`), if known. */
  readonly asOfDate?: string | null;
  /** Most recent election date for this unit/board (`YYYY-MM-DD`), required unless explicit `termEnd > today`. */
  readonly lastElectionDate: string | null;
  /** Maximum pages scanned from the front of a PDF (clamped to `MAX_OFFICER_PAGES` unless `scanTailPages` is true). */
  readonly maxPages?: number;
  /** When true, scans both front-matter (45 pages) and back-matter (60 pages) to find organization/board pages. */
  readonly scanTailPages?: boolean;
  /** Known statutory or recorded board size; any extracted board list exceeding this count is refused. */
  readonly boardSize?: number | null;
  /** Maximum governing-board members allowed before triggering an overflow rejection. */
  readonly maxBoardSize?: number;
  /** Optional default governing body name when the officer table does not state one. */
  readonly bodyName?: string | null;
  /** Optional predicate restricting emitted elected office titles (e.g. excluding appointed municipal clerks). */
  readonly allowedOfficeTitle?: (title: string) => boolean;
};

export type AuditOfficerExtractionResult = {
  readonly rows: readonly DirectoryRow[];
  readonly asOfDate: string | null;
  readonly pagesScanned: number;
  readonly matchedPages: readonly number[];
  readonly rejectedAppointed: boolean;
  readonly rejectedReason: AuditRejectionReason | null;
  readonly droppedStale: number;
  readonly droppedAppointedRows: number;
  readonly droppedPiiCount: number;
  readonly piiTokensStripped: number;
};

const EMAIL_G = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/giu;
const PHONE_G =
  /(?:\b(?:tel|telephone|phone|ph|cell|mobile|fax)\s*[:.#-]?\s*)?(?:\+?1[\s.-]?)?(?:\([2-9]\d{2}\)|\b[2-9]\d{2}\b)[\s.-]?\d{3}[\s.-]?\d{4}\b(?:\s*(?:ext\.?|x)\s*\d{1,5})?/giu;
const PO_BOX_G =
  /\b(?:p\.?\s*o\.?\s*box|post\s+office\s+box|rr\s+\d+\s+box|hc\s+\d+\s+box)\s+[a-z0-9-]+(?:,\s*[a-z .'-]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/giu;
const STREET_WITH_CITY_G =
  /\b\d{1,6}\s+(?:[NSEW]\.?\s+|(?:north|south|east|west)\s+)?(?:[a-z0-9'.-]+\s+){0,4}(?:st|street|ave|avenue|rd|road|dr|drive|ln|lane|blvd|boulevard|ct|court|pl|place|way|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|trl|trail|loop|pike|route|rt)\.?(?:\s*(?:#|apt\.?|ste\.?|suite|unit)\s*[a-z0-9-]+)?(?:,\s*[a-z .'-]+,\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/giu;
const SSN_G = /\b\d{3}-\d{2}-\d{4}\b/gu;
const DOB_G =
  /\b(?:dob|date\s+of\s+birth|birth\s*date|born)\s*[:#-]?\s*\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/giu;
const VOTER_ID_G = /\b(?:voter\s*(?:id|#|no\.?|number)|vuid|vr#)\s*[:#-]?\s*[a-z0-9-]{4,20}\b/giu;

const SSN_CHECK = /\b\d{3}-\d{2}-\d{4}\b/u;
const DOB_CHECK =
  /\b(?:dob|date\s+of\s+birth|birth\s*date|born)\s*[:#-]?\s*\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b/iu;
const VOTER_ID_CHECK =
  /\b(?:voter\s*(?:id|#|no\.?|number)|vuid|vr#)\s*[:#-]?\s*[a-z0-9-]{4,20}\b/iu;

/**
 * Strips personal emails, phone/fax numbers, street addresses, PO boxes, SSNs, DOBs, and voter IDs
 * immediately in memory before any line or cell is parsed or quoted.
 */
export function stripInlinePii(text: string): {
  readonly cleaned: string;
  readonly stripped: number;
} {
  let stripped = 0;
  const replaceCount = (input: string, pattern: RegExp): string =>
    input.replace(pattern, () => {
      stripped += 1;
      return ' ';
    });

  let out = text;
  out = replaceCount(out, EMAIL_G);
  out = replaceCount(out, SSN_G);
  out = replaceCount(out, DOB_G);
  out = replaceCount(out, VOTER_ID_G);
  out = replaceCount(out, PHONE_G);
  out = replaceCount(out, PO_BOX_G);
  out = replaceCount(out, STREET_WITH_CITY_G);

  const cleaned = out
    .replace(/\(\s*[,;:\s-]*\)/gu, ' ')
    .replace(/\s*[,;|]\s*(?=[,;|]|$)/gu, ' ')
    .replace(/[ \t]+/gu, ' ')
    .trim();
  return { cleaned, stripped };
}

/** True when `text` still contains any personal contact data, SSN, DOB, or voter ID. */
export function containsAnyPii(text: string): boolean {
  return (
    looksPersonal(text) || SSN_CHECK.test(text) || DOB_CHECK.test(text) || VOTER_ID_CHECK.test(text)
  );
}

const PII_HEADER_RE =
  /\b(?:e-?mail|phone|telephone|tel\b|cell|mobile|fax|address|street|po\s*box|mailing|home\s+addr|zip\s*code|postal|ssn|social\s+security|dob|birth\s*date|date\s+of\s+birth|voter\s*id|vuid|contact\s+info)\b/iu;

/** True when a table/worksheet column header represents personal contact or sensitive data. */
export function isPiiColumnHeader(header: string): boolean {
  return PII_HEADER_RE.test(header.trim());
}

const MONTHS: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function validMonthDay(year: number, month: number, day: number): boolean {
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

/**
 * Normalizes a date expression from an audit/budget document into `YYYY-MM-DD`, `YYYY-MM`, or
 * `YYYY`. Returns null when no valid date is recognized.
 */
export function normalizeAuditDate(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const text = words(raw).replace(/^[(:;\s-]+|[):;.\s-]+$/gu, '');
  if (text === '') return null;

  const isoFull = /\b((?:19|20)\d{2})-(\d{2})-(\d{2})\b/u.exec(text);
  if (isoFull !== null) {
    const y = Number(isoFull[1]);
    const m = Number(isoFull[2]);
    const d = Number(isoFull[3]);
    return validMonthDay(y, m, d) ? `${String(y)}-${pad2(m)}-${pad2(d)}` : null;
  }

  const isoMonth = /\b((?:19|20)\d{2})-(\d{2})\b/u.exec(text);
  if (isoMonth !== null) {
    const y = Number(isoMonth[1]);
    const m = Number(isoMonth[2]);
    return y >= 1990 && y <= 2100 && m >= 1 && m <= 12 ? `${String(y)}-${pad2(m)}` : null;
  }

  const slashFull = /\b(\d{1,2})\/(\d{1,2})\/(\d{2,4})\b/u.exec(text);
  if (slashFull !== null) {
    const m = Number(slashFull[1]);
    const d = Number(slashFull[2]);
    const rawYear = Number(slashFull[3]);
    const y = rawYear < 100 ? 2000 + rawYear : rawYear;
    return validMonthDay(y, m, d) ? `${String(y)}-${pad2(m)}-${pad2(d)}` : null;
  }

  const slashMonth = /\b(\d{1,2})\/((?:19|20)\d{2})\b/u.exec(text);
  if (slashMonth !== null) {
    const m = Number(slashMonth[1]);
    const y = Number(slashMonth[2]);
    return y >= 1990 && y <= 2100 && m >= 1 && m <= 12 ? `${String(y)}-${pad2(m)}` : null;
  }

  const namedFull =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+((?:19|20)\d{2})\b/iu.exec(
      text,
    );
  if (namedFull !== null) {
    const monthKey = (namedFull[1] ?? '').toLowerCase();
    const monthStr = MONTHS[monthKey];
    const day = Number(namedFull[2]);
    const year = Number(namedFull[3]);
    if (monthStr !== undefined && validMonthDay(year, Number(monthStr), day)) {
      return `${String(year)}-${monthStr}-${pad2(day)}`;
    }
  }

  const namedMonth =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+((?:19|20)\d{2})\b/iu.exec(
      text,
    );
  if (namedMonth !== null) {
    const monthKey = (namedMonth[1] ?? '').toLowerCase();
    const monthStr = MONTHS[monthKey];
    const year = Number(namedMonth[2]);
    if (monthStr !== undefined && year >= 1990 && year <= 2100) {
      return `${String(year)}-${monthStr}`;
    }
  }

  const bareYear = /^(?:fy\s*)?((?:19|20)\d{2})$/iu.exec(text);
  if (bareYear?.[1] !== undefined) {
    return bareYear[1];
  }

  return null;
}

const AS_OF_PATTERNS: readonly RegExp[] = [
  /(?:for\s+the\s+)?(?:fiscal\s+)?year\s+ended\s+([a-z]+\.?\s+\d{1,2},?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:19|20)\d{2}-\d{2}-\d{2})/iu,
  /\bas\s+of\s+([a-z]+\.?\s+\d{1,2},?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:19|20)\d{2}-\d{2}-\d{2}|[a-z]+\.?\s+(?:19|20)\d{2})/iu,
  /\b(?:period\s+ended|adopted|certified|dated)\s*:?\s*([a-z]+\.?\s+\d{1,2},?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:19|20)\d{2}-\d{2}-\d{2})/iu,
];

/** Extracts the report's fiscal-year-end or as-of date from document text, or null when absent. */
export function extractAsOfDateFromText(text: string): string | null {
  for (const pattern of AS_OF_PATTERNS) {
    const match = pattern.exec(text);
    if (match?.[1] !== undefined) {
      const normalized = normalizeAuditDate(match[1]);
      if (normalized !== null) return normalized;
    }
  }
  return null;
}

/** True when `termEnd` (`YYYY-MM-DD`, `YYYY-MM`, or `YYYY`) is strictly after `today` (`YYYY-MM-DD`). */
export function isTermEndAfterToday(termEnd: string | null, today: string): boolean {
  if (termEnd === null) return false;
  if (/^\d{4}-\d{2}-\d{2}$/u.test(termEnd)) return termEnd > today;
  if (/^\d{4}-\d{2}$/u.test(termEnd)) return termEnd > today.slice(0, 7);
  if (/^\d{4}$/u.test(termEnd)) return termEnd > today.slice(0, 4);
  return false;
}

function isAsOfAtOrAfterElection(asOfDate: string, lastElectionDate: string): boolean {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(asOfDate)) {
    return asOfDate >= lastElectionDate;
  }
  if (/^\d{4}-\d{2}$/u.test(asOfDate)) {
    // Only treat a month-granularity as-of date as post-election when the month is strictly after
    // the election month so a mid-month election is never falsely satisfied.
    return asOfDate > lastElectionDate.slice(0, 7);
  }
  if (/^\d{4}$/u.test(asOfDate)) {
    return asOfDate > lastElectionDate.slice(0, 4);
  }
  return false;
}

/**
 * Mandatory post-election freshness guard:
 * passes if and only if explicit `termEnd > today` OR `asOfDate >= lastElectionDate`.
 */
export function checkOfficerFreshness(input: {
  readonly asOfDate: string | null;
  readonly lastElectionDate: string | null;
  readonly termEnd: string | null;
  readonly today: string;
}): FreshnessReason | null {
  if (input.termEnd !== null) {
    return isTermEndAfterToday(input.termEnd, input.today) ? 'term_end_future' : null;
  }
  if (
    input.asOfDate !== null &&
    input.lastElectionDate !== null &&
    isAsOfAtOrAfterElection(input.asOfDate, input.lastElectionDate)
  ) {
    return 'as_of_post_election';
  }
  return null;
}

/** Patterns indicating that the governing board itself is appointed or under receivership. */
const APPOINTED_BOARD_PATTERNS: readonly RegExp[] = [
  /\bappointed\s+by\b/iu,
  /\bboard\s+of\s+managers\b/iu,
  /\b(?:court[-\s]+appointed\s+|state\s+|fiscal\s+)?receivership\b/iu,
  /\b(?:court[-\s]+appointed\s+|state\s+|fiscal\s+)?receiver\b/iu,
  /\bstate\s+conservator\b/iu,
  /\bemergency\s+(?:financial\s+)?manager\b/iu,
  /\b(?:members|trustees|directors|commissioners)\s+(?:are|were)\s+appointed\b/iu,
  /\bappointed\s+(?:governing\s+)?(?:board|commission|authority|trustees|directors)\b/iu,
  /\bnon-?elected\s+(?:board|commission|authority)\b/iu,
  /\bserving\s+at\s+the\s+pleasure\s+of\b/iu,
];

/** True when a board/section description marks the governing board as appointed or in receivership. */
export function isAppointedBoardText(text: string): boolean {
  return APPOINTED_BOARD_PATTERNS.some((pattern) => pattern.test(text));
}

const ELECTED_SECTION_HEADING_RE =
  /^\s*(?:(?:official\s+roster|elected\s+(?:officials|officers|board|representatives|members|leaders|county\s+officials)|municipal\s+officials|governing\s+(?:board|body)(?:\s+and\s+principal\s+employees?)?|board\s+members|board\s+of\s+(?:trustees|directors|commissioners|supervisors|alder(?:m[ae]n|persons?)|selectmen|education|regents)(?:\s+and\s+principal\s+employees?)?|(?:city|town|village|borough|township|county)\s+(?:council|board|commission|officials|directory)|mayor\s+and\s+(?:city|town|village)?\s*council|county\s+officers|selectboard|roll\s+call|certificate\s+of\s+(?:adoption|budget|audit))\b|council\s*(?:members?)?\s*:?\s*$)/iu;

const COUNCIL_BLOCK_HEADING_RE =
  /^\s*(?:(?:city|town|village|borough|common)\s+)?council(?:\s*members?|\s+at[-\s]?large)?\s*:?\s*$/iu;

const APPOINTED_SECTION_HEADING_RE =
  /^\s*(?:appointed\s+(?:officials|officers|staff|management|board|members)|administrative\s+(?:officials|officers|staff|personnel)|administration\b|administrators?\b|school\s+officials|principal\s+employees?|management\s+(?:officials|staff|team)|executive\s+(?:staff|management|officers|team)|key\s+(?:staff|personnel)|principal\s+administrative|independent\s+auditors?|certified\s+public\s+accountants?|department\s+heads?|(?:town|city|village)\s+departments?|(?:district|city|town|village|county|college|executive)\s+(?:staff|administration|officials)|central\s+office|cabinet\b|business\s+office|superintendent(?:\s+of\s+schools)?|(?:city|town|village|municipal|county)?\s*attorneys?|legal\s+counsel|finance(?:\s+department)?|public\s+works|police(?:\s+department)?|fire(?:\s+department)?|consultants?|other\s+(?:officials|staff)|constitutional\s+officers|planning\s+(?:commission|board)|budget\s+committee|advisory\s+(?:board|committee)|staff\s*:?)\s*(?:\([^)]{0,60}\))?\s*(?:$|:|\s+as\s+of\b)/iu;

const RIGHT_COLUMN_STOP_HEADING_RE =
  /^(?:administrators?|administrative\s+(?:officials|officers|staff|personnel)|school\s+officials|principal\s+employees?|appointed\s+(?:officials|officers|staff)|management|key\s+(?:staff|personnel)|(?:district|city|town|village|county|college|executive)\s+(?:staff|administration)|other\s+officials|staff)$/iu;

const OFFICER_PAGE_CUE_RE =
  /\b(?:official\s+roster|elected\s+officials|principal\s+officials|principal\s+officers|directory\s+of\s+officials|city\s+directory|list\s+of\s+officials|roster\s+of\s+(?:officials|officers|board)|schedule\s+of\s+officials|municipal\s+officials|township\s+officials|village\s+officials|city\s+officials|county\s+officials|district\s+officials|governing\s+(?:board|body)|board\s+members|board\s+of\s+(?:trustees|directors|commissioners|supervisors|alder(?:m[ae]n|persons?)|selectmen|managers|education|regents)|school\s+board|organi[sz]ation\b|selectboard|officers\s+and\s+directors|certificate\s+of\s+(?:adoption|budget|audit)|roll\s+call)\b/iu;

const COLUMN_HEADER_TOKEN_RE =
  /^(?:board\s+of\s+(?:directors|education|trustees)|(?:board\s+)?names?|members?|trustees?|directors?|offices?|official\s+name|officer\s+name|title|position|role|area|trustee\s+area|seat|ward|district|zone|(?:date\s+)?(?:first\s+)?(?:elected|appointed)|(?:date\s+)?terms?(?:\s+of\s+office)?(?:\s+(?:expires?|expiration|ends?|ending))?(?:\s+date)?|expires?|expiration(?:\s+date)?)$/iu;

const ADDRESS_LINE_RE =
  /^(?:p\.?\s*o\.?\s*box\b|\d+[a-z]?\s+[a-z]|[a-z][a-z.' ]+,?\s+(?:[A-Z]{2}|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\.?\s+\d{5}\b|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b|https?:|www\.|\S+@\S+)/iu;

const US_STATE_BY_NAME: ReadonlyMap<string, string> = new Map([
  ['alabama', 'AL'],
  ['alaska', 'AK'],
  ['arizona', 'AZ'],
  ['arkansas', 'AR'],
  ['california', 'CA'],
  ['colorado', 'CO'],
  ['connecticut', 'CT'],
  ['delaware', 'DE'],
  ['district of columbia', 'DC'],
  ['florida', 'FL'],
  ['georgia', 'GA'],
  ['hawaii', 'HI'],
  ['idaho', 'ID'],
  ['illinois', 'IL'],
  ['indiana', 'IN'],
  ['iowa', 'IA'],
  ['kansas', 'KS'],
  ['kentucky', 'KY'],
  ['louisiana', 'LA'],
  ['maine', 'ME'],
  ['maryland', 'MD'],
  ['massachusetts', 'MA'],
  ['michigan', 'MI'],
  ['minnesota', 'MN'],
  ['mississippi', 'MS'],
  ['missouri', 'MO'],
  ['montana', 'MT'],
  ['nebraska', 'NE'],
  ['nevada', 'NV'],
  ['new hampshire', 'NH'],
  ['new jersey', 'NJ'],
  ['new mexico', 'NM'],
  ['new york', 'NY'],
  ['north carolina', 'NC'],
  ['north dakota', 'ND'],
  ['ohio', 'OH'],
  ['oklahoma', 'OK'],
  ['oregon', 'OR'],
  ['pennsylvania', 'PA'],
  ['rhode island', 'RI'],
  ['south carolina', 'SC'],
  ['south dakota', 'SD'],
  ['tennessee', 'TN'],
  ['texas', 'TX'],
  ['utah', 'UT'],
  ['vermont', 'VT'],
  ['virginia', 'VA'],
  ['washington', 'WA'],
  ['west virginia', 'WV'],
  ['wisconsin', 'WI'],
  ['wyoming', 'WY'],
]);

const VALID_STATE_CODES: ReadonlySet<string> = new Set(US_STATE_BY_NAME.values());

/**
 * Extracts all unambiguous U.S. state codes printed on an audit cover/title page (page 1).
 * Recognizes full state names (such as "Greenwood, South Carolina" or "State of Indiana") and
 * `City, ST 12345` postal patterns while avoiding false positives from street/school names like
 * "Washington Street" or "Washington Elementary".
 */
export function extractPrintedStatesFromPage(pageText: string): readonly string[] {
  const found = new Set<string>();
  const lower = pageText.toLowerCase();

  for (const [stateName, code] of US_STATE_BY_NAME) {
    if (stateName === 'washington') {
      if (/\bstate\s+of\s+washington\b|,\s*washington\b|\bwashington\s+state\b/iu.test(pageText)) {
        found.add(code);
      }
      continue;
    }
    if (stateName === 'georgia' || stateName === 'virginia' || stateName === 'indiana') {
      if (
        new RegExp(
          `\\bstate\\s+of\\s+${stateName}\\b|,\\s*${stateName}\\b|\\b${stateName}\\s+(?:\\d{5}|county|city|town|school|department|state)\\b|\\b(?:city|town|county|school\\s+district)\\s+of\\s+[a-z .'\\-]+,\\s*${stateName}\\b`,
          'iu',
        ).test(pageText)
      ) {
        found.add(code);
      }
      continue;
    }
    if (new RegExp(`\\b${stateName.replace(/ /gu, '\\s+')}\\b`, 'u').test(lower)) {
      found.add(code);
    }
  }

  for (const match of pageText.matchAll(/,\s*([A-Z]{2})\s+\d{5}(?:-\d{4})?\b/gu)) {
    const code = match[1];
    if (code !== undefined && VALID_STATE_CODES.has(code)) {
      found.add(code);
    }
  }

  return [...found].sort();
}

/**
 * True when page 1 unambiguously prints a different U.S. state than `expectedState` (e.g. a
 * Greenwood, South Carolina report mislabeled as Indiana in the federal audit index).
 */
export function hasPageOneStateMismatch(firstPage: string, expectedState: string): boolean {
  const expected = expectedState.trim().toUpperCase();
  if (!VALID_STATE_CODES.has(expected)) return false;
  const printed = extractPrintedStatesFromPage(firstPage);
  return printed.length > 0 && !printed.includes(expected);
}

/** Recovers text from PDFs whose embedded font table shifts every ASCII glyph down by 29 places. */
export function unshiftPdfLine(line: string): string {
  const decodeCell = (cell: string): string => {
    if (cell.length < 4 || !/[0-9$%&\\/]/u.test(cell) || /^[\d$,.()/ -]+$/u.test(cell)) {
      return cell;
    }
    let decoded = '';
    for (const ch of cell.replaceAll('\u0003', ' ')) {
      const cp = ch.charCodeAt(0);
      decoded += cp > 0 && cp < 95 ? String.fromCharCode(cp + 29) : ch;
    }
    return /^[A-Za-z .,'-]+$/u.test(decoded) && /[a-z]{2}/u.test(decoded)
      ? decoded.replace(/\s+/gu, ' ')
      : cell;
  };
  return line
    .split('\t')
    .map((cell) => decodeCell(cell))
    .join('\t');
}

function isTableOfContentsOrFinancialPage(pageText: string): boolean {
  const dotLeaders = pageText.match(
    /(?:\t|\.{3,}\s?)\s*(?:\d{1,3}|[ivx]+)(?:\s*[-–]\s*\d+)?\s*$/gmu,
  );
  if (
    (dotLeaders?.length ?? 0) >= 6 &&
    /\b(?:contents|statement\s+of\s+net\s+position|notes\s+to)\b/iu.test(pageText)
  ) {
    return true;
  }
  const moneyCounts = pageText.match(/\b\d{1,3},\d{3}\b/gu);
  if ((moneyCounts?.length ?? 0) > 6) {
    return true;
  }
  return false;
}

function isColumnHeaderLine(line: string): boolean {
  const parts = line
    .split(/\t|\s{2,}|\|/u)
    .map((c) => words(c))
    .filter(Boolean);
  return parts.length >= 2 && parts.every((part) => COLUMN_HEADER_TOKEN_RE.test(part));
}

const APPOINTED_OR_STAFF_TITLE_RE =
  /\b(?:appointed|ex[-\s]?officio|interim|acting|city\s+manager|town\s+manager|village\s+manager|township\s+manager|county\s+manager|district\s+manager|general\s+manager|office\s+manager|business\s+manager|administrator|executive\s+director|finance\s+director|finance\s+officer|chief\s+financial\s+officer|chief\s+operating\s+officer|chief\s+academic\s+officer|chief\s+administrative\s+officer|chief\s+executive\s+officer|college\s+president|university\s+president|provost|dean\b|cfo|cao|ceo|coo|cpa|independent\s+auditor|auditor\s+firm|legal\s+counsel|general\s+counsel|district\s+counsel|city\s+attorney|town\s+attorney|village\s+attorney|county\s+counsel|solicitor|engineer|police\s+chief|chief\s+of\s+police|fire\s+chief|superintendent|public\s+works|human\s+resources|hr\s+director|building\s+inspector|zoning|planning\s+director|recording\s+secretary|deputy\s+clerk|assistant\s+clerk|bookkeeper|accountant|receiver|conservator|principal\s+employee)\b/iu;

const ELECTED_TITLE_RE =
  /\b(?:mayor|vice\s+mayor|mayor\s+pro\s+tem(?:pore)?|deputy\s+mayor|(?:city|town|village|common)\s+council|council\s*member|councilmember|councilman|councilwoman|councilor|councillor|council|alderman|alderwoman|alderperson|trustee|president|vice\s+president|commissioner|supervisor|selectman|selectwoman|selectperson|selectboard|director|regent|board\s+member|member|chairman|chairwoman|chairperson|chair|vice\s+chair(?:man|woman|person)?|secretary[-\s/]treasurer|secretary|treasurer|(?:city|town|village)\s+recorder|recorder|town\s+clerk|township\s+clerk|village\s+clerk|city\s+clerk|borough\s+clerk|county\s+clerk|clerk|assessor|tax\s+collector|collector|constable|warden|burgess|freeholder|legislator|register\s+of\s+deeds|sheriff|coroner|auditor|comptroller|controller|judge|probate\s+judge)\b/iu;

const PLACEHOLDER_NAME_RE =
  /\b(?:vacan\w*|unknown|open\s+seat|open|tbd|to\s+be\s+determined|unfilled|deceased|resigned|former|none|n\/a|pending|elected|appointed|council|board|district|township|village|municipality|county|office|seat|ward|term|expires|fiscal|audit|budget|total|page|subtotal|official\s+roster|name\s+title|title\s+name|position|administrators?|administrative|principal\s+employees?)\b/iu;

const DOT_LEADER_TOC_RE = /(?:\.{3,}|(?:\.\s+){3,})\s*(?:\d{1,3}|[ivxlcdm]{1,6})\s*$/iu;
const INLINE_DOT_LEADER_RE = /(?:\s*\.{3,}\s*|\s*(?:\.\s+){3,})/u;
const TABLE_HEADER_CELL_RE =
  /^(?:name|official(?:'s)?\s+name|member(?:'s)?\s+name|officer(?:'s)?\s+name|title|office|position|role|district|precinct|ward|zone|seat|term|term\s+ends?|term\s+expires?|expires?|expiration|status|represented|area)$/iu;

/** True when `title` names an appointed/administrative/staff role rather than an elected board seat. */
export function isAppointedOrStaffTitle(title: string): boolean {
  return APPOINTED_OR_STAFF_TITLE_RE.test(title);
}

/** True when `title` names an elected local governing-board or officer position. */
export function isElectedBoardTitle(title: string): boolean {
  const clean = words(title);
  if (clean === '' || isAppointedOrStaffTitle(clean)) return false;
  return ELECTED_TITLE_RE.test(clean);
}

/** Parses a person name in either `First Last` or unambiguous `Last, First` order. */
function parseOfficerHolder(raw: string): HolderName | null {
  let clean = words(raw)
    .replace(/^(?:hon\.?|honorable|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .trim();
  if (clean === '' || PLACEHOLDER_NAME_RE.test(clean) || containsAnyPii(clean)) return null;

  const lastFirst = /^([A-Z][\p{L}'’-]+),\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?)$/u.exec(clean);
  if (lastFirst !== null) {
    const first = lastFirst[2] ?? '';
    const last = lastFirst[1] ?? '';
    if (!/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(first)) {
      clean = `${first} ${last}`;
    }
  }

  const parsed = holderName(clean);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (PLACEHOLDER_NAME_RE.test(parsed.full)) return null;
  return parsed;
}

const SEAT_EXTRACT_RE =
  /\b((?:district|ward|seat|place|position|precinct|zone|division|post|at[-\s]?large)\s*(?:#?\s*[A-Z0-9-]+)?)\b/iu;

function extractSeatAndOffice(rawTitle: string): {
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly role: string | null;
} {
  let cleaned = words(rawTitle).replace(/^[-–—:•*]+\s*|\s*[-–—:]+$/gu, '');
  let seat: string | null = null;
  const seatMatch = SEAT_EXTRACT_RE.exec(cleaned);
  if (seatMatch?.[1] !== undefined) {
    seat = words(seatMatch[1]);
    cleaned = words(
      cleaned
        .replace(seatMatch[0], ' ')
        .replace(/\s*[,/-]\s*$/u, '')
        .replace(/^\s*[,/-]\s*/u, ''),
    );
  }
  const roleMatch =
    /\b(Mayor\s+Pro\s+Tem(?:pore)?|Vice\s+Mayor|Deputy\s+Mayor|Vice\s+President|President|Vice\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Secretary[-\s/]Treasurer|Secretary|Treasurer)\b/iu.exec(
      cleaned,
    );
  const role = roleMatch?.[1] !== undefined ? words(roleMatch[1]) : null;
  const officeTitle = cleaned === '' ? words(rawTitle) : cleaned;
  return { officeTitle, seat, role };
}

function extractTermEndFromFragment(text: string): {
  readonly termEnd: string | null;
  readonly remainder: string;
} {
  const labeled =
    /(?:term\s+(?:ends?|expires?|exp\.?|ending)|expires?|exp\.?)\s*[:#-]?\s*([a-z]+\.?\s+\d{1,2},?\s+(?:19|20)\d{2}|[a-z]+\.?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2}\/(?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2}|(?:19|20)\d{2}-\d{2}|(?:19|20)\d{2})/iu.exec(
      text,
    );
  if (labeled?.[1] !== undefined) {
    const normalized = normalizeAuditDate(labeled[1]);
    if (normalized !== null) {
      return {
        termEnd: normalized,
        remainder: words(text.replace(labeled[0], ' ')),
      };
    }
  }

  const fullDateRange =
    /\b(?:\d{1,2}\/\d{1,2}\/\d{2,4}|[a-z]+\.?\s+\d{1,2},?\s+(?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})\s*(?:[-–—]|\bto\b|\bthrough\b|\bthru\b)\s*(\d{1,2}\/\d{1,2}\/\d{2,4}|[a-z]+\.?\s+\d{1,2},?\s+(?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2})\b/iu.exec(
      text,
    );
  if (fullDateRange?.[1] !== undefined) {
    const normalized = normalizeAuditDate(fullDateRange[1]);
    if (normalized !== null) {
      return {
        termEnd: normalized,
        remainder: words(text.replace(fullDateRange[0], ' ')),
      };
    }
  }

  const trailingRange = /\b(?:19|20)\d{2}\s*[-–—]\s*((?:19|20)\d{2})\b/u.exec(text);
  if (trailingRange?.[1] !== undefined) {
    return {
      termEnd: trailingRange[1],
      remainder: words(text.replace(trailingRange[0], ' ')),
    };
  }

  const trailingDate =
    /(?:^|[\s,;(|-])([a-z]+\.?\s+\d{1,2},?\s+(?:19|20)\d{2}|[a-z]+\.?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|\d{1,2}\/(?:19|20)\d{2}|(?:19|20)\d{2}-\d{2}-\d{2}|(?:19|20)\d{2}-\d{2}|(?:19|20)\d{2})\s*\)?$/iu.exec(
      text,
    );
  if (trailingDate?.[1] !== undefined) {
    const normalized = normalizeAuditDate(trailingDate[1]);
    if (normalized !== null) {
      return {
        termEnd: normalized,
        remainder: words(text.slice(0, trailingDate.index)),
      };
    }
  }

  return { termEnd: null, remainder: words(text) };
}

type CandidateOfficer = {
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly role: string | null;
  readonly holder: HolderName;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly pageNumber: number;
  readonly pageHasTerms?: boolean;
  readonly quote: string;
};

const ROLL_CALL_PREFIX_RE =
  /^(?:roll\s+call|present|members\s+present|board\s+members\s+present)\s*:\s*(.+)$/iu;

function parseRollCallLine(line: string, pageNumber: number): readonly CandidateOfficer[] {
  const match = ROLL_CALL_PREFIX_RE.exec(line);
  if (match?.[1] === undefined) return [];
  const entries = match[1].split(/[,;]/u).map((part) => words(part));
  const out: CandidateOfficer[] = [];
  let carryTitle: string | null = null;
  for (const part of entries) {
    if (part === '') continue;
    const stripped = part.replace(/^and\s+/iu, '').trim();
    const plural =
      /^(Council\s*members|Councilmembers|Trustees|Directors|Commissioners|Supervisors|Selectmen|Aldermen|Board\s+Members)\s+(.+)$/iu.exec(
        stripped,
      );
    if (plural?.[1] !== undefined && plural[2] !== undefined) {
      const singular = plural[1].replace(/s$/iu, '');
      carryTitle = singular;
      const holder = parseOfficerHolder(plural[2]);
      if (holder !== null) {
        const { officeTitle, seat, role } = extractSeatAndOffice(singular);
        out.push({
          officeTitle,
          seat,
          role,
          holder,
          termStart: null,
          termEnd: null,
          pageNumber,
          quote: words(`${officeTitle} ${holder.full}`),
        });
      }
      continue;
    }

    const titled =
      /^(Mayor\s+Pro\s+Tem|Vice\s+Mayor|Deputy\s+Mayor|Mayor|Vice\s+President|President|Vice\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Secretary[-\s/]Treasurer|Secretary|Treasurer|Clerk|Trustee|Director|Commissioner|Supervisor|Selectman|Selectwoman|Selectperson|Council\s*member|Councilmember|Alderman|Board\s+Member)\s+(.+)$/iu.exec(
        stripped,
      );
    if (titled?.[1] !== undefined && titled[2] !== undefined) {
      const rawTitle = titled[1];
      const holder = parseOfficerHolder(titled[2]);
      if (holder !== null && isElectedBoardTitle(rawTitle)) {
        const { officeTitle, seat, role } = extractSeatAndOffice(rawTitle);
        carryTitle = officeTitle;
        out.push({
          officeTitle,
          seat,
          role,
          holder,
          termStart: null,
          termEnd: null,
          pageNumber,
          quote: words(`${officeTitle} ${holder.full}`),
        });
      }
      continue;
    }

    if (carryTitle !== null) {
      const holder = parseOfficerHolder(stripped);
      if (holder !== null) {
        const { officeTitle, seat, role } = extractSeatAndOffice(carryTitle);
        out.push({
          officeTitle,
          seat,
          role,
          holder,
          termStart: null,
          termEnd: null,
          pageNumber,
          quote: words(`${officeTitle} ${holder.full}`),
        });
      }
    }
  }
  return out;
}

type ColumnOrder = 'title_first' | 'name_first';

function detectHeaderOrder(line: string): ColumnOrder | null {
  const lower = line.toLowerCase();
  const nameIdx = lower.search(/\b(?:name|official|member\s+name|officer\s+name)\b/u);
  const titleIdx = lower.search(/\b(?:title|office|position|role)\b/u);
  if (nameIdx >= 0 && titleIdx >= 0) {
    return nameIdx < titleIdx ? 'name_first' : 'title_first';
  }
  return null;
}

function isTableHeaderLine(line: string): boolean {
  const parts = line
    .split(/\t+|\s{2,}|\|/u)
    .map((p) => words(p))
    .filter(Boolean);
  if (parts.length >= 2 && parts.every((p) => TABLE_HEADER_CELL_RE.test(p))) {
    return true;
  }
  // Also catch single-space two-word header lines like "Name Title" or "Title Name".
  const tokens = words(line).split(' ').filter(Boolean);
  if (
    tokens.length >= 2 &&
    tokens.length <= 4 &&
    tokens.every((t) => TABLE_HEADER_CELL_RE.test(t))
  ) {
    return true;
  }
  return false;
}

function implicitTitleForBoardHeading(line: string): string | null {
  const lower = words(line).toLowerCase();
  if (/\bboard\s+of\s+education\b|\bschool\s+board\b/u.test(lower)) {
    return 'Board of Education Member';
  }
  if (/\bboard\s+of\s+regents\b/u.test(lower)) return 'Regent';
  if (/\bboard\s+of\s+trustees\b/u.test(lower)) return 'Trustee';
  if (/\bboard\s+of\s+directors\b/u.test(lower)) return 'Director';
  if (/\bboard\s+of\s+supervisors\b/u.test(lower)) return 'Supervisor';
  if (/\bboard\s+of\s+(?:county\s+)?commissioners\b|\bcounty\s+commission\b/u.test(lower)) {
    return 'Commissioner';
  }
  if (/\b(?:city|town|village|borough)\s+council\b/u.test(lower)) return 'Council Member';
  if (/\b(?:board\s+members|governing\s+(?:board|body))\b/u.test(lower)) return 'Board Member';
  return null;
}

function splitOfficerParts(rawLine: string): string[] {
  if (rawLine.includes('\t')) {
    return rawLine
      .split(/\t+/u)
      .map((p) => words(p))
      .filter(Boolean);
  }
  if (rawLine.includes('|')) {
    return rawLine
      .split('|')
      .map((p) => words(p))
      .filter(Boolean);
  }
  if (INLINE_DOT_LEADER_RE.test(rawLine)) {
    return rawLine
      .split(INLINE_DOT_LEADER_RE)
      .map((p) => words(p.replace(/^\.+|\.+$/gu, '')))
      .filter(Boolean);
  }
  if (/\s{2,}/u.test(rawLine)) {
    return rawLine
      .split(/\s{2,}/u)
      .map((p) => words(p))
      .filter(Boolean);
  }
  if (/^[^:]{2,50}:\s+.+$/u.test(rawLine)) {
    const colon = rawLine.indexOf(':');
    return [words(rawLine.slice(0, colon)), words(rawLine.slice(colon + 1))].filter(Boolean);
  }
  if (/\s+[-–—]\s+/u.test(rawLine)) {
    return rawLine
      .split(/\s+[-–—]\s+/u)
      .map((p) => words(p))
      .filter(Boolean);
  }
  return [];
}

function parseSingleOfficerParts(
  parts: readonly string[],
  columnOrder: ColumnOrder,
  pageNumber: number,
  implicitBoardTitle: string | null,
): { readonly officer: CandidateOfficer | null; readonly rejectedAppointed: boolean } {
  if (parts.length < 2) {
    return { officer: null, rejectedAppointed: false };
  }

  let termEnd: string | null = null;
  const working = [...parts];

  // Peel trailing term-expiration column if present.
  if (working.length >= 3) {
    const last = working.at(-1) ?? '';
    const extracted = extractTermEndFromFragment(last);
    if (extracted.termEnd !== null && extracted.remainder === '') {
      termEnd = extracted.termEnd;
      working.pop();
    } else if (extracted.termEnd !== null) {
      termEnd = extracted.termEnd;
      working[working.length - 1] = extracted.remainder;
    }
  }

  // Peel inline term expiration from the last remaining column if still absent.
  if (termEnd === null && working.length >= 2) {
    const lastIdx = working.length - 1;
    const lastVal = working[lastIdx] ?? '';
    const extracted = extractTermEndFromFragment(lastVal);
    if (extracted.termEnd !== null && extracted.remainder !== '') {
      termEnd = extracted.termEnd;
      working[lastIdx] = extracted.remainder;
    } else if (extracted.termEnd !== null && extracted.remainder === '' && working.length >= 2) {
      termEnd = extracted.termEnd;
      working.pop();
    }
  }

  // Extract a dedicated seat/district column (e.g. "District 1", "Position 2", "At-Large")
  // when 3+ columns remain (common in tab-delimited NM audit tables).
  let extraSeatCol = '';
  if (working.length >= 3) {
    const seatIdx = working.findIndex((cell) => {
      const m = SEAT_EXTRACT_RE.exec(cell);
      return m !== null && words(cell.replace(m[0], '')) === '';
    });
    if (seatIdx >= 0) {
      extraSeatCol = working.splice(seatIdx, 1)[0] ?? '';
    }
  }

  const firstCol = working[0] ?? '';
  const secondCol = working[1] ?? '';
  if (extraSeatCol === '' && working.length >= 3) {
    extraSeatCol = working[2] ?? '';
  }

  const tryPair = (
    titleCandidate: string,
    nameCandidate: string,
  ): { readonly officer: CandidateOfficer | null; readonly rejectedAppointed: boolean } => {
    if (isAppointedOrStaffTitle(titleCandidate)) {
      return { officer: null, rejectedAppointed: true };
    }
    if (!isElectedBoardTitle(titleCandidate)) {
      return { officer: null, rejectedAppointed: false };
    }
    const holder = parseOfficerHolder(nameCandidate);
    if (holder === null) {
      return { officer: null, rejectedAppointed: false };
    }
    const combinedTitle =
      extraSeatCol !== '' && SEAT_EXTRACT_RE.test(extraSeatCol)
        ? `${titleCandidate} ${extraSeatCol}`
        : titleCandidate;
    const { officeTitle, seat, role } = extractSeatAndOffice(combinedTitle);
    const quoteParts = [officeTitle, seat, holder.full, termEnd].filter(
      (part): part is string => part !== null && part !== '',
    );
    return {
      officer: {
        officeTitle,
        seat,
        role,
        holder,
        termStart: null,
        termEnd,
        pageNumber,
        quote: words(quoteParts.join(' — ')),
      },
      rejectedAppointed: false,
    };
  };

  if (working.length >= 2) {
    if (columnOrder === 'name_first') {
      const primary = tryPair(secondCol, firstCol);
      if (primary.officer !== null || primary.rejectedAppointed) return primary;
      const fallback = tryPair(firstCol, secondCol);
      if (fallback.officer !== null || fallback.rejectedAppointed) return fallback;
    } else {
      const primary = tryPair(firstCol, secondCol);
      if (primary.officer !== null || primary.rejectedAppointed) return primary;
      const fallback = tryPair(secondCol, firstCol);
      if (fallback.officer !== null || fallback.rejectedAppointed) return fallback;
    }
  }

  // Handle "Name  District N  2028" or "District N  Name  2028" under an explicit board heading
  // where individual rows omit a repeated Title column.
  if (implicitBoardTitle !== null) {
    const remaining = [...working];
    let seatText = extraSeatCol;
    if (seatText === '' && remaining.length >= 2) {
      const seatIdx = remaining.findIndex((cell) => {
        const m = SEAT_EXTRACT_RE.exec(cell);
        return m !== null && words(cell.replace(m[0], '')) === '';
      });
      if (seatIdx >= 0) {
        seatText = remaining.splice(seatIdx, 1)[0] ?? '';
      }
    }
    if (remaining.length === 1) {
      const onlyCell = remaining[0] ?? '';
      if (!isAppointedOrStaffTitle(onlyCell) && !TABLE_HEADER_CELL_RE.test(onlyCell)) {
        const holder = parseOfficerHolder(onlyCell);
        if (holder !== null) {
          const seat = seatText !== '' ? words(seatText) : null;
          const quoteParts = [implicitBoardTitle, seat, holder.full, termEnd].filter(
            (part): part is string => part !== null && part !== '',
          );
          return {
            officer: {
              officeTitle: implicitBoardTitle,
              seat,
              role: null,
              holder,
              termStart: null,
              termEnd,
              pageNumber,
              quote: words(quoteParts.join(' — ')),
            },
            rejectedAppointed: false,
          };
        }
      }
    }
  }

  return { officer: null, rejectedAppointed: false };
}

function parseCommaOfficerLine(
  rawLine: string,
  pageNumber: number,
): { readonly officer: CandidateOfficer | null; readonly rejectedAppointed: boolean } {
  if (!rawLine.includes(',')) return { officer: null, rejectedAppointed: false };
  // Protect generational suffixes ("Alex Rivera, Jr., Chairman") when splitting comma segments.
  const protectedLine = rawLine.replace(/,\s*(?=(?:Jr\.?|Sr\.?|II|III|IV|V|VI)\b)/giu, ' __GEN__');
  const commaParts = protectedLine
    .split(',')
    .map((p) => words(p.replace(/__GEN__/gu, ', ')))
    .filter(Boolean);
  if (commaParts.length < 2 || commaParts.length > 4) {
    return { officer: null, rejectedAppointed: false };
  }
  const working = [...commaParts];
  let termEnd: string | null = null;
  let seat: string | null = null;

  const last = working.at(-1) ?? '';
  const termParsed = extractTermEndFromFragment(last);
  if (termParsed.termEnd !== null) {
    termEnd = termParsed.termEnd;
    if (termParsed.remainder === '') working.pop();
    else working[working.length - 1] = termParsed.remainder;
  }

  if (working.length >= 3) {
    const maybeSeat = working.at(-1) ?? '';
    const seatMatch = SEAT_EXTRACT_RE.exec(maybeSeat);
    if (seatMatch !== null && words(maybeSeat.replace(seatMatch[0], '')) === '') {
      seat = words(seatMatch[1] ?? maybeSeat);
      working.pop();
    }
  }
  if (working.length !== 2) return { officer: null, rejectedAppointed: false };

  const left = working[0] ?? '';
  const right = working[1] ?? '';

  const checkPair = (
    nameCandidate: string,
    titleCandidate: string,
  ): { readonly officer: CandidateOfficer | null; readonly rejectedAppointed: boolean } => {
    if (isAppointedOrStaffTitle(titleCandidate)) {
      return { officer: null, rejectedAppointed: true };
    }
    if (!isElectedBoardTitle(titleCandidate)) {
      return { officer: null, rejectedAppointed: false };
    }
    const holder = parseOfficerHolder(nameCandidate);
    if (holder === null) return { officer: null, rejectedAppointed: false };
    const { officeTitle, seat: titleSeat, role } = extractSeatAndOffice(titleCandidate);
    const finalSeat = seat ?? titleSeat;
    const quoteParts = [officeTitle, finalSeat, holder.full, termEnd].filter(
      (part): part is string => part !== null && part !== '',
    );
    return {
      officer: {
        officeTitle,
        seat: finalSeat,
        role,
        holder,
        termStart: null,
        termEnd,
        pageNumber,
        quote: words(quoteParts.join(' — ')),
      },
      rejectedAppointed: false,
    };
  };

  // Prefer "Name, Title" (e.g., "Alex Rivera, Chairman"), then fall back to "Title, Name".
  const nameFirst = checkPair(left, right);
  if (nameFirst.officer !== null || nameFirst.rejectedAppointed) return nameFirst;
  return checkPair(right, left);
}

function parseLineAsOfficers(
  rawLine: string,
  columnOrder: ColumnOrder,
  pageNumber: number,
  implicitBoardTitle: string | null,
): { readonly officers: readonly CandidateOfficer[]; readonly droppedAppointed: number } {
  if (DOT_LEADER_TOC_RE.test(rawLine) || isTableHeaderLine(rawLine)) {
    return { officers: [], droppedAppointed: 0 };
  }
  if (/\b(?:appointed\s+by|appointed\)|\(appointed|ex[-\s]?officio)\b/iu.test(rawLine)) {
    return { officers: [], droppedAppointed: 1 };
  }

  // Handle side-by-side two-column rows (either two elected entries side-by-side or board on the
  // left and staff on the right) separated by wide whitespace (`>= 4` spaces) or double tabs.
  const twoColGap = /\t{2,}|\s{4,}/u;
  if (twoColGap.test(rawLine)) {
    const rawHalves = rawLine.split(/\t{2,}/u);
    const multiParts = splitOfficerParts(rawLine);
    if (rawHalves.length === 2 && rawHalves[0] && rawHalves[1]) {
      const leftRes = parseLineAsOfficers(
        rawHalves[0].trim(),
        columnOrder,
        pageNumber,
        implicitBoardTitle,
      );
      const rightRes = parseLineAsOfficers(
        rawHalves[1].trim(),
        columnOrder,
        pageNumber,
        implicitBoardTitle,
      );
      if (
        leftRes.officers.length > 0 &&
        (rightRes.officers.length > 0 || rightRes.droppedAppointed > 0)
      ) {
        return {
          officers: [...leftRes.officers, ...rightRes.officers],
          droppedAppointed: leftRes.droppedAppointed + rightRes.droppedAppointed,
        };
      }
    }
    if (multiParts.length >= 4 && multiParts.length % 2 === 0) {
      const mid = multiParts.length / 2;
      const leftHalf = parseSingleOfficerParts(
        multiParts.slice(0, mid),
        columnOrder,
        pageNumber,
        implicitBoardTitle,
      );
      const rightHalf = parseSingleOfficerParts(
        multiParts.slice(mid),
        columnOrder,
        pageNumber,
        implicitBoardTitle,
      );
      if (
        (leftHalf.officer !== null || leftHalf.rejectedAppointed) &&
        (rightHalf.officer !== null || rightHalf.rejectedAppointed)
      ) {
        const officers: CandidateOfficer[] = [];
        let droppedAppointed = 0;
        if (leftHalf.officer !== null) officers.push(leftHalf.officer);
        if (leftHalf.rejectedAppointed) droppedAppointed += 1;
        if (rightHalf.officer !== null) officers.push(rightHalf.officer);
        if (rightHalf.rejectedAppointed) droppedAppointed += 1;
        return { officers, droppedAppointed };
      }
    }
  }

  const parts = splitOfficerParts(rawLine);
  if (parts.length >= 2) {
    const single = parseSingleOfficerParts(parts, columnOrder, pageNumber, implicitBoardTitle);
    if (single.officer !== null) return { officers: [single.officer], droppedAppointed: 0 };
    if (single.rejectedAppointed) return { officers: [], droppedAppointed: 1 };
  }

  // Fallback 1: "Name, Title" (or "Title, Name") comma-separated layout.
  const commaRes = parseCommaOfficerLine(rawLine, pageNumber);
  if (commaRes.officer !== null) return { officers: [commaRes.officer], droppedAppointed: 0 };
  if (commaRes.rejectedAppointed) return { officers: [], droppedAppointed: 1 };

  // Fallback 2: bare person name (with optional trailing term end) under an explicit board heading
  // such as "BOARD MEMBERS" where no per-row title is printed.
  if (implicitBoardTitle !== null && !rawLine.includes(':') && !isAppointedOrStaffTitle(rawLine)) {
    const { termEnd, remainder } = extractTermEndFromFragment(rawLine);
    const nameCandidate = words(remainder);
    if (
      nameCandidate !== '' &&
      !TABLE_HEADER_CELL_RE.test(nameCandidate) &&
      !isElectedBoardTitle(nameCandidate)
    ) {
      const holder = parseOfficerHolder(nameCandidate);
      if (holder !== null && holder.full.split(' ').length <= 4) {
        const quoteParts = [implicitBoardTitle, holder.full, termEnd].filter(
          (part): part is string => part !== null && part !== '',
        );
        return {
          officers: [
            {
              officeTitle: implicitBoardTitle,
              seat: null,
              role: null,
              holder,
              termStart: null,
              termEnd,
              pageNumber,
              quote: words(quoteParts.join(' — ')),
            },
          ],
          droppedAppointed: 0,
        };
      }
    }
  }

  return { officers: [], droppedAppointed: 0 };
}

function detectTwoColumnBoardAndStaffHeader(rawLine: string): {
  readonly leftHeading: string;
  readonly splitCol: number;
  readonly tabSplitIdx: number | null;
} | null {
  if (rawLine.includes('\t')) {
    const tabCols = rawLine.split(/\t+/u);
    if (tabCols.length >= 2) {
      const left = words(tabCols[0] ?? '');
      for (let i = 1; i < tabCols.length; i += 1) {
        const right = words(tabCols[i] ?? '');
        if (
          left !== '' &&
          ELECTED_SECTION_HEADING_RE.test(left) &&
          RIGHT_COLUMN_STOP_HEADING_RE.test(right)
        ) {
          const rightPos = rawLine.indexOf(tabCols[i] ?? '');
          return {
            leftHeading: left,
            splitCol: Math.max(left.length + 1, rightPos),
            tabSplitIdx: i,
          };
        }
      }
    }
  }

  const gapMatch = /^(\s*\S[^\t\r\n]*?\S|\s*\S)(\s{3,})(\S.+?)\s*$/u.exec(rawLine);
  if (gapMatch?.[1] && gapMatch[2] && gapMatch[3]) {
    const left = words(gapMatch[1]);
    const right = words(gapMatch[3]);
    if (ELECTED_SECTION_HEADING_RE.test(left) && RIGHT_COLUMN_STOP_HEADING_RE.test(right)) {
      const rightStart = gapMatch[1].length + gapMatch[2].length;
      const splitCol = Math.max(gapMatch[1].length + 1, rightStart - 2);
      return { leftHeading: left, splitCol, tabSplitIdx: null };
    }
  }
  return null;
}

function detectStandaloneRoleHeading(line: string): {
  readonly officeTitle: string;
  readonly role: string | null;
  readonly multiMember: boolean;
} | null {
  const clean = words(line).replace(/[:]+$/u, '').trim();
  if (clean === '' || clean.length > 50 || /\d/u.test(clean)) return null;
  if (/^mayor$/iu.test(clean)) {
    return { officeTitle: 'Mayor', role: 'Mayor', multiMember: false };
  }
  if (/^mayor\s+pro\s+tem(?:pore)?$/iu.test(clean)) {
    return { officeTitle: 'Mayor Pro Tem', role: 'Mayor Pro Tem', multiMember: false };
  }
  if (/^vice\s+mayor$/iu.test(clean)) {
    return { officeTitle: 'Vice Mayor', role: 'Vice Mayor', multiMember: false };
  }
  if (/^(?:board\s+of\s+alder(?:m[ae]n|persons?)|alder(?:m[ae]n|women|persons?))$/iu.test(clean)) {
    return { officeTitle: 'Alderperson', role: null, multiMember: true };
  }
  if (
    /^(?:(?:city|town|village|borough|common|municipal)\s+council|council\s*members?|council(?:l)?ors)$/iu.test(
      clean,
    )
  ) {
    return { officeTitle: 'Council Member', role: null, multiMember: true };
  }
  if (/^(?:board\s+of\s+trustees|(?:village|town|township)\s+trustees|trustees)$/iu.test(clean)) {
    return { officeTitle: 'Trustee', role: null, multiMember: true };
  }
  return null;
}

function parseNamesUnderHeading(
  line: string,
  heading: {
    readonly officeTitle: string;
    readonly role: string | null;
    readonly multiMember: boolean;
  },
  pageNumber: number,
): readonly CandidateOfficer[] {
  const trimmed = words(line);
  if (trimmed === '' || isAppointedOrStaffTitle(trimmed)) return [];
  // Do not consume lines that carry their own title separator or look like prose sentences.
  if (trimmed.length > 90 || /[.!?]\s+[A-Z]/u.test(trimmed)) return [];

  const toOfficer = (rawFragment: string): CandidateOfficer | null => {
    const { termEnd, remainder } = extractTermEndFromFragment(rawFragment);
    const { seat, officeTitle: seatStripped } = extractSeatAndOffice(
      `${heading.officeTitle} ${remainder}`,
    );
    const nameText =
      seat !== null
        ? words(
            remainder.replace(SEAT_EXTRACT_RE, ' ').replace(/^[:.,;\-–—\s]+|[:.,;\-–—\s]+$/gu, ''),
          )
        : remainder;
    const holder = parseOfficerHolder(nameText);
    if (holder === null) return null;
    const title = heading.officeTitle || seatStripped;
    const quoteParts = [title, seat, holder.full, termEnd].filter(
      (part): part is string => part !== null && part !== '',
    );
    return {
      officeTitle: title,
      seat,
      role: heading.role,
      holder,
      termStart: null,
      termEnd,
      pageNumber,
      quote: words(quoteParts.join(' — ')),
    };
  };

  // Multi-space or tab-separated columns (e.g. two-column council list on ACFR principal-officer pages).
  if (heading.multiMember && (line.includes('\t') || /\s{2,}/u.test(line))) {
    const parts = line
      .split(/\t+|\s{2,}/u)
      .map((p) => words(p))
      .filter(Boolean);
    if (parts.length >= 2 && parts.length <= 3) {
      const parsed = parts.map(toOfficer);
      if (parsed.every((o): o is CandidateOfficer => o !== null)) {
        return parsed;
      }
    }
  }

  // Single-space two-column PDF extraction (e.g. "Bill Hinchie Mike West" or "Lauren EH Nelson Bob Washington").
  const single = toOfficer(trimmed);
  if (single !== null) {
    const tokens = trimmed.split(/\s+/u);
    if (heading.multiMember && tokens.length >= 4 && tokens.length <= 6) {
      for (const splitAt of [2, 3]) {
        if (splitAt >= tokens.length - 1) continue;
        const left = toOfficer(tokens.slice(0, splitAt).join(' '));
        const right = toOfficer(tokens.slice(splitAt).join(' '));
        if (left !== null && right !== null) {
          return [left, right];
        }
      }
    }
    return [single];
  }

  if (heading.multiMember) {
    const tokens = trimmed.split(/\s+/u);
    if (tokens.length >= 4 && tokens.length <= 6) {
      for (const splitAt of [2, 3]) {
        if (splitAt >= tokens.length - 1) continue;
        const left = toOfficer(tokens.slice(0, splitAt).join(' '));
        const right = toOfficer(tokens.slice(splitAt).join(' '));
        if (left !== null && right !== null) {
          return [left, right];
        }
      }
    }
  }

  return [];
}

function parseSignatureOfficerLine(
  line: string,
  pageNumber: number,
): { readonly officer: CandidateOfficer | null; readonly rejectedAppointed: boolean } {
  const clean = words(line).replace(
    /^(?:signed|submitted|approved|certified|attested)\s*(?:by)?\s*[:\-–—]?\s*/iu,
    '',
  );
  if (clean === '') return { officer: null, rejectedAppointed: false };
  // "<Name>, <Title>" (e.g. "Morgan Ellis, Mayor" or "Jordan Reed, Board President")
  const commaMatch = /^([^,]{3,60}),\s+([A-Za-z][A-Za-z\s/-]{2,45})$/u.exec(clean);
  if (commaMatch?.[1] !== undefined && commaMatch[2] !== undefined) {
    const rawName = words(commaMatch[1]);
    const rawTitle = words(commaMatch[2]);
    if (isAppointedOrStaffTitle(rawTitle)) {
      return { officer: null, rejectedAppointed: true };
    }
    if (isElectedBoardTitle(rawTitle)) {
      const holder = parseOfficerHolder(rawName);
      if (holder !== null) {
        const { officeTitle, seat, role } = extractSeatAndOffice(rawTitle);
        return {
          officer: {
            officeTitle,
            seat,
            role,
            holder,
            termStart: null,
            termEnd: null,
            pageNumber,
            quote: words(`${officeTitle} — ${holder.full}`),
          },
          rejectedAppointed: false,
        };
      }
    }
  }
  return { officer: null, rejectedAppointed: false };
}

function detectBodyName(pageText: string): string | null {
  const match =
    /\b(Board\s+of\s+(?:Trustees|Directors|Commissioners|Supervisors|Aldermen|Selectmen|Education)|(?:City|Town|Village|Borough|Township)\s+(?:Council|Board)|Selectboard|County\s+Commission)\b/iu.exec(
      pageText,
    );
  return match?.[1] !== undefined ? words(match[1]) : null;
}

function finalizeOfficers(
  candidates: readonly CandidateOfficer[],
  options: AuditOfficerExtractOptions,
  meta: {
    readonly asOfDate: string | null;
    readonly pagesScanned: number;
    readonly matchedPages: readonly number[];
    readonly detectedBodyName: string | null;
    readonly rejectedAppointed: boolean;
    readonly rejectedStateMismatch?: boolean;
    readonly droppedAppointedRows: number;
    readonly piiTokensStripped: number;
  },
): AuditOfficerExtractionResult {
  const maxBoardSize =
    options.boardSize !== undefined && options.boardSize !== null
      ? options.boardSize
      : (options.maxBoardSize ?? DEFAULT_MAX_BOARD_SIZE);
  if (meta.rejectedStateMismatch === true) {
    return {
      rows: [],
      asOfDate: meta.asOfDate,
      pagesScanned: meta.pagesScanned,
      matchedPages: meta.matchedPages,
      rejectedAppointed: false,
      rejectedReason: 'state_mismatch',
      droppedStale: 0,
      droppedAppointedRows: meta.droppedAppointedRows,
      droppedPiiCount: 0,
      piiTokensStripped: meta.piiTokensStripped,
    };
  }
  if (meta.rejectedAppointed) {
    return {
      rows: [],
      asOfDate: meta.asOfDate,
      pagesScanned: meta.pagesScanned,
      matchedPages: meta.matchedPages,
      rejectedAppointed: true,
      rejectedReason: 'appointed_board',
      droppedStale: 0,
      droppedAppointedRows: meta.droppedAppointedRows,
      droppedPiiCount: 0,
      piiTokensStripped: meta.piiTokensStripped,
    };
  }

  if (meta.matchedPages.length === 0 && candidates.length === 0) {
    return {
      rows: [],
      asOfDate: meta.asOfDate,
      pagesScanned: meta.pagesScanned,
      matchedPages: [],
      rejectedAppointed: false,
      rejectedReason: 'no_officer_page',
      droppedStale: 0,
      droppedAppointedRows: meta.droppedAppointedRows,
      droppedPiiCount: 0,
      piiTokensStripped: meta.piiTokensStripped,
    };
  }

  // Track which pages print explicit term expirations: on a page with terms, every line lacking
  // a term or whose term already ended is held (never placed as an active member).
  const pagesWithPrintedTerms = new Set<number>();
  for (const candidate of candidates) {
    if (candidate.pageHasTerms === true && candidate.termEnd !== null) {
      pagesWithPrintedTerms.add(candidate.pageNumber);
    }
  }

  let droppedStale = 0;
  let droppedPiiCount = 0;
  let droppedDisallowedTitles = 0;
  const deduped = new Map<string, DirectoryRow>();

  for (const candidate of candidates) {
    if (
      options.allowedOfficeTitle !== undefined &&
      !options.allowedOfficeTitle(candidate.officeTitle)
    ) {
      droppedDisallowedTitles += 1;
      continue;
    }
    if (pagesWithPrintedTerms.has(candidate.pageNumber)) {
      if (candidate.termEnd === null || !isTermEndAfterToday(candidate.termEnd, options.today)) {
        droppedStale += 1;
        continue;
      }
    } else {
      const freshness = checkOfficerFreshness({
        asOfDate: meta.asOfDate,
        lastElectionDate: options.lastElectionDate,
        termEnd: candidate.termEnd,
        today: options.today,
      });
      if (freshness === null) {
        droppedStale += 1;
        continue;
      }
    }

    const row = directoryRow({
      directory: options.directory,
      unit: options.unit,
      officeTitle: candidate.officeTitle,
      bodyName: options.bodyName ?? meta.detectedBodyName,
      seat: candidate.seat,
      holder: candidate.holder,
      role: candidate.role,
      termStart: candidate.termStart,
      termEnd: candidate.termEnd,
      selection: 'elected',
      asOf: meta.asOfDate,
      readOn: options.today,
      sourceUrl: options.sourceUrl,
      quote: candidate.quote,
    });

    if (rowCarriesContact(row) || containsAnyPii(row.quote)) {
      droppedPiiCount += 1;
      continue;
    }

    const dedupeKey = `${candidate.holder.full.toLowerCase()}|${candidate.officeTitle.toLowerCase()}|${(candidate.seat ?? '').toLowerCase()}`;
    if (!deduped.has(dedupeKey)) {
      deduped.set(dedupeKey, row);
    }
  }

  const rows = [...deduped.values()];
  if (rows.length > maxBoardSize) {
    return {
      rows: [],
      asOfDate: meta.asOfDate,
      pagesScanned: meta.pagesScanned,
      matchedPages: meta.matchedPages,
      rejectedAppointed: false,
      rejectedReason: 'board_overflow',
      droppedStale,
      droppedAppointedRows: meta.droppedAppointedRows,
      droppedPiiCount,
      piiTokensStripped: meta.piiTokensStripped,
    };
  }

  if (rows.length === 0) {
    return {
      rows: [],
      asOfDate: meta.asOfDate,
      pagesScanned: meta.pagesScanned,
      matchedPages: meta.matchedPages,
      rejectedAppointed: false,
      rejectedReason: droppedStale > 0 ? 'stale_pre_election' : 'no_valid_officers',
      droppedStale,
      droppedAppointedRows: meta.droppedAppointedRows,
      droppedPiiCount,
      piiTokensStripped: meta.piiTokensStripped,
    };
  }

  return {
    rows,
    asOfDate: meta.asOfDate,
    pagesScanned: meta.pagesScanned,
    matchedPages: meta.matchedPages,
    rejectedAppointed: false,
    rejectedReason: null,
    droppedStale,
    droppedAppointedRows: meta.droppedAppointedRows + droppedDisallowedTitles,
    droppedPiiCount,
    piiTokensStripped: meta.piiTokensStripped,
  };
}

/**
 * Extracts elected governing-board officers from the first 30 pages of a PDF audit/budget filing.
 * Strips personal contact data immediately in memory, rejects appointed boards/receiverships, and
 * enforces the post-election freshness guard (`asOfDate >= lastElectionDate` or `termEnd > today`).
 */
export function extractOfficersFromPdfPages(
  pages: readonly string[],
  options: AuditOfficerExtractOptions,
): AuditOfficerExtractionResult {
  const firstPage = pages[0] ?? '';
  if (firstPage !== '' && hasPageOneStateMismatch(firstPage, options.unit.state)) {
    return finalizeOfficers([], options, {
      asOfDate: options.asOfDate ?? extractAsOfDateFromText(firstPage),
      pagesScanned: Math.min(pages.length, 1),
      matchedPages: [],
      detectedBodyName: null,
      rejectedAppointed: false,
      rejectedStateMismatch: true,
      droppedAppointedRows: 0,
      piiTokensStripped: 0,
    });
  }

  const pageIndices: number[] = [];
  if (options.scanTailPages === true) {
    const frontCount = Math.min(pages.length, options.maxPages ?? AUDIT_FRONT_WINDOW);
    for (let i = 0; i < frontCount; i += 1) pageIndices.push(i);
    const backStart = Math.max(frontCount, pages.length - AUDIT_BACK_WINDOW);
    for (let i = backStart; i < pages.length; i += 1) pageIndices.push(i);
  } else {
    const limit = Math.min(options.maxPages ?? MAX_OFFICER_PAGES, MAX_OFFICER_PAGES);
    const count = Math.min(pages.length, Math.max(0, limit));
    for (let i = 0; i < count; i += 1) pageIndices.push(i);
  }

  let asOfDate = options.asOfDate ?? null;
  let piiTokensStripped = 0;
  let droppedAppointedRows = 0;
  let detectedBodyName: string | null = null;
  const matchedPages: number[] = [];
  const candidates: CandidateOfficer[] = [];
  let boardRejectedAppointed = false;

  for (const i of pageIndices) {
    const rawPage = pages[i] ?? '';
    const pageNumber = i + 1;

    if (asOfDate === null) {
      asOfDate = extractAsOfDateFromText(rawPage);
    }

    if (!OFFICER_PAGE_CUE_RE.test(rawPage) || isTableOfContentsOrFinancialPage(rawPage)) {
      continue;
    }

    matchedPages.push(pageNumber);
    if (detectedBodyName === null) {
      detectedBodyName = detectBodyName(rawPage);
    }

    const pageHasTerms = /\bterms?\b|\bexpir/iu.test(rawPage);

    // Strip PII from every line BEFORE inspecting or parsing the page while preserving leading
    // indentation and column alignment for two-column board/staff pages.
    const rawLines = rawPage.split(/\r?\n/u);
    const cleanedLines: { readonly raw: string; readonly trimmed: string }[] = [];
    for (const rawLine of rawLines) {
      const unshifted = unshiftPdfLine(rawLine);
      if (ADDRESS_LINE_RE.test(unshifted.trim())) {
        piiTokensStripped += 1;
        continue;
      }
      // Preserve multi-space column gaps while scrubbing inline PII tokens.
      const segments = unshifted.split(/(\s{2,}|\t+)/u);
      const scrubbedRaw = segments
        .map((seg) => {
          if (/^\s+$/u.test(seg)) return seg;
          const res = stripInlinePii(seg);
          piiTokensStripped += res.stripped;
          return res.cleaned;
        })
        .join('')
        .replace(/\s+$/u, '');
      const trimmed = scrubbedRaw.trim();
      if (trimmed !== '') cleanedLines.push({ raw: scrubbedRaw, trimmed });
    }

    const joinedClean = cleanedLines.map((l) => l.trimmed).join('\n');
    const hasExplicitElectedSection = /\belected\s+(?:officials|officers|board)\b/iu.test(
      joinedClean,
    );

    // If the governing board itself is explicitly described as appointed / board of managers / receiver,
    // reject the entire board unless it only appears inside a clearly separate appointed-staff block.
    if (isAppointedBoardText(joinedClean) && !hasExplicitElectedSection) {
      boardRejectedAppointed = true;
      break;
    }

    let section: 'elected' | 'appointed' | 'neutral' = 'neutral';
    let columnOrder: ColumnOrder = 'title_first';
    let implicitBoardTitle: string | null = null;
    let rightStaffSplitCol: number | null = null;
    let rightStaffTabIdx: number | null = null;
    let activeBlockTitle: string | null = null;
    let activeHeadingRole: {
      readonly officeTitle: string;
      readonly role: string | null;
      readonly multiMember: boolean;
    } | null = null;

    for (const entry of cleanedLines) {
      const twoColHeader = detectTwoColumnBoardAndStaffHeader(entry.raw);
      if (twoColHeader !== null) {
        section = 'elected';
        rightStaffSplitCol = twoColHeader.splitCol;
        rightStaffTabIdx = twoColHeader.tabSplitIdx;
        activeBlockTitle = null;
        activeHeadingRole = null;
        const implied = implicitTitleForBoardHeading(twoColHeader.leftHeading);
        if (implied !== null) implicitBoardTitle = implied;
        continue;
      }

      // When a page places the board in the left column and staff/administrators in the right
      // column, slice off the right-hand staff column before parsing.
      let line = entry.trimmed;
      if (rightStaffSplitCol !== null && section !== 'appointed') {
        if (rightStaffTabIdx !== null && entry.raw.includes('\t')) {
          const tabCols = entry.raw.split(/\t+/u);
          const rightPart = tabCols.slice(rightStaffTabIdx).join(' ').trim();
          if (rightPart !== '') droppedAppointedRows += 1;
          line = tabCols.slice(0, rightStaffTabIdx).join('\t').trim();
        } else if (entry.raw.length > rightStaffSplitCol) {
          const rightPart = entry.raw.slice(rightStaffSplitCol).trim();
          if (rightPart !== '') droppedAppointedRows += 1;
          line = entry.raw.slice(0, rightStaffSplitCol).trim();
        }
        if (line === '') continue;
      }

      const rollCall = parseRollCallLine(line, pageNumber);
      if (rollCall.length > 0 && section !== 'appointed') {
        activeHeadingRole = null;
        candidates.push(...rollCall.map((c) => ({ ...c, pageHasTerms })));
        activeBlockTitle = null;
        continue;
      }

      if (isColumnHeaderLine(line)) {
        activeHeadingRole = null;
        const detectedOrder = detectHeaderOrder(line);
        if (detectedOrder !== null) {
          columnOrder = detectedOrder;
        }
        activeBlockTitle = null;
        continue;
      }

      const standaloneRole = detectStandaloneRoleHeading(line);
      if (standaloneRole !== null) {
        section = 'elected';
        rightStaffSplitCol = null;
        rightStaffTabIdx = null;
        activeHeadingRole = standaloneRole;
        activeBlockTitle = COUNCIL_BLOCK_HEADING_RE.test(line) ? 'Council Member' : null;
        continue;
      }

      if (
        !/\t|\s{2,}/u.test(line) &&
        ELECTED_SECTION_HEADING_RE.test(line) &&
        !APPOINTED_SECTION_HEADING_RE.test(line)
      ) {
        section = 'elected';
        rightStaffSplitCol = null;
        rightStaffTabIdx = null;
        activeHeadingRole = null;
        const implied = implicitTitleForBoardHeading(line);
        if (implied !== null) implicitBoardTitle = implied;
        activeBlockTitle = COUNCIL_BLOCK_HEADING_RE.test(line) ? 'Council Member' : null;
        if (isAppointedBoardText(line)) {
          boardRejectedAppointed = true;
          break;
        }
        continue;
      }
      if (APPOINTED_SECTION_HEADING_RE.test(line)) {
        section = 'appointed';
        implicitBoardTitle = null;
        rightStaffSplitCol = null;
        rightStaffTabIdx = null;
        activeBlockTitle = null;
        activeHeadingRole = null;
        continue;
      }

      if (section !== 'appointed' && isAppointedBoardText(line)) {
        boardRejectedAppointed = true;
        break;
      }

      if (section === 'appointed') {
        droppedAppointedRows += 1;
        continue;
      }

      const detectedOrder = detectHeaderOrder(line);
      if (detectedOrder !== null) {
        activeHeadingRole = null;
        columnOrder = detectedOrder;
        activeBlockTitle = null;
        continue;
      }

      const parsed = parseLineAsOfficers(
        line,
        columnOrder,
        pageNumber,
        section === 'elected' ? implicitBoardTitle : null,
      );
      if (parsed.droppedAppointed > 0) {
        droppedAppointedRows += parsed.droppedAppointed;
      }
      if (parsed.officers.length > 0) {
        activeHeadingRole = null;
        candidates.push(...parsed.officers.map((officer) => ({ ...officer, pageHasTerms })));
        // When a WV Municipal Officials page lists `Council   Alice Smith   2027` followed by
        // indented/unlabeled `Bob Jones   2027` rows, carry the council block forward.
        activeBlockTitle = parsed.officers.some((o) => /\bcouncil/iu.test(o.officeTitle))
          ? 'Council Member'
          : null;
        continue;
      }
      if (parsed.droppedAppointed > 0) {
        activeHeadingRole = null;
        activeBlockTitle = null;
        continue;
      }

      const sig = parseSignatureOfficerLine(line, pageNumber);
      if (sig.rejectedAppointed) {
        activeHeadingRole = null;
        activeBlockTitle = null;
        droppedAppointedRows += 1;
        continue;
      }
      if (sig.officer !== null) {
        activeHeadingRole = null;
        activeBlockTitle = null;
        candidates.push({ ...sig.officer, pageHasTerms });
        continue;
      }

      if (activeHeadingRole !== null) {
        const headingOfficers = parseNamesUnderHeading(line, activeHeadingRole, pageNumber);
        if (headingOfficers.length > 0) {
          candidates.push(...headingOfficers.map((c) => ({ ...c, pageHasTerms })));
          if (!activeHeadingRole.multiMember) {
            activeHeadingRole = null;
          }
          continue;
        }
      }

      // Grouped block under a Council heading (e.g. WV State Auditor Municipal Officials pages
      // printing `Town Council:` followed by `Name   07/01/2023 - 06/30/2027` lines).
      if (activeBlockTitle !== null) {
        if (/\b(?:appointed\s+by|appointed\)|\(appointed|ex[-\s]?officio)\b/iu.test(line)) {
          droppedAppointedRows += 1;
          continue;
        }
        const extracted = extractTermEndFromFragment(line);
        const holder = parseOfficerHolder(extracted.remainder);
        if (holder !== null) {
          const quoteParts = [activeBlockTitle, holder.full, extracted.termEnd].filter(
            (part): part is string => part !== null && part !== '',
          );
          candidates.push({
            officeTitle: activeBlockTitle,
            seat: null,
            role: null,
            holder,
            termStart: null,
            termEnd: extracted.termEnd,
            pageNumber,
            quote: words(quoteParts.join(' — ')),
            pageHasTerms,
          });
        } else if (isAppointedOrStaffTitle(line)) {
          activeBlockTitle = null;
        }
      }
    }

    if (boardRejectedAppointed) break;
  }

  return finalizeOfficers(candidates, options, {
    asOfDate,
    pagesScanned: pageIndices.length,
    matchedPages,
    detectedBodyName,
    rejectedAppointed: boardRejectedAppointed,
    droppedAppointedRows,
    piiTokensStripped,
  });
}

/** Extracts elected officers from raw PDF bytes using the shared PDF text-layer reader. */
export async function extractOfficersFromPdfBytes(
  bytes: Uint8Array,
  options: AuditOfficerExtractOptions,
): Promise<AuditOfficerExtractionResult> {
  const pdf = await extractPdfText(bytes, options.sourceUrl);
  const pages = pdf.text.split('\f');
  return extractOfficersFromPdfPages(pages, options);
}

const OFFICER_SHEET_NAME_RE =
  /\b(?:officials?|officers?|board|council|trustees?|directors?|roster|governance|cover|info|general)\b/iu;

/**
 * Extracts elected governing-board officers from parsed XLSX workbook sheets.
 * Drops PII columns before inspecting cells, strips residual inline PII, rejects appointed boards,
 * and enforces the mandatory post-election freshness guard.
 */
export function extractOfficersFromWorkbookRows(
  sheets: readonly { readonly name: string; readonly rows: readonly (string | null)[][] }[],
  options: AuditOfficerExtractOptions,
): AuditOfficerExtractionResult {
  let asOfDate = options.asOfDate ?? null;
  let piiTokensStripped = 0;
  let droppedAppointedRows = 0;
  let detectedBodyName: string | null = null;
  let rejectedAppointed = false;
  const matchedPages: number[] = [];
  const candidates: CandidateOfficer[] = [];

  for (let sheetIdx = 0; sheetIdx < sheets.length; sheetIdx += 1) {
    const sheet = sheets[sheetIdx];
    if (sheet === undefined || sheet.rows.length === 0) continue;

    // Scan top rows for as-of dates and board-level appointed markers.
    const topText = sheet.rows
      .slice(0, 12)
      .map((row) => row.filter((c): c is string => c !== null).join(' '))
      .join('\n');
    if (asOfDate === null) {
      asOfDate = extractAsOfDateFromText(topText);
    }

    const sheetLooksLikeOfficers =
      OFFICER_SHEET_NAME_RE.test(sheet.name) || OFFICER_PAGE_CUE_RE.test(topText);
    if (!sheetLooksLikeOfficers) continue;

    matchedPages.push(sheetIdx + 1);
    if (detectedBodyName === null) {
      detectedBodyName = detectBodyName(topText);
    }

    const hasExplicitElectedSection = /\belected\s+(?:officials|officers|board)\b/iu.test(topText);
    if (isAppointedBoardText(topText) && !hasExplicitElectedSection) {
      rejectedAppointed = true;
      break;
    }

    // Locate header row with Name and Title/Office columns.
    let headerIdx = -1;
    let nameCol = -1;
    let titleCol = -1;
    let seatCol = -1;
    let termEndCol = -1;
    let termStartCol = -1;
    let selectionCol = -1;
    const droppedCols = new Set<number>();

    for (let r = 0; r < Math.min(sheet.rows.length, 20); r += 1) {
      const row = sheet.rows[r] ?? [];
      const headers = row.map((cell) => (cell === null ? '' : words(cell)));
      const foundName = headers.findIndex((h) =>
        /\b(?:name|official\s+name|officer\s+name|member\s+name|incumbent)\b/iu.test(h),
      );
      const foundTitle = headers.findIndex((h) =>
        /\b(?:title|office|position|role|capacity)\b/iu.test(h),
      );
      if (foundName >= 0 && foundTitle >= 0 && foundName !== foundTitle) {
        headerIdx = r;
        nameCol = foundName;
        titleCol = foundTitle;
        seatCol = headers.findIndex((h) =>
          /\b(?:seat|ward|district|place|post|division)\b/iu.test(h),
        );
        termEndCol = headers.findIndex((h) =>
          /\b(?:term\s*end|term\s*exp|expir|end\s*date|term\s*to)\b/iu.test(h),
        );
        termStartCol = headers.findIndex((h) =>
          /\b(?:term\s*start|start\s*date|elected\s*date|took\s*office|term\s*from)\b/iu.test(h),
        );
        selectionCol = headers.findIndex((h) =>
          /\b(?:selection|elected\s*\/\s*appointed|status|method)\b/iu.test(h),
        );
        headers.forEach((h, idx) => {
          if (isPiiColumnHeader(h)) droppedCols.add(idx);
        });
        break;
      }
    }

    if (headerIdx < 0) continue;

    let inAppointedSection = false;
    for (let r = headerIdx + 1; r < sheet.rows.length; r += 1) {
      const row = sheet.rows[r] ?? [];
      const nonPiiCells = row
        .map((cell, idx) => (droppedCols.has(idx) || cell === null ? '' : words(cell)))
        .filter(Boolean);
      const rowBanner = nonPiiCells.join(' ');
      if (rowBanner === '') continue;

      if (APPOINTED_SECTION_HEADING_RE.test(rowBanner)) {
        inAppointedSection = true;
        continue;
      }
      if (ELECTED_SECTION_HEADING_RE.test(rowBanner)) {
        inAppointedSection = false;
        continue;
      }
      if (inAppointedSection) {
        droppedAppointedRows += 1;
        continue;
      }
      if (isAppointedBoardText(rowBanner)) {
        rejectedAppointed = true;
        break;
      }

      const readCleanCell = (col: number): string => {
        if (col < 0 || droppedCols.has(col)) return '';
        const raw = row[col];
        if (raw === null || raw === undefined) return '';
        const res = stripInlinePii(raw);
        piiTokensStripped += res.stripped;
        return res.cleaned;
      };

      const selectionText = readCleanCell(selectionCol);
      if (/\b(?:appointed|ex[-\s]?officio|receiver)\b/iu.test(selectionText)) {
        droppedAppointedRows += 1;
        continue;
      }

      const rawTitle = readCleanCell(titleCol);
      const rawName = readCleanCell(nameCol);
      if (rawTitle === '' || rawName === '') continue;

      if (isAppointedOrStaffTitle(rawTitle)) {
        droppedAppointedRows += 1;
        continue;
      }
      if (!isElectedBoardTitle(rawTitle)) continue;

      const holder = parseOfficerHolder(rawName);
      if (holder === null) continue;

      const rawSeat = readCleanCell(seatCol);
      const rawTermEnd = readCleanCell(termEndCol);
      const rawTermStart = readCleanCell(termStartCol);

      const { officeTitle, seat: extractedSeat, role } = extractSeatAndOffice(rawTitle);
      const seat = rawSeat !== '' ? rawSeat : extractedSeat;
      const termEnd = normalizeAuditDate(rawTermEnd);
      const termStart = normalizeAuditDate(rawTermStart);
      const quoteParts = [officeTitle, seat, holder.full, termEnd].filter(
        (part): part is string => part !== null && part !== '',
      );

      candidates.push({
        officeTitle,
        seat,
        role,
        holder,
        termStart,
        termEnd,
        pageNumber: sheetIdx + 1,
        quote: words(quoteParts.join(' — ')),
      });
    }

    if (rejectedAppointed) break;
  }

  return finalizeOfficers(candidates, options, {
    asOfDate,
    pagesScanned: sheets.length,
    matchedPages,
    detectedBodyName,
    rejectedAppointed,
    droppedAppointedRows,
    piiTokensStripped,
  });
}

/** Extracts elected officers from raw XLSX bytes using the shared synchronous workbook reader. */
export function extractOfficersFromXlsxBytes(
  bytes: Uint8Array,
  options: AuditOfficerExtractOptions,
): AuditOfficerExtractionResult {
  const sheets = readSheetsSync(bytes);
  return extractOfficersFromWorkbookRows(sheets, options);
}

// --- Shared PDF OCR & Meeting Minutes Roll-Call Helpers -----------------------------------------

/**
 * Runs local `pdftoppm` + `tesseract` OCR on PDF pages inside an isolated temporary directory
 * (always deleted in `finally`). Returns an empty array if local OCR binaries are unavailable.
 */
export async function ocrPdfPages(
  bytes: Uint8Array,
  opts: {
    readonly firstPage?: number;
    readonly lastPage?: number;
    readonly maxPages?: number;
    readonly longSidePx?: number;
    readonly timeoutMs?: number;
  } = {},
): Promise<readonly string[]> {
  const maxPages = opts.maxPages ?? MAX_OFFICER_PAGES;
  const firstPage = Math.max(1, opts.firstPage ?? 1);
  const lastPage = Math.max(firstPage, opts.lastPage ?? firstPage + maxPages - 1);
  const longSidePx = opts.longSidePx ?? DEFAULT_OCR_LONG_SIDE_PX;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_OCR_TIMEOUT_MS;

  const dir = await mkdtemp(join(tmpdir(), 'audit-ocr-'));
  try {
    const pdfPath = join(dir, 'input.pdf');
    await writeFile(pdfPath, bytes);
    const prefix = join(dir, 'page');
    try {
      await execFileAsync(
        'pdftoppm',
        [
          '-png',
          '-scale-to',
          String(longSidePx),
          '-f',
          String(firstPage),
          '-l',
          String(lastPage),
          pdfPath,
          prefix,
        ],
        { timeout: timeoutMs },
      );
    } catch {
      return [];
    }

    const files = (await readdir(dir))
      .filter((name) => name.startsWith('page-') && name.endsWith('.png'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    const out: string[] = [];
    for (const file of files.slice(0, maxPages)) {
      try {
        const { stdout } = await execFileAsync(
          'tesseract',
          [join(dir, file), 'stdout', '--psm', '6'],
          { timeout: timeoutMs, maxBuffer: 4_000_000 },
        );
        out.push(stdout);
      } catch {
        out.push('');
      }
    }
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Heuristic guard for handwritten or severely garbled OCR minutes pages so callers take nothing
 * rather than guessing misread names.
 */
export function isLikelyHandwrittenOrGarbled(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === '') return true;
  if (/\b(?:handwritten|illegible)\b/iu.test(trimmed)) return true;

  const tokens = trimmed.split(/\s+/u).filter(Boolean);
  if (tokens.length < 4) return true;

  const cleanWordCount = tokens.filter((tok) =>
    /^[A-Za-z][A-Za-z'’.-]{1,25}[,:;.]?$/u.test(tok),
  ).length;
  const singleCharCount = tokens.filter(
    (tok) => tok.length === 1 && !/^[A-Za-z0-9]$/u.test(tok),
  ).length;
  const weirdSymbolCount = (
    trimmed.match(/[~`^|\\_=<>@#]{2,}|[^\x20-\x7E\u00A0-\u024F\u2013-\u2019\n\r\t]/gu) ?? []
  ).length;

  if (cleanWordCount / tokens.length < 0.45) return true;
  if (singleCharCount / tokens.length > 0.25) return true;
  if (weirdSymbolCount >= 6) return true;
  return false;
}

export type MinutesRollCallMember = {
  readonly holder: HolderName;
  readonly role: string | null;
  readonly attendance: 'present' | 'absent';
  readonly quote: string;
};

export type MinutesRollCallResult = {
  readonly members: readonly MinutesRollCallMember[];
  readonly presentCount: number;
  readonly absentCount: number;
  readonly surnameOnlyTokens: readonly string[];
  readonly excludedNonBoardNames: readonly string[];
  readonly isGeneralAttendanceList: boolean;
  readonly isHandwrittenOrGarbled: boolean;
  readonly minutesDate: string | null;
  readonly piiTokensStripped: number;
};

const GENERAL_ATTENDANCE_LINE_RE =
  /\b(?:residents?|taxpayers?|voters?|citizens?|patrons?|electors?|neighbors?|neighbours?|community\s+members?|attendees|general\s+public|property\s+owners?)\s+(?:present|in\s+attendance|attending)\b|\bannual\s+meeting\s+attendance\b/iu;

const NON_BOARD_CLAUSE_START_RE =
  /\b(?:also\s+present|others?\s+present|guests?|visitors?|public|staff|non-?members?|clerk(?:\/treasurer)?|bookkeeper|preparer|paid\s+preparer|accountant|cpa|auditor|attorney|legal\s+counsel|fire\s+chief|chief|superintendent|manager|administrator|engineer|operator|sexton|caretaker|residents?|taxpayers?|voters?|citizens?|patrons?|neighbors?|neighbours?)\s*[:-]/iu;

const NON_BOARD_ROLE_TOKEN_RE =
  /\b(?:clerk(?:[-/\s]+treasurer)?|recording\s+secretary|deputy\s+clerk|assistant\s+clerk|bookkeeper|preparer|paid\s+preparer|accountant|cpa|auditor|attorney|counsel|fire\s+chief|assistant\s+chief|chief|guest|visitor|visitors|public|staff|superintendent|manager|administrator|engineer|sexton|caretaker|resident|taxpayer|voter|citizen|patron|neighbor|neighbour|observer|ex[-\s]?officio)\b/iu;

const MINUTES_ROLL_CALL_LINE_RE =
  /^\s*(?:roll\s+call\s*[:-]?\s*)?(?:(?:board|fire\s+board|cemetery\s+board|airport\s+board|hospital\s+board|road\s+board)\s+)?(?:(?:board\s+)?(?:members?|trustees?|directors?|commissioners?)\s+)?(present|absent|excused)\s*[:-]\s*(.+)$/iu;

const MINUTES_DATE_CUES: readonly RegExp[] = [
  /\b(?:meeting\s+)?minutes\s*(?:of|for|[-–—,:])?\s*([a-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:19|20)\d{2}-\d{2}-\d{2})\b/iu,
  /\b(?:held\s+on|met\s+(?:in\s+(?:regular|special|annual)\s+session\s+)?on|called\s+to\s+order\s+on|dated?)\s*:?\s*([a-z]+\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(?:19|20)\d{2}|\d{1,2}\/\d{1,2}\/\d{2,4}|(?:19|20)\d{2}-\d{2}-\d{2})\b/iu,
  /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(?:19|20)\d{2}\b/iu,
];

function extractMinutesPageDate(pageText: string): string | null {
  const head = pageText.split(/\r?\n/u).slice(0, 18).join('\n');
  for (const re of MINUTES_DATE_CUES) {
    const m = re.exec(head);
    const raw = m?.[1] ?? m?.[0];
    if (raw !== undefined) {
      const normalized = normalizeAuditDate(raw);
      if (normalized !== null && /^\d{4}-\d{2}-\d{2}$/u.test(normalized)) {
        return normalized;
      }
    }
  }
  return extractAsOfDateFromText(head);
}

function parseMinutesNameList(
  rawSegment: string,
  attendance: 'present' | 'absent',
): {
  readonly members: readonly MinutesRollCallMember[];
  readonly surnameOnly: readonly string[];
  readonly excludedNonBoard: readonly string[];
} {
  const members: MinutesRollCallMember[] = [];
  const surnameOnly: string[] = [];
  const excludedNonBoard: string[] = [];

  // Cut off anything after non-board attendance labels on the same line (e.g. "Also present: ...").
  const cutoffMatch = NON_BOARD_CLAUSE_START_RE.exec(rawSegment);
  const boardPart = cutoffMatch !== null ? rawSegment.slice(0, cutoffMatch.index) : rawSegment;
  const trailingPart = cutoffMatch !== null ? rawSegment.slice(cutoffMatch.index) : '';

  if (trailingPart !== '') {
    for (const part of trailingPart.split(/[,;]/u)) {
      const cleaned = words(part.replace(NON_BOARD_CLAUSE_START_RE, ''));
      if (cleaned !== '') excludedNonBoard.push(cleaned);
    }
  }

  const trimmedBoard = boardPart.trim();
  if (trimmedBoard === '' || /^(?:none|n\/a|nobody|0|zero)\.?$/iu.test(trimmedBoard)) {
    return { members, surnameOnly, excludedNonBoard };
  }

  // Split by comma, semicolon, or " and " while preserving generational suffixes.
  const tokens = trimmedBoard
    .replace(/,\s*(?=(?:Jr\.?|Sr\.?|II|III|IV|V)\b)/giu, ' ')
    .split(/[,;]|\band\b|&/iu)
    .map((part) => words(part).replace(/\.$/u, ''))
    .filter(Boolean);

  for (const rawToken of tokens) {
    if (/^(?:none|n\/a|vacant|vacancy|open|absent|present|excused)$/iu.test(rawToken)) {
      continue;
    }

    // Drop any token tagged with a clerk, guest, preparer, chief, or staff role (e.g. "Pat Doe (Clerk)" or "Clerk Pat Doe").
    if (NON_BOARD_ROLE_TOKEN_RE.test(rawToken)) {
      excludedNonBoard.push(rawToken);
      continue;
    }

    let working = rawToken;
    let role: string | null = null;

    const prefixRole =
      /^(?:board\s+)?(president|vice\s+president|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|secretary[-\s/]treasurer|secretary|treasurer|trustee|director|member)\s+(.+)$/iu.exec(
        working,
      );
    const suffixRole =
      /^(.+?)\s*(?:\(|[-–—]\s*)(president|vice\s+president|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|secretary[-\s/]treasurer|secretary|treasurer|trustee|director|member)\)?$/iu.exec(
        working,
      );

    if (prefixRole?.[1] !== undefined && prefixRole[2] !== undefined) {
      const r = words(prefixRole[1]);
      role = /^(?:trustee|director|member)$/iu.test(r) ? null : r;
      working = words(prefixRole[2]);
    } else if (suffixRole?.[1] !== undefined && suffixRole[2] !== undefined) {
      const r = words(suffixRole[2]);
      role = /^(?:trustee|director|member)$/iu.test(r) ? null : r;
      working = words(suffixRole[1]);
    }

    // Strip plural board prefixes like "Trustees Jane Doe" or "Directors John Smith"
    working = working.replace(
      /^(?:board\s+)?(?:members|trustees|directors|commissioners)\s+/iu,
      '',
    );

    const parsed = parseOfficerHolder(working);
    if (parsed !== null) {
      members.push({
        holder: parsed,
        role,
        attendance,
        quote: words(
          `${attendance === 'present' ? 'Present' : 'Absent'}: ${role ? `${role} ` : ''}${parsed.full}`,
        ),
      });
      continue;
    }

    if (/^[A-Z][\p{L}'’-]{1,30}$/u.test(working)) {
      surnameOnly.push(working);
    }
  }

  return { members, surnameOnly, excludedNonBoard };
}

/**
 * Extracts `Present` and `Absent` board members from meeting minutes text (such as Nebraska
 * special-district budget hearing minutes). Strips all inline PII first, detects handwritten/
 * garbled OCR and general-meeting neighbour attendance lists, and excludes clerks, guests, and
 * paid preparers.
 */
export function extractMinutesRollCall(pageText: string): MinutesRollCallResult {
  const minutesDate = extractMinutesPageDate(pageText);
  let piiTokensStripped = 0;

  const rawLines = pageText.split(/\r?\n/u);
  const cleanLines: string[] = [];
  for (const rawLine of rawLines) {
    const res = stripInlinePii(rawLine);
    piiTokensStripped += res.stripped;
    if (res.cleaned !== '') cleanLines.push(res.cleaned);
  }

  const joined = cleanLines.join('\n');
  if (isLikelyHandwrittenOrGarbled(joined)) {
    return {
      members: [],
      presentCount: 0,
      absentCount: 0,
      surnameOnlyTokens: [],
      excludedNonBoardNames: [],
      isGeneralAttendanceList: false,
      isHandwrittenOrGarbled: true,
      minutesDate,
      piiTokensStripped,
    };
  }

  let isGeneralAttendanceList = false;
  const members: MinutesRollCallMember[] = [];
  const seenKeys = new Set<string>();
  const surnameOnlySet = new Set<string>();
  const excludedSet = new Set<string>();

  for (const line of cleanLines) {
    if (GENERAL_ATTENDANCE_LINE_RE.test(line)) {
      isGeneralAttendanceList = true;
      continue;
    }

    // Split inline "Present: ... Absent: ..." on the same line into two separate roll-call clauses.
    const splitInline = line.replace(
      /\s*(?:[;|•]|[-–—])\s*(?=(?:(?:board\s+)?(?:members?|trustees?|directors?)\s+)?(?:absent|excused)\s*[:-])/giu,
      '\n',
    );
    const expanded = splitInline.replace(
      /\s+(?=(?:(?:board\s+)?(?:members?|trustees?|directors?)\s+)?absent\s*[:-])/giu,
      '\n',
    );

    for (const subLine of expanded.split('\n')) {
      const trimmed = subLine.trim();
      const match = MINUTES_ROLL_CALL_LINE_RE.exec(trimmed);
      if (match?.[1] === undefined || match[2] === undefined) continue;

      const attendance: 'present' | 'absent' = /present/iu.test(match[1]) ? 'present' : 'absent';
      const parsed = parseMinutesNameList(match[2], attendance);
      for (const excluded of parsed.excludedNonBoard) excludedSet.add(excluded);
      for (const surname of parsed.surnameOnly) surnameOnlySet.add(surname);
      for (const member of parsed.members) {
        const key = member.holder.full.toLowerCase();
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          members.push(member);
        }
      }
    }
  }

  // If the same person was explicitly named as Clerk/Preparer/Guest on another line of the
  // minutes (e.g. a non-member clerk whose name also appears near Present), exclude them unless
  // they carry an explicit board officer role.
  const excludedLower = new Set(
    [...excludedSet]
      .map((s) =>
        parseOfficerHolder(s.replace(NON_BOARD_ROLE_TOKEN_RE, '').trim())?.full.toLowerCase(),
      )
      .filter((s): s is string => s !== undefined),
  );

  const filteredMembers = members.filter(
    (m) => m.role !== null || !excludedLower.has(m.holder.full.toLowerCase()),
  );

  const presentCount = filteredMembers.filter((m) => m.attendance === 'present').length;
  const absentCount = filteredMembers.filter((m) => m.attendance === 'absent').length;

  return {
    members: filteredMembers,
    presentCount,
    absentCount,
    surnameOnlyTokens: [...surnameOnlySet],
    excludedNonBoardNames: [...excludedSet],
    isGeneralAttendanceList,
    isHandwrittenOrGarbled: false,
    minutesDate,
    piiTokensStripped,
  };
}

const REPLACEMENT_PATTERNS: readonly RegExp[] = [
  /\b([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+)\s+(?:was\s+)?elected\s+(?:as\s+(?:a\s+)?(?:director|trustee|board\s+member)\s+)?(?:to\s+replace|replacing|in\s+place\s+of|to\s+succeed|succeeding)\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+)\b/gu,
  /\belected\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+)\s+(?:to\s+replace|replacing|in\s+place\s+of|to\s+succeed|succeeding)\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+)\b/gu,
  /\b([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+)\s+(?:was\s+)?replaced\s+by\s+([A-Z][\p{L}'’-]+(?:\s+[A-Z]\.?)?\s+[A-Z][\p{L}'’-]+)\b/gu,
];

/**
 * Applies annual-meeting board election outcomes recorded in the same minutes: when voters at the
 * annual meeting elect a successor to replace a director who was named present at the start of
 * the meeting, swaps out the outgoing director and seats the newly elected director.
 */
export function applyAnnualMeetingElectionReplacements(
  members: readonly MinutesRollCallMember[],
  minutesText: string,
): {
  readonly members: readonly MinutesRollCallMember[];
  readonly replacements: readonly { readonly outgoing: string; readonly incoming: string }[];
} {
  const { cleaned } = stripInlinePii(minutesText);
  const working = [...members];
  const replacements: { readonly outgoing: string; readonly incoming: string }[] = [];

  for (let pIdx = 0; pIdx < REPLACEMENT_PATTERNS.length; pIdx += 1) {
    const baseRe = REPLACEMENT_PATTERNS[pIdx];
    if (baseRe === undefined) continue;
    const re = new RegExp(baseRe.source, baseRe.flags);
    let match: RegExpExecArray | null;
    while ((match = re.exec(cleaned)) !== null) {
      const rawIncoming = pIdx === 2 ? match[2] : match[1];
      const rawOutgoing = pIdx === 2 ? match[1] : match[2];
      if (!rawIncoming || !rawOutgoing) continue;

      const incoming = parseOfficerHolder(rawIncoming);
      const outgoing = parseOfficerHolder(rawOutgoing);
      if (incoming === null || outgoing === null) continue;
      if (incoming.full.toLowerCase() === outgoing.full.toLowerCase()) continue;

      const outIdx = working.findIndex(
        (m) => m.holder.full.toLowerCase() === outgoing.full.toLowerCase(),
      );
      if (outIdx < 0) continue;

      const alreadySeated = working.some(
        (m) => m.holder.full.toLowerCase() === incoming.full.toLowerCase(),
      );
      if (alreadySeated) {
        working.splice(outIdx, 1);
      } else {
        working[outIdx] = {
          holder: incoming,
          role: null,
          attendance: 'present',
          quote: words(`Elected at annual meeting replacing ${outgoing.full}: ${incoming.full}`),
        };
      }
      replacements.push({ outgoing: outgoing.full, incoming: incoming.full });
    }
  }

  return { members: working, replacements };
}
