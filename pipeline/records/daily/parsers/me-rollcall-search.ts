// Spare daily roll-call bill finder for Maine (legislature.maine.gov/LawMakerWeb):
// POSTs the full advanced-search form with LegSession, RollcallChamber (H or S), RollcallFromDate,
// RollcallToDate, every unselected field in its expected default, and the session cookie, then
// reads the paginated searchresults.asp listing to return every bill that had a roll call on the day.
import { load } from 'cheerio';
import { squash } from './native/common.ts';

export const ME_LAWMAKER_BASE_URL = 'https://legislature.maine.gov/LawMakerWeb/';
export const ME_ADVANCED_SEARCH_URL = `${ME_LAWMAKER_BASE_URL}advancedsearch.asp`;
export const ME_DO_ADVANCED_SEARCH_URL = `${ME_LAWMAKER_BASE_URL}doadvancedsearch.asp`;
export const ME_SEARCH_RESULTS_URL = `${ME_LAWMAKER_BASE_URL}searchresults.asp`;

/** 133rd Maine Legislature (2027-2028). (132nd Legislature 2025-2026 is `'16'`.) */
export const ME_DEFAULT_LEG_SESSION = '17';

export type MeRollCallChamber = 'H' | 'S';

export type MeRollCallSearchQuery = {
  /** Legislative session dropdown value: `'17'` for 133rd (2027-28), `'16'` for 132nd (2025-26). */
  readonly legSession?: string;
  /** Chamber code: `'H'` for House, `'S'` for Senate. */
  readonly chamber: MeRollCallChamber;
  /** Inclusive start date as ISO `YYYY-MM-DD`. */
  readonly fromDate: string;
  /** Inclusive end date as ISO `YYYY-MM-DD`; defaults to `fromDate`. */
  readonly toDate?: string;
};

export type MeRollCallBill = {
  /** Numeric LawMakerWeb bill ID from `summary.asp?ID=<id>`. */
  readonly billId: string;
  /** Legislative Document number, e.g. `LD 307`. */
  readonly ldNumber: string;
  /** House or Senate paper number when printed, e.g. `HP207` or `SP412`. */
  readonly paperNumber: string | null;
  /** Bill title from the search result row. */
  readonly title: string;
  /** Absolute HTTPS URL to the bill summary page. */
  readonly summaryUrl: string;
  /** Chamber queried (`H` or `S`). */
  readonly chamber?: MeRollCallChamber;
};

export type MeSearchResultsPage = {
  readonly bills: readonly MeRollCallBill[];
  readonly totalResults: number | null;
  readonly nextStartWith: number | null;
};

/** Converts an ISO date (`YYYY-MM-DD`) to the `MM/DD/YYYY` format Maine's form expects. */
export function formatMeSearchDate(isoDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate.trim());
  if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
    throw new RangeError(`invalid ISO date for Maine search: ${isoDate}`);
  }
  return `${match[2]}/${match[3]}/${match[1]}`;
}

/**
 * Builds the full `application/x-www-form-urlencoded` body for `doadvancedsearch.asp`.
 * Every form field from `advancedsearch.asp` must be sent: unselected dropdowns take `'None'`
 * (omitting or sending `''` for `AmdFilingChamber` causes Maine to redirect with a validation
 * error) and empty text inputs take `''`.
 */
export function buildMeRollCallSearchForm(query: MeRollCallSearchQuery): URLSearchParams {
  const legSession = query.legSession ?? ME_DEFAULT_LEG_SESSION;
  const fromFormatted = formatMeSearchDate(query.fromDate);
  const toFormatted = formatMeSearchDate(query.toDate ?? query.fromDate);
  return new URLSearchParams([
    ['PaperType', 'None'],
    ['PaperNumberFrom', ''],
    ['PaperNumberTo', ''],
    ['LDNumberFrom', ''],
    ['LDNumberTo', ''],
    ['LegSession', legSession],
    ['LRType', 'None'],
    ['LRNumberFrom', ''],
    ['LRNumberTo', ''],
    ['Title', ''],
    ['Subject', ''],
    ['Sponsor', 'None'],
    ['Introducer', 'None'],
    ['Committee', 'None'],
    ['AmdFilingChamber', 'None'],
    ['AmdFromFilingNumber', ''],
    ['AmdToFilingNumber', ''],
    ['RollcallChamber', query.chamber],
    ['RollcallNumber', ''],
    ['RollcallFromDate', fromFormatted],
    ['RollcallToDate', toFormatted],
    ['Action', 'None'],
    ['ActionChamber', 'None'],
    ['ActionFromDate', ''],
    ['ActionToDate', ''],
    ['GovernorAction', 'None'],
    ['Chapter', ''],
    ['FinalLawType', 'None'],
    ['ClearFormVal', 'No'],
  ]);
}

/** Parses `Set-Cookie` headers into a single `Cookie` request header value (preserving session cookies). */
export function mergeCookieHeader(existingCookie: string, setCookies: readonly string[]): string {
  const jar = new Map<string, string>();
  for (const part of existingCookie.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq > 0) jar.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
  }
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0]?.trim() ?? '';
    const eq = firstPart.indexOf('=');
    if (eq > 0) jar.set(firstPart.slice(0, eq).trim(), firstPart.slice(eq + 1).trim());
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

/** Parses one `searchresults.asp` HTML page into Maine bill entries and pagination metadata. */
export function parseMeSearchResultsHtml(
  html: string,
  chamber?: MeRollCallChamber,
): MeSearchResultsPage {
  const $ = load(html);
  const fullText = squash($.root().text());
  const totalMatch = /\(of\s+(\d+)\)/iu.exec(fullText);
  const totalResults = totalMatch?.[1] !== undefined ? Number(totalMatch[1]) : null;

  const bills: MeRollCallBill[] = [];
  const seen = new Set<string>();

  $('a[href*="summary.asp"]').each((_, anchor) => {
    const link = $(anchor);
    const href = link.attr('href') ?? '';
    const idMatch = /[?&]ID=(\d+)/iu.exec(href);
    const billId = idMatch?.[1];
    if (billId === undefined || seen.has(billId)) return;
    seen.add(billId);

    const tr = link.closest('tr');
    const ldNumber = squash(link.text()).toUpperCase();
    const rowCells = tr
      .children('td')
      .toArray()
      .map((td) => squash($(td).text()));
    const paperCell = rowCells[2] ?? '';
    const paperMatch = /\(([^)]+)\)/u.exec(paperCell);
    const paperNumber = paperMatch?.[1] !== undefined ? squash(paperMatch[1]) : null;

    // Maine prints the bill title in the immediately following <tr>'s colspan cell.
    const nextRow = tr.next('tr');
    const titleCells = nextRow
      .children('td')
      .toArray()
      .map((td) => squash($(td).text()))
      .filter((cell) => cell !== '');
    const title = nextRow.find('a[href*="summary.asp"]').length === 0 ? (titleCells[0] ?? '') : '';

    bills.push({
      billId,
      ldNumber,
      paperNumber,
      title,
      summaryUrl: new URL(href, ME_LAWMAKER_BASE_URL).href,
      ...(chamber !== undefined ? { chamber } : {}),
    });
  });

  // Check for "Next" pagination link pointing to searchresults.asp?StartWith=<N>
  let nextStartWith: number | null = null;
  $('a[href*="searchresults.asp"]').each((_, a) => {
    const label = squash($(a).text()).toLowerCase();
    if (!label.includes('next')) return;
    const href = $(a).attr('href') ?? '';
    const m = /[?&]StartWith=(\d+)/iu.exec(href);
    if (m?.[1] !== undefined) nextStartWith = Number(m[1]);
  });

  return { bills, totalResults, nextStartWith };
}

/** Minimal HTTP response interface used by `fetchMeDailyRollCallBills` for deterministic testing. */
export type MeHttpResponse = {
  readonly status: number;
  readonly location?: string | null;
  readonly setCookies?: readonly string[];
  readonly body: string;
};

export type MeHttpClient = (req: {
  readonly url: string;
  readonly method: 'GET' | 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: string;
}) => Promise<MeHttpResponse>;

export class MeSearchFormError extends Error {
  override readonly name = 'MeSearchFormError';
}

const MAX_RESULT_PAGES = 20;

/**
 * Queries Maine's LawMakerWeb advanced search for all bills with a roll call in `chamber` on a date
 * range, preserving the ASP session cookie across the form GET, search POST, and results GET(s).
 */
export async function fetchMeDailyRollCallBills(
  client: MeHttpClient,
  query: MeRollCallSearchQuery,
): Promise<readonly MeRollCallBill[]> {
  let cookie = '';

  // 1. Seed session cookie from advancedsearch.asp
  const seed = await client({
    url: ME_ADVANCED_SEARCH_URL,
    method: 'GET',
    headers: {},
  });
  if (seed.status >= 400) {
    throw new MeSearchFormError(`failed to load Maine search form: HTTP ${String(seed.status)}`);
  }
  cookie = mergeCookieHeader(cookie, seed.setCookies ?? []);

  // 2. POST the full form to doadvancedsearch.asp with the session cookie
  const form = buildMeRollCallSearchForm(query);
  const postRes = await client({
    url: ME_DO_ADVANCED_SEARCH_URL,
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      referer: ME_ADVANCED_SEARCH_URL,
      ...(cookie !== '' ? { cookie } : {}),
    },
    body: form.toString(),
  });
  cookie = mergeCookieHeader(cookie, postRes.setCookies ?? []);

  const location = postRes.location ?? null;
  if (location !== null && /[?&]error=/iu.test(location)) {
    throw new MeSearchFormError(`Maine search rejected form parameters: ${location}`);
  }
  if (postRes.status >= 400) {
    throw new MeSearchFormError(`Maine search POST failed: HTTP ${String(postRes.status)}`);
  }

  // 3. Read searchresults.asp (or inline HTML if server returned 200 directly) and follow pagination
  const allBills: MeRollCallBill[] = [];
  const seenIds = new Set<string>();

  const collect = (page: MeSearchResultsPage): void => {
    for (const bill of page.bills) {
      if (seenIds.has(bill.billId)) continue;
      seenIds.add(bill.billId);
      allBills.push(bill);
    }
  };

  let nextUrl: string | null =
    location !== null
      ? new URL(location, ME_LAWMAKER_BASE_URL).href
      : postRes.status === 200 && postRes.body.includes('summary.asp')
        ? null
        : `${ME_SEARCH_RESULTS_URL}?StartWith=1`;

  if (nextUrl === null) {
    const first = parseMeSearchResultsHtml(postRes.body, query.chamber);
    collect(first);
    if (first.nextStartWith !== null) {
      nextUrl = `${ME_SEARCH_RESULTS_URL}?StartWith=${String(first.nextStartWith)}`;
    }
  }

  let pages = 0;
  const visited = new Set<string>();
  while (nextUrl !== null && pages < MAX_RESULT_PAGES && !visited.has(nextUrl)) {
    visited.add(nextUrl);
    pages += 1;
    const res = await client({
      url: nextUrl,
      method: 'GET',
      headers: cookie !== '' ? { cookie } : {},
    });
    if (res.status >= 400) {
      throw new MeSearchFormError(`Maine search results failed: HTTP ${String(res.status)}`);
    }
    cookie = mergeCookieHeader(cookie, res.setCookies ?? []);
    const parsed = parseMeSearchResultsHtml(res.body, query.chamber);
    collect(parsed);
    nextUrl =
      parsed.nextStartWith !== null
        ? `${ME_SEARCH_RESULTS_URL}?StartWith=${String(parsed.nextStartWith)}`
        : null;
  }

  return allBills;
}
