// Missouri public notice extractor and caller for municipal, school, township, and special-district
// election filing notices (`mopublicnotices.com` ASPX press lists and the Column full-text feed).
//
// Design & safety guards:
//   - Extracts structured filing facts beyond statutory defaults: filing fee (`fee_cents`), seats
//     up for election, ward/district labels, regular vs. short/unexpired terms, place and hours to
//     file, and non-default opening/closing dates.
//   - Matches strictly against a verified Census unit table (`censusId`, `kind`, `name`, `county`),
//     prioritizing the owning unit in the notice heading so a district notice naming the city of
//     its office never attaches to that city. A notice wins only for its own unit.
//   - Caps township closing dates that print the later county certification deadline (such as
//     January 26) to the earlier statutory candidate filing close while preserving the printed date.
//   - Rejects stale notices carrying a prior election year (e.g. April 2026 during the 2027 cycle).
//   - Guards against two-column ballot OCR run-together (such as Andrew County): stops any contest
//     that has zero candidate names together with the immediately following contest.
//   - Never loads individual ASPX `Details.aspx` notice pages behind a CAPTCHA; reads only the
//     ASPX search-result list HTML and Column JSON full-text hits (flagging 9,000-char truncations).
//   - Additive-only merge: notices only add or confirm facts; failed reads preserve last-good rows.
//   - Strips all personal contact data (personal emails, personal phones, residential addresses)
//     in memory before extraction.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { DataBucket } from '../lib/bucket.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import type { ParsedListingRow } from './census-gus.ts';
import { buildMoFilingColumnQueries, fetchColumnNotices } from './notice-portals.ts';
import type { NormalizedPortalNotice } from './notice-portals.ts';

export const SOURCE_IDS = ['mo-public-notices'] as const;

export const MO_PRESS_LIST_HOST = 'www.mopublicnotices.com';
export const MO_PRESS_LIST_URL = 'https://www.mopublicnotices.com/default.aspx';
export const COLUMN_SEARCH_URL = 'https://api.column.us/v1/column/default/search/public-notices';
export const MO_FILING_NOTICES_STATE_KEY = 'pipeline-state/notices/mo-filing-notices.json';

/** Column API truncates notice text at 9,000 characters. */
export const COLUMN_TEXT_LIMIT = 9_000;

/** Default Missouri statutory filing opening date for an April election year (RSMo 115.127.5). */
export const MO_DEFAULT_OPENING_MMDD = '12-15';

/** Default Missouri statutory filing closing date for the 2027 April election (13th Tuesday prior). */
export const MO_DEFAULT_CLOSING_MMDD = '01-05';

/** Alarm threshold in days when no successful Missouri notice read has completed. */
export const MO_NOTICE_STALE_ALARM_DAYS = 3;

const MS_PER_DAY = 86_400_000;
const MAX_PLAUSIBLE_FILING_FEE_CENTS = 1_000_000; // $10,000 upper sanity bound

export type MoUnitKind =
  | 'muni'
  | 'school'
  | 'twp'
  | 'fire'
  | 'ambulance'
  | 'road'
  | 'water'
  | 'hospital'
  | 'transportation'
  | 'special';

export type MoCensusUnit = {
  readonly censusId: string;
  readonly kind: MoUnitKind;
  readonly name: string;
  readonly county: string;
};

export type MoRawNotice = {
  readonly source: 'mo_aspx_list' | 'column_api';
  readonly noticeId?: string | null;
  readonly noticeType?: string | null;
  readonly newspaper: string;
  readonly countyHint?: string | null;
  readonly publishedDate: string | null;
  readonly text: string;
  readonly sourceUrl: string;
};

export type MoExtractedSeat = {
  readonly officeTitle: string;
  readonly seatCount: number;
  readonly wardOrDistrict: string | null;
  readonly termYears: number | null;
  readonly isShortTerm: boolean;
};

export type MoPlaceToFile = {
  readonly location: string;
  readonly hours: string | null;
};

export type MoNoticeRejectionReason =
  | 'non_election_notice'
  | 'stale_election_year'
  | 'multi_unit_omnibus_notice'
  | 'invalid_unit_name'
  | 'unmatched_census_unit'
  | 'ambiguous_census_unit';

export type MoFilingNoticeFact = {
  readonly textHash: string;
  readonly source: 'mo_aspx_list' | 'column_api';
  readonly sourceUrl: string;
  readonly newspaper: string;
  readonly publishedDate: string | null;
  readonly censusId: string;
  readonly unitKind: MoUnitKind;
  readonly unitName: string;
  readonly county: string;
  readonly electionDate: string | null;
  readonly filingOpenDate: string | null;
  readonly filingCloseDate: string | null;
  /** Raw closing date printed in the notice text before any statutory township cap. */
  readonly noticeClosingDate: string | null;
  readonly customOpeningDate: boolean;
  readonly customClosingDate: boolean;
  /** True when a township notice prints a later certification date and is capped to statutory close. */
  readonly closingDateCappedToStatute: boolean;
  /** Filing fee in cents (`0` for explicit no-fee notices, `null` when not stated). */
  readonly feeCents: number | null;
  readonly seats: readonly MoExtractedSeat[];
  readonly placeToFile: MoPlaceToFile | null;
  readonly truncatedAtLimit: boolean;
};

export type MoNoticeExtractionResult =
  | {
      readonly accepted: true;
      readonly fact: MoFilingNoticeFact;
      readonly strippedPiiCount: number;
    }
  | {
      readonly accepted: false;
      readonly reason: MoNoticeRejectionReason;
      readonly detail: string;
      readonly candidateUnitName: string | null;
      readonly strippedPiiCount: number;
    };

/** Serialized bucket/CLI record for one verified Missouri filing notice. */
export type MoFilingNoticeRow = {
  readonly text_hash: string;
  readonly source: 'mo_aspx_list' | 'column_api';
  readonly source_url: string;
  readonly newspaper: string;
  readonly published_date: string | null;
  readonly census_id: string;
  readonly unit_kind: MoUnitKind;
  readonly unit_name: string;
  readonly county: string;
  readonly election_date: string | null;
  readonly filing_open_date: string | null;
  readonly filing_close_date: string | null;
  readonly notice_closing_date: string | null;
  readonly custom_opening_date: boolean;
  readonly custom_closing_date: boolean;
  readonly closing_date_capped_to_statute: boolean;
  readonly fee_cents: number | null;
  readonly seats: readonly {
    readonly office_title: string;
    readonly seat_count: number;
    readonly ward_or_district: string | null;
    readonly term_years: number | null;
    readonly is_short_term: boolean;
  }[];
  readonly place_to_file: {
    readonly location: string;
    readonly hours: string | null;
  } | null;
  readonly truncated_at_limit: boolean;
};

/** Persisted Missouri public filing notice state stored in the pipeline bucket. */
export type MoFilingNoticesState = {
  readonly target_election_year: number;
  readonly last_good_read_at: string | null;
  readonly updated_at: string;
  readonly rows: readonly MoFilingNoticeRow[];
};

/** Parsed candidate-list contest from a Missouri ballot or election notice. */
export type MoBallotContest = {
  readonly unitName: string | null;
  readonly officeTitle: string;
  readonly termLabel: string | null;
  readonly voteFor: number | null;
  readonly candidates: readonly string[];
};

export type StoppedMoBallotContest<T> = {
  readonly contest: T;
  readonly index: number;
  readonly reason: 'empty_contest_column_merge' | 'follows_empty_contest_column_merge';
};

export type GuardedMoBallotContests<T> = {
  readonly accepted: readonly T[];
  readonly stopped: readonly StoppedMoBallotContest<T>[];
};

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
});

const NUMBER_WORDS: Readonly<Record<string, number>> = Object.freeze({
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
});

const PII_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu;
const PII_PHONE_RE =
  /(?:\b(?:tel|telephone|phone|fax|cell|call)\s*[:.]?\s*)?(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/giu;
const PII_RESIDENTIAL_RE =
  /\b(?:residing\s+at|home\s+address\s*:?|residence\s*:?)\s+\d{1,6}\s+[^,;\n]{3,80}/giu;
const PII_PO_BOX_RE = /\bP\.?\s*O\.?\s*Box\s+\d+\b/giu;

const FORECLOSURE_OR_NON_ELECTION_RE =
  /\b(?:trustee['’]?s\s+sale|deed\s+of\s+trust|foreclosure|letters\s+testamentary|probate\s+division|decedent|estate\s+of|sheriff['’]?s\s+sale|dissolution\s+of\s+marriage|request\s+for\s+proposal|sealed\s+bids?)\b/iu;

const NON_ELECTION_NOTICE_TYPE_RE =
  /\b(?:trustee['’]?s\s+sale|foreclosure|probate|proposal|bid)\b/iu;

const FILING_ELECTION_SIGNAL_RE =
  /\b(?:filing\s+(?:for|of)\s+(?:candidacy|election)|declaration(?:s)?\s+of\s+candidacy|notice\s+of\s+(?:filing|election|candidate\s+filing|annual\s+election|offices)|candidate\s+filing|municipal\s+election|general\s+municipal\s+election|school\s+board\s+election|board\s+of\s+education\s+election|file\s+for\s+(?:the\s+)?(?:office|board|position|seat)|elected\s+offices|offices?\s+(?:are\s+)?up\s+for\s+election|filing\s+dates?)\b/iu;

const GARBAGE_UNIT_NAME_RE =
  /^(?:city\s+of|town\s+of|village\s+of|at\s+the\s+\w+|r[\s-]*i+v?\s*s\.?d\.?|(?:filing\s+)?(?:public\s+)?school\s+district|(?:clean\s+)?water\s+district|fire\s+district|fire\s+protection\s+district|(?:deadline\s+for\s+)?ambulance\s+district|(?:general\s+|special\s+)?road\s+district|hospital\s+district|transportation\s+(?:development\s+)?district|township|county|board\s+of\s+\w+|the\s+\w+|said\s+\w+|this\s+\w+|such\s+\w+|election|annual|general|municipal|filing\s+will\s+not\s+occur\b.*)$/iu;

const DATE_TOKEN = '(?:[A-Za-z]{3,9}\\.?\\s+\\d{1,2}(?:\\s*(?:st|nd|rd|th))?,?\\s*\\d{4})';
const TIME_CLAUSE = '(?:\\d{1,2}(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?))';
const WEEKDAY_OPT = '(?:(?:Mon|Tues?|Wed(?:nes)?|Thurs?|Fri|Sat(?:ur)?|Sun)(?:day)?\\.?,?\\s+)?';

function collapseWhitespace(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

function normalizeUnitToken(raw: string): string {
  return collapseWhitespace(raw)
    .toLowerCase()
    .replace(/^(?:the\s+)?(?:city|town|village)\s+of\s+/u, '')
    .replace(/^(?:the\s+)?school\s+district\s+of\s+/u, '')
    .replace(/^the\s+/u, '')
    .replace(/\b(?:city|town|village|township|twp\.?|county|missouri|mo)\b/gu, '')
    .replace(/\b(?:reorganized\s+|public\s+)?school\s+district\b/gu, '')
    .replace(
      /\b(?:fire\s+(?:and\s+rescue\s+)?protection\s+district|ambulance\s+district|(?:special\s+)?road\s+district|(?:public\s+)?water\s+supply\s+dist(?:rict)?\.?|hospital\s+district|transportation\s+(?:development\s+)?district)\b/gu,
      '',
    )
    .replace(/\b(?:r[\s-]*[ivx0-9]+|c[\s-]*\d+|s\.?d\.?)\b/gu, (m) => m.replace(/\s+/gu, ''))
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizeSingleCounty(raw: string): string | null {
  const cleaned = collapseWhitespace(raw)
    .replace(/\bcount(?:y|ies)\b/giu, '')
    .replace(/[^A-Za-z0-9 .'-]+/gu, '')
    .trim()
    .toUpperCase()
    .replace(/^SAINT\b/u, 'ST')
    .replace(/^ST\.\s*/u, 'ST ')
    .replace(/^STE\.\s*/u, 'STE ')
    .replace(/^STE\s+GENEVIEVE$/u, 'ST GENEVIEVE');
  return cleaned === '' ? null : cleaned;
}

/**
 * Splits single or multi-county newspaper/notice hints (for example `"Marion, Monroe, and Ralls"`
 * or `"St. Francois and Ste. Genevieve"`) into normalized county keys.
 */
export function parseMoCountyHints(raw: string | null | undefined): readonly string[] {
  if (!raw) return [];
  const parts = raw
    .split(/\s*,\s*(?:and\s+)?|\s+\band\b\s+|\s*&\s*/iu)
    .map((part) => normalizeSingleCounty(part))
    .filter((part): part is string => part !== null);
  return [...new Set(parts)];
}

/** Strips personal emails, phone numbers, residential lines, and PO boxes in memory. */
export function scrubMoNoticePii(raw: string): {
  readonly text: string;
  readonly strippedCount: number;
} {
  let strippedCount = 0;
  let text = raw.replace(/\r\n?/gu, '\n');
  for (const pattern of [PII_EMAIL_RE, PII_PHONE_RE, PII_RESIDENTIAL_RE, PII_PO_BOX_RE]) {
    const re = new RegExp(pattern.source, pattern.flags);
    text = text.replace(re, () => {
      strippedCount += 1;
      return ' ';
    });
  }
  return {
    text: text
      .split('\n')
      .map((l) => collapseWhitespace(l))
      .join('\n')
      .trim(),
    strippedCount,
  };
}

/** Computes a deterministic SHA-256 hash of cleaned notice text for cross-newspaper deduplication. */
export function hashMoNoticeText(cleanedText: string): string {
  const normalized = collapseWhitespace(cleanedText).toLowerCase();
  return createHash('sha256').update(normalized).digest('hex');
}

function parseMonthDayYear(raw: string): string | null {
  const m = /\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:\s*(?:st|nd|rd|th))?,?\s*(\d{4})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const month = MONTHS[m[1].toLowerCase()];
  if (!month) return null;
  const year = Number(m[3]);
  const day = Number(m[2]);
  if (year < 2020 || year > 2100 || day < 1 || day > 31) return null;
  const iso = `${String(year)}-${month}-${String(day).padStart(2, '0')}`;
  const dt = new Date(`${iso}T00:00:00.000Z`);
  return !Number.isNaN(dt.getTime()) && dt.toISOString().startsWith(iso) ? iso : null;
}

/**
 * Computes the default Missouri statutory candidate filing closing date (13th Tuesday prior to
 * the April municipal election under RSMo 115.127.5). For April 6, 2027 this is `2027-01-05`.
 */
export function defaultMoClosingDate(
  electionDate: string | null,
  targetElectionYear: number,
): string {
  if (electionDate !== null && /^\d{4}-04-\d{2}$/u.test(electionDate)) {
    const electionMs = Date.parse(`${electionDate}T00:00:00.000Z`);
    if (Number.isFinite(electionMs)) {
      return new Date(electionMs - 91 * MS_PER_DAY).toISOString().slice(0, 10);
    }
  }
  return `${String(targetElectionYear)}-${MO_DEFAULT_CLOSING_MMDD}`;
}

/**
 * Computes the April General Municipal Election date (first Tuesday after the first Monday in
 * April under RSMo 115.121.3) for a given year.
 */
export function moAprilElectionDate(year: number): string {
  const apr1 = new Date(Date.UTC(year, 3, 1));
  const dow = apr1.getUTCDay(); // 0=Sun, 1=Mon, 2=Tue
  const firstMonday = dow <= 1 ? 1 + (1 - dow) : 1 + (8 - dow);
  const firstTuesdayAfterMonday = firstMonday + 1;
  return `${String(year)}-04-${String(firstTuesdayAfterMonday).padStart(2, '0')}`;
}

/** Formats an ISO date `YYYY-MM-DD` as `'april 6, 2027'` for Column query matching. */
export function formatColumnElectionDateLabel(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate);
  if (!m?.[1] || !m[2] || !m[3]) return 'april 6, 2027';
  const monthNames = [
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
  ];
  const monthName = monthNames[Number(m[2]) - 1] ?? 'april';
  return `${monthName} ${String(Number(m[3]))}, ${m[1]}`;
}

/**
 * Builds a Column API JSON search body for Missouri notices.
 * Column requires every word in `search` to appear in the notice (never use `OR`), accepts full
 * state name `'Missouri'`, and truncates text at 9,000 characters.
 */
export function buildMoColumnSearchBody(opts: {
  readonly words: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly page?: number;
  readonly pageSize?: number;
}): {
  readonly search: string;
  readonly allFilters: readonly Record<string, unknown>[];
  readonly noneFilters: readonly Record<string, unknown>[];
  readonly sort: readonly Record<string, string>[];
  readonly pageSize: number;
  readonly current: number;
  readonly isDemo: false;
} {
  const cleanedWords = collapseWhitespace(opts.words.replace(/\bOR\b/gu, ' '));
  return {
    search: cleanedWords,
    allFilters: [
      { publishedtimestamp: { from: opts.startMs, to: opts.endMs } },
      { state: ['Missouri'] },
    ],
    noneFilters: [],
    sort: [{ publishedtimestamp: 'desc' }],
    pageSize: Math.min(1000, Math.max(1, opts.pageSize ?? 1000)),
    current: Math.max(1, opts.page ?? 1),
    isDemo: false,
  };
}

const ColumnHitSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  content: z.string().nullish(),
  text: z.string().nullish(),
  noticetype: z.string().nullish(),
  newspaper: z.string().nullish(),
  newspapername: z.string().nullish(),
  newspaperName: z.string().nullish(),
  publisher: z.string().nullish(),
  county: z.string().nullish(),
  publishedDate: z.string().nullish(),
  publishedtimestamp: z.union([z.number(), z.string()]).nullish(),
  url: z.string().nullish(),
  pdfurl: z.string().nullish(),
});

/** Parses a Column API search JSON payload into `MoRawNotice` rows. */
export function parseMoColumnSearchJson(data: unknown): readonly MoRawNotice[] {
  if (typeof data !== 'object' || data === null) return [];
  const obj = data as Record<string, unknown>;
  const rawList = Array.isArray(obj['results'])
    ? obj['results']
    : Array.isArray(obj['notices'])
      ? obj['notices']
      : Array.isArray(obj['data'])
        ? obj['data']
        : [];

  const out: MoRawNotice[] = [];
  for (const item of rawList) {
    const parsed = ColumnHitSchema.safeParse(item);
    if (!parsed.success) continue;
    const hit = parsed.data;
    const text = hit.content ?? hit.text ?? '';
    if (collapseWhitespace(text) === '') continue;
    let publishedDate: string | null = null;
    if (hit.publishedDate) {
      publishedDate = /^\d{4}-\d{2}-\d{2}/u.test(hit.publishedDate)
        ? hit.publishedDate.slice(0, 10)
        : parseMonthDayYear(hit.publishedDate);
    } else if (
      typeof hit.publishedtimestamp === 'number' &&
      Number.isFinite(hit.publishedtimestamp)
    ) {
      const ms =
        hit.publishedtimestamp < 1e12 ? hit.publishedtimestamp * 1000 : hit.publishedtimestamp;
      publishedDate = new Date(ms).toISOString().slice(0, 10);
    } else if (
      typeof hit.publishedtimestamp === 'string' &&
      /^\d+$/u.test(hit.publishedtimestamp)
    ) {
      const num = Number(hit.publishedtimestamp);
      const ms = num < 1e12 ? num * 1000 : num;
      publishedDate = new Date(ms).toISOString().slice(0, 10);
    }
    const newspaper = collapseWhitespace(
      hit.newspaperName ??
        hit.newspapername ??
        hit.newspaper ??
        hit.publisher ??
        'Missouri Newspaper',
    );
    const sourceUrl = hit.url?.trim() || hit.pdfurl?.trim() || COLUMN_SEARCH_URL;
    out.push({
      source: 'column_api',
      noticeId: hit.id !== undefined ? String(hit.id) : null,
      noticeType: hit.noticetype ? collapseWhitespace(hit.noticetype) : null,
      newspaper,
      countyHint: hit.county ? collapseWhitespace(hit.county) : null,
      publishedDate,
      text,
      sourceUrl,
    });
  }
  return out;
}

/** Converts a `NormalizedPortalNotice` from `notice-portals.ts` into a `MoRawNotice`. */
export function portalNoticeToMoRaw(notice: NormalizedPortalNotice): MoRawNotice {
  return {
    source: 'column_api',
    noticeId: notice.noticeId ?? null,
    noticeType: notice.noticeType ?? null,
    newspaper: notice.newspaper ?? 'Missouri Newspaper',
    countyHint: notice.county ?? null,
    publishedDate: notice.publishedDate ?? null,
    text: notice.body,
    sourceUrl: notice.url ?? COLUMN_SEARCH_URL,
  };
}

/**
 * Parses `mopublicnotices.com` ASPX `GridView1` search-result list HTML into `MoRawNotice` rows.
 * Reads ONLY the list previews without ever requesting CAPTCHA-protected `Details.aspx` pages.
 */
export function parseMoAspxListHtml(
  html: string,
  sourceUrl: string = MO_PRESS_LIST_URL,
): readonly MoRawNotice[] {
  const gridIdx = html.indexOf('GridView1');
  if (gridIdx < 0) return [];
  const slice = html.slice(gridIdx);
  const $ = load(slice);
  $('script, style').remove();
  const rawText = $.root()
    .text()
    .replace(/\u00a0/gu, ' ')
    .replace(/[ \t]+/gu, ' ')
    .replace(/\s*\n\s*/gu, '\n');

  const chunks = rawText.split(/click\s+'view'\s+to\s+open\s+the\s+full\s+text\./iu);
  const out: MoRawNotice[] = [];
  const dayRe = /((?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,\s+[A-Za-z]+\s+\d{1,2},\s+\d{4})/u;

  for (const chunk of chunks.slice(0, -1)) {
    const match = dayRe.exec(chunk);
    if (!match) continue;
    const before = chunk.slice(0, match.index).trim();
    const paperLines = before
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
    const newspaper = paperLines.at(-1) ?? 'Missouri Newspaper';
    const publishedDate = parseMonthDayYear(match[1] ?? '');
    const preview = collapseWhitespace(chunk.slice(match.index + match[0].length));
    if (preview === '') continue;
    out.push({
      source: 'mo_aspx_list',
      noticeId: null,
      newspaper,
      countyHint: null,
      publishedDate,
      text: preview,
      sourceUrl,
    });
  }
  return out;
}

/** Parses English dollar word phrases up to 999 (e.g. "fifty", "twenty-five", "one hundred"). */
function parseEnglishDollarWords(raw: string): number | null {
  const tokens = raw
    .toLowerCase()
    .replace(/[-–—]/gu, ' ')
    .replace(/\band\b/gu, ' ')
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  for (const token of tokens) {
    if (token === 'hundred') {
      current = (current === 0 ? 1 : current) * 100;
      continue;
    }
    const val = NUMBER_WORDS[token];
    if (val === undefined) return null;
    current += val;
  }
  total += current;
  return total >= 0 ? total : null;
}

function parseDollarStringToCents(raw: string): number | null {
  const cleaned = raw.replace(/,/gu, '').trim();
  // Reject 3+ decimal digits (e.g. "$162.291, RSMO" OCR artifact for "§162.291").
  if (!/^\d+(?:\.\d{1,2})?$/u.test(cleaned)) return null;
  const amount = Number(cleaned);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const cents = Math.round(amount * 100);
  if (cents > MAX_PLAUSIBLE_FILING_FEE_CENTS) return null;
  return cents;
}

const FEE_WORD_PHRASE =
  '(?:(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)(?:[\\s-]+(?:one|two|three|four|five|six|seven|eight|nine|ten|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)){0,3})';

const DOLLAR_NUM_STRICT = '\\$\\s*(\\d+(?:,\\d{3})*(?:\\.\\d{1,2})?)(?!\\.\\d|\\d)';

/**
 * Extracts the candidate filing fee in cents (`fee_cents`) from Missouri notice text.
 * Returns `0` when the notice explicitly states there is no filing fee, a positive integer in
 * cents when a filing fee dollar amount is printed, and `null` when no filing fee is stated.
 * Guards against non-filing dollar/fee mentions such as board compensation, tax levies,
 * municipal user fees, ethics commission fines, fee-office tax boilerplate, and OCR'd statute
 * section symbols (such as "$162.291, RSMO").
 */
export function extractMoFilingFeeCents(text: string): number | null {
  // Explicit zero-fee statements ("There are no filing fees.", "No filing fees required.")
  if (
    /\b(?:there\s+(?:is|are)\s+)?no\s+(?:candidate\s+|candidacy\s+)?filing\s+fees?(?:\s+(?:is|are|will\s+be)?\s*(?:required|charged|assessed))?\b/iu.test(
      text,
    ) ||
    /\bfiling\s+fee\s*(?:is|shall\s+be|:|of)?\s*(?:none|zero|\$0(?:\.00)?)\b/iu.test(text)
  ) {
    return 0;
  }

  // Pattern 1: "filing fee ... $25.00" (including "filing fee of one hundred dollars ($100.00)",
  // "The filing fee for each elective office shall be $25.00", "Filing Fee of $5.00", "Filing fee is $3.00")
  const afterFeeRe = new RegExp(
    `\\b(?:candidate\\s+|candidacy\\s+)?filing\\s+fee\\b[^.;\\n]{0,75}?${DOLLAR_NUM_STRICT}`,
    'iu',
  );
  const afterMatch = afterFeeRe.exec(text);
  if (afterMatch?.[1]) {
    const cents = parseDollarStringToCents(afterMatch[1]);
    if (cents !== null) return cents;
  }

  // Pattern 2: "$5 filing fee", "five dollar ($5) filing fee", "one hundred ($100.00) dollar filing fee",
  // "Ten ($10.00) dollar filing fee"
  const beforeFeeDollarRe = new RegExp(
    `${DOLLAR_NUM_STRICT}\\)?\\s*(?:[-–—]?\\s*dollars?\\s*)?(?:candidate\\s+|candidacy\\s+)?filing\\s+fee\\b`,
    'iu',
  );
  const beforeDollarMatch = beforeFeeDollarRe.exec(text);
  if (beforeDollarMatch?.[1]) {
    const cents = parseDollarStringToCents(beforeDollarMatch[1]);
    if (cents !== null) return cents;
  }

  // Pattern 3: Word-only amount before "filing fee" (e.g. "A fifty dollar filing fee is required")
  const beforeFeeWordsRe = new RegExp(
    `\\b(${FEE_WORD_PHRASE})[\\s-]+dollars?\\s+(?:candidate\\s+|candidacy\\s+)?filing\\s+fee\\b`,
    'iu',
  );
  const beforeWordsMatch = beforeFeeWordsRe.exec(text);
  if (beforeWordsMatch?.[1]) {
    const dollars = parseEnglishDollarWords(beforeWordsMatch[1]);
    if (dollars !== null) {
      const cents = dollars * 100;
      if (cents <= MAX_PLAUSIBLE_FILING_FEE_CENTS) return cents;
    }
  }

  // Pattern 4: Word-only amount after "filing fee" (e.g. "a filing fee of fifty dollars")
  const afterFeeWordsRe = new RegExp(
    `\\b(?:candidate\\s+|candidacy\\s+)?filing\\s+fee\\s+(?:of|is|shall\\s+be|in\\s+the\\s+amount\\s+of)\\s+(${FEE_WORD_PHRASE})\\s+dollars?\\b`,
    'iu',
  );
  const afterWordsMatch = afterFeeWordsRe.exec(text);
  if (afterWordsMatch?.[1]) {
    const dollars = parseEnglishDollarWords(afterWordsMatch[1]);
    if (dollars !== null) {
      const cents = dollars * 100;
      if (cents <= MAX_PLAUSIBLE_FILING_FEE_CENTS) return cents;
    }
  }

  return null;
}

type CandidateMatch = {
  readonly kind: MoUnitKind;
  readonly name: string;
  readonly index: number;
};

const OMNIBUS_COUNTY_HEADING_RE =
  /\b(?:county\s+of\s+[A-Z][A-Za-z.' -]{1,30}|office\s+of\s+[^,\n]{1,40},?\s+[A-Z][A-Za-z.' -]{1,25}\s+County\s+Clerk|board\s+of\s+trustees\s+and\s+directors|following\s+political\s+subdivisions)\b/iu;

function cleanExtractedUnitName(raw: string): string {
  let cleaned = collapseWhitespace(raw);
  // Iteratively strip legal-notice boilerplate lead-ins that precede Missouri unit names.
  for (let pass = 0; pass < 4; pass += 1) {
    const before = cleaned;
    cleaned = cleaned
      .replace(
        /^.*?\b(?:(?:notice\s+)?is\s+here\s*by\s+given|is\s+given|given)\s+(?:to\s+(?:the\s+|all\s+)?(?:general\s+public|qualified\s+voters|patrons|residents)(?:\s+residing)?(?:\s+(?:in|of|within))?\s+|that\s+(?:an\s+election\s+will\s+be\s+held\s+(?:in|for)\s+|the\s+opening\s+file\s+date\s+for\s+)?)/iu,
        '',
      )
      .replace(
        /^.*?\b(?:(?:public|election|legal)\s+)?notice\s+(?:(?:of|for)\s+)?(?:(?:filing\s+)?deadline\s+for\s+)?(?:filing\s+(?:for|of)\s+)?(?:a\s+)?(?:declaration\s+of\s+candidacy\s+)?(?:for\s+)?(?:(?:20\d{2}\s+)?(?:annual\s+|general\s+|municipal\s+)?election\s+(?:(?:of|to|for|in)\s+)?)?/iu,
        '',
      )
      .replace(
        /^.*?\b(?:(?:20\d{2}\s+)?(?:annual\s+|general\s+|municipal\s+)?election|filing\s+deadline|to\s+elect\s+(?:the\s+)?(?:following\s+)?(?:officials?|officers?|directors?|trustees?|members?|commissioners?)|as\s+the\s+filing\s+dates?\s+for\s+(?:those\s+)?patrons|candidates?\s+must\s+file\s+in\s+person|public\s+that\s+the\s+opening\s+file\s+date|(?:one|two|three|four|six)\s+years)\s+(?:of|for|at|in|to)\s+/iu,
        '',
      )
      .replace(
        /^.*?\b(?:board\s+of\s+(?:directors?|education|trustees?)(?:\s+positions?)?|(?:office|position|seat)s?\s+of\s+(?:sub-?district\s+)?(?:directors?|trustees?|commissioners?)|(?:(?:one|two|three|four|five|six|\d+)\s+)?(?:sub-?district\s+)?(?:directors?|trustees?|commissioners?)|qualified\s+voters(?:\s+residing)?|candidates?\s+for\s+(?:the\s+)?(?:office\s+of\s+)?|declaration\s+of\s+candidacy(?:\s+for)?)\s+(?:(?:of|for)\s+sub-?district\s+(?:no\.?\s*)?#?\d+\s+)?(?:of|for|in|within)\s+/iu,
        '',
      )
      .replace(
        /^(?:declaration\s+of\s+candidacy\s+|election\s+(?:of|to|for|in)\s+|filing\s+(?:for|of)\s+|deadline\s+(?:for|of)\s+|sub-?district\s+(?:no\.?\s*)?#?\d+\s+(?:of|for)\s+|\d+\s+of\s+|in\s+|for\s+|of\s+|to\s+|at\s+|the\s+|a\s+|an\s+)/iu,
        '',
      )
      .replace(/[,:;.-]+$/u, '');
    cleaned = collapseWhitespace(cleaned);
    if (cleaned === before) break;
  }
  return cleaned;
}

function findUnitCandidatesInSlice(slice: string): readonly CandidateMatch[] {
  const patterns: readonly { readonly kind: MoUnitKind; readonly re: RegExp }[] = [
    {
      kind: 'transportation',
      re: /\b((?:the\s+)?[A-Za-z0-9][A-Za-z0-9.' -]{1,65}?\s+transportation\s+(?:development\s+)?district)\b/giu,
    },
    {
      kind: 'fire',
      re: /\b([A-Za-z0-9][A-Za-z0-9.' -]{1,50}?\s+fire\s+(?:and\s+rescue\s+)?protection\s+district)\b/giu,
    },
    {
      kind: 'ambulance',
      re: /\b([A-Za-z0-9][A-Za-z0-9.' -]{1,50}?\s+ambulance\s+district)\b/giu,
    },
    {
      kind: 'road',
      re: /\b([A-Za-z0-9][A-Za-z0-9.' -]{1,50}?\s+(?:special\s+)?road\s+district(?:\s*(?:no\.?\s*|#)?\d+)?)\b/giu,
    },
    {
      kind: 'water',
      re: /\b((?:[A-Za-z0-9][A-Za-z0-9.' -]{1,50}?\s+)?(?:public\s+)?water\s+supply\s+dist(?:rict)?\.?(?:\s*(?:no\.?\s*|#)?\d+)?)\b/giu,
    },
    {
      kind: 'hospital',
      re: /\b([A-Za-z0-9][A-Za-z0-9.' -]{1,50}?\s+hospital\s+district)\b/giu,
    },
    {
      kind: 'school',
      re: /\b((?:School|SCHOOL)\s+(?:District|DISTRICT)\s+(?:of|OF)\s+[A-Z][A-Za-z.'-]+(?:[ \t]+[A-Z][A-Za-z.'-]+){0,2})\b/gu,
    },
    {
      kind: 'school',
      re: /\b([A-Za-z0-9][A-Za-z0-9.' -]{1,55}?\s+(?:r-[ivx0-9]+|c-\d+|reorganized|public)?\s*school\s+district)\b/giu,
    },
    {
      kind: 'twp',
      re: /\b([A-Z][A-Za-z.'-]+(?:[ \t]+[A-Z][A-Za-z.'-]+){0,3})[ \t]+Township\b/gu,
    },
    {
      kind: 'twp',
      re: /\b([A-Z][A-Z.'-]+(?:[ \t]+[A-Z][A-Z.'-]+){0,3})[ \t]+TOWNSHIP\b/gu,
    },
    {
      kind: 'muni',
      re: /\b(?:city|town|village)\s+of\s+((?:(?:St|Ste|Mt)\.\s+)?[A-Za-z][A-Za-z.' -]{1,40}?)(?=\s*(?:,|(?<!\b(?:St|Ste|Mt))\.|;|\bthat\b|\bwill\b|\bshall\b|\bhereby\b|\bis\b|\baccepts?\b|\bcandidate\b|\bfiling\b|\bgeneral\b|\bmunicipal\b|\belection\b|\bboard\b|\bmissouri\b|\bmo\b|\bbetween\b|\bon\b|\bcity\s+clerk\b|\bnotice\b|\bmonday\b|\btuesday\b|\bwednesday\b|\bthursday\b|\bfriday\b|\bbeginning\b|\n|$))/giu,
    },
    {
      kind: 'muni',
      re: /\b([A-Z][A-Za-z.'-]+(?:[ \t]+[A-Z][A-Za-z.'-]+){0,2})[ \t]+City[ \t]+Council\b/gu,
    },
    {
      kind: 'special',
      re: /\b([A-Za-z0-9][A-Za-z0-9.' -]{1,50}?\s+(?:nursing\s+home|library|sewer|levee|watershed|park|community\s+improvement)\s+district)\b/giu,
    },
  ];

  const found: CandidateMatch[] = [];
  for (const entry of patterns) {
    for (const m of slice.matchAll(entry.re)) {
      const raw = m[1];
      if (!raw) continue;
      // Avoid matching a city/place inside a mailing address ("located at 123 Main, City of ...").
      const before = slice.slice(Math.max(0, m.index - 45), m.index).toLowerCase();
      if (
        entry.kind === 'muni' &&
        /\b(?:located\s+at|file\s+at|delivered\s+to|address|street|ave|blvd|road|hwy|pkwy)\b/u.test(
          before,
        )
      ) {
        continue;
      }
      const candidate = cleanExtractedUnitName(raw);
      if (candidate === '' || GARBAGE_UNIT_NAME_RE.test(candidate)) continue;
      if (normalizeUnitToken(candidate).length < 3 && entry.kind !== 'water') continue;
      if (
        entry.kind === 'water' &&
        !/\d/u.test(candidate) &&
        normalizeUnitToken(candidate).length < 3
      )
        continue;
      found.push({ kind: entry.kind, name: candidate, index: m.index });
    }
  }

  return found.sort((a, b) => a.index - b.index);
}

function isMultiUnitCountyOmnibus(text: string): boolean {
  const lead = text.slice(0, 500);
  if (!OMNIBUS_COUNTY_HEADING_RE.test(lead)) return false;
  const bodyMatches = findUnitCandidatesInSlice(text);
  const distinctKeys = new Set(bodyMatches.map((m) => `${m.kind}|${normalizeUnitToken(m.name)}`));
  return distinctKeys.size >= 3;
}

function extractBodyCandidate(text: string): {
  readonly kindHint: MoUnitKind | null;
  readonly name: string | null;
  readonly countyFromText: string | null;
  readonly isOmnibus: boolean;
} {
  const countyMatches = [
    ...text.matchAll(
      /\b([A-Za-z][A-Za-z.']+(?:\s+[A-Za-z][A-Za-z.']+)?(?:\s+and\s+[A-Za-z][A-Za-z.']+(?:\s+[A-Za-z][A-Za-z.']+)?)?)\s+Count(?:y|ies),?\s*(?:Missouri|MO)\b/giu,
    ),
  ];
  const countyFromText = countyMatches[0]?.[1] ?? null;

  if (isMultiUnitCountyOmnibus(text)) {
    return { kindHint: null, name: null, countyFromText, isOmnibus: true };
  }

  // Match the owning unit in the notice heading/opening lines first so a district notice naming
  // the city of its filing office never attaches to that city.
  const headingSlice = text.slice(0, 400);
  const headingCandidates = findUnitCandidatesInSlice(headingSlice);
  if (headingCandidates.length > 0) {
    // Prefer a non-municipal special/school/township unit if one appears near the top heading
    // alongside a city mention (e.g. "Fire Protection District ... Monroe City").
    const nonMuniInHeading = headingCandidates.find((c) => c.kind !== 'muni' && c.index <= 260);
    const chosen =
      nonMuniInHeading !== undefined &&
      (headingCandidates[0]?.kind !== 'muni' ||
        nonMuniInHeading.index <= headingCandidates[0].index + 40)
        ? nonMuniInHeading
        : headingCandidates[0];
    if (chosen) {
      return { kindHint: chosen.kind, name: chosen.name, countyFromText, isOmnibus: false };
    }
  }

  const fullCandidates = findUnitCandidatesInSlice(text);
  const first = fullCandidates[0];
  if (first) {
    return { kindHint: first.kind, name: first.name, countyFromText, isOmnibus: false };
  }

  return { kindHint: null, name: null, countyFromText, isOmnibus: false };
}

function matchCensusUnit(
  candidateName: string | null,
  kindHint: MoUnitKind | null,
  countyHint: string | null,
  units: readonly MoCensusUnit[],
):
  | { readonly status: 'matched'; readonly unit: MoCensusUnit }
  | { readonly status: 'invalid' | 'unmatched' | 'ambiguous' } {
  if (candidateName === null || collapseWhitespace(candidateName) === '') {
    return { status: 'invalid' };
  }
  const trimmed = collapseWhitespace(candidateName);
  if (GARBAGE_UNIT_NAME_RE.test(trimmed)) {
    return { status: 'invalid' };
  }
  const targetNorm = normalizeUnitToken(trimmed);
  if (targetNorm.length < 3) return { status: 'invalid' };

  const countyHints = parseMoCountyHints(countyHint);

  let candidates = units.filter((u) => {
    if (kindHint !== null && u.kind !== kindHint) return false;
    return normalizeUnitToken(u.name) === targetNorm;
  });

  if (countyHints.length > 0 && candidates.length > 1) {
    const countyFiltered = candidates.filter((u) => {
      const unitCounty = normalizeSingleCounty(u.county);
      return unitCounty !== null && countyHints.includes(unitCounty);
    });
    if (countyFiltered.length > 0) candidates = countyFiltered;
  } else if (countyHints.length > 0 && candidates.length === 1) {
    // Reject cross-county false positive when county is known and conflicts with every hint.
    const only = candidates[0];
    const unitCounty = only ? normalizeSingleCounty(only.county) : null;
    if (unitCounty !== null && !countyHints.includes(unitCounty)) {
      return { status: 'unmatched' };
    }
  }

  if (candidates.length === 1 && candidates[0]) {
    return { status: 'matched', unit: candidates[0] };
  }
  if (candidates.length > 1) {
    return { status: 'ambiguous' };
  }
  return { status: 'unmatched' };
}

function parseNumberWordOrDigit(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/[()]/gu, '').trim().toLowerCase();
  if (/^\d{1,2}$/u.test(cleaned)) return Number(cleaned);
  return NUMBER_WORDS[cleaned] ?? null;
}

function extractSeats(text: string): readonly MoExtractedSeat[] {
  const seats: MoExtractedSeat[] = [];
  const seen = new Set<string>();

  const pushSeat = (seat: MoExtractedSeat): void => {
    const key = `${seat.officeTitle.toLowerCase()}|${seat.wardOrDistrict ?? ''}|${String(seat.termYears ?? '')}|${String(seat.isShortTerm)}`;
    if (seen.has(key)) return;
    seen.add(key);
    seats.push(seat);
  };

  // Pattern 1: "one (1) Alderman from each of Wards 1, 2, 3, and 4 for a two-year term"
  const multiWardRe =
    /\b(?<count>one|two|three|\d+)\s*(?:\(\d+\))?\s+(?<title>alder(?:man|men|person|persons)|council\s*(?:member|man|woman|person)s?|trustees?|directors?)\s+(?:from|in|for)\s+(?:each\s+of\s+)?(?:election\s+)?(?:wards?|sub-?districts?|districts?)\s*#?\s*(?<wards>\d+(?:\s*,\s*#?\d+)*(?:\s*,?\s*(?:and|&)\s*#?\d+)?)(?:[^.;\n]{0,60}?(?<term>one|two|three|four|six|\d+)[\s-]*year\s+(?<unexp>unexpired\s+|short\s+)?term)?/giu;
  for (const m of text.matchAll(multiWardRe)) {
    const count = parseNumberWordOrDigit(m.groups?.['count']) ?? 1;
    const title = collapseWhitespace(m.groups?.['title'] ?? 'Alderman');
    const termYears = parseNumberWordOrDigit(m.groups?.['term']);
    const isShortTerm = Boolean(m.groups?.['unexp']);
    const labelPrefix = /sub-?district/iu.test(m[0])
      ? 'Sub-District'
      : /district/iu.test(m[0])
        ? 'District'
        : 'Ward';
    const wardNums = (m.groups?.['wards'] ?? '').match(/\d+/gu) ?? [];
    for (const ward of wardNums) {
      pushSeat({
        officeTitle: title,
        seatCount: count,
        wardOrDistrict: `${labelPrefix} ${ward}`,
        termYears,
        isShortTerm,
      });
    }
  }

  // Pattern 2: Individual seat/office clauses with optional ward/district, count, term, and unexpired/short-term marker
  const seatClauseRe =
    /\b(?:(?<count>one|two|three|four|five|six|\d+)\s*(?:\(\d+\))?\s+)?(?<title>mayor|alder(?:man|men|woman|person|persons)|council\s*(?:member|man|woman|person|position)s?|trustees?|board\s+of\s+education\s+members?|school\s+board\s+(?:member|director)s?|board\s+members?|directors?|commissioners?|collector|marshal|city\s+clerk|board\s+clerk|clerk|treasurer|trustee\s+and\s+ex[-\s]officio\s+collector)\b(?:\s+(?:position|seat)s?)?(?:\s*[-–—,]\s*|\s+(?:for|from|in)\s+|\s+)?(?:(?<ward>(?:ward|sub-?district|district|zone)\s*#?\s*(?:\d+[A-Za-z]?|one|two|three|four|five|six|first|second|third|fourth)|(?:first|second|third|fourth)\s+ward|at[\s-]*large))?(?:[^.;\n]{0,110}?(?:(?<term1>one|two|three|four|six|\d+)\s*(?:\(\d+\))?[\s-]*year\s+(?<unexp1>unexpired\s+|short\s+|partial\s+)?term|term\s+of\s+(?<term3>one|two|three|four|six|\d+)\s*(?:\(\d+\))?\s*years?|(?<unexp2>unexpired|short)\s+term\s+of\s+(?<term2>one|two|three|four|\d+)\s*(?:\(\d+\))?\s*years?))?/giu;

  for (const m of text.matchAll(seatClauseRe)) {
    const titleRaw = collapseWhitespace(m.groups?.['title'] ?? '');
    if (titleRaw === '') continue;
    const count = parseNumberWordOrDigit(m.groups?.['count']) ?? 1;
    const ward = m.groups?.['ward'] ? collapseWhitespace(m.groups['ward']) : null;
    const termYears =
      parseNumberWordOrDigit(m.groups?.['term1']) ??
      parseNumberWordOrDigit(m.groups?.['term2']) ??
      parseNumberWordOrDigit(m.groups?.['term3']);
    const isShortTerm = Boolean(m.groups?.['unexp1'] || m.groups?.['unexp2']);
    // Avoid spurious matches on "Office of the City Clerk" or "Township Clerk" filing-location phrases.
    const idx = m.index;
    const before = text.slice(Math.max(0, idx - 36), idx).toLowerCase();
    if (
      /\b(?:office\s+of\s+(?:the\s+)?|file\s+with\s+(?:the\s+)?|filed\s+with\s+(?:the\s+)?|contact\s+(?:the\s+)?|at\s+the\s+|township\s+|city\s+clerk\s+of\s+|county\s+)$/u.test(
        before,
      ) &&
      /clerk/iu.test(titleRaw)
    ) {
      continue;
    }
    if (
      /\b(?:office\s+of\s+(?:the\s+)?|file\s+with\s+(?:the\s+)?|filed\s+with\s+(?:the\s+)?|contact\s+(?:the\s+)?|at\s+the\s+)$/u.test(
        before,
      )
    ) {
      continue;
    }
    // Avoid duplicating multi-ward clauses already expanded by Pattern 1.
    const afterTitle = text.slice(idx, idx + m[0].length + 45);
    if (
      /\b(?:from|in|for)\s+(?:each\s+of\s+)?(?:election\s+)?(?:wards?|sub-?districts?|districts?)\s*#?\s*\d+\s*(?:,\s*#?\d+|,?\s*(?:and|&)\s*#?\d+)/iu.test(
        afterTitle,
      )
    ) {
      continue;
    }
    if (ward === null && termYears === null && !m.groups?.['count'] && !isShortTerm) {
      // Require at least one structural qualifier (count, ward, term, or short-term) unless Mayor.
      if (!/^mayor$/iu.test(titleRaw)) continue;
    }
    pushSeat({
      officeTitle: titleRaw,
      seatCount: count,
      wardOrDistrict: ward,
      termYears,
      isShortTerm,
    });
  }

  return seats;
}

function extractPlaceToFile(text: string): MoPlaceToFile | null {
  const placeMatch =
    /\b(?:file|filed|filing|declarations?\s+of\s+candidacy\s+(?:will\s+be\s+|may\s+be\s+|shall\s+be\s+)?(?:accepted|received|filed|made))\s+(?:in\s+person\s+)?(?:at|with)\s+(?:the\s+)?(?<place>[^.;\n]{4,120})/iu.exec(
      text,
    );
  if (!placeMatch?.groups?.['place']) return null;
  const location = collapseWhitespace(placeMatch.groups['place']);
  if (location === '' || looksPersonal(location)) return null;

  const hoursMatch =
    /\b(\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)\s*(?:to|-|–|through|and)\s*\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)(?:[^.;\n]{0,40})?)/iu.exec(
      text,
    );
  const hours = hoursMatch?.[1] ? collapseWhitespace(hoursMatch[1]) : null;
  return { location, hours };
}

const NON_FILING_DATE_CONTEXT_RE =
  /\b(?:closed|holiday|holidays|winter\s+break|christmas\s+break|spring\s+break|inclement\s+weather|will\s+not\s+occur|not\s+be\s+open|not\s+accept|no\s+filing|withdraw(?:al)?|voter\s+registration|register\s+to\s+vote|ballot\s+order)\b/iu;

function isNonFilingDateContext(text: string, matchIndex: number): boolean {
  const windowStart = Math.max(0, matchIndex - 160);
  const prefix = text.slice(windowStart, matchIndex);
  const lastSentenceBreak = Math.max(
    prefix.lastIndexOf('.'),
    prefix.lastIndexOf(';'),
    prefix.lastIndexOf('\n'),
  );
  const sentencePrefix = lastSentenceBreak >= 0 ? prefix.slice(lastSentenceBreak + 1) : prefix;
  return NON_FILING_DATE_CONTEXT_RE.test(sentencePrefix);
}

function extractDates(text: string): {
  readonly electionDate: string | null;
  readonly filingOpenDate: string | null;
  readonly filingCloseDate: string | null;
} {
  let electionDate: string | null = null;
  const electionPatterns: readonly RegExp[] = [
    // "for the April 6, 2027, Municipal Election" / "in the April 6, 2027 election"
    new RegExp(
      `\\b(${DATE_TOKEN}),?\\s+(?:general\\s+|annual\\s+)?(?:municipal\\s+|school\\s+board\\s+)?election\\b`,
      'iu',
    ),
    // "Election Day is April 6, 2027"
    new RegExp(`\\belection\\s+day\\s+is\\s+${WEEKDAY_OPT}(${DATE_TOKEN})`, 'iu'),
    // "election will be held ... on Tuesday, April 6, 2027" / "election to be held on April 6, 2027"
    new RegExp(
      `\\b(?:general\\s+municipal\\s+|annual\\s+|municipal\\s+)?election\\s+(?:will\\s+be\\s+held|to\\s+be\\s+held|be\\s+held|held)[^.;\\n]{0,90}?(?:on\\s+)?${WEEKDAY_OPT}(${DATE_TOKEN})`,
      'iu',
    ),
    // "general municipal election on April 6, 2027" / "election within the District on April 6, 2027"
    new RegExp(
      `\\b(?:general\\s+municipal\\s+|annual\\s+|municipal\\s+|school\\s+board\\s+)?election(?:\\s+(?:within|in)\\s+[^.;\\n]{1,40})?\\s+on\\s+${WEEKDAY_OPT}(${DATE_TOKEN})`,
      'iu',
    ),
  ];
  for (const re of electionPatterns) {
    const m = re.exec(text);
    if (m?.[1]) {
      electionDate = parseMonthDayYear(m[1]);
      if (electionDate !== null) break;
    }
  }

  let filingOpenDate: string | null = null;
  let filingCloseDate: string | null = null;

  // Priority 0: Side-by-side two-column table headers ("OPENING DATE FOR FILING: CLOSING DATE FOR FILING:
  // TUESDAY, DECEMBER 15, 2026 TUESDAY, JANUARY 5, 2027").
  const pairedHeadersRe = new RegExp(
    `\\bopening\\s+date(?:\\s+for\\s+(?:candidate\\s+)?filing)?\\s*:\\s*closing\\s+date(?:\\s+for\\s+(?:candidate\\s+)?filing)?\\s*:\\s*(?:${TIME_CLAUSE}[.,\\s]*(?:on\\s+)?)?${WEEKDAY_OPT}(${DATE_TOKEN})(?:[,\\s]*(?:at\\s+)?${TIME_CLAUSE})?\\s+(?:${TIME_CLAUSE}[.,\\s]*(?:on\\s+)?)?${WEEKDAY_OPT}(${DATE_TOKEN})`,
    'iu',
  );
  const pairedMatch = pairedHeadersRe.exec(text);
  if (pairedMatch?.[1] && pairedMatch[2]) {
    const openParsed = parseMonthDayYear(pairedMatch[1]);
    const closeParsed = parseMonthDayYear(pairedMatch[2]);
    if (openParsed !== null && closeParsed !== null) {
      filingOpenDate = openParsed;
      filingCloseDate = closeParsed;
    }
  }

  // Priority 1: Explicit labeled filing open/close lines (e.g. "Candidate Filing Opens:",
  // "Opening Date for Filing:", "First Day for Candidate Filing:", "Closing Date for Filing:").
  if (filingOpenDate === null) {
    const explicitOpenRe = new RegExp(
      `\\b(?:(?:candidate\\s+)?filing\\s+opens?|opening\\s+date(?:\\s+for\\s+(?:candidate\\s+)?filing)?|first\\s+day\\s+(?:for|of|to)\\s+(?:candidate\\s+)?filing)\\s*:\\s*(?:${TIME_CLAUSE}[.,\\s]*(?:on\\s+)?)?${WEEKDAY_OPT}(${DATE_TOKEN})`,
      'giu',
    );
    for (const m of text.matchAll(explicitOpenRe)) {
      if (isNonFilingDateContext(text, m.index)) continue;
      if (m[1]) {
        const parsed = parseMonthDayYear(m[1]);
        if (parsed !== null) {
          filingOpenDate = parsed;
          break;
        }
      }
    }
  }

  if (filingCloseDate === null) {
    const explicitCloseRe = new RegExp(
      `\\b(?:(?:candidate\\s+)?filing\\s+closes?|closing\\s+date(?:\\s+for\\s+(?:candidate\\s+)?filing)?|last\\s+day\\s+(?:for|of|to)\\s+(?:candidate\\s+)?filing|(?:final\\s+)?deadline\\s+(?:for\\s+filing|to\\s+file))\\s*(?::|shall\\s+be|is)\\s*(?:at\\s+)?(?:${TIME_CLAUSE}[.,\\s]*(?:on\\s+)?)?${WEEKDAY_OPT}(${DATE_TOKEN})`,
      'giu',
    );
    for (const m of text.matchAll(explicitCloseRe)) {
      if (isNonFilingDateContext(text, m.index)) continue;
      if (m[1]) {
        const parsed = parseMonthDayYear(m[1]);
        if (parsed !== null) {
          filingCloseDate = parsed;
          break;
        }
      }
    }
  }

  // Priority 2: Range patterns capture both opening and closing dates in one span when printed
  // together, skipping holiday closures, winter breaks, and withdrawal/registration clauses.
  if (filingOpenDate === null || filingCloseDate === null) {
    const rangePatterns: readonly RegExp[] = [
      // "open from and after Tuesday, December 15th, 2026, at 8:00 a.m. and continue to be open until Tuesday, January 5th, 2027"
      new RegExp(
        `\\bopen\\s+from\\s+and\\s+after\\s+${WEEKDAY_OPT}(${DATE_TOKEN})[^;\\n]{0,75}?(?:continue\\s+to\\s+be\\s+open\\s+)?(?:until|through|thru)\\s+${WEEKDAY_OPT}(${DATE_TOKEN})`,
        'giu',
      ),
      // "beginning at 8:00 a.m. on December 10, 2026, through 5:00 p.m. on January 7, 2027"
      // "starting at 8:00 a.m., TUESDAY, DECEMBER 15, 2026, and ending at 5:00 p.m., TUESDAY, JANUARY 5, 2027"
      // "opens on Tue, Dec 15, 2026, at 8 AM and closes on Tue, Jan 5, 2027, at 5 PM"
      // "between 8:00 a.m. Tuesday, December 15, 2026 and 5:00 p.m. Tuesday, January 5, 2027"
      new RegExp(
        `\\b(?:begin(?:s|ning)?|open(?:s|ing)?|start(?:s|ing)?|commenc(?:e|es|ing)|file\\s+between|between|from)\\s+(?:(?:on|at)\\s+)?(?:${TIME_CLAUSE}[.,\\s]*(?:on\\s+)?)?${WEEKDAY_OPT}(${DATE_TOKEN})(?:[,\\s]*(?:at\\s+)?${TIME_CLAUSE})?\\s*,?\\s*(?:and\\s+(?:will\\s+)?(?:end(?:s|ing)?|close(?:s|ing)?|continue\\s+(?:to\\s+be\\s+open\\s+)?until)|through|thru|until|to|and|[-–—])\\s+(?:(?:on|at)\\s+)?(?:${TIME_CLAUSE}[.,\\s]*(?:on\\s+)?)?${WEEKDAY_OPT}(${DATE_TOKEN})`,
        'giu',
      ),
      // "commencing on December 15, 2026 between the hours of 8:00 a.m. to 5:00 p.m. until January 5, 2027"
      new RegExp(
        `\\b(?:commenc(?:e|es|ing)|begin(?:s|ning)?|open(?:s|ing)?)\\s+(?:on\\s+)?${WEEKDAY_OPT}(${DATE_TOKEN})[^.;\\n]{0,65}?\\b(?:until|through|thru)\\s+${WEEKDAY_OPT}(${DATE_TOKEN})`,
        'giu',
      ),
      // "as of 8:00 a.m.., December 15, 2026, open filing until January 26, 2027"
      new RegExp(
        `\\bas\\s+of\\s+(?:${TIME_CLAUSE}[.,\\s]*)?(${DATE_TOKEN})[^.;\\n]{0,40}?(?:until|through|to)\\s+${WEEKDAY_OPT}(${DATE_TOKEN})`,
        'giu',
      ),
      // "filing for ... are December 15, 2026 through January 26, 2027"
      new RegExp(
        `\\bfiling(?:\\s+dates?|\\s+period)?[^.;\\n]{0,60}?(?:are|is|will\\s+be)(?:\\s+from)?\\s+${WEEKDAY_OPT}(${DATE_TOKEN})\\s*(?:through|thru|to|until|[-–—])\\s*${WEEKDAY_OPT}(${DATE_TOKEN})`,
        'giu',
      ),
    ];
    for (const re of rangePatterns) {
      let matched = false;
      for (const m of text.matchAll(re)) {
        if (isNonFilingDateContext(text, m.index)) continue;
        // Guard against bare "from <DATE> through <DATE>" inside office-hours or holiday clauses
        // when the matched text itself contains a closed/holiday marker.
        if (NON_FILING_DATE_CONTEXT_RE.test(m[0])) continue;
        if (m[1] && m[2]) {
          const openParsed = parseMonthDayYear(m[1]);
          const closeParsed = parseMonthDayYear(m[2]);
          if (openParsed !== null && closeParsed !== null) {
            if (filingOpenDate === null) filingOpenDate = openParsed;
            if (filingCloseDate === null) filingCloseDate = closeParsed;
            matched = true;
            break;
          }
        }
      }
      if (matched) break;
    }

    // Split holiday-break office schedules (e.g. "open for filing beginning Dec 15 through Dec 18 ...
    // also be open for filing on Jan 4 ... and Jan 5" or "Filing will resume at 8:00 AM on Jan 5"):
    // extend a December close to the later explicitly listed January filing date.
    if (filingCloseDate !== null && filingCloseDate.slice(5, 7) === '12') {
      const resumeRe =
        /\b(?:also\s+(?:be\s+)?open\s+for\s+filing|filing\s+will\s+resume)[^\n;]{0,180}/giu;
      for (const m of text.matchAll(resumeRe)) {
        const segmentDates = [...m[0].matchAll(new RegExp(DATE_TOKEN, 'giu'))]
          .map((d) => parseMonthDayYear(d[0]))
          .filter((d): d is string => d !== null);
        const latest = segmentDates.sort().at(-1);
        if (latest !== undefined && latest > filingCloseDate) {
          filingCloseDate = latest;
        }
      }
    }
  }

  // Priority 3: Standalone opening date patterns (skipping holiday/non-filing contexts).
  if (filingOpenDate === null) {
    const openRe = new RegExp(
      `\\b(?:first\\s+day\\s+(?:to\\s+file|of\\s+filing)[^.;\\n]{0,40}?(?:is|begins?)|opening\\s+date[^.;\\n]{0,95}?is(?:\\s+${TIME_CLAUSE})?(?:\\s+on)?|beginning\\s+(?:at\\s+${TIME_CLAUSE}[.,\\s]*)?on|filing\\s+(?:for\\s+[^.;\\n]{0,30}?)?(?:will\\s+)?(?:open|begin|start)s?(?:\\s+on)?|opens?(?:\\s+at\\s+${TIME_CLAUSE})?(?:\\s+on)?)\\s*${WEEKDAY_OPT}(${DATE_TOKEN})`,
      'giu',
    );
    for (const m of text.matchAll(openRe)) {
      if (isNonFilingDateContext(text, m.index)) continue;
      if (m[1]) {
        const parsed = parseMonthDayYear(m[1]);
        if (parsed !== null) {
          filingOpenDate = parsed;
          break;
        }
      }
    }
  }

  // Priority 4: Standalone closing date patterns (skipping withdrawal, registration, holiday clauses).
  if (filingCloseDate === null) {
    const closeRe = new RegExp(
      `\\b(?:closing\\s+date[^.;\\n]{0,40}?is(?:\\s+${TIME_CLAUSE})?(?:\\s+on)?|filing\\s+(?:will\\s+)?(?:close|end)s?(?:\\s+(?:on|at\\s+${TIME_CLAUSE}\\s+on))?|filing\\s+will\\s+remain\\s+open\\s+(?:through|thru|until)|closes?(?:\\s+at\\s+${TIME_CLAUSE})?(?:\\s+on)?|(?:final\\s+)?deadline(?:\\s+to\\s+file|\\s+for\\s+filing)?(?:\\s+(?:is|shall\\s+be))?(?:\\s+(?:at\\s+)?${TIME_CLAUSE})?(?:\\s+on)?|last\\s+day\\s+(?:to\\s+file|of\\s+filing)[^.;\\n]{0,35}?(?:is|on)|no\\s+later\\s+than(?:\\s+${TIME_CLAUSE})?(?:\\s+on)?)\\s*${WEEKDAY_OPT}(${DATE_TOKEN})`,
      'giu',
    );
    for (const m of text.matchAll(closeRe)) {
      if (isNonFilingDateContext(text, m.index)) continue;
      if (m[1]) {
        const parsed = parseMonthDayYear(m[1]);
        if (parsed !== null) {
          filingCloseDate = parsed;
          break;
        }
      }
    }
  }

  return { electionDate, filingOpenDate, filingCloseDate };
}

/**
 * Extracts verified Missouri election filing facts (filing fee `feeCents`, seats, wards,
 * regular/short terms, place and hours to file, and custom opening/closing dates) from one ASPX
 * list preview or Column full-text notice.
 */
export function extractMoFilingNotice(
  notice: MoRawNotice,
  opts: {
    readonly censusUnits: readonly MoCensusUnit[];
    /** Expected election year (e.g. `2027`); notices naming a prior year are rejected as stale. */
    readonly targetElectionYear: number;
  },
): MoNoticeExtractionResult {
  const { text: cleaned, strippedCount } = scrubMoNoticePii(notice.text);
  const truncatedAtLimit =
    notice.source === 'column_api' && notice.text.length >= COLUMN_TEXT_LIMIT - 20;

  if (
    (notice.noticeType !== undefined &&
      notice.noticeType !== null &&
      NON_ELECTION_NOTICE_TYPE_RE.test(notice.noticeType)) ||
    FORECLOSURE_OR_NON_ELECTION_RE.test(cleaned) ||
    !FILING_ELECTION_SIGNAL_RE.test(cleaned)
  ) {
    return {
      accepted: false,
      reason: 'non_election_notice',
      detail: 'Notice is not a Missouri candidate filing or municipal/district election notice.',
      candidateUnitName: null,
      strippedPiiCount: strippedCount,
    };
  }

  const extractedDates = extractDates(cleaned);
  const { electionDate } = extractedDates;
  if (electionDate !== null) {
    const elecYear = Number(electionDate.slice(0, 4));
    if (elecYear < opts.targetElectionYear) {
      return {
        accepted: false,
        reason: 'stale_election_year',
        detail: `Notice prints election date ${electionDate}, prior to target election year ${String(opts.targetElectionYear)}.`,
        candidateUnitName: null,
        strippedPiiCount: strippedCount,
      };
    }
  }

  // Reject chronologically impossible typo dates (e.g. a newspaper printing "December 15, 2027"
  // or "January 5, 2025" for an April 6, 2027 election).
  const minPlausibleFilingDate = `${String(opts.targetElectionYear - 1)}-10-01`;
  let rawCloseDate = extractedDates.filingCloseDate;
  if (
    rawCloseDate !== null &&
    (rawCloseDate < minPlausibleFilingDate ||
      (electionDate !== null && rawCloseDate > electionDate))
  ) {
    rawCloseDate = null;
  }
  let filingOpenDate = extractedDates.filingOpenDate;
  if (
    filingOpenDate !== null &&
    (filingOpenDate < minPlausibleFilingDate ||
      (electionDate !== null && filingOpenDate > electionDate) ||
      (rawCloseDate !== null && filingOpenDate > rawCloseDate))
  ) {
    filingOpenDate = null;
  }

  const body = extractBodyCandidate(cleaned);
  if (body.isOmnibus) {
    return {
      accepted: false,
      reason: 'multi_unit_omnibus_notice',
      detail:
        'County omnibus notice lists multiple distinct districts and cannot be attributed to a single Census unit.',
      candidateUnitName: null,
      strippedPiiCount: strippedCount,
    };
  }

  const match = matchCensusUnit(
    body.name,
    body.kindHint,
    notice.countyHint ?? body.countyFromText,
    opts.censusUnits,
  );
  if (match.status !== 'matched') {
    const reason: MoNoticeRejectionReason =
      match.status === 'invalid'
        ? 'invalid_unit_name'
        : match.status === 'ambiguous'
          ? 'ambiguous_census_unit'
          : 'unmatched_census_unit';
    return {
      accepted: false,
      reason,
      detail: `Notice body name (${body.name ?? 'none'}) failed strict Missouri Census unit matching (${match.status}).`,
      candidateUnitName: body.name,
      strippedPiiCount: strippedCount,
    };
  }

  const seats = extractSeats(cleaned);
  const placeToFile = extractPlaceToFile(cleaned);
  const feeCents = extractMoFilingFeeCents(cleaned);
  const statutoryCloseDate = defaultMoClosingDate(electionDate, opts.targetElectionYear);

  // Townships printing the county certification deadline (such as January 26) must show the
  // earlier statutory filing close date (January 5 under RSMo 115.127.5) while keeping the
  // notice's printed date for auditability.
  const closingDateCappedToStatute =
    match.unit.kind === 'twp' && rawCloseDate !== null && rawCloseDate > statutoryCloseDate;
  const effectiveCloseDate = closingDateCappedToStatute ? statutoryCloseDate : rawCloseDate;

  const customOpeningDate =
    filingOpenDate !== null && filingOpenDate.slice(5) !== MO_DEFAULT_OPENING_MMDD;
  const customClosingDate =
    effectiveCloseDate !== null && effectiveCloseDate !== statutoryCloseDate;

  return {
    accepted: true,
    fact: {
      textHash: hashMoNoticeText(cleaned),
      source: notice.source,
      sourceUrl: notice.sourceUrl,
      newspaper: notice.newspaper,
      publishedDate: notice.publishedDate,
      censusId: match.unit.censusId,
      unitKind: match.unit.kind,
      unitName: match.unit.name,
      county: match.unit.county,
      electionDate,
      filingOpenDate,
      filingCloseDate: effectiveCloseDate,
      noticeClosingDate: rawCloseDate,
      customOpeningDate,
      customClosingDate,
      closingDateCappedToStatute,
      feeCents,
      seats,
      placeToFile,
      truncatedAtLimit,
    },
    strippedPiiCount: strippedCount,
  };
}

/**
 * Selects the verified Missouri filing notice fact for one specific Census unit.
 * Strictly unit-scoped: a notice wins ONLY for its own unit (`fact.censusId === censusId`) and
 * never propagates to neighboring units, county peers, or state defaults.
 */
export function selectMoNoticeForUnit(
  censusId: string,
  facts: readonly MoFilingNoticeFact[],
): MoFilingNoticeFact | null {
  const matching = facts.filter((fact) => fact.censusId === censusId);
  if (matching.length === 0) return null;
  // Prefer the newest non-truncated notice that provides the richest filing facts.
  return (
    [...matching].sort((a, b) => {
      if (a.truncatedAtLimit !== b.truncatedAtLimit) return a.truncatedAtLimit ? 1 : -1;
      const scoreA =
        (a.filingCloseDate !== null ? 2 : 0) +
        (a.feeCents !== null ? 2 : 0) +
        (a.seats.length > 0 ? 1 : 0);
      const scoreB =
        (b.filingCloseDate !== null ? 2 : 0) +
        (b.feeCents !== null ? 2 : 0) +
        (b.seats.length > 0 ? 1 : 0);
      if (scoreA !== scoreB) return scoreB - scoreA;
      return (b.publishedDate ?? '').localeCompare(a.publishedDate ?? '');
    })[0] ?? null
  );
}

/**
 * Guards parsed ballot/candidate contests against two-column OCR run-together (seen in Andrew
 * County where a column break left Amazonia's mayor contest empty and merged its candidates into
 * the following Fillmore mayor contest). Stops any contest with zero candidate names together with
 * the immediately following contest.
 */
export function guardMergedColumnContests<T extends { readonly candidates: readonly string[] }>(
  contests: readonly T[],
): GuardedMoBallotContests<T> {
  const accepted: T[] = [];
  const stopped: StoppedMoBallotContest<T>[] = [];
  let previousWasEmpty = false;

  for (let i = 0; i < contests.length; i += 1) {
    const contest = contests[i];
    if (!contest) continue;
    const isEmpty = contest.candidates.length === 0;
    if (isEmpty) {
      stopped.push({ contest, index: i, reason: 'empty_contest_column_merge' });
      previousWasEmpty = true;
      continue;
    }
    if (previousWasEmpty) {
      stopped.push({ contest, index: i, reason: 'follows_empty_contest_column_merge' });
      previousWasEmpty = false;
      continue;
    }
    accepted.push(contest);
  }

  return { accepted, stopped };
}

const VOTE_FOR_LINE_RE = /^vote\s+for\s+(one|two|three|four|five|six|\d+)\b/iu;
const BALLOT_STOP_LINE_RE =
  /^(?:write[\s-]*in\b|question\b|proposition\b|issue\b|amendment\b|yes\b|no\b|for\s+the\s+proposition\b|against\s+the\s+proposition\b|published\s+in\b)/iu;
const BALLOT_UNIT_LINE_RE =
  /^(?:(?:city|town|village)\s+of\s+.+|.+\s+(?:school|fire\s+protection|ambulance|road|water\s+supply|hospital|transportation(?:\s+development)?|nursing\s+home|library)\s+district\b.*|.+\s+township\b.*)$/iu;
const BALLOT_OFFICE_LINE_RE =
  /^(?:for\s+)?(?:mayor|alder(?:man|men|woman|person)|council\s*(?:member|man|woman|person)|trustee|director|board\s+(?:member|of\s+education)|school\s+board|commissioner|collector|marshal|clerk|treasurer)\b/iu;
const BALLOT_TERM_LINE_RE =
  /^(?:\d+|one|two|three|four|six)[\s-]*year\s+(?:unexpired\s+|short\s+)?term\b/iu;
const CANDIDATE_NAME_LINE_RE = /^[A-Z][A-Za-z.'"-]+(?:\s+[A-Z][A-Za-z.'"-]+){1,4}$/u;

/**
 * Parses multi-contest Missouri ballot notices into structured contests and applies
 * `guardMergedColumnContests` to quarantine empty contests and the immediately following contest
 * when two newspaper columns run together.
 */
export function parseMoBallotContests(rawText: string): GuardedMoBallotContests<MoBallotContest> {
  const { text } = scrubMoNoticePii(rawText);
  const lines = text
    .split('\n')
    .map((line) => collapseWhitespace(line))
    .filter((line) => line !== '');

  const rawContests: MoBallotContest[] = [];
  let currentUnit: string | null = null;
  let currentOffice: string | null = null;
  let currentTerm: string | null = null;
  let currentVoteFor: number | null = null;
  let currentCandidates: string[] = [];
  let inContest = false;

  const flushContest = (): void => {
    if (!inContest || currentOffice === null) return;
    rawContests.push({
      unitName: currentUnit,
      officeTitle: currentOffice,
      termLabel: currentTerm,
      voteFor: currentVoteFor,
      candidates: currentCandidates,
    });
    currentOffice = null;
    currentTerm = null;
    currentVoteFor = null;
    currentCandidates = [];
    inContest = false;
  };

  for (const line of lines) {
    if (BALLOT_STOP_LINE_RE.test(line)) {
      if (/^write[\s-]*in\b/iu.test(line)) {
        // Write-in marker ends the candidate list for the current contest.
        flushContest();
      } else {
        flushContest();
      }
      continue;
    }

    const voteMatch = VOTE_FOR_LINE_RE.exec(line);
    if (voteMatch?.[1]) {
      currentVoteFor = parseNumberWordOrDigit(voteMatch[1]);
      if (currentOffice !== null) inContest = true;
      continue;
    }

    if (BALLOT_UNIT_LINE_RE.test(line)) {
      flushContest();
      currentUnit = line;
      continue;
    }

    if (BALLOT_OFFICE_LINE_RE.test(line)) {
      flushContest();
      currentOffice = line.replace(/^for\s+/iu, '').trim();
      inContest = true;
      continue;
    }

    if (BALLOT_TERM_LINE_RE.test(line)) {
      if (inContest && currentCandidates.length === 0) {
        currentTerm = line;
      }
      continue;
    }

    if (inContest) {
      const cleanedName = line
        .replace(/^[☐□○●*\-•]+\s*/u, '')
        .replace(/\s*\(write[\s-]*in(?:\s+candidate)?\)\s*$/iu, '')
        .trim();
      if (CANDIDATE_NAME_LINE_RE.test(cleanedName) && !looksPersonal(cleanedName)) {
        currentCandidates.push(cleanedName);
      }
    }
  }

  flushContest();
  return guardMergedColumnContests(rawContests);
}

/**
 * Additive-only merge of Missouri public notice facts: deduplicates by `censusId|textHash`,
 * enriches a Census unit when a newer full-text notice supplies seats, fees, or filing dates
 * missing from a preview, and preserves all last-good facts unchanged when `incoming` is
 * null/empty on read failure.
 */
export function mergeMoNoticeFacts(
  previous: readonly MoFilingNoticeFact[],
  incoming: readonly MoFilingNoticeFact[] | null,
): readonly MoFilingNoticeFact[] {
  if (incoming === null || incoming.length === 0) return previous;

  const byKey = new Map<string, MoFilingNoticeFact>();
  for (const fact of previous) {
    byKey.set(`${fact.censusId}|${fact.textHash}`, fact);
  }
  for (const fact of incoming) {
    const key = `${fact.censusId}|${fact.textHash}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, fact);
      continue;
    }
    // Prefer richer full-text fields without erasing previously confirmed facts.
    byKey.set(key, {
      ...existing,
      electionDate: existing.electionDate ?? fact.electionDate,
      filingOpenDate: existing.filingOpenDate ?? fact.filingOpenDate,
      filingCloseDate: existing.filingCloseDate ?? fact.filingCloseDate,
      noticeClosingDate: existing.noticeClosingDate ?? fact.noticeClosingDate,
      customOpeningDate: existing.customOpeningDate || fact.customOpeningDate,
      customClosingDate: existing.customClosingDate || fact.customClosingDate,
      closingDateCappedToStatute:
        existing.closingDateCappedToStatute || fact.closingDateCappedToStatute,
      feeCents: existing.feeCents ?? fact.feeCents,
      seats: existing.seats.length >= fact.seats.length ? existing.seats : fact.seats,
      placeToFile: existing.placeToFile ?? fact.placeToFile,
      truncatedAtLimit: existing.truncatedAtLimit && fact.truncatedAtLimit,
    });
  }
  return [...byKey.values()].sort((a, b) =>
    `${a.censusId}|${a.textHash}`.localeCompare(`${b.censusId}|${b.textHash}`),
  );
}

/** Converts a `MoFilingNoticeFact` into its serialized snake_case bucket/CLI row. */
export function moFactToRow(fact: MoFilingNoticeFact): MoFilingNoticeRow {
  return {
    text_hash: fact.textHash,
    source: fact.source,
    source_url: fact.sourceUrl,
    newspaper: fact.newspaper,
    published_date: fact.publishedDate,
    census_id: fact.censusId,
    unit_kind: fact.unitKind,
    unit_name: fact.unitName,
    county: fact.county,
    election_date: fact.electionDate,
    filing_open_date: fact.filingOpenDate,
    filing_close_date: fact.filingCloseDate,
    notice_closing_date: fact.noticeClosingDate,
    custom_opening_date: fact.customOpeningDate,
    custom_closing_date: fact.customClosingDate,
    closing_date_capped_to_statute: fact.closingDateCappedToStatute,
    fee_cents: fact.feeCents,
    seats: fact.seats.map((s) => ({
      office_title: s.officeTitle,
      seat_count: s.seatCount,
      ward_or_district: s.wardOrDistrict,
      term_years: s.termYears,
      is_short_term: s.isShortTerm,
    })),
    place_to_file: fact.placeToFile
      ? { location: fact.placeToFile.location, hours: fact.placeToFile.hours }
      : null,
    truncated_at_limit: fact.truncatedAtLimit,
  };
}

/** Converts a serialized snake_case `MoFilingNoticeRow` back into a `MoFilingNoticeFact`. */
export function moRowToFact(row: MoFilingNoticeRow): MoFilingNoticeFact {
  return {
    textHash: row.text_hash,
    source: row.source,
    sourceUrl: row.source_url,
    newspaper: row.newspaper,
    publishedDate: row.published_date,
    censusId: row.census_id,
    unitKind: row.unit_kind,
    unitName: row.unit_name,
    county: row.county,
    electionDate: row.election_date,
    filingOpenDate: row.filing_open_date,
    filingCloseDate: row.filing_close_date,
    noticeClosingDate: row.notice_closing_date,
    customOpeningDate: row.custom_opening_date,
    customClosingDate: row.custom_closing_date,
    closingDateCappedToStatute: row.closing_date_capped_to_statute,
    feeCents: row.fee_cents,
    seats: row.seats.map((s) => ({
      officeTitle: s.office_title,
      seatCount: s.seat_count,
      wardOrDistrict: s.ward_or_district,
      termYears: s.term_years,
      isShortTerm: s.is_short_term,
    })),
    placeToFile: row.place_to_file
      ? { location: row.place_to_file.location, hours: row.place_to_file.hours }
      : null,
    truncatedAtLimit: row.truncated_at_limit,
  };
}

/** Maps a Missouri Census Government Units Listing row into a `MoCensusUnit`, or null if non-MO/county. */
export function censusListingRowToMoUnit(row: ParsedListingRow): MoCensusUnit | null {
  if (row.state !== 'MO' && row.fips_state !== '29') return null;
  if (!row.active) return null;
  const county = row.county_area_name?.trim() ?? '';
  const upperName = row.unit_name.toUpperCase();
  const upperType = (row.unit_type ?? '').toUpperCase();
  const upperFunc = (row.function_name ?? '').toUpperCase();

  let kind: MoUnitKind;
  if (row.tab === 'School District' || row.tab === 'DEP School Dist') {
    kind = 'school';
  } else if (row.tab === 'General Purpose') {
    if (/MUNICIPAL|CITY|TOWN(?!SHIP)|VILLAGE/u.test(upperType)) {
      kind = 'muni';
    } else if (/TOWNSHIP/u.test(upperType) || /\bTOWNSHIP\b/u.test(upperName)) {
      kind = 'twp';
    } else {
      return null; // Counties are not matched as municipal/district filing units here.
    }
  } else {
    const combined = `${upperFunc} ${upperName}`;
    if (/\bFIRE\b/u.test(combined)) kind = 'fire';
    else if (/\bAMBULANCE\b/u.test(combined)) kind = 'ambulance';
    else if (/\bTRANSPORTATION\b/u.test(combined)) kind = 'transportation';
    else if (/\bROAD\b|\bHIGHWAY\b/u.test(combined)) kind = 'road';
    else if (/\bWATER\b/u.test(combined)) kind = 'water';
    else if (/\bHOSPITAL\b/u.test(combined)) kind = 'hospital';
    else kind = 'special';
  }

  return {
    censusId: row.pid6,
    kind,
    name: row.unit_name,
    county,
  };
}

const MoFilingNoticeRowSchema = z.object({
  text_hash: z.string(),
  source: z.enum(['mo_aspx_list', 'column_api']),
  source_url: z.string(),
  newspaper: z.string(),
  published_date: z.string().nullable(),
  census_id: z.string(),
  unit_kind: z.enum([
    'muni',
    'school',
    'twp',
    'fire',
    'ambulance',
    'road',
    'water',
    'hospital',
    'transportation',
    'special',
  ]),
  unit_name: z.string(),
  county: z.string(),
  election_date: z.string().nullable(),
  filing_open_date: z.string().nullable(),
  filing_close_date: z.string().nullable(),
  notice_closing_date: z.string().nullable().default(null),
  custom_opening_date: z.boolean(),
  custom_closing_date: z.boolean().default(false),
  closing_date_capped_to_statute: z.boolean().default(false),
  fee_cents: z.number().int().nonnegative().nullable().default(null),
  seats: z.array(
    z.object({
      office_title: z.string(),
      seat_count: z.number().int().positive(),
      ward_or_district: z.string().nullable(),
      term_years: z.number().int().positive().nullable(),
      is_short_term: z.boolean(),
    }),
  ),
  place_to_file: z
    .object({
      location: z.string(),
      hours: z.string().nullable(),
    })
    .nullable(),
  truncated_at_limit: z.boolean(),
});

const MoFilingNoticesStateSchema = z.object({
  target_election_year: z.number().int(),
  last_good_read_at: z.string().nullable(),
  updated_at: z.string(),
  rows: z.array(MoFilingNoticeRowSchema),
});

export type RunMoFilingNoticesDeps = {
  readonly fetcher: Fetcher;
  readonly bucket: DataBucket;
};

export type RunMoFilingNoticesOptions = {
  readonly censusUnits: readonly MoCensusUnit[];
  readonly targetElectionYear: number;
  /** Calendar date (`YYYY-MM-DD`) used for the fetch window end and stale-read alarm checks. */
  readonly today: string;
  /** Inclusive start date (`YYYY-MM-DD`) of the Column search window; defaults to Nov 15 of prior year. */
  readonly since?: string;
  readonly dryRun?: boolean;
  readonly stateKey?: string;
  readonly endpointUrl?: string;
};

export type RunMoFilingNoticesResult = {
  readonly ok: boolean;
  readonly staleAlarm: boolean;
  readonly lastGoodReadAt: string | null;
  readonly targetElectionYear: number;
  readonly queriesRun: number;
  readonly queriesFailed: number;
  readonly rawFetched: number;
  readonly uniqueRaw: number;
  readonly accepted: number;
  readonly rejectedByReason: Readonly<Record<MoNoticeRejectionReason, number>>;
  readonly customClosingCount: number;
  readonly cappedTownshipCount: number;
  readonly feeExtractedCount: number;
  readonly totalStoredRows: number;
  readonly strippedPiiCount: number;
  readonly rows: readonly MoFilingNoticeRow[];
};

function isReadStale(lastGoodReadAt: string | null, today: string): boolean {
  if (lastGoodReadAt === null) return true;
  const lastMs = Date.parse(lastGoodReadAt);
  const todayMs = Date.parse(`${today}T23:59:59.000Z`);
  if (!Number.isFinite(lastMs) || !Number.isFinite(todayMs)) return true;
  return todayMs - lastMs > MO_NOTICE_STALE_ALARM_DAYS * MS_PER_DAY;
}

/**
 * Daily Missouri filing-notice caller: fetches both checked Column search queries for Missouri,
 * deduplicates hits, extracts verified unit-scoped filing facts (fees, seats, opening/closing
 * dates, and filing location), merges additively with previously stored facts (preserving all
 * last-good rows on read failure), and writes the updated state to the pipeline bucket.
 */
export async function runMoFilingNoticesDaily(
  deps: RunMoFilingNoticesDeps,
  opts: RunMoFilingNoticesOptions,
): Promise<RunMoFilingNoticesResult> {
  const stateKey = opts.stateKey ?? MO_FILING_NOTICES_STATE_KEY;
  const electionDateIso = moAprilElectionDate(opts.targetElectionYear);
  const electionLabel = formatColumnElectionDateLabel(electionDateIso);
  const queries = buildMoFilingColumnQueries(electionLabel);

  const sinceDate = opts.since ?? `${String(opts.targetElectionYear - 1)}-11-15`;
  const startMs = Date.parse(`${sinceDate}T00:00:00.000Z`);
  // Allow notices dated through end of January of the election year (newspapers sometimes
  // schedule future publication timestamps a few days ahead).
  const windowEndIso = `${String(opts.targetElectionYear)}-02-01`;
  const endDateIso = opts.today > windowEndIso ? opts.today : windowEndIso;
  const endMs = Date.parse(`${endDateIso}T23:59:59.000Z`);

  // Load previously persisted facts so failed reads never lose last-good data.
  let priorFacts: readonly MoFilingNoticeFact[] = [];
  let lastGoodReadAt: string | null = null;
  const priorBytes = await deps.bucket.getBytes(stateKey);
  if (priorBytes !== null) {
    try {
      const parsed = MoFilingNoticesStateSchema.safeParse(
        JSON.parse(Buffer.from(priorBytes).toString('utf8')),
      );
      if (parsed.success) {
        priorFacts = parsed.data.rows.map(moRowToFact);
        lastGoodReadAt = parsed.data.last_good_read_at;
      }
    } catch {
      // Malformed prior file is ignored without blocking fresh reads.
    }
  }

  let queriesFailed = 0;
  let rawFetched = 0;
  const dedupedRaw = new Map<string, MoRawNotice>();

  for (const query of queries) {
    const res = await fetchColumnNotices(deps, {
      words: query.words,
      stateName: query.stateName,
      stateCode: query.stateCode,
      startMs,
      endMs,
      ...(opts.endpointUrl !== undefined ? { endpointUrl: opts.endpointUrl } : {}),
    });
    if (!res.ok) {
      queriesFailed += 1;
      continue;
    }
    rawFetched += res.notices.length;
    for (const notice of res.notices) {
      const raw = portalNoticeToMoRaw(notice);
      const dedupeKey = raw.noticeId ? `id:${raw.noticeId}` : `hash:${hashMoNoticeText(raw.text)}`;
      if (!dedupedRaw.has(dedupeKey)) {
        dedupedRaw.set(dedupeKey, raw);
      }
    }
  }

  const anySuccess = queriesFailed < queries.length;
  const rejectedByReason: Record<MoNoticeRejectionReason, number> = {
    non_election_notice: 0,
    stale_election_year: 0,
    multi_unit_omnibus_notice: 0,
    invalid_unit_name: 0,
    unmatched_census_unit: 0,
    ambiguous_census_unit: 0,
  };
  let strippedPiiCount = 0;
  const incomingFacts: MoFilingNoticeFact[] = [];

  if (anySuccess) {
    for (const raw of dedupedRaw.values()) {
      const extracted = extractMoFilingNotice(raw, {
        censusUnits: opts.censusUnits,
        targetElectionYear: opts.targetElectionYear,
      });
      strippedPiiCount += extracted.strippedPiiCount;
      if (extracted.accepted) {
        incomingFacts.push(extracted.fact);
      } else {
        rejectedByReason[extracted.reason] += 1;
      }
    }
  }

  const mergedFacts = mergeMoNoticeFacts(priorFacts, anySuccess ? incomingFacts : null);
  const nowIso = `${opts.today}T00:00:00.000Z`;
  if (anySuccess) {
    lastGoodReadAt = nowIso;
  }

  const rows = mergedFacts.map(moFactToRow);
  const statePayload: MoFilingNoticesState = {
    target_election_year: opts.targetElectionYear,
    last_good_read_at: lastGoodReadAt,
    updated_at: nowIso,
    rows,
  };

  if (!opts.dryRun) {
    await deps.bucket.putBytes(
      stateKey,
      new Uint8Array(Buffer.from(`${JSON.stringify(statePayload, null, 2)}\n`, 'utf8')),
      'application/json',
    );
  }

  const customClosingCount = mergedFacts.filter((f) => f.customClosingDate).length;
  const cappedTownshipCount = mergedFacts.filter((f) => f.closingDateCappedToStatute).length;
  const feeExtractedCount = mergedFacts.filter((f) => f.feeCents !== null).length;

  return {
    ok: anySuccess,
    staleAlarm: !anySuccess && isReadStale(lastGoodReadAt, opts.today),
    lastGoodReadAt,
    targetElectionYear: opts.targetElectionYear,
    queriesRun: queries.length,
    queriesFailed,
    rawFetched,
    uniqueRaw: dedupedRaw.size,
    accepted: incomingFacts.length,
    rejectedByReason,
    customClosingCount,
    cappedTownshipCount,
    feeExtractedCount,
    totalStoredRows: rows.length,
    strippedPiiCount,
    rows,
  };
}
