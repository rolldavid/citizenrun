// Virginia's candidate list pages and spreadsheets: the index (and previous candidate lists page)
// link HTML list pages and Excel (.xlsx) candidate lists. Ballot question / referendum lists are
// skipped; CSV/XLS/JSON and query-string export links remain excluded.
import { load } from 'cheerio';

export const VA_SOURCE_ID = 'va-elections';
export const VA_STATE = 'VA';
export const VA_HOST = 'www.elections.virginia.gov';
/** Every HTML list page lies under this path; the path itself is the index. */
export const VA_LIST_PATH = '/casting-a-ballot/candidate-list/';
export const VA_INDEX_URL = `https://${VA_HOST}${VA_LIST_PATH}`;
/** Archive page where recent candidate lists move once an election passes. */
export const VA_PREVIOUS_LIST_PATH = '/casting-a-ballot/previous-candidate-lists/';
export const VA_PREVIOUS_INDEX_URL = `https://${VA_HOST}${VA_PREVIOUS_LIST_PATH}`;
/** Path prefix under which Virginia hosts candidate list `.xlsx` spreadsheets. */
export const VA_MEDIA_LIST_PATH = '/media/castyourballot/candidatelist/';

/** The exclusion pattern: unsupported data file extensions and query-string download formats. */
const EXCLUDED = {
  path: /\.csv$|\.xls$|\.json$/i,
  query: /(?:^|&)(?:format|output|export|download)=/i,
};

const XLSX_PATH = /\.xlsx$/i;

const MONTH =
  /\b(?:january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
const KIND_WORD = /\b(?:primary|general|special)\b/i;
/** A ballot question's list (proposed amendments, referendums) names an election but no candidate. */
const BALLOT_QUESTION = /\b(?:referendums?|referenda|amendments?)\b/i;
const YEAR = /(?<!\d)(\d{4})(?!\d)/g;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** True when the link text names an election (a year with a month, or with Primary, General or Special) of one of `years`. */
function namesElection(text: string, years: ReadonlySet<number>): boolean {
  const named = [...text.matchAll(YEAR)].some((match) => years.has(Number(match[1])));
  return named && (MONTH.test(text) || KIND_WORD.test(text)) && !BALLOT_QUESTION.test(text);
}

/** True when `pathname` is a candidate list page or `.xlsx` spreadsheet hosted by VA Elections. */
function isAllowedListPath(pathname: string): boolean {
  if (pathname.startsWith(VA_LIST_PATH) && pathname !== VA_LIST_PATH) {
    return true;
  }
  return pathname.startsWith(VA_MEDIA_LIST_PATH) && XLSX_PATH.test(pathname);
}

/**
 * Election years whose November general local candidate lists print a usable ballot party column
 * for county constitutional officers.
 * - 2021 has no party column and is excluded.
 * - 2022 leaves party blank on 1,030 council/mayor rows and is excluded.
 * - November 2025 local list returns 404 (city officers elected in 2025 remain open), and June
 *   2025 primary lists name nominees rather than winners, so 2025 is excluded.
 */
export const VA_LOCAL_PARTY_YEARS: ReadonlySet<number> = new Set([2023, 2024, 2026]);

const NOVEMBER_WORD = /\b(?:november|nov)\b/iu;
const PRIMARY_WORD = /\bprimary\b/iu;
const LOCAL_LIST_WORD = /\b(?:local|all\s+offices?)\b/iu;

function isAllowedPreviousLocalPartyPath(pathname: string): boolean {
  if (pathname.startsWith(VA_PREVIOUS_LIST_PATH) && pathname !== VA_PREVIOUS_LIST_PATH) {
    return true;
  }
  return isAllowedListPath(pathname);
}

/**
 * Discovers Virginia November general local candidate list URLs from the previous-candidate-lists
 * archive or current index page for ballot party extraction of county constitutional officers.
 *
 * Strictly enforces:
 * - Only November general local/all-office lists from 2023, 2024, and 2026.
 * - Never includes 2021 or 2022 lists (no party column / blank rows).
 * - Never includes primary lists (such as June 2025 primaries: nominees are not winners).
 * - Never includes 2025 lists (Nov 2025 local list returns 404).
 */
export function listPreviousLocalPartyPageUrls(
  indexHtml: string,
  indexUrl: string = VA_PREVIOUS_INDEX_URL,
): readonly { readonly url: string; readonly label: string; readonly year: number }[] {
  const $ = load(indexHtml);
  const pages = new Map<string, { readonly label: string; readonly year: number }>();

  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined) continue;
    let url: URL;
    try {
      url = new URL(href.trim(), indexUrl);
    } catch {
      continue;
    }
    if (
      url.protocol !== 'https:' ||
      url.hostname.toLowerCase() !== VA_HOST ||
      !isAllowedPreviousLocalPartyPath(url.pathname) ||
      EXCLUDED.path.test(url.pathname) ||
      EXCLUDED.query.test(url.search.slice(1)) ||
      BALLOT_QUESTION.test(url.pathname)
    ) {
      continue;
    }
    url.hash = '';
    const label = $(element).text().replace(/\s+/gu, ' ').trim();
    const combined = `${label} ${url.pathname}`;
    if (BALLOT_QUESTION.test(combined) || PRIMARY_WORD.test(combined)) {
      continue;
    }
    if (!NOVEMBER_WORD.test(combined) || !LOCAL_LIST_WORD.test(combined)) {
      continue;
    }
    const matchedYears = [...combined.matchAll(YEAR)].map((m) => Number(m[1]));
    const allowedYears = [...new Set(matchedYears)].filter((y) => VA_LOCAL_PARTY_YEARS.has(y));
    const [year] = allowedYears;
    if (allowedYears.length !== 1 || year === undefined) {
      continue;
    }
    if (!pages.has(url.href)) {
      pages.set(url.href, { label, year });
    }
  }

  return [...pages]
    .map(([url, info]) => ({ url, label: info.label, year: info.year }))
    .sort((a, b) => byteOrder(a.url, b.url));
}

/** Pure. The list pages and `.xlsx` spreadsheets linked from an index page: on www.elections.virginia.gov, https, under /casting-a-ballot/candidate-list/ or `.xlsx` under /media/castyourballot/candidatelist/, excluding non-xlsx data files and download queries; whose link text names an election of the year of `today` or the next and neither text nor path names a ballot question/referendum; sorted by URL. */
export function listPageUrls(
  indexHtml: string,
  indexUrl: string,
  today: string,
): readonly { readonly url: string; readonly label: string }[] {
  const year = Number(today.slice(0, 4));
  const years: ReadonlySet<number> = new Set([year, year + 1]);
  const $ = load(indexHtml);
  const pages = new Map<string, string>();
  for (const element of $('a[href]').toArray()) {
    const href = $(element).attr('href');
    if (href === undefined) {
      continue;
    }
    let url: URL;
    try {
      url = new URL(href.trim(), indexUrl);
    } catch {
      continue;
    }
    if (
      url.protocol !== 'https:' ||
      url.hostname.toLowerCase() !== VA_HOST ||
      !isAllowedListPath(url.pathname) ||
      EXCLUDED.path.test(url.pathname) ||
      EXCLUDED.query.test(url.search.slice(1)) ||
      BALLOT_QUESTION.test(url.pathname)
    ) {
      continue;
    }
    url.hash = '';
    const label = $(element).text().replace(/\s+/gu, ' ').trim();
    if (namesElection(label, years) && !pages.has(url.href)) {
      pages.set(url.href, label);
    }
  }
  return [...pages].map(([url, label]) => ({ url, label })).sort((a, b) => byteOrder(a.url, b.url));
}
