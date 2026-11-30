import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { filingsUrl, listF3xFilings } from './openfec.ts';

const DIR = join(import.meta.dirname, '__fixtures__');
const KEY = 'fixture-openfec-key';
const NOW = new Date('2026-11-30T12:00:00.000Z');

afterEach(async () => {
  await removeStateDirs();
});

async function page(n: number): Promise<string> {
  return readFile(join(DIR, `zz-openfec-filings-page${String(n)}.json`), 'utf8');
}

describe('the OpenFEC filing list', () => {
  it('the key travels in X-Api-Key and never in the URL; two pages are read', async () => {
    const pages = [await page(1), await page(2)];
    const { log, lines } = captureLogger();
    const { fetcher, transport, bucket } = await makeFetcher({
      log,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        const n = Number(url.searchParams.get('page'));
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: pages[n - 1] ?? '{}',
        };
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW, log });
    const state = { rateLimited: false };
    const filings = await listF3xFilings(ctx, KEY, 'C00797670', 2026, state);
    expect(filings?.map((filing) => filing.fileNumber)).toEqual([2_032_495, 2_014_018, 2_009_101]);
    expect(filings?.[0]).toEqual({
      fileNumber: 2_032_495,
      formType: 'F3X',
      reportType: 'M10',
      coverageFrom: '2026-09-01',
      coverageThrough: '2026-09-30',
      amendmentIndicator: 'N',
      receiptDate: '2026-10-20',
    });
    const requests = transport.pages('api.open.fec.gov');
    expect(requests.map((req) => req.url)).toEqual([
      filingsUrl('C00797670', 2026, 1),
      filingsUrl('C00797670', 2026, 2),
    ]);
    for (const req of requests) {
      expect(req.url).not.toContain('api_key');
      expect(req.url).not.toContain(KEY);
      expect(req.headers['X-Api-Key']).toBe(KEY);
    }
    expect(state.rateLimited).toBe(false);
    expect(lines.map((line) => line.raw).join('\n')).not.toContain(KEY);
  });

  it('a 429 stops every later OpenFEC call in the run', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 429, body: 'OVER_RATE_LIMIT' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const state = { rateLimited: false };
    expect(await listF3xFilings(ctx, KEY, 'C00797670', 2026, state)).toBeNull();
    expect(state.rateLimited).toBe(true);
    const sent = transport.pages('api.open.fec.gov').length;
    expect(sent).toBeGreaterThan(0);
    expect(await listF3xFilings(ctx, KEY, 'C00441949', 2026, state)).toBeNull();
    expect(transport.pages('api.open.fec.gov')).toHaveLength(sent);
  });

  it('a refusal by robots.txt is a skipped lookup, not a rate limit', async () => {
    const { fetcher, transport, bucket } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? {
              status: 200,
              headers: { 'content-type': 'text/plain' },
              body: 'User-agent: *\nDisallow: /v1/*\n',
            }
          : { status: 200, body: '{}' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const state = { rateLimited: false };
    expect(await listF3xFilings(ctx, KEY, 'C00797670', 2026, state)).toBeNull();
    expect(state.rateLimited).toBe(false);
    expect(transport.pages('api.open.fec.gov')).toEqual([]);
  });
});
