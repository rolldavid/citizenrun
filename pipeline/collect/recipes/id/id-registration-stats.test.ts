import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createManifestWriter } from '../../../lib/fetch/browser-manifest.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession, TablePagesOptions } from '../../../lib/fetch/browser.ts';
import { makeFetcher, removeStateDirs } from '../../../lib/fetch/test-fakes.ts';
import type { BrowserPath, FetchResult } from '../../../lib/fetch/types.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { filingsRunContext } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { MemoryBucket } from '../../../testing/memory-bucket.ts';
import type { CollectContext } from '../../types.ts';
import {
  ID_REG_LOAD,
  ID_REG_PAGE_URL,
  ID_REG_TABLE,
  collectStamp,
  idRegistrationStatsRecipe,
  readIdRegSelection,
  readIdRegTable,
} from './id-registration-stats.ts';
import type { IdRegCopy } from './id-registration-stats.ts';

// Trimmed copies of the page as the browser path rendered it on 2026-12-09: the selects and the
// county table, and the legislative and congressional tables after Load Data.
const FIXTURES = join(import.meta.dirname, '__fixtures__', 'id-registration-stats');
const fixture = (name: string): string => readFileSync(join(FIXTURES, name), 'utf8');
const PAGE = fixture('page.html');
const TABLES: Readonly<Record<string, string>> = {
  County: PAGE.slice(PAGE.indexOf('<table'), PAGE.indexOf('</table>') + '</table>'.length),
  Legislative: fixture('legislative-table.html'),
  Congressional: fixture('congressional-table.html'),
};
const NOW = '2026-12-09T20:53:56.000Z';

afterEach(async () => {
  await removeStateDirs();
});

type Calls = { tables: (TablePagesOptions & { pageUrl: string; state: string })[] };

function fakeForm(calls: Calls, tableFor: (group: string) => string | Error): FormBrowserSession {
  const unused = (): Error => new Error('not used by this recipe');
  return {
    readElectionIds: () => Promise.reject(unused()),
    exportDownload: () => Promise.reject(unused()),
    readSelectOptions: () => Promise.reject(unused()),
    exportAfterChoices: () => Promise.reject(unused()),
    readTablePages(opts) {
      calls.tables.push(opts);
      const group = opts.choices.find((choice) => choice.select === '#switcherG')?.value ?? '';
      const html = tableFor(group);
      return html instanceof Error
        ? Promise.reject(html)
        : Promise.resolve([{ url: opts.pageUrl, html }]);
    },
    close: () => Promise.resolve(),
  };
}

async function setup(opts: {
  render?: (bucket: MemoryBucket) => Promise<FetchResult>;
  tableFor?: (group: string) => string | Error;
}) {
  const bucket = createMemoryBucket();
  const { log, lines } = captureLogger();
  const run = filingsRunContext({ bucket, now: NOW, log });
  const { fetcher } = await makeFetcher({
    handler: () => {
      throw new Error('the recipe makes no HTTP request of its own');
    },
    bucket,
  });
  const calls: Calls = { tables: [] };
  const render =
    opts.render ??
    (async (b: MemoryBucket): Promise<FetchResult> => {
      const bytes = new Uint8Array(Buffer.from(PAGE));
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const cacheKey = `cache/raw/${sha256}.html`;
      await b.putBytes(cacheKey, bytes, 'text/html');
      return {
        kind: 'ok',
        finalUrl: ID_REG_PAGE_URL,
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256,
        bytes: bytes.byteLength,
        cacheKey,
        via: 'browser',
      };
    });
  const path: BrowserPath = {
    render: () => render(bucket),
    download: () => Promise.reject(new Error('not used by this recipe')),
    form: () => Promise.resolve(fakeForm(calls, opts.tableFor ?? ((group) => TABLES[group] ?? ''))),
    close: () => Promise.resolve(),
  };
  const manifest = createManifestWriter(bucket, 'fixture-run');
  const ctx: CollectContext = {
    run,
    fetcher,
    browser: () => Promise.resolve(path),
    manifest,
    state: 'ID',
    local: false,
  };
  return { bucket, ctx, calls, manifest, lines };
}

/** The keys a run wrote, beside the rendered page the fake path put in the cache. */
function writtenKeys(bucket: MemoryBucket): string[] {
  return bucket.keys().filter((key) => !key.startsWith('cache/'));
}

describe('readIdRegSelection and readIdRegTable', () => {
  it('reads the year and month the page selected and each table as the page writes it', () => {
    expect(readIdRegSelection(PAGE)).toEqual({ year: '2026', month: '12' });
    const county = readIdRegTable(TABLES.County ?? '', 'County');
    expect(county.header).toEqual([
      'County',
      'Constitution',
      'Democratic',
      'Libertarian',
      'Republican',
      'Unaffiliated',
      'Total',
    ]);
    expect(county.rows).toHaveLength(45);
    expect(county.rows[0]?.[0]).toBe('ADA');
    expect(readIdRegTable(TABLES.Legislative ?? '', 'Legislative').rows.at(-1)?.[0]).toBe('Total');
  });

  it('gives no selection for a page that selects no month', () => {
    expect(
      readIdRegSelection(
        PAGE.replace('id="dec" value="12" selected="selected"', 'id="dec" value="12"'),
      ),
    ).toBeNull();
  });
});

describe('idRegistrationStatsRecipe', () => {
  it('stores the three groupings of the selected month as one collected copy with its provenance', async () => {
    const { bucket, ctx, calls, manifest } = await setup({});
    const outcome = await idRegistrationStatsRecipe.run(ctx);
    const key = `collected/id-registration-stats/${collectStamp(new Date(NOW))}.json`;
    expect(key).toBe('collected/id-registration-stats/20261209T205356Z.json');
    expect(outcome).toMatchObject({ result: 'saved', rows: 45 + 36 + 3 });
    expect(outcome.result === 'saved' ? outcome.files.map((file) => file.key) : []).toEqual([key]);
    expect(writtenKeys(bucket)).toEqual([
      key,
      'collected/id-registration-stats/20261209T205356Z.meta.json',
    ]);
    const copy = JSON.parse(
      Buffer.from((await bucket.getBytes(key)) ?? []).toString(),
    ) as IdRegCopy;
    expect(copy).toMatchObject({ year: '2026', month: '12', url: ID_REG_PAGE_URL });
    expect(copy.tables.map((table) => [table.group, table.rows.length])).toEqual([
      ['County', 45],
      ['Legislative', 36],
      ['Congressional', 3],
    ]);
    expect(calls.tables.map((call) => call.choices.map((choice) => choice.value))).toEqual([
      ['2026', '12', 'County'],
      ['2026', '12', 'Legislative'],
      ['2026', '12', 'Congressional'],
    ]);
    expect(calls.tables.every((call) => call.presses?.[0] === ID_REG_LOAD)).toBe(true);
    expect(calls.tables.every((call) => call.table === ID_REG_TABLE)).toBe(true);
    expect(manifest.rows()).toEqual([
      expect.objectContaining({ source_id: 'id-registration-stats', key, via: 'browser' }),
    ]);
  });

  it('gives challenge when the page is challenged, and writes nothing', async () => {
    const { bucket, ctx, calls } = await setup({
      render: () => Promise.resolve({ kind: 'challenge', status: 403, marker: 'cloudflare' }),
    });
    const outcome = await idRegistrationStatsRecipe.run(ctx);
    expect(outcome).toEqual({ result: 'challenge', host: 'voteidaho.gov', marker: 'cloudflare' });
    expect(calls.tables).toEqual([]);
    expect(writtenKeys(bucket)).toEqual([]);
  });

  it('gives challenge when a form step is challenged, and writes nothing', async () => {
    const { bucket, ctx } = await setup({
      tableFor: (group) =>
        group === 'Legislative'
          ? new BrowserExportError('challenge', 'http_403', 'incapsula')
          : (TABLES[group] ?? ''),
    });
    const outcome = await idRegistrationStatsRecipe.run(ctx);
    expect(outcome).toEqual({ result: 'challenge', host: 'voteidaho.gov', marker: 'incapsula' });
    expect(writtenKeys(bucket)).toEqual([]);
  });

  it('refuses a table with a voter-file column and writes nothing', async () => {
    const { bucket, ctx, lines } = await setup({
      tableFor: (group) =>
        (TABLES[group] ?? '').replace(
          '<span class="dt-column-title">Total</span>',
          '<span class="dt-column-title">Voter ID</span>',
        ),
    });
    const outcome = await idRegistrationStatsRecipe.run(ctx);
    expect(outcome).toEqual({ result: 'disallowed', reason: 'voter_file' });
    expect(writtenKeys(bucket)).toEqual([]);
    expect(lines.some((line) => line.parsed.event === 'browser.voter_file_refused')).toBe(true);
  });

  it('gives error when the page shows no table and writes nothing', async () => {
    const { bucket, ctx } = await setup({
      tableFor: () => new BrowserExportError('error', 'table'),
    });
    expect(await idRegistrationStatsRecipe.run(ctx)).toEqual({ result: 'error', reason: 'table' });
    expect(writtenKeys(bucket)).toEqual([]);
  });

  it('logs no URL path and no count of a single place', async () => {
    const { ctx, lines } = await setup({});
    await idRegistrationStatsRecipe.run(ctx);
    const raw = lines.map((line) => line.raw).join('\n');
    expect(raw).not.toContain('/data-and-dashboards/');
    expect(raw).not.toContain('319,232');
  });
});
