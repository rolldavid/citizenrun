// Idaho's voter registration totals (`id-registration-stats`, PIPE-collect, D-1005): the Secretary of
// State's Data & Dashboards page fills its table from a script after the visitor picks a year, a
// month and a grouping, and publishes no file of the counts. The recipe renders the page to read
// the year and month it shows, then, for each grouping (counties, legislative districts,
// congressional districts), chooses that grouping, presses the page's own Load Data control and
// keeps the table once it has rows. The counts are aggregate figures, never a voter's record.
// The copy goes to collected/ with its provenance row for the stage that loads registration counts.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { bucketKeys } from '../../../lib/bucket.ts';
import { BrowserManifestRowSchema } from '../../../lib/fetch/browser-manifest.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { TablePage } from '../../../lib/fetch/browser.ts';
import type { BrowserManifestRow, FetchResult } from '../../../lib/fetch/types.ts';
import { hasVoterFileColumn } from '../../../lib/fetch/untrusted.ts';
import type { CollectContext, CollectOutcome, CollectRecipe } from '../../types.ts';

export const ID_REG_SOURCE_ID = 'id-registration-stats';
export const ID_REG_RECIPE_ID = 'id-registration-totals';
export const ID_REG_PAGE_URL =
  'https://voteidaho.gov/data-and-dashboards/voter-registration-totals/';
const ID_REG_HOST = 'voteidaho.gov';
export const ID_REG_YEAR_SELECT = '#switcherY';
export const ID_REG_MONTH_SELECT = '#switcherM';
export const ID_REG_GROUP_SELECT = '#switcherG';
/** The page's own control that loads the chosen table. */
export const ID_REG_LOAD = 'Load Data';
/** The table once it holds a row: the page empties it while its script loads the next one. */
export const ID_REG_TABLE = '#voterRegTable:has(tbody tr)';
/** The groupings the page offers, by their option values. */
export const ID_REG_GROUPS = ['County', 'Legislative', 'Congressional'] as const;
export type IdRegGroup = (typeof ID_REG_GROUPS)[number];
/** The first header cell of each grouping's table. */
const FIRST_COLUMN: Readonly<Record<IdRegGroup, string>> = {
  County: 'County',
  Legislative: 'District',
  Congressional: 'District',
};

export type IdRegTable = {
  readonly group: IdRegGroup;
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
};

/** The copy written to collected/: the year and month the page showed, and each grouping's table. */
export type IdRegCopy = {
  readonly source_id: string;
  readonly url: string;
  readonly year: string;
  readonly month: string;
  readonly tables: readonly IdRegTable[];
};

const text = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** The year and month the rendered page has selected, or null when it shows none. */
export function readIdRegSelection(html: string): { year: string; month: string } | null {
  const $ = load(html);
  const selected = (select: string): string | null => {
    const value = $(`${select} option[selected]`).first().attr('value');
    return value === undefined ? null : text(value);
  };
  const year = selected(ID_REG_YEAR_SELECT);
  const month = selected(ID_REG_MONTH_SELECT);
  if (year === null || month === null || !/^\d{4}$/.test(year) || !/^\d{2}$/.test(month)) {
    return null;
  }
  return { year, month };
}

/** A grouping's table: its header cells and each row's cells, as the page writes them. */
export function readIdRegTable(html: string, group: IdRegGroup): IdRegTable {
  const $ = load(html);
  const header = $('thead th')
    .map((_, th) => text($(th).text()))
    .get();
  const rows: string[][] = [];
  $('tbody > tr').each((_, tr) => {
    if ($(tr).hasClass('child')) {
      return;
    }
    const cells = $(tr)
      .find('td')
      .map((__, td) => text($(td).text()))
      .get();
    if (cells.length > 0) {
      rows.push(cells);
    }
  });
  return { group, header, rows };
}

/** Why a table is not the page's registration table, or null when it is. */
export function idRegTableProblem(table: IdRegTable): 'voter_file' | 'not_the_table' | null {
  if (hasVoterFileColumn(table.header)) {
    return 'voter_file';
  }
  const first = table.header[0];
  const last = table.header.at(-1);
  if (first !== FIRST_COLUMN[table.group] || last !== 'Total' || table.rows.length === 0) {
    return 'not_the_table';
  }
  if (table.rows.some((cells) => cells.length !== table.header.length)) {
    return 'not_the_table';
  }
  return null;
}

/** `YYYYMMDDTHHMMSSZ` of a run's start, the collected key's stamp. */
export function collectStamp(now: Date): string {
  return now
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replaceAll('-', '')
    .replaceAll(':', '');
}

/** A fetch result other than `ok` as a collect outcome. */
function fromFetchResult(result: Exclude<FetchResult, { kind: 'ok' }>): CollectOutcome {
  switch (result.kind) {
    case 'challenge':
      return { result: 'challenge', host: ID_REG_HOST, marker: result.marker ?? null };
    case 'disallowed':
      return { result: 'disallowed', reason: result.reason };
    case 'error':
      return { result: 'error', reason: result.reason };
    case 'not_modified':
      return { result: 'error', reason: 'not_modified' };
  }
}

/** A form step's refusal as a collect outcome; anything else is thrown on. */
function fromBrowserError(error: unknown): CollectOutcome {
  if (!(error instanceof BrowserExportError)) {
    throw error;
  }
  switch (error.result) {
    case 'challenge':
      return { result: 'challenge', host: ID_REG_HOST, marker: error.marker };
    case 'disallowed':
      return { result: 'disallowed', reason: error.reason };
    case 'error':
      return { result: 'error', reason: error.reason };
  }
}

async function run(ctx: CollectContext): Promise<CollectOutcome> {
  const path = await ctx.browser();
  const rendered = await path.render({ url: ID_REG_PAGE_URL, class: 'crawl', state: 'ID' });
  if (rendered.kind !== 'ok') {
    return fromFetchResult(rendered);
  }
  const dom = await ctx.run.bucket.getBytes(rendered.cacheKey);
  const selection = dom === null ? null : readIdRegSelection(Buffer.from(dom).toString('utf8'));
  if (selection === null) {
    return { result: 'error', reason: 'no_selection' };
  }
  const tables: IdRegTable[] = [];
  try {
    const form = await path.form();
    for (const group of ID_REG_GROUPS) {
      const pages: readonly TablePage[] = await form.readTablePages({
        pageUrl: ID_REG_PAGE_URL,
        state: 'ID',
        choices: [
          { select: ID_REG_YEAR_SELECT, value: selection.year },
          { select: ID_REG_MONTH_SELECT, value: selection.month },
          { select: ID_REG_GROUP_SELECT, value: group },
        ],
        presses: [ID_REG_LOAD],
        table: ID_REG_TABLE,
        pageSize: null,
        nextText: null,
        maxPages: 1,
      });
      const page = pages[0];
      if (page === undefined) {
        return { result: 'error', reason: 'table' };
      }
      const table = readIdRegTable(page.html, group);
      const problem = idRegTableProblem(table);
      if (problem === 'voter_file') {
        ctx.run.log.warn('browser.voter_file_refused', { host: ID_REG_HOST });
        return { result: 'disallowed', reason: 'voter_file' };
      }
      if (problem !== null) {
        ctx.run.log.warn('collect.unexpected_page', {
          host: ID_REG_HOST,
          recipe: ID_REG_RECIPE_ID,
        });
        return { result: 'error', reason: problem };
      }
      tables.push(table);
    }
  } catch (error) {
    return fromBrowserError(error);
  }
  const copy: IdRegCopy = {
    source_id: ID_REG_SOURCE_ID,
    url: ID_REG_PAGE_URL,
    year: selection.year,
    month: selection.month,
    tables,
  };
  const body = new Uint8Array(Buffer.from(`${JSON.stringify(copy)}\n`));
  const sha256 = createHash('sha256').update(body).digest('hex');
  const stamp = collectStamp(ctx.run.now);
  const key = bucketKeys.collected(ID_REG_SOURCE_ID, stamp, 'json');
  const fetchedAt = ctx.run.now.toISOString();
  const via = ctx.local ? 'browser_local' : 'browser';
  const row: BrowserManifestRow = {
    source_id: ID_REG_SOURCE_ID,
    url: ID_REG_PAGE_URL,
    final_url: rendered.finalUrl,
    fetched_at: fetchedAt,
    via,
    user_agent: ctx.fetcher.userAgent,
    status: rendered.status,
    sha256,
    bytes: body.byteLength,
    content_type: 'application/json',
    key,
    capture: null,
    run_id: ctx.run.runId,
  };
  await ctx.run.bucket.putBytes(key, body, 'application/json');
  await ctx.run.bucket.putJson(
    bucketKeys.collectedMeta(ID_REG_SOURCE_ID, stamp),
    row,
    BrowserManifestRowSchema,
  );
  ctx.manifest.add(row);
  const rows = tables.reduce((sum, table) => sum + table.rows.length, 0);
  ctx.run.log.info('collect.saved', {
    host: ID_REG_HOST,
    recipe: ID_REG_RECIPE_ID,
    tables: tables.length,
    rows,
    bytes: body.byteLength,
  });
  return {
    result: 'saved',
    rows,
    files: [
      {
        key,
        sha256,
        bytes: body.byteLength,
        contentType: 'application/json',
        url: ID_REG_PAGE_URL,
        finalUrl: rendered.finalUrl,
        fetchedAt,
        via,
        capture: null,
      },
    ],
  };
}

/** Idaho's registration counts by county and by district (register row `id-registration-stats`). */
export const idRegistrationStatsRecipe: CollectRecipe = {
  id: ID_REG_RECIPE_ID,
  sourceId: ID_REG_SOURCE_ID,
  state: 'ID',
  kind: 'form',
  hosts: [ID_REG_HOST],
  sink: 'collected',
  run,
};
