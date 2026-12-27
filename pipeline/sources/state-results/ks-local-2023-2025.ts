// Kansas local election results (2023, 2024 even-year, and 2025) from the Insight Kansas Election
// Lab at Wichita State University (`ks-local-results`, CC BY 4.0).
//
// Quality and provenance guards:
// - Every export is explicitly marked as an uncertified university archive copy
//   (`uncertifiedCopy: true`, `certifiedLabel: null`, `certifiedStored` always returns `false`,
//   and every emitted `BResult` stays `certified: false`).
// - Vote counts of `-2` (or any negative number) indicate a suppressed/hidden small count on the
//   lab pages and are NEVER treated as votes or negative votes; any contest containing a hidden
//   count fails closed and is withheld so no unverified winner or distorted vote share is emitted.
// - Aggregate write-in lines (`Other (write-in)`, `Write-In`, `Scattered`, etc.) are never people:
//   they accrue only to `writeInTotal` and fail closed if marked with a winner star. Named
//   write-in lines (`Name (write-in)`) preserve `writeIn: true` with the tag stripped.
// - Kansas statutory term-end helpers enforce that winners of ended terms (such as two-year terms
//   elected in November 2023, which ended on the second Monday in January 2026) never stand as
//   current officeholders.
import type { RunContext } from '../../lib/runner.ts';
import { choiceRole } from './aggregate.ts';
import { decodeText, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ks-local-results'] as const;

const SOURCE_ID = 'ks-local-results' as const;

export const KS_LOCAL_HOST = 'www.ike-lab.com';
export const KS_LOCAL_BASE_URL = `https://${KS_LOCAL_HOST}`;

/** Sentinel used by the university lab pages to mask suppressed small vote counts. */
export const KS_LOCAL_HIDDEN_COUNT_SENTINEL = -2;

/** Minimum vote count required for a starred winner to pass local verification. */
export const KS_LOCAL_MIN_VERIFIED_WINNER_VOTES = 3;

export type KsLocalPageKind = 'mayor' | 'citycouncil' | 'usd' | 'other';

export type KsLocalExportSpec = {
  readonly fileName: string;
  readonly pageKind: KsLocalPageKind;
};

/** Published university archive election dates covered by this source. */
export const KS_LOCAL_ELECTION_DATES: readonly string[] = Object.freeze([
  '2023-11-07',
  '2024-11-05',
  '2025-11-04',
]);

/** Category HTML files published per election date on `www.ike-lab.com`. */
export const KS_LOCAL_PAGES_BY_DATE: Readonly<Record<string, readonly KsLocalExportSpec[]>> =
  Object.freeze({
    '2023-11-07': Object.freeze([
      { fileName: 'complete_elex_20231107_mayor.html', pageKind: 'mayor' },
      { fileName: 'complete_elex_20231107_citycouncil.html', pageKind: 'citycouncil' },
      { fileName: 'complete_elex_20231107_usd.html', pageKind: 'usd' },
      { fileName: 'complete_elex_20231107_other.html', pageKind: 'other' },
    ] as const satisfies readonly KsLocalExportSpec[]),
    '2024-11-05': Object.freeze([
      { fileName: 'complete_elex_2024_gen_other.html', pageKind: 'other' },
    ] as const satisfies readonly KsLocalExportSpec[]),
    '2025-11-04': Object.freeze([
      { fileName: 'complete_elex_20251104_mayor.html', pageKind: 'mayor' },
      { fileName: 'complete_elex_20251104_citycouncil.html', pageKind: 'citycouncil' },
      { fileName: 'complete_elex_20251104_usd.html', pageKind: 'usd' },
      { fileName: 'complete_elex_20251104_other.html', pageKind: 'other' },
    ] as const satisfies readonly KsLocalExportSpec[]),
  });

export type KsLocalWithheldReason =
  | 'unrecognized_heading'
  | 'hidden_vote_count'
  | 'empty_contest'
  | 'write_in_only'
  | 'write_in_winner_unnamed'
  | 'no_verified_winner'
  | 'low_vote_winner'
  | 'tie_at_cutoff';

export type KsLocalWithheldContest = {
  readonly heading: string;
  readonly reason: KsLocalWithheldReason;
};

export type KsLocalParseResult = {
  readonly tallies: readonly ContestTally[];
  readonly withheld: readonly KsLocalWithheldContest[];
  /** Always false: these files are university archive copies, never certified canvasses. */
  readonly certified: false;
  readonly sourceKind: 'university_copy';
};

export type KsLocalTermWindow = {
  readonly electionDate: string;
  readonly termStart: string;
  readonly termEnd: string | null;
  readonly termYears: 2 | 3 | 4 | null;
  readonly unexpired: boolean;
};

export type KsLocalTermStatus = 'pending' | 'active' | 'ended' | 'unknown';

/**
 * ISO date of the second Monday in January of `year` (K.S.A. 25-2120, K.S.A. 25-313(b),
 * K.S.A. 25-2023, K.S.A. 71-1412): e.g. `2024-01-08`, `2025-01-13`, `2026-01-12`, `2028-01-10`,
 * `2030-01-14`.
 */
export function secondMondayInJanuary(year: number): string {
  if (!Number.isInteger(year) || year < 1900 || year > 2200) {
    throw new RangeError(`Invalid year for Kansas statutory handover date: ${String(year)}`);
  }
  const jan1Dow = new Date(Date.UTC(year, 0, 1)).getUTCDay();
  const firstMonday = 1 + ((1 - jan1Dow + 7) % 7);
  const secondMonday = firstMonday + 7;
  return `${String(year)}-01-${String(secondMonday).padStart(2, '0')}`;
}

/**
 * Kansas statutory term window for a local election held in November of `electionDate`:
 * - 2023-11-07: starts `2024-01-08`; 2-year (or unexpired) ends `2026-01-12`, 4-year ends `2028-01-10`.
 * - 2024-11-05: starts `2025-01-13`; 2-year ends `2027-01-11`, 3-year ends `2028-01-10`, 4-year ends `2029-01-08`.
 * - 2025-11-04: starts `2026-01-12`; 2-year (or unexpired) ends `2028-01-10`, 4-year ends `2030-01-14`.
 */
export function ksLocalTermWindow(
  electionDate: string,
  termYears: 2 | 3 | 4 | null,
  unexpired = false,
): KsLocalTermWindow {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(electionDate)) {
    throw new RangeError(`Invalid ISO election date: ${electionDate}`);
  }
  const electionYear = Number(electionDate.slice(0, 4));
  const termStart = secondMondayInJanuary(electionYear + 1);
  const effectiveYears: 2 | 3 | 4 | null = unexpired ? 2 : termYears;
  const termEnd =
    effectiveYears === null ? null : secondMondayInJanuary(electionYear + 1 + effectiveYears);
  return {
    electionDate,
    termStart,
    termEnd,
    termYears: effectiveYears,
    unexpired,
  };
}

/**
 * Evaluates whether a Kansas local election winner's statutory term is pending, active, ended, or
 * unknown on `today`. Fail-closed: both ended terms (`today >= termEnd`) and unknown term lengths
 * (`termEnd === null`) never qualify as an active holder.
 */
export function evaluateKsLocalTerm(input: {
  readonly electionDate: string;
  readonly termYears: 2 | 3 | 4 | null;
  readonly unexpired?: boolean;
  readonly today: string;
}): KsLocalTermStatus {
  const window = ksLocalTermWindow(input.electionDate, input.termYears, input.unexpired ?? false);
  if (input.today < window.termStart) return 'pending';
  if (window.termEnd === null) return 'unknown';
  if (input.today >= window.termEnd) return 'ended';
  return 'active';
}

/** True only when the Kansas statutory term has started and has not ended on `today`. */
export function isKsLocalTermActive(input: {
  readonly electionDate: string;
  readonly termYears: 2 | 3 | 4 | null;
  readonly unexpired?: boolean;
  readonly today: string;
}): boolean {
  return evaluateKsLocalTerm(input) === 'active';
}

/** Export file specifications for a known election date, or empty for unknown dates. */
export function ksLocalExportFilesForDate(date: string): readonly KsLocalExportSpec[] {
  return KS_LOCAL_PAGES_BY_DATE[date] ?? [];
}

/** Infers the category page kind from a stored export's key or URL. */
export function ksLocalPageKindFromStored(
  stored: Pick<StoredExport, 'objectKey' | 'url'>,
): KsLocalPageKind | undefined {
  const candidates = [
    (stored.objectKey.split('/').at(-1) ?? '').toLowerCase(),
    ((stored.url.split('?')[0] ?? '').split('/').at(-1) ?? '').toLowerCase(),
  ];
  for (const name of candidates) {
    if (name.includes('_mayor')) return 'mayor';
    if (name.includes('_citycouncil')) return 'citycouncil';
    if (name.includes('_usd')) return 'usd';
    if (name.includes('_other')) return 'other';
  }
  return undefined;
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gu, '&')
    .replace(/&apos;|&#39;|&#x27;/gu, "'")
    .replace(/&quot;/gu, '"')
    .replace(/&nbsp;|&#160;/gu, ' ')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&#(\d+);/gu, (_, code: string) => {
      const n = Number(code);
      return Number.isInteger(n) && n >= 32 && n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/gu, ' '))
    .replace(/\s+/gu, ' ')
    .trim();
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

const SKIP_NON_VOTE_LINE =
  /^(?:no\s+votes\s+cast|coming\s+soon\.?|back\s+to\s+election\s+results|undervotes?|overvotes?|blanks?|total\s+votes?|no\s+candidates?)$/iu;

const AGGREGATE_WRITEIN_LINE =
  /^(?:other\s*\(write-?in\)|other\s+write-?ins?|write-?ins?(?:\s+votes?)?|scattered|scattering|miscellaneous(?:\s*\(write-?in\))?|unqualified\s+write-?ins?|unassigned\s+write-?ins?|other|none|vacancy|no\s+candidate)$/iu;

const CANDIDATE_LINE_RE = /^(.+?):\s*(-?[\d,]+)\s*(\*?)$/u;
const WRITE_IN_TAG_RE = /\(\s*write-?in\s*\)/giu;
const PARTY_SUFFIX_RE = /\s*\(([A-Za-z]{1,4})\)\s*$/u;

const UNEXPIRED_RE = /\b(?:unexpired(?:\s+term)?|partial\s+term|to\s+fill\s+(?:a\s+)?vacancy)\b/iu;

const SEAT_PATTERNS: readonly { readonly re: RegExp; readonly kind: string }[] = [
  { re: /\bward\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'Ward' },
  { re: /\bsubdistrict\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'Subdistrict' },
  { re: /\bmember\s+district\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'District' },
  { re: /\bdistrict\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'District' },
  { re: /\bposition\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'Position' },
  { re: /\bpos\.?\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'Position' },
  { re: /\bmember\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'Position' },
  { re: /\bseat\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'Seat' },
  { re: /\bzone\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'Zone' },
  { re: /\barea\s*(?:no\.?|#)?\s*0*([1-9]\d?|[A-Z])\b/iu, kind: 'Area' },
];

const AT_LARGE_RE = /\bat[- ]?large\b/iu;

function extractSeatLabel(text: string): string | null {
  if (text.trim() === '') return null;
  for (const { re, kind } of SEAT_PATTERNS) {
    const m = re.exec(text);
    const token = m?.[1];
    if (token !== undefined) {
      const normalized = /^\d+$/u.test(token) ? String(Number(token)) : token.toUpperCase();
      return `${kind} ${normalized}`;
    }
  }
  if (AT_LARGE_RE.test(text)) return null;
  return null;
}

/**
 * Extracts a single county label (`Marion County`) for county-scoped disambiguation when a
 * heading names exactly one county; returns `null` for multi-county jurisdictions so they are
 * never misclassified as single-county partial returns.
 */
function singleCountyFromParen(countyText: string): string | null {
  const cleaned = collapseSpaces(countyText);
  if (cleaned === '') return null;
  if (/\bcounties\b/iu.test(cleaned) || /[,&/]/u.test(cleaned) || /\band\b/iu.test(cleaned)) {
    return null;
  }
  const m = /^(.+?)\s+county$/iu.exec(cleaned);
  if (m?.[1] !== undefined) {
    const base = collapseSpaces(m[1]);
    return base === '' ? null : `${base} County`;
  }
  return null;
}

/** Preserves literal `"City"` in Kansas city names (`Park City` != `Park`) while stripping only a leading `City of `. */
function cleanKsCityName(raw: string): string {
  return collapseSpaces(raw.replace(/^(?:the\s+)?city\s+of\s+/iu, ''));
}

type ParsedHeading = {
  readonly contestName: string;
  readonly jurisdictionText: string | null;
  readonly districtText: string | null;
};

function withUnexpiredSuffix(title: string, unexpired: boolean): string {
  return unexpired ? `${title} (Unexpired)` : title;
}

function parseCityRoleHeading(
  cityRaw: string,
  officePart: string,
  countyRaw: string,
): ParsedHeading | null {
  const city = cleanKsCityName(cityRaw);
  if (city === '') return null;
  const county = singleCountyFromParen(countyRaw);
  const unexpired = UNEXPIRED_RE.test(officePart);

  if (/\bmayor\b/iu.test(officePart)) {
    return {
      contestName: withUnexpiredSuffix(`${city} - Mayor`, unexpired),
      jurisdictionText: county,
      districtText: null,
    };
  }
  if (/\b(?:city\s+)?treasurer\b/iu.test(officePart)) {
    return {
      contestName: withUnexpiredSuffix(`${city} - City Treasurer`, unexpired),
      jurisdictionText: county,
      districtText: null,
    };
  }
  if (
    /\b(?:city\s+council|council\s*member|city\s+commission(?:er)?|commissioner|governing\s+body|alderman)\b/iu.test(
      officePart,
    )
  ) {
    return {
      contestName: withUnexpiredSuffix(`${city} - City Council`, unexpired),
      jurisdictionText: county,
      districtText: extractSeatLabel(officePart),
    };
  }
  return null;
}

function parseUsdHeading(heading: string): ParsedHeading | null {
  const m = /^USD\s+0*(\d{3})\s*\(([^)]+)\)(.*)$/iu.exec(heading);
  if (m === null) return null;
  const usdNum = (m[1] ?? '').trim();
  const usdName = collapseSpaces(m[2] ?? '');
  const tail = collapseSpaces((m[3] ?? '').replace(/^[\s\-–—:,]+/u, ''));
  const unexpired = UNEXPIRED_RE.test(tail);
  const districtText = extractSeatLabel(tail);
  return {
    contestName: withUnexpiredSuffix(`USD ${usdNum} (${usdName}) - Board of Education`, unexpired),
    jurisdictionText: null,
    districtText,
  };
}

function parseOtherHeading(heading: string): ParsedHeading | null {
  // 1. Even-year cities sometimes appear on `complete_elex_2024_gen_other.html`.
  const cityForm1 = /^(.+?)\s*-\s*(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)$/iu.exec(heading);
  if (cityForm1 !== null) {
    const cityParsed = parseCityRoleHeading(
      cityForm1[1] ?? '',
      cityForm1[2] ?? '',
      cityForm1[3] ?? '',
    );
    if (cityParsed !== null) return cityParsed;
  }
  const cityForm2 = /^(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)\s*-\s*(.+)$/iu.exec(heading);
  if (cityForm2 !== null) {
    const cityParsed = parseCityRoleHeading(
      cityForm2[1] ?? '',
      cityForm2[3] ?? '',
      cityForm2[2] ?? '',
    );
    if (cityParsed !== null) return cityParsed;
  }

  const unexpired = UNEXPIRED_RE.test(heading);
  const parts = heading
    .split(/\s+-\s+/u)
    .map((part) => collapseSpaces(part))
    .filter((part) => part !== '');
  if (parts.length < 2) return null;

  // Check if the last segment is a county qualifier (e.g. `... - Crawford County`).
  let county: string | null = null;
  let coreParts = parts;
  const lastPart = parts.at(-1) ?? '';
  if (/^[A-Za-z .'-]+\s+County$/iu.test(lastPart) && parts.length >= 3) {
    county = singleCountyFromParen(lastPart);
    coreParts = parts.slice(0, -1);
  }

  const first = coreParts[0] ?? '';

  // 2. Community College boards of trustees.
  if (
    /^community\s+college$/iu.test(first) ||
    /community\s+(?:junior\s+)?college/iu.test(heading)
  ) {
    const startIdx = /^community\s+college$/iu.test(first) ? 1 : 0;
    const collegeName = coreParts[startIdx] ?? '';
    if (collegeName === '') return null;
    const rest = coreParts.slice(startIdx + 1).join(' - ');
    return {
      contestName: withUnexpiredSuffix(`${collegeName} - Board of Trustees`, unexpired),
      jurisdictionText: county,
      districtText: extractSeatLabel(rest),
    };
  }

  // 3. Water districts.
  if (
    /^water\s+district$/iu.test(first) ||
    /\bwater\s+(?:district|supply|authority)\b/iu.test(first)
  ) {
    const startIdx = /^water\s+district$/iu.test(first) ? 1 : 0;
    const districtName = coreParts[startIdx] ?? '';
    if (districtName === '') return null;
    const rest = coreParts.slice(startIdx + 1).join(' - ');
    return {
      contestName: withUnexpiredSuffix(`${districtName} - Water District Board`, unexpired),
      jurisdictionText: county,
      districtText: extractSeatLabel(rest),
    };
  }

  // 4. Other special districts (Hospital, Fire, Drainage, Improvement, Cemetery, Library, Extension).
  const typedPrefix =
    /^(?:hospital|fire|drainage|improvement|cemetery|library|extension|watershed|sewer|sanitation|recreation|park)\s+district$/iu;
  if (typedPrefix.test(first) && coreParts.length >= 2) {
    const districtName = coreParts[1] ?? '';
    if (districtName === '') return null;
    const rest = coreParts.slice(2).join(' - ');
    return {
      contestName: withUnexpiredSuffix(`${districtName} - Special District Board`, unexpired),
      jurisdictionText: county,
      districtText: extractSeatLabel(rest),
    };
  }
  if (
    /\b(?:hospital|fire|drainage|improvement|cemetery|library|extension|watershed|sewer|recreation|park)\b/iu.test(
      first,
    ) &&
    !/^county$/iu.test(first)
  ) {
    const rest = coreParts.slice(1).join(' - ');
    return {
      contestName: withUnexpiredSuffix(`${first} - Special District Board`, unexpired),
      jurisdictionText: county,
      districtText: extractSeatLabel(rest),
    };
  }

  return null;
}

function parseContestHeading(rawHeading: string, pageKind?: KsLocalPageKind): ParsedHeading | null {
  const heading = collapseSpaces(rawHeading.replace(/:+$/u, ''));
  if (heading === '') return null;

  // USD headings are unambiguous regardless of pageKind.
  if (/^USD\s+\d{3}\s*\(/iu.test(heading)) {
    return parseUsdHeading(heading);
  }

  if (pageKind === 'mayor') {
    const withOffice = /^(.+?)\s*-\s*(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)$/iu.exec(heading);
    if (withOffice !== null) {
      return parseCityRoleHeading(withOffice[1] ?? '', withOffice[2] ?? '', withOffice[3] ?? '');
    }
    const cityParenRole = /^(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)\s*-\s*(.+)$/iu.exec(heading);
    if (cityParenRole !== null) {
      return parseCityRoleHeading(
        cityParenRole[1] ?? '',
        cityParenRole[3] ?? '',
        cityParenRole[2] ?? '',
      );
    }
    const simpleMayor = /^(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)$/iu.exec(heading);
    if (simpleMayor !== null) {
      const cityRaw = simpleMayor[1] ?? '';
      const countyRaw = simpleMayor[2] ?? '';
      const unexpired = UNEXPIRED_RE.test(heading);
      const city = cleanKsCityName(cityRaw.replace(/\s*-?\s*unexpired(?:\s+term)?/giu, ''));
      if (city === '') return null;
      return {
        contestName: withUnexpiredSuffix(`${city} - Mayor`, unexpired),
        jurisdictionText: singleCountyFromParen(countyRaw),
        districtText: null,
      };
    }
    return null;
  }

  if (pageKind === 'citycouncil') {
    const form1 = /^(.+?)\s*-\s*(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)$/iu.exec(heading);
    if (form1 !== null) {
      return parseCityRoleHeading(form1[1] ?? '', form1[2] ?? '', form1[3] ?? '');
    }
    const form2 = /^(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)\s*-\s*(.+)$/iu.exec(heading);
    if (form2 !== null) {
      return parseCityRoleHeading(form2[1] ?? '', form2[3] ?? '', form2[2] ?? '');
    }
    return null;
  }

  if (pageKind === 'usd') {
    return parseUsdHeading(heading);
  }

  if (pageKind === 'other') {
    return parseOtherHeading(heading);
  }

  // Auto-detect when pageKind is omitted: try city-with-role, then other, then bare mayor heading.
  const form1 = /^(.+?)\s*-\s*(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)$/iu.exec(heading);
  if (form1 !== null) {
    const city = parseCityRoleHeading(form1[1] ?? '', form1[2] ?? '', form1[3] ?? '');
    if (city !== null) return city;
  }
  const form2 = /^(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)\s*-\s*(.+)$/iu.exec(heading);
  if (form2 !== null) {
    const city = parseCityRoleHeading(form2[1] ?? '', form2[3] ?? '', form2[2] ?? '');
    if (city !== null) return city;
  }
  const other = parseOtherHeading(heading);
  if (other !== null) return other;
  const bareMayor = /^(.+?)\s*\(([^()]*Count(?:y|ies)[^()]*)\)$/iu.exec(heading);
  if (bareMayor !== null) {
    const city = cleanKsCityName(bareMayor[1] ?? '');
    if (city !== '') {
      return {
        contestName: withUnexpiredSuffix(`${city} - Mayor`, UNEXPIRED_RE.test(heading)),
        jurisdictionText: singleCountyFromParen(bareMayor[2] ?? ''),
        districtText: null,
      };
    }
  }
  return null;
}

function inferPageKindFromHtml(html: string): KsLocalPageKind | undefined {
  const h1Match = /<h1\b[^>]*>([\s\S]*?)<\/h1>/iu.exec(html);
  const titleText = stripTags(h1Match?.[1] ?? '');
  if (/\bmayor/iu.test(titleText)) return 'mayor';
  if (/\b(?:city\s+council|municipal\s+council)/iu.test(titleText)) return 'citycouncil';
  if (/\b(?:usd|school\s+board|unified\s+school)/iu.test(titleText)) return 'usd';
  return undefined;
}

function electionLabelOf(date: string): string {
  const year = date.slice(0, 4);
  return `${year} Local Election (WSU IKE Lab University Copy)`;
}

/**
 * Parses one Wichita State University IKE Lab Kansas local results HTML page, returning both
 * verified tallies and every withheld contest with its fail-closed reason.
 */
export function parseKsLocalHtmlDetailed(
  html: string,
  date: string,
  pageKind?: KsLocalPageKind,
): KsLocalParseResult {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) {
    throw new ResultsFormatError(SOURCE_ID, 'election date must be YYYY-MM-DD');
  }
  const effectiveKind = pageKind ?? inferPageKindFromHtml(html);
  const h1Index = html.search(/<h1\b/iu);
  const body = h1Index >= 0 ? html.slice(h1Index) : html;
  const headingMatches = [...body.matchAll(/<h4\b[^>]*>([\s\S]*?)<\/h4>/giu)];
  if (headingMatches.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'no contest headings found in Kansas local archive');
  }

  const electionLabel = electionLabelOf(date);
  const tallies: ContestTally[] = [];
  const withheld: KsLocalWithheldContest[] = [];

  for (let i = 0; i < headingMatches.length; i += 1) {
    const match = headingMatches[i];
    if (match === undefined) continue;
    const rawHeading = stripTags(match[1] ?? '');
    const parsedHeading = parseContestHeading(rawHeading, effectiveKind);
    if (parsedHeading === null) {
      withheld.push({ heading: rawHeading, reason: 'unrecognized_heading' });
      continue;
    }

    const sectionStart = match.index + match[0].length;
    const sectionEnd = headingMatches[i + 1]?.index ?? body.length;
    const section = body.slice(sectionStart, sectionEnd);
    const lines = section
      .split(/<br\s*\/?>|<\/(?:p|div|li|tr)>|\r?\n/iu)
      .map((line) => stripTags(line))
      .filter((line) => line !== '');

    type ParsedCandidate = {
      readonly name: string;
      readonly partyText: string | null;
      readonly votes: number;
      readonly writeIn: boolean;
      readonly starred: boolean;
    };

    const candidates: ParsedCandidate[] = [];
    let writeInTotal = 0;
    let hasHiddenCount = false;
    let aggregateWriteInStarred = false;

    for (const line of lines) {
      if (SKIP_NON_VOTE_LINE.test(line)) continue;
      const lineMatch = CANDIDATE_LINE_RE.exec(line);
      if (lineMatch === null) continue;

      const rawLabel = collapseSpaces(lineMatch[1] ?? '');
      const rawVotesText = (lineMatch[2] ?? '').replaceAll(',', '');
      const starred = (lineMatch[3] ?? '') === '*';
      const votes = Number(rawVotesText);
      if (!Number.isInteger(votes)) continue;

      // `-2` (or any negative number) is a hidden/suppressed count, NEVER votes.
      if (votes < 0) {
        hasHiddenCount = true;
        continue;
      }

      if (SKIP_NON_VOTE_LINE.test(rawLabel)) continue;

      const isWriteInTagged = WRITE_IN_TAG_RE.test(rawLabel);
      WRITE_IN_TAG_RE.lastIndex = 0;

      if (AGGREGATE_WRITEIN_LINE.test(rawLabel)) {
        writeInTotal += votes;
        if (starred) aggregateWriteInStarred = true;
        continue;
      }

      const rawRole = choiceRole(rawLabel);
      if (rawRole === 'non_vote') continue;
      if (rawRole === 'aggregate_writein') {
        writeInTotal += votes;
        if (starred) aggregateWriteInStarred = true;
        continue;
      }

      let namePart = collapseSpaces(rawLabel.replace(WRITE_IN_TAG_RE, ' '));
      let partyText: string | null = null;
      const partyMatch = PARTY_SUFFIX_RE.exec(namePart);
      if (partyMatch?.[1] !== undefined) {
        partyText = partyMatch[1].toUpperCase();
        namePart = collapseSpaces(namePart.slice(0, partyMatch.index));
      }

      if (namePart === '' || SKIP_NON_VOTE_LINE.test(namePart)) continue;
      if (AGGREGATE_WRITEIN_LINE.test(namePart) || choiceRole(namePart) === 'aggregate_writein') {
        writeInTotal += votes;
        if (starred) aggregateWriteInStarred = true;
        continue;
      }
      if (choiceRole(namePart) === 'non_vote') continue;

      candidates.push({
        name: namePart,
        partyText,
        votes,
        writeIn: isWriteInTagged,
        starred,
      });
    }

    // Fail closed when any count in the contest is hidden (`-2` or negative).
    if (hasHiddenCount) {
      withheld.push({ heading: rawHeading, reason: 'hidden_vote_count' });
      continue;
    }

    // Fail closed when an aggregate write-in line carries a winner star (not a person).
    if (aggregateWriteInStarred) {
      withheld.push({ heading: rawHeading, reason: 'write_in_winner_unnamed' });
      continue;
    }

    if (candidates.length === 0) {
      withheld.push({
        heading: rawHeading,
        reason: writeInTotal > 0 ? 'write_in_only' : 'empty_contest',
      });
      continue;
    }

    const starred = candidates.filter((c) => c.starred);
    if (starred.length === 0) {
      withheld.push({ heading: rawHeading, reason: 'no_verified_winner' });
      continue;
    }

    const minWinnerVotes = Math.min(...starred.map((c) => c.votes));
    if (minWinnerVotes < KS_LOCAL_MIN_VERIFIED_WINNER_VOTES) {
      withheld.push({ heading: rawHeading, reason: 'low_vote_winner' });
      continue;
    }

    const nonStarred = candidates.filter((c) => !c.starred);
    if (nonStarred.some((c) => c.votes >= minWinnerVotes)) {
      withheld.push({ heading: rawHeading, reason: 'tie_at_cutoff' });
      continue;
    }

    // Merge duplicate lines for the same candidate name (preserving writeIn flag).
    const merged = new Map<
      string,
      {
        readonly name: string;
        readonly partyText: string | null;
        votes: number;
        writeIn: boolean;
      }
    >();
    for (const candidate of candidates) {
      const key = candidate.name.toLowerCase();
      const existing = merged.get(key);
      if (existing === undefined) {
        merged.set(key, {
          name: candidate.name,
          partyText: candidate.partyText,
          votes: candidate.votes,
          writeIn: candidate.writeIn,
        });
      } else {
        existing.votes += candidate.votes;
        existing.writeIn = existing.writeIn && candidate.writeIn;
      }
    }

    const sortedCandidates = [...merged.values()].sort(
      (a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    );

    tallies.push({
      contestName: parsedHeading.contestName,
      jurisdictionText: parsedHeading.jurisdictionText,
      districtText: parsedHeading.districtText,
      partyText: null,
      electionLabel,
      magnitude: starred.length,
      candidates: sortedCandidates,
      writeInTotal,
    });
  }

  return {
    tallies: sortTallies(tallies),
    withheld,
    certified: false,
    sourceKind: 'university_copy',
  };
}

/** Parses one Kansas local archive HTML page into `ContestTally` rows. */
export function parseKsLocalHtml(
  html: string,
  date: string,
  pageKind?: KsLocalPageKind,
): readonly ContestTally[] {
  return parseKsLocalHtmlDetailed(html, date, pageKind).tallies;
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'KS',
  status: 'export',
  resolver: 'inventory',
  // Explicitly marked as a university archive copy — never certified.
  certifiedLabel: null,
  uncertifiedCopy: true,
  severalPerDate: true,
  backfillListedDates: true,
  parserVersion: 1,

  certifiedStored(): Promise<boolean> {
    return Promise.resolve(false);
  },

  listDates(ctx: RunContext): Promise<readonly string[] | null> {
    return Promise.resolve(KS_LOCAL_ELECTION_DATES.filter((date) => date <= ctx.today));
  },

  expectedExportUrls(date: string): readonly string[] {
    return ksLocalExportFilesForDate(date).map((spec) => `${KS_LOCAL_BASE_URL}/${spec.fileName}`);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const specs = ksLocalExportFilesForDate(date);
    if (specs.length === 0) return null;
    let first: StoredExport | null = null;
    for (const spec of specs) {
      const url = `${KS_LOCAL_BASE_URL}/${spec.fileName}`;
      const stored = await downloadExport(ctx, SOURCE, {
        date,
        url,
        fileName: spec.fileName,
        previous: previous?.url === url ? previous : null,
        notPublished: [403, 404],
      });
      first ??= stored;
    }
    return first;
  },

  parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const pageKind = ksLocalPageKindFromStored(stored);
    return Promise.resolve().then(() => parseKsLocalHtml(decodeText(raw), stored.date, pageKind));
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseKsLocalHtml(decodeText(raw), date));
  },
};
