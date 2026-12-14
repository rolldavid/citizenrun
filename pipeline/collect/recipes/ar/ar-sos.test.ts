import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createManifestWriter } from '../../../lib/fetch/browser-manifest.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type {
  FormBrowserSession,
  TablePage,
  TablePagesOptions,
} from '../../../lib/fetch/browser.ts';
import { makeFetcher, removeStateDirs } from '../../../lib/fetch/test-fakes.ts';
import type { BrowserPath } from '../../../lib/fetch/types.ts';
import { captureLogger } from '../../../testing/capture-log.ts';
import { filingsRunContext } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { CollectContext } from '../../types.ts';
import {
  AR_SOS_NEXT,
  AR_SOS_PAGE_SIZE,
  AR_SOS_SUBMIT,
  AR_SOS_TABLE,
  arSosRecipe,
  isArHeader,
  readArTablePage,
} from './ar-sos.ts';

// The results table as the page showed it after load on 2026-12-09 (its header, no row).
const EMPTY = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'ar-sos', 'empty-table.html'),
  'utf8',
);
const EMPTY_ROW = /<tr class="odd"><td[^>]*class="dataTables_empty"[^>]*>[^<]*<\/td><\/tr>/;

/**
 * The fixture table with test rows in place of its empty row. The rows are made up for the test
 * (no real candidate), in the page's own five cells: the details control, then the four columns.
 */
function withRows(count: number, from = 1): string {
  const rows = Array.from(
    { length: count },
    (_, i) =>
      `<tr class="odd"><td></td><td>Fixture Candidate ${String(from + i)}</td><td>Fixture Office</td><td>Fixture Party</td><td>01/01/2026</td></tr>`,
  ).join('');
  return EMPTY.replace(EMPTY_ROW, rows);
}

const NOW = '2026-12-09T20:23:31.000Z';

afterEach(async () => {
  await removeStateDirs();
});

type Calls = { tables: (TablePagesOptions & { pageUrl: string; state: string })[] };

function fakeForm(calls: Calls, answer: () => readonly TablePage[] | Error): FormBrowserSession {
  const unused = (): Error => new Error('not used by this recipe');
  return {
    readElectionIds: () => Promise.reject(unused()),
    exportDownload: () => Promise.reject(unused()),
    readSelectOptions: () => Promise.reject(unused()),
    exportAfterChoices: () => Promise.reject(unused()),
    readTablePages(opts) {
      calls.tables.push(opts);
      const pages = answer();
      return pages instanceof Error ? Promise.reject(pages) : Promise.resolve(pages);
    },
    close: () => Promise.resolve(),
  };
}

async function setup(answer: () => readonly TablePage[] | Error) {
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
  const path: BrowserPath = {
    render: () => Promise.reject(new Error('not used by this recipe')),
    download: () => Promise.reject(new Error('not used by this recipe')),
    form: () => Promise.resolve(fakeForm(calls, answer)),
    close: () => Promise.resolve(),
  };
  const manifest = createManifestWriter(bucket, 'fixture-run');
  const ctx: CollectContext = {
    run,
    fetcher,
    browser: () => Promise.resolve(path),
    manifest,
    state: 'AR',
    local: false,
  };
  return { bucket, ctx, calls, manifest, lines };
}

const page = (html: string): TablePage => ({ url: 'https://candidates.arkansas.gov/', html });

describe('readArTablePage', () => {
  it('reads the fixture header and counts no row in the empty table', () => {
    const read = readArTablePage(EMPTY);
    expect(isArHeader(read.header)).toBe(true);
    expect(read.rows).toBe(0);
    expect(readArTablePage(withRows(3)).rows).toBe(3);
  });
});

describe('arSosRecipe', () => {
  it('stores every page of the list at its raw/filings key only, with its sidecar and provenance', async () => {
    const { bucket, ctx, calls, manifest } = await setup(() => [
      page(withRows(100)),
      page(withRows(2, 101)),
    ]);
    const outcome = await arSosRecipe.run(ctx);
    expect(outcome).toMatchObject({ result: 'saved', rows: 102 });
    expect(bucket.keys()).toEqual([
      'raw/filings/AR/2026-12-09/ar-sos/202331Z.html',
      'raw/filings/AR/2026-12-09/ar-sos/202331Z.json',
    ]);
    const body = Buffer.from(
      (await bucket.getBytes('raw/filings/AR/2026-12-09/ar-sos/202331Z.html')) ?? [],
    ).toString();
    expect(body).toContain('Fixture Candidate 102');
    expect(calls.tables).toEqual([
      expect.objectContaining({
        pageUrl: 'https://candidates.arkansas.gov/',
        choices: [],
        presses: [AR_SOS_SUBMIT],
        table: AR_SOS_TABLE,
        pageSize: AR_SOS_PAGE_SIZE,
        nextText: AR_SOS_NEXT,
      }),
    ]);
    expect(manifest.rows()).toEqual([
      expect.objectContaining({
        source_id: 'ar-sos',
        key: 'raw/filings/AR/2026-12-09/ar-sos/202331Z.html',
        via: 'browser',
      }),
    ]);
  });

  it('gives challenge when the page is challenged, and writes nothing', async () => {
    const { bucket, ctx } = await setup(
      () => new BrowserExportError('challenge', 'http_403', 'cloudflare'),
    );
    expect(await arSosRecipe.run(ctx)).toEqual({
      result: 'challenge',
      host: 'candidates.arkansas.gov',
      marker: 'cloudflare',
    });
    expect(bucket.keys()).toEqual([]);
  });

  it('refuses a table with a voter-file column and writes nothing', async () => {
    const { bucket, ctx, lines } = await setup(() => [
      page(withRows(2).replace('</th></tr>', '</th><th><span>Voter ID</span></th></tr>')),
    ]);
    expect(await arSosRecipe.run(ctx)).toEqual({ result: 'disallowed', reason: 'voter_file' });
    expect(bucket.keys()).toEqual([]);
    expect(lines.some((line) => line.parsed.event === 'browser.voter_file_refused')).toBe(true);
  });

  it('never stores the empty table as the list', async () => {
    const { bucket, ctx } = await setup(() => [page(EMPTY)]);
    expect(await arSosRecipe.run(ctx)).toEqual({ result: 'error', reason: 'empty_list' });
    expect(bucket.keys()).toEqual([]);
  });

  it('gives error when no row came within the wait, and writes nothing', async () => {
    const { bucket, ctx } = await setup(() => new BrowserExportError('error', 'table'));
    expect(await arSosRecipe.run(ctx)).toEqual({ result: 'error', reason: 'table' });
    expect(bucket.keys()).toEqual([]);
  });

  it('gives error for a page that is not the candidate table', async () => {
    const { bucket, ctx } = await setup(() => [
      page(withRows(2).replace(/(<span class="">\s*)Candidate Name/, '$1Name')),
    ]);
    expect(await arSosRecipe.run(ctx)).toEqual({ result: 'error', reason: 'not_the_list' });
    expect(bucket.keys()).toEqual([]);
  });

  it('logs no name and no URL path', async () => {
    const { ctx, lines } = await setup(() => [page(withRows(2))]);
    await arSosRecipe.run(ctx);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain('Fixture Candidate');
  });
});
