// Parser and freshness guard for Missouri county April municipal candidate filing lists
// (PDF text such as Jefferson County and HTML/text pages such as Laclede County).
//
// Key safeguards:
// - Stores the election date printed on the page and returns zero rows (`status: 'stale_election'`)
//   whenever a county page still displays an earlier election (e.g., April or November 2026).
// - Drops residential addresses, phone numbers, and emails in memory before constructing rows.
// - Extracts the list's edition timestamp and raises a `list_stands_still` alarm when a live
//   filing list stops updating during an open statutory filing window.
import { looksPersonal } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { nameParts } from '../../name-parts.ts';
import type { ParseResult, ParsedFiling } from '../../types.ts';

export const MO_COUNTY_FILINGS_SOURCE_PREFIX = 'mo-county-filings';
export const MO_APRIL_2027_DATE = '2027-04-06';
export const MO_STALE_EDITION_WORKDAYS = 3;

const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const PHONE_RE = /(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]?\d{3}[-.\s]?\d{4}\b/gu;
const ADDRESS_FRAGMENT_RE =
  /\b\d{1,6}\s+[A-Za-z0-9'.-]+(?:\s+[A-Za-z0-9'.-]+){0,4}\s+(?:St(?:reet)?|Rd|Road|Ave(?:nue)?|Dr(?:ive)?|Ln|Lane|Ct|Court|Way|Blvd|Boulevard|Hwy|Highway|Route|Rt|Trl|Trail|Cir(?:cle)?|Pkwy|Parkway|Pl(?:ace)?|Ter(?:race)?|Loop|Pike|Trace|Pass)\b.*$/iu;
const STATE_ROUTE_RE =
  /\b\d{1,6}\s+(?:State\s+)?(?:Route|Rt\.?|Hwy|Highway|County\s+Rd|CR)\s+[A-Za-z0-9-]+.*$/iu;
const CITY_STATE_ZIP_RE = /,?\s+[A-Za-z .'-]+,\s*(?:MO|Missouri)\s+\d{5}(?:-\d{4})?.*$/iu;
const PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+.*$/iu;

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

const CONTEST_KEYWORDS_RE =
  /\b(?:health\s+(?:center|board|department)|community\s+college|junior\s+college|ambulance\s+district|fire\s+(?:protection\s+)?district|special\s+road\s+district|road\s+district|public\s+water\s+supply\s+district|water\s+district|sewer\s+district|hospital\s+district|nursing\s+home\s+district|emergency\s+services\s+board|911\s+board|school\s+district|board\s+of\s+(?:trustees|directors|aldermen|education)|city\s+of\s+|township|mayor|alderman|council(?:member|man|woman)?)\b/iu;

const HEADER_SKIP_RE =
  /^(?:candidate\s+name|name\s+address|date\s+filed|time\s+filed|office|contest|filing\s+date|page\s+\d+|general\s+municipal\s+election|candidate\s+filings?|updated|as\s+of|edition|printed|vote\s+for\b|\(?\d+-year\s+term\)?)$/iu;

const NAME_STOP_WORDS = new Set([
  'district',
  'board',
  'trustee',
  'trustees',
  'director',
  'directors',
  'commissioner',
  'commissioners',
  'county',
  'city',
  'township',
  'ambulance',
  'fire',
  'road',
  'water',
  'sewer',
  'health',
  'center',
  'college',
  'school',
  'election',
  'municipal',
  'general',
  'filed',
  'filing',
  'date',
  'time',
  'address',
  'candidate',
  'candidates',
  'none',
  'no',
  'filings',
  'seat',
  'seats',
  'term',
  'unexpired',
  'vote',
  'for',
  'subdistrict',
  'ward',
]);

export type MoCountyFilingParseResult = {
  readonly status: 'ok' | 'stale_election' | 'no_election_date';
  readonly printedElectionDate: string | null;
  readonly editionTimestamp: string | null;
  readonly contestsCount: number;
  readonly strippedPiiCount: number;
  readonly parseResult: ParseResult;
};

export type MoFilingFreshnessCheck = {
  readonly alarm: 'list_stands_still' | null;
  readonly editionDate: string | null;
  readonly stalledWorkdays: number;
  readonly message: string | null;
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function makeIso(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null;
  }
  return `${String(year)}-${pad2(month)}-${pad2(day)}`;
}

function stripHtml(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/giu, ' ')
    .replace(/<style[\s\S]*?<\/style>/giu, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/giu, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/giu, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/giu, ' ')
    .replace(/<\/?(?:tr|p|div|li|br|h[1-6]|section|article)[^>]*>/giu, '\n')
    .replace(/<\/t[dh]>\s*<t[dh][^>]*>/giu, ' | ')
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&rsquo;|&#8217;/giu, "'")
    .replace(/&ndash;|&mdash;/giu, ' - ')
    .replace(/\r\n?/gu, '\n')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\n[ \t]+/gu, '\n')
    .trim();
}

function parseDateExpression(raw: string): string | null {
  const iso = /\b(20\d{2})-(\d{2})-(\d{2})\b/u.exec(raw);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    return makeIso(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  }
  const named =
    /\b(Jan(?:uary|\.)?|Feb(?:ruary|\.)?|Mar(?:ch|\.)?|Apr(?:il|\.)?|May|Jun(?:e|\.)?|Jul(?:y|\.)?|Aug(?:ust|\.)?|Sep(?:t(?:ember)?|\.)?|Oct(?:ober|\.)?|Nov(?:ember|\.)?|Dec(?:ember|\.)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b/iu.exec(
      raw,
    );
  if (named?.[1] !== undefined && named[2] !== undefined && named[3] !== undefined) {
    const m = MONTHS[named[1].toLowerCase().replace(/\.$/u, '')];
    if (m !== undefined) return makeIso(Number(named[3]), m, Number(named[2]));
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2}|\d{2})\b/u.exec(raw);
  if (slash?.[1] !== undefined && slash[2] !== undefined && slash[3] !== undefined) {
    const yr = slash[3].length === 2 ? 2000 + Number(slash[3]) : Number(slash[3]);
    return makeIso(yr, Number(slash[1]), Number(slash[2]));
  }
  return null;
}

function parseTimeExpression(raw: string): string | null {
  const m = /\b(\d{1,2}):(\d{2})\s*(a\.?m\.?|p\.?m\.?)?\b/iu.exec(raw);
  if (m?.[1] === undefined || m[2] === undefined) return null;
  let hour = Number(m[1]);
  const minute = Number(m[2]);
  if (minute < 0 || minute > 59) return null;
  if (m[3] !== undefined) {
    const mer = m[3].toLowerCase().replace(/\./gu, '');
    if (hour < 1 || hour > 12) return null;
    if (mer === 'pm' && hour !== 12) hour += 12;
    if (mer === 'am' && hour === 12) hour = 0;
  } else if (hour < 0 || hour > 23) {
    return null;
  }
  return `${pad2(hour)}:${pad2(minute)}`;
}

/** Extracts the election date printed on a Missouri county filing page (never guesses). */
export function extractMoPrintedElectionDate(plainText: string): string | null {
  const lines = plainText.split('\n').slice(0, 150);
  for (const line of lines) {
    if (/\b(?:as\s+of|updated|revised|printed|edition|filed)\b/iu.test(line)) continue;
    if (
      /\b(?:election|municipal|ballot|april|november|august|february|candidate\s+filings?)\b/iu.test(
        line,
      )
    ) {
      const parsed = parseDateExpression(line);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

/** Extracts the edition / updated timestamp printed on a Missouri county filing list. */
export function extractMoEditionTimestamp(plainText: string): string | null {
  const lines = plainText.split('\n');
  for (const line of lines) {
    if (!/\b(?:as\s+of|updated|revised|edition|printed|last\s+modified)\b/iu.test(line)) continue;
    const date = parseDateExpression(line);
    if (date === null) continue;
    const time = parseTimeExpression(line);
    return time !== null ? `${date} ${time}` : date;
  }
  return null;
}

function stripContactColumns(line: string): {
  readonly cleaned: string;
  readonly hadPii: boolean;
} {
  let hadPii = false;
  let value = line;
  for (const re of [EMAIL_RE, PHONE_RE]) {
    re.lastIndex = 0;
    if (re.test(value)) {
      hadPii = true;
      re.lastIndex = 0;
      value = value.replace(re, ' ');
    }
  }
  if (STATE_ROUTE_RE.test(value)) {
    hadPii = true;
    value = value.replace(STATE_ROUTE_RE, ' ');
  }
  if (ADDRESS_FRAGMENT_RE.test(value)) {
    hadPii = true;
    value = value.replace(ADDRESS_FRAGMENT_RE, ' ');
  }
  if (PO_BOX_RE.test(value)) {
    hadPii = true;
    value = value.replace(PO_BOX_RE, ' ');
  }
  if (CITY_STATE_ZIP_RE.test(value)) {
    hadPii = true;
    value = value.replace(CITY_STATE_ZIP_RE, ' ');
  }
  return { cleaned: value.replace(/\s+/gu, ' ').trim(), hadPii };
}

function extractFiledDateFromLine(line: string): {
  readonly filedOn: string | null;
  readonly rest: string;
} {
  // Trailing or columnar filing date + optional minute: e.g. "12/22/2026 8:40 AM" or "2026-12-15 08:05"
  const m =
    /(?:^|\s|\|)(\d{1,2}\/\d{1,2}\/(?:20\d{2}|\d{2})|20\d{2}-\d{2}-\d{2})(?:\s+\d{1,2}:\d{2}(?:\s*(?:a\.?m\.?|p\.?m\.?))?)?(?=\s|\||$)/iu.exec(
      line,
    );
  if (m?.[1] === undefined) return { filedOn: null, rest: line };
  const filedOn = parseDateExpression(m[1]);
  const rest = `${line.slice(0, m.index)} ${line.slice(m.index + m[0].length)}`
    .replace(/\s+/gu, ' ')
    .trim();
  return { filedOn, rest };
}

function cleanCandidateName(raw: string): string | null {
  const firstColumn = raw.split(/\s*\|\s*|\t+|\s{2,}/u)[0] ?? raw;
  const trimmed = firstColumn
    .replace(/^\d+[.)]\s*/u, '')
    .replace(/\((?:incumbent|i|filed|withdrawn)[^)]*\)/giu, '')
    .replace(/\b(?:incumbent|filed)\b$/iu, '')
    .replace(/^[-•*–—\s]+|[-•*–—.,;:\s]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (trimmed === '' || looksPersonal(trimmed)) return null;
  const parts = trimmed.split(/\s+/u);
  if (parts.length < 2 || parts.length > 5) return null;
  if (parts.some((p) => !/^[A-Z][A-Za-z'.-]*$/u.test(p) && !/^"[A-Za-z]+"$/u.test(p))) {
    return null;
  }
  if (parts.some((p) => NAME_STOP_WORDS.has(p.toLowerCase().replace(/\.$/u, '')))) {
    return null;
  }
  return trimmed;
}

function isContestHeader(line: string): boolean {
  if (line.length < 4 || line.length > 160) return false;
  if (HEADER_SKIP_RE.test(line)) return false;
  if (/\d{1,2}\/\d{1,2}\/20\d{2}/u.test(line)) return false;
  return CONTEST_KEYWORDS_RE.test(line);
}

/**
 * Parses a Missouri county April candidate filing list (PDF text or HTML), enforcing the printed
 * election date guard and dropping contact PII columns in memory.
 */
export function parseMoCountyFilingList(input: {
  readonly text: string;
  readonly sourceUrl: string;
  readonly countyName: string;
  readonly sourceId?: string;
  readonly targetElectionDate?: string;
}): MoCountyFilingParseResult {
  const targetElectionDate = input.targetElectionDate ?? MO_APRIL_2027_DATE;
  const sourceId =
    input.sourceId ??
    `${MO_COUNTY_FILINGS_SOURCE_PREFIX}-${input.countyName.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}`;
  const plain = stripHtml(input.text);
  const printedElectionDate = extractMoPrintedElectionDate(plain);
  const editionTimestamp = extractMoEditionTimestamp(plain);

  if (printedElectionDate === null) {
    return {
      status: 'no_election_date',
      printedElectionDate: null,
      editionTimestamp,
      contestsCount: 0,
      strippedPiiCount: 0,
      parseResult: { rows: [], errors: 0, partyLabels: [], statusLabels: [], withheld: 0 },
    };
  }

  if (printedElectionDate !== targetElectionDate) {
    return {
      status: 'stale_election',
      printedElectionDate,
      editionTimestamp,
      contestsCount: 0,
      strippedPiiCount: 0,
      parseResult: { rows: [], errors: 0, partyLabels: [], statusLabels: [], withheld: 0 },
    };
  }

  const lines = plain
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');

  let currentContest: string | null = null;
  const contests = new Set<string>();
  const rows: ParsedFiling[] = [];
  const seen = new Set<string>();
  let strippedPiiCount = 0;

  for (const line of lines) {
    if (HEADER_SKIP_RE.test(line)) continue;
    if (/\b(?:as\s+of|updated|revised|edition|printed)\b/iu.test(line)) continue;

    if (isContestHeader(line)) {
      currentContest = line.replace(/\s*[-–—:]\s*$/u, '').trim();
      continue;
    }
    if (currentContest === null) continue;

    const { filedOn, rest } = extractFiledDateFromLine(line);
    const { cleaned, hadPii } = stripContactColumns(rest);
    if (hadPii) strippedPiiCount += 1;

    const name = cleanCandidateName(cleaned);
    if (name === null) continue;

    const row: AllowedFilingRow = {
      name,
      ...nameParts(name, 'first_last'),
      office_text: currentContest,
      district_text: null,
      jurisdiction_text: input.countyName,
      party: null,
      filed_on: filedOn,
      status: 'filed',
      election_date: targetElectionDate,
      source_url: input.sourceUrl,
    };

    if (Object.values(row).some((val) => typeof val === 'string' && looksPersonal(val))) {
      strippedPiiCount += 1;
      continue;
    }

    const key = filingKey({
      state: 'MO',
      source: sourceId,
      electionDate: targetElectionDate,
      officeText: currentContest,
      rawName: name,
    });
    if (seen.has(key)) continue;
    seen.add(key);
    contests.add(currentContest);
    rows.push({
      row,
      electionKind: 'general',
      officeHint: null,
      facts: [],
    });
  }

  return {
    status: 'ok',
    printedElectionDate,
    editionTimestamp,
    contestsCount: contests.size,
    strippedPiiCount,
    parseResult: {
      rows,
      errors: 0,
      partyLabels: [],
      statusLabels: rows.length > 0 ? ['filed'] : [],
      withheld: 0,
    },
  };
}

function workdaysBetween(fromDate: string, toDate: string): number {
  if (toDate <= fromDate) return 0;
  const cursor = new Date(`${fromDate}T00:00:00.000Z`);
  const end = new Date(`${toDate}T00:00:00.000Z`);
  let count = 0;
  while (cursor < end) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) count += 1;
  }
  return count;
}

/**
 * Checks whether a live Missouri candidate filing list has stopped updating while the filing window
 * is still open ("list stands still" alarm).
 */
export function checkMoFilingListFreshness(input: {
  readonly editionTimestamp: string | null;
  readonly today: string;
  readonly filingOpensOn: string;
  readonly filingClosesOn: string;
  readonly maxStaleWorkdays?: number;
}): MoFilingFreshnessCheck {
  const threshold = input.maxStaleWorkdays ?? MO_STALE_EDITION_WORKDAYS;
  const editionDate = input.editionTimestamp !== null ? input.editionTimestamp.slice(0, 10) : null;
  if (input.today < input.filingOpensOn || input.today > input.filingClosesOn) {
    return { alarm: null, editionDate, stalledWorkdays: 0, message: null };
  }
  if (editionDate === null) {
    return { alarm: null, editionDate: null, stalledWorkdays: 0, message: null };
  }
  const stalledWorkdays = workdaysBetween(editionDate, input.today);
  if (stalledWorkdays >= threshold) {
    return {
      alarm: 'list_stands_still',
      editionDate,
      stalledWorkdays,
      message: `Filing list edition (${input.editionTimestamp ?? editionDate}) has stood still for ${String(stalledWorkdays)} working days during open filing window (${input.filingOpensOn} to ${input.filingClosesOn})`,
    };
  }
  return { alarm: null, editionDate, stalledWorkdays, message: null };
}
