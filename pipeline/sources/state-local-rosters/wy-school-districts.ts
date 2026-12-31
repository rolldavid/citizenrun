// Wyoming direct school-district board rosters & Laramie County Clerk district candidate roster
// reader (`wy-school-districts`).
//
// Correctness guards:
// - Direct district HTML rosters (Hot Springs 1, Natrona 1, Laramie 1, Sublette 9, Fremont 38,
//   Uinta 4, Washakie 2, Weston 1, Lincoln 2, Sublette 1):
//   * Preserves Laramie County 1's 4 at-large seats + 3 triad residence areas (`South Triad Area 1`,
//     `East Triad Area 2`, `Central Triad Area 3`) separately — never treats them as 7 anonymous seats.
//   * Preserves Sublette 9's 2-year unexpired remainder (`2026-2028`) within its 5-seat board
//     (never creates a 6th seat for a short remainder).
//   * Preserves exact printed term-end precision (`2028-12` vs `2030` vs `null` when undated;
//     undated rows require post-turnover confirmation per W.S. 21-3-106 / Dec 1 noon transition).
//   * Separates Fremont 38 district trustees from charter-school boards below it; excludes
//     superintendent/staff columns (Uinta 4, Washakie 2); treats chair/clerk/treasurer as
//     internal board duties rather than extra seats; never numbers seats by list order.
// - Laramie County Clerk district candidate workbook/table parser:
//   * Reads ONLY column A (Office), column B (Ballot Name), and column G (Withdrawn Date),
//     strictly discarding columns C-F (addresses, phones, emails).
//   * Converts Excel serial dates (e.g. `46258` -> `2026-08-24`) into ISO withdrawal dates.
//   * Keeps blank withdrawal date distinct from confirmed active candidacy; never treats first-seen
//     observation time as a filing timestamp.
//   * Guards cross-county districts (e.g. Chugwater Fire) requiring lead-county + boundary match.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wy-school-districts'] as const;

export const WY_LARAMIE1_BOARD_URL = 'https://laramie1.org/board-of-trustees';

export const WY_SCHOOL_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'WY',
  name: 'Wyoming Direct School District Trustee Rosters',
  publisher: 'Wyoming Public School Districts',
  url: WY_LARAMIE1_BOARD_URL,
  hosts: [
    'laramie1.org',
    'www.hotsprings1.org',
    'www.natronaschools.org',
    'www.sublette9.org',
    'www.arapahoeschools.com',
    'www.uinta4.com',
    'www.wsh2.k12.wy.us',
    'www.wcsd1.org',
    'lcsd2.org',
    'www.sub1.org',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termStart',
    'termEnd',
    'bodySize',
    'selection',
  ],
  notes:
    'Direct Wyoming school district board pages (Laramie 1 triad areas + at-large, Sublette 9 5-seat with short remainder guard, Hot Springs 1, Natrona 1, Fremont 38, Uinta 4, Washakie 2). Strips contact fields and excludes charter-school and superintendent sections.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const WY_STAFF_OR_CHARTER_RE =
  /\b(?:superintendent|assistant\s+superintendent|business\s+manager|administrative\s+assistant|executive\s+assistant|board\s+secretary\s+\(staff\)|director\s+of|principal|charter\s+school\s+board|charter\s+board|staff)\b/iu;

const WY_TRUSTEE_DUTY_RE =
  /\b(Chair(?:man|woman|person)?|Vice\s+Chair(?:man|woman|person)?|Clerk|Treasurer)\b/iu;

const WY_TRIAD_AREA_RE =
  /\b((?:South|East|Central|North|West)\s+Triad\s+Area\s+\d+|Area\s+[A-Z0-9]+|Subdistrict\s+\d+|Trustee\s+Area\s+[A-Z0-9]+)\b/iu;

const WY_MONTH_YEAR_RE =
  /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(20\d{2})\b/iu;

const WY_YEAR_RANGE_RE = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u;
const WY_TERM_END_YEAR_RE =
  /\b(?:term\s+(?:ends?|expires?)|expires?|through)\s*[:\s]*\s*(20\d{2})\b/iu;

const MONTHS: Readonly<Record<string, string>> = {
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
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseWyTermDates(raw: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly isShortRemainder: boolean;
} {
  const range = WY_YEAR_RANGE_RE.exec(raw);
  if (range?.[1] && range[2]) {
    const startYear = Number(range[1]);
    const endYear = Number(range[2]);
    return {
      termStart: range[1],
      termEnd: range[2],
      isShortRemainder: endYear - startYear === 2,
    };
  }
  const my = WY_MONTH_YEAR_RE.exec(raw);
  if (my?.[1] && my[2]) {
    const mm = MONTHS[my[1].toLowerCase()];
    if (mm !== undefined) {
      return { termStart: null, termEnd: `${my[2]}-${mm}`, isShortRemainder: false };
    }
  }
  const yr = WY_TERM_END_YEAR_RE.exec(raw);
  if (yr?.[1] !== undefined) {
    return { termStart: null, termEnd: yr[1], isShortRemainder: false };
  }
  return { termStart: null, termEnd: null, isShortRemainder: false };
}

/**
 * Parses a direct Wyoming school-district trustee roster HTML page:
 * - preserves explicit residence areas (Laramie 1 South/East/Central Triad Areas 1-3 vs At-Large);
 * - preserves exact printed term precision (`YYYY-MM`, `YYYY`, or `null` when undated);
 * - stops before charter-school boards (Fremont 38) and ignores superintendent/staff cards
 *   (Uinta 4, Washakie 2);
 * - never invents seat numbers from display order or extra seats from Chair/Clerk/Treasurer
 *   duties or 2-year unexpired remainders (Sublette 9 stays 5 seats);
 * - flags undated rows as requiring post-turnover oath/organizational confirmation (W.S. 21-3-106).
 */
export function parseWySchoolBoardHtml(
  html: string,
  opts: {
    readonly districtName: string;
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly authorizedSeats?: number | null;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly shortRemainderCount: number;
  readonly undatedCount: number;
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], shortRemainderCount: 0, undatedCount: 0, unread: [] };
  }

  const $ = load(html);
  $('script, style, noscript, nav, footer, a[href^="mailto:"], a[href^="tel:"]').remove();
  $('.charter-school-board, .superintendent-column, .staff-directory').remove();

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let shortRemainderCount = 0;
  let undatedCount = 0;

  const cards = $('.trustee-card, .board-member, table.trustees tbody tr, table tbody tr')
    .toArray()
    .filter((el) => (el.tagName.toLowerCase() === 'tr' ? $(el).find('td').length >= 2 : true));

  for (const el of cards) {
    const node = $(el);
    let rawName = '';
    let rawMeta = '';
    let rawTerm = '';

    if (el.tagName.toLowerCase() === 'tr') {
      const tds = node.find('td').toArray();
      rawName = words($(tds[0]).text());
      rawMeta = words($(tds[1]).text());
      rawTerm = tds
        .slice(2)
        .map((c) => words($(c).text()))
        .join(' ');
    } else {
      rawName = words(node.find('h2, h3, h4, .name, .trustee-name, strong').first().text());
      rawMeta = words(
        node
          .find('.area, .seat, .role, .title, .position')
          .toArray()
          .map((n) => words($(n).text()))
          .join(' '),
      );
      rawTerm = words(
        node
          .find('.term, .term-end, .expires')
          .toArray()
          .map((n) => words($(n).text()))
          .join(' '),
      );
    }

    if (rawName === '' && rawMeta === '') continue;
    const combinedMeta = `${rawMeta} ${rawTerm}`;
    if (WY_STAFF_OR_CHARTER_RE.test(rawName) || WY_STAFF_OR_CHARTER_RE.test(combinedMeta)) {
      continue;
    }

    if (looksPersonal(rawName)) {
      unread.push(`${opts.districtName}: dropped contact-like text`);
      continue;
    }
    const cleanedName = words(rawName.replace(/^(?:Trustee|Dr\.|Hon\.)\s+/iu, ''));
    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${opts.districtName}: skipped non-person row`);
      continue;
    }

    const triadMatch = WY_TRIAD_AREA_RE.exec(combinedMeta);
    const seat =
      triadMatch?.[1] !== undefined
        ? words(triadMatch[1])
        : /\bat[- ]large\b/iu.test(combinedMeta)
          ? 'At-Large'
          : null;

    const duty = WY_TRUSTEE_DUTY_RE.exec(rawMeta)?.[1] ?? null;
    const term = parseWyTermDates(combinedMeta);
    if (term.isShortRemainder) shortRemainderCount += 1;
    if (term.termEnd === null) undatedCount += 1;

    const dedupKey = `${holder.full.toLowerCase()}|${seat ?? ''}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: WY_SCHOOL_DISTRICTS.key,
        unit: {
          state: 'WY',
          name: opts.districtName,
          kind: 'school_district',
          county: opts.county,
        },
        officeTitle: 'Trustee',
        bodyName: 'Board of Trustees',
        seat,
        holder,
        role: duty,
        termStart: term.termStart,
        termEnd: term.termEnd,
        bodySize: opts.authorizedSeats ?? null,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(
          `${opts.districtName} | ${seat ?? 'Trustee'} | ${holder.full}${term.termEnd ? ` (${term.termEnd})` : ''}`,
        ),
        readOn: opts.readOn,
      }),
    );
  }

  // Never let a short-remainder term or duplicate duty card exceed authorized seat capacity.
  if (
    opts.authorizedSeats !== undefined &&
    opts.authorizedSeats !== null &&
    rows.length > opts.authorizedSeats
  ) {
    return {
      rows: [],
      shortRemainderCount,
      undatedCount,
      unread: [...unread, `${opts.districtName}: parsed count exceeded authorized seats`],
    };
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    shortRemainderCount,
    undatedCount,
    unread,
  };
}

// ---------------------------------------------------------------------------
// Laramie County Clerk district candidate workbook parser (Columns A, B, G only)
// ---------------------------------------------------------------------------

/**
 * Converts a spreadsheet Excel serial date (1900 date system, e.g. `46258` -> `2026-08-24`)
 * or an ISO/US date string into an ISO `YYYY-MM-DD` date, or null when blank/unparseable.
 */
export function parseExcelWithdrawalDate(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 35_000 && raw <= 80_000) {
    // Excel epoch 1899-12-30 UTC (accounts for Excel's 1900 leap-year bug).
    const ms = Date.UTC(1899, 11, 30) + Math.trunc(raw) * 86_400_000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const text = String(raw).trim();
  if (text === '') return null;
  if (/^\d{5}$/u.test(text)) {
    return parseExcelWithdrawalDate(Number(text));
  }
  if (/^\d{4}-\d{2}-\d{2}$/u.test(text)) return text;
  const us = /^(\d{1,2})\/(\d{1,2})\/(20\d{2})$/u.exec(text);
  if (us?.[1] && us[2] && us[3]) {
    return `${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`;
  }
  return null;
}

export type WyClerkWorkbookRow = readonly (string | number | null | undefined)[];

export type WyClerkCandidateRecord = {
  readonly officeLabel: string;
  readonly areaOrSeat: string | null;
  readonly termKind: '2_year' | '4_year' | 'unspecified';
  readonly ballotName: string;
  readonly withdrawnOn: string | null;
  /** Blank withdrawal date does NOT prove active candidacy; status stays `'listed_no_withdrawal'` unless withdrawn. */
  readonly status: 'withdrawn' | 'listed_no_withdrawal';
  /** Cross-county district flag (e.g. Chugwater Fire) requiring lead-county boundary verification before join. */
  readonly requiresCrossCountyCheck: boolean;
  /** Observed time is never treated as a filing timestamp when the workbook omits filing dates. */
  readonly filingTimestamp: null;
};

const CROSS_COUNTY_DISTRICT_RE = /\bchugwater\b/iu;

/**
 * Parses Laramie County Clerk district candidate worksheet rows (rows 3..N):
 * - reads ONLY Column A (index 0: Office), Column B (index 1: Ballot Name), and Column G
 *   (index 6: Withdrawn Date); strictly discards Columns C-F (indices 2..5: home addresses,
 *   phones, emails, campaign contacts);
 * - converts Excel serial withdrawal dates (e.g. `46258` -> `2026-08-24`);
 * - distinguishes at-large vs Area D/F vs Triad Areas and 2-year vs 4-year rural conservation
 *   races, and flags cross-county districts (Chugwater Fire) for boundary verification.
 */
export function parseWyLaramieClerkCandidateRows(
  sheetRows: readonly WyClerkWorkbookRow[],
): readonly WyClerkCandidateRecord[] {
  const out: WyClerkCandidateRecord[] = [];
  const seen = new Set<string>();

  for (const row of sheetRows) {
    // Allowlist strictly columns A (0), B (1), and G (6). Never touch C-F (2..5).
    const rawOffice = typeof row[0] === 'string' ? words(row[0]) : '';
    const rawName = typeof row[1] === 'string' ? words(row[1]) : '';
    const rawWithdrawn = row[6];

    if (rawOffice === '' || rawName === '') continue;
    if (/^office$/iu.test(rawOffice) && /^ballot\s+name$/iu.test(rawName)) continue;
    if (looksPersonal(rawName)) continue;

    const areaMatch =
      /\b((?:South|East|Central)\s+Triad\s+Area\s+\d+|Area\s+[A-Z0-9]+|At[- ]Large)\b/iu.exec(
        rawOffice,
      );
    const areaOrSeat = areaMatch?.[1] !== undefined ? words(areaMatch[1]) : null;
    const termKind: '2_year' | '4_year' | 'unspecified' = /\b2[- ]?year\b/iu.test(rawOffice)
      ? '2_year'
      : /\b4[- ]?year\b/iu.test(rawOffice)
        ? '4_year'
        : 'unspecified';
    const withdrawnOn = parseExcelWithdrawalDate(rawWithdrawn);
    const key = `${rawOffice.toLowerCase()}|${rawName.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    out.push({
      officeLabel: rawOffice,
      areaOrSeat,
      termKind,
      ballotName: rawName,
      withdrawnOn,
      status: withdrawnOn !== null ? 'withdrawn' : 'listed_no_withdrawal',
      requiresCrossCountyCheck: CROSS_COUNTY_DISTRICT_RE.test(rawOffice),
      filingTimestamp: null,
    });
  }

  return out;
}

/** Fetches and parses a direct Wyoming school-district trustee roster page (defaults to Laramie 1). */
export async function readWySchoolDistricts(
  ctx: RunContext,
  target: {
    readonly url: string;
    readonly districtName: string;
    readonly county: string;
    readonly authorizedSeats?: number | null;
  } = {
    url: WY_LARAMIE1_BOARD_URL,
    districtName: 'Laramie County School District No. 1',
    county: 'Laramie',
    authorizedSeats: 7,
  },
): Promise<DirectoryRead> {
  const directory = WY_SCHOOL_DISTRICTS.key;
  const page = await fetchBody(ctx, target.url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WY',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseWySchoolBoardHtml(html, {
    districtName: target.districtName,
    county: target.county,
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
    authorizedSeats: target.authorizedSeats ?? null,
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
