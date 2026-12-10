// The Arkansas Secretary of State's candidate search (`ar-sos`, PIPE-collect, D-1005): a page whose
// rows are filled in by its own scripts after the visitor presses Submit, with no file to download.
// The recipe presses Submit with every filter as the page shows it, waits for a row, shows 100 rows
// a page and keeps each page of the table through the page's own Next control. The table holds
// candidates' names and details, so it goes only to its raw/filings key (7.1 rule 8), never to the
// cache or collected/. Nothing here logs a URL path, a name or a byte of the table.
import { load } from 'cheerio';
import { putRawSnapshot } from '../../../filings/raw-snapshot.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { Choice, TablePage } from '../../../lib/fetch/browser.ts';
import { hasVoterFileColumn } from '../../../lib/fetch/untrusted.ts';
import type { CollectContext, CollectOutcome, CollectRecipe } from '../../types.ts';

export const AR_SOS_SOURCE_ID = 'ar-sos';
export const AR_SOS_RECIPE_ID = 'ar-sos-candidates';
export const AR_SOS_PAGE_URL = 'https://candidates.arkansas.gov/';
const AR_SOS_HOST = 'candidates.arkansas.gov';
/** The search form's own control, pressed with every filter left as the page shows it. */
export const AR_SOS_SUBMIT = 'Submit';
/**
 * The results table once it holds a row: the page shows one `dataTables_empty` cell until its
 * scripts have answered, so the wait is for a cell that is not that one.
 */
export const AR_SOS_TABLE = 'table.dataTable:has(tbody td:not(.dataTables_empty))';
/** The table's own page-size choice, at its largest option. */
export const AR_SOS_PAGE_SIZE: Choice = { select: '.dataTables_length select', value: '100' };
/** The table's own next-page control. */
export const AR_SOS_NEXT = 'Next';
/** At most this many pages of 100 rows; a longer table is an error, never a cut list. */
export const AR_SOS_MAX_PAGES = 100;
/** The columns the page's table shows (register row `ar-sos`); every page must carry each. */
export const AR_SOS_COLUMNS: readonly string[] = [
  'Candidate Name',
  'Position/Office',
  'Party Affiliation',
  'Filing Date',
];

/** A header cell compared as the page writes it, with spacing and case set aside. */
function cell(value: string): string {
  return value.replace(/\s+/g, ' ').trim().toLowerCase();
}

/** One page of the table: its header cells and its candidate rows (the empty-table row is not one). */
export function readArTablePage(html: string): { header: string[]; rows: number } {
  const $ = load(html);
  const header = $('thead th')
    .map((_, th) => $(th).text().replace(/\s+/g, ' ').trim())
    .get();
  const rows = $('tbody > tr')
    .filter((_, tr) => !$(tr).hasClass('child') && $(tr).find('td.dataTables_empty').length === 0)
    .filter((_, tr) => $(tr).find('td').length > 0).length;
  return { header, rows };
}

/** True when the header carries every column the page shows. */
export function isArHeader(header: readonly string[]): boolean {
  const have = new Set(header.map(cell));
  return AR_SOS_COLUMNS.every((column) => have.has(cell(column)));
}

/** The kept pages as one document, in page order. */
export function arListBody(pages: readonly TablePage[]): Uint8Array {
  const tables = pages.map((page) => page.html).join('\n');
  return new Uint8Array(Buffer.from(`<!doctype html>\n<html><body>\n${tables}\n</body></html>\n`));
}

/** A form step's refusal as a collect outcome; anything else is thrown on. */
function fromBrowserError(error: unknown): CollectOutcome {
  if (!(error instanceof BrowserExportError)) {
    throw error;
  }
  switch (error.result) {
    case 'challenge':
      return { result: 'challenge', host: AR_SOS_HOST, marker: error.marker };
    case 'disallowed':
      return { result: 'disallowed', reason: error.reason };
    case 'error':
      return { result: 'error', reason: error.reason };
  }
}

async function run(ctx: CollectContext): Promise<CollectOutcome> {
  let pages: readonly TablePage[];
  try {
    const form = await (await ctx.browser()).form();
    pages = await form.readTablePages({
      pageUrl: AR_SOS_PAGE_URL,
      state: 'AR',
      choices: [],
      presses: [AR_SOS_SUBMIT],
      table: AR_SOS_TABLE,
      pageSize: AR_SOS_PAGE_SIZE,
      nextText: AR_SOS_NEXT,
      maxPages: AR_SOS_MAX_PAGES,
    });
  } catch (error) {
    return fromBrowserError(error);
  }
  let rows = 0;
  for (const page of pages) {
    const read = readArTablePage(page.html);
    if (hasVoterFileColumn(read.header)) {
      ctx.run.log.warn('browser.voter_file_refused', { host: AR_SOS_HOST });
      return { result: 'disallowed', reason: 'voter_file' };
    }
    if (!isArHeader(read.header)) {
      ctx.run.log.warn('collect.unexpected_page', { host: AR_SOS_HOST, recipe: AR_SOS_RECIPE_ID });
      return { result: 'error', reason: 'not_the_list' };
    }
    rows += read.rows;
  }
  if (rows === 0) {
    // An empty table is never stored as the list: the last list stays the newest one.
    return { result: 'error', reason: 'empty_list' };
  }
  const body = arListBody(pages);
  const stored = await putRawSnapshot(ctx.run.bucket, {
    state: 'AR',
    source: AR_SOS_SOURCE_ID,
    now: ctx.run.now,
    ext: 'html',
    body,
    url: AR_SOS_PAGE_URL,
    status: 200,
  });
  const fetchedAt = ctx.run.now.toISOString();
  const via = ctx.local ? 'browser_local' : 'browser';
  const finalUrl = pages[0]?.url.startsWith('https://') ? pages[0].url : AR_SOS_PAGE_URL;
  ctx.manifest.add({
    source_id: AR_SOS_SOURCE_ID,
    url: AR_SOS_PAGE_URL,
    final_url: finalUrl,
    fetched_at: fetchedAt,
    via,
    user_agent: ctx.fetcher.userAgent,
    status: 200,
    sha256: stored.sha256,
    bytes: body.byteLength,
    content_type: 'text/html',
    key: stored.bodyKey,
    capture: null,
    run_id: ctx.run.runId,
  });
  ctx.run.log.info('collect.saved', {
    host: AR_SOS_HOST,
    recipe: AR_SOS_RECIPE_ID,
    pages: pages.length,
    rows,
    bytes: body.byteLength,
  });
  return {
    result: 'saved',
    rows,
    files: [
      {
        key: stored.bodyKey,
        sha256: stored.sha256,
        bytes: body.byteLength,
        contentType: 'text/html',
        url: AR_SOS_PAGE_URL,
        finalUrl,
        fetchedAt,
        via,
        capture: null,
      },
    ],
  };
}

/** Arkansas's candidate list, read from its search page's table (register row `ar-sos`). */
export const arSosRecipe: CollectRecipe = {
  id: AR_SOS_RECIPE_ID,
  sourceId: AR_SOS_SOURCE_ID,
  state: 'AR',
  kind: 'form',
  hosts: [AR_SOS_HOST],
  sink: 'raw_filings',
  run,
};
