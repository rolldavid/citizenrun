// Virginia's candidate list pages (PIPE-adapter-va): the index links one HTML page per list, and
// beside them spreadsheet copies of the same lists. Discovery keeps the HTML pages only; the adapter
// never builds or follows a spreadsheet link. robots.txt disallows the spreadsheets, which no longer
// limits a request (D-982); a list published only as a spreadsheet is not read, because the combined
// body is built from HTML tables.
import { load } from 'cheerio';

export const VA_SOURCE_ID = 'va-elections';
export const VA_STATE = 'VA';
export const VA_HOST = 'www.elections.virginia.gov';
/** Every list page lies under this path; the path itself is the index. */
export const VA_LIST_PATH = '/casting-a-ballot/candidate-list/';
export const VA_INDEX_URL = `https://${VA_HOST}${VA_LIST_PATH}`;

/** The exclusion pattern: a spreadsheet or data file by its ending, and a query that asks for a download format. */
const EXCLUDED = {
  path: /\.csv$|\.xls$|\.xlsx$|\.json$/i,
  query: /(?:^|&)(?:format|output|export|download)=/i,
};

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

/** Pure. The list pages of the index: on www.elections.virginia.gov, https, under /casting-a-ballot/candidate-list/, never a spreadsheet or data file (case ignored) and never carrying a query that asks for a download format; whose link text names an election (a year and a month, or Primary, General or Special) of the year of `today` or the next, and not a ballot question's list; sorted by URL. */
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
      !url.pathname.startsWith(VA_LIST_PATH) ||
      url.pathname === VA_LIST_PATH ||
      EXCLUDED.path.test(url.pathname) ||
      EXCLUDED.query.test(url.search.slice(1))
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
