import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FilingSidecarSchema } from '../../../filings/raw-snapshot.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { FormBrowserSession } from '../../../lib/fetch/browser.ts';
import {
  MONTANA_CANDIDATES,
  TRACER_RESULTS,
  VOTEWA_SCHEDULED_RACES,
  aspnetListRecipe,
  findExportTarget,
} from './aspnet.ts';
import { collectContext, fakeBrowserPath, keysUnder } from './fakes.ts';

const FIXTURES = join(
  import.meta.dirname,
  '..',
  '..',
  '..',
  'lib',
  'fetch',
  'recipes',
  '__fixtures__',
);
const PAGE = readFileSync(join(FIXTURES, 'votewa-scheduled-races.html'), 'utf8');
const EXPORT = new Uint8Array(readFileSync(join(FIXTURES, 'votewa-scheduled-races.csv')));
const TARGET = 'ctl00$ContentPlaceHolder1$grdScheduled$ctl00$ctl02$ctl00$ExportToCsvButton';
const AT = '2026-12-09T20:00:00.000Z';
const http = () => Promise.resolve('http' as const);
const browser = () => Promise.resolve('browser' as const);

/** A form session that exports `bytes` for every election of `ids`, or fails as `error` says. */
function formSession(
  ids: readonly number[],
  bytes: Uint8Array,
  error?: BrowserExportError,
): FormBrowserSession & { exported: string[] } {
  const exported: string[] = [];
  const session = {
    exported,
    readElectionIds: () => Promise.resolve(ids),
    exportDownload(opts: { pageUrl: string; buttonText: string }) {
      if (error !== undefined) {
        return Promise.reject(error);
      }
      exported.push(`${opts.buttonText} ${opts.pageUrl}`);
      return Promise.resolve({
        bytes,
        suggestedName: 'x.csv',
        finalUrl: opts.pageUrl,
        status: 200,
      });
    },
    readSelectOptions: () => Promise.reject(new Error('not used')),
    exportAfterChoices: () => Promise.reject(new Error('not used')),
    readTablePages: () => Promise.reject(new Error('not used')),
    close: () => Promise.resolve(),
  };
  return session;
}

describe('the ASP.NET export recipes', () => {
  it('finds the CSV export control on a captured page', () => {
    expect(findExportTarget(PAGE)).toBe(TARGET);
    expect(findExportTarget('<form><input name="a" value="Search" /></form>')).toBeNull();
  });

  it('VoteWA scheduled races over HTTP: one postback, the list at its raw/filings key with a sidecar', async () => {
    const { ctx, bucket, fetcher, manifest } = collectContext({
      now: AT,
      state: 'WA',
      handler: (req) =>
        req.method === 'POST'
          ? { status: 200, body: EXPORT, contentType: 'text/csv; charset=utf-8;' }
          : { status: 200, body: PAGE, contentType: 'text/html; charset=utf-8' },
    });
    const outcome = await aspnetListRecipe(VOTEWA_SCHEDULED_RACES, http).run(ctx);
    const key = 'raw/filings/WA/2026-12-09/wa-scheduled-races/200000Z.csv';
    expect(outcome).toMatchObject({ result: 'saved', files: [{ key, via: 'http' }], rows: null });
    expect(fetcher.requests.map((req) => req.method)).toEqual(['GET', 'GET', 'POST']);
    const post = new URLSearchParams(
      Buffer.from(fetcher.requests[2]?.body ?? new Uint8Array()).toString('utf8'),
    );
    expect(post.get('__EVENTTARGET')).toBe(TARGET);
    expect(await bucket.getBytes(key)).toEqual(EXPORT);
    const sidecar = await bucket.getJson(key.replace(/\.csv$/u, '.json'), FilingSidecarSchema);
    expect(sidecar).toMatchObject({ url: VOTEWA_SCHEDULED_RACES.pageUrl, status: 200 });
    expect(await keysUnder(bucket, 'cache/')).toEqual([]);
    expect(manifest.rows).toMatchObject([{ source_id: 'wa-scheduled-races', via: 'http', key }]);
  });

  it('a challenge to the page is reported as a challenge, and nothing is stored', async () => {
    const { ctx, bucket } = collectContext({
      now: AT,
      handler: () => ({ kind: 'challenge', status: 403, marker: 'akamai' }),
    });
    expect(await aspnetListRecipe(VOTEWA_SCHEDULED_RACES, http).run(ctx)).toEqual({
      result: 'challenge',
      host: 'voter.votewa.gov',
      marker: 'akamai',
    });
    expect(await keysUnder(bucket, '')).toEqual([]);
  });

  it('a page without the export control is an error', async () => {
    const without = PAGE.replaceAll('ExportToCsvButton', 'Other').replaceAll(
      'title="Export to CSV"',
      '',
    );
    const { ctx } = collectContext({
      now: AT,
      handler: () => ({ status: 200, body: without, contentType: 'text/html' }),
    });
    expect(await aspnetListRecipe(MONTANA_CANDIDATES, http).run(ctx)).toEqual({
      result: 'error',
      reason: 'no_target',
    });
  });

  it("Montana as a browser source: the form session presses each election's control", async () => {
    const { ctx: base } = collectContext({ now: AT });
    const session = formSession([450002928, 450002987], EXPORT);
    const path = fakeBrowserPath(base.run.bucket, () => ({ status: 200, body: '' }), session);
    const { ctx, fetcher } = collectContext({ now: AT, bucket: base.run.bucket, browser: path });
    const outcome = await aspnetListRecipe(MONTANA_CANDIDATES, browser).run(ctx);
    expect(fetcher.requests).toEqual([]);
    expect(session.exported).toEqual([
      'Export to CSV https://candidatefiling.mt.gov/candidatefiling/CandidateList.aspx?e=450002928',
      'Export to CSV https://candidatefiling.mt.gov/candidatefiling/CandidateList.aspx?e=450002987',
    ]);
    expect(outcome).toMatchObject({
      result: 'saved',
      files: [
        { key: 'raw/filings/MT/2026-12-09/mt-sos/200000Z-450002928.csv', via: 'browser' },
        { key: 'raw/filings/MT/2026-12-09/mt-sos/200000Z-450002987.csv', via: 'browser' },
      ],
    });
  });

  it('a challenge in the form session ends the run as a challenge', async () => {
    const { ctx: base } = collectContext({ now: AT });
    const session = formSession(
      [1],
      EXPORT,
      new BrowserExportError('challenge', 'challenge', 'cloudflare'),
    );
    const path = fakeBrowserPath(base.run.bucket, () => ({ status: 200, body: '' }), session);
    const { ctx } = collectContext({ now: AT, bucket: base.run.bucket, browser: path });
    expect(await aspnetListRecipe(MONTANA_CANDIDATES, browser).run(ctx)).toEqual({
      result: 'challenge',
      host: 'candidatefiling.mt.gov',
      marker: 'cloudflare',
    });
  });

  it('TRACER results run only in collect-local, and read not_enabled until the export is known', async () => {
    const ci = collectContext({ now: AT });
    expect(await aspnetListRecipe(TRACER_RESULTS, http).run(ci.ctx)).toEqual({
      result: 'disallowed',
      reason: 'local_only',
    });
    const local = collectContext({ now: AT, local: true });
    expect(await aspnetListRecipe(TRACER_RESULTS, http).run(local.ctx)).toEqual({
      result: 'not_enabled',
      reason: 'export_not_known',
    });
    expect([...ci.fetcher.requests, ...local.fetcher.requests]).toEqual([]);
  });
});
