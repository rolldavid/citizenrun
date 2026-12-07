import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import type { AdapterContext, PreviousSnapshot } from '../../types.ts';
import { parseTableAdapterConfig } from './config.ts';
import type { TableAdapterConfig } from './config.ts';
import { makeTableAdapter } from './adapter.ts';
import { zzParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';

function fixture(name: string): string {
  return readFileSync(join(import.meta.dirname, '__fixtures__', name), 'utf8');
}

const COUNTY = parseTableAdapterConfig(fixture('zz-fixture-county.yaml'), 'county');
const STATE = parseTableAdapterConfig(fixture('zz-fixture-state.yaml'), 'state');
const LIST_2026 = 'https://files.example.test/state/Candidates_2026.csv';
const LIST_2027 = 'https://files.example.test/state/Candidates_2027.csv';
const PAGE_CACHE_KEY = 'cache/raw/fixture-page.html';
const NOW = '2027-03-10T14:29:00.000Z';

type Call = { method: 'fetch' | 'download'; req: FetchRequest; key: string | null };

/** A fetcher that answers the page with `html` and a download with `download` (and the fixture body), recording each call. */
function fakeFetcher(input: { html?: string; download?: FetchResult; sha256?: string }): {
  fetcher: Fetcher;
  calls: Call[];
  bucket: ReturnType<typeof memoryBucket>;
} {
  const bucket = memoryBucket();
  const calls: Call[] = [];
  const fetcher: Fetcher = {
    async fetch(req) {
      calls.push({ method: 'fetch', req, key: null });
      const body = new TextEncoder().encode(input.html ?? '');
      await bucket.putBytes(PAGE_CACHE_KEY, body, 'text/html');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: 'a'.repeat(64),
        bytes: body.length,
        cacheKey: PAGE_CACHE_KEY,
      };
    },
    async download(req, key) {
      calls.push({ method: 'download', req, key });
      const result: FetchResult = input.download ?? {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/csv',
        etag: '"fixture-etag-2"',
        lastModified: 'Wed, 10 Mar 2027 12:00:00 GMT',
        sha256: input.sha256 ?? 'b'.repeat(64),
        bytes: 9,
        cacheKey: 'unused',
      };
      if (result.kind === 'ok') {
        await bucket.putBytes(key, new TextEncoder().encode('a,b\r\n1,2\r\n'), 'text/csv');
      }
      return result;
    },
    stream() {
      return Promise.reject(new Error('stream is not used'));
    },
  };
  return { fetcher, calls, bucket };
}

function context(
  bucket: ReturnType<typeof memoryBucket>,
  previous: PreviousSnapshot | null,
): AdapterContext {
  return {
    run: filingsRunContext({ bucket, now: NOW }),
    parse: zzParseContext,
    previous,
  };
}

function previousOf(url: string, sha256: string): PreviousSnapshot {
  return {
    url,
    rawKey: 'raw/filings/ZZ/2027-03-10/fixture/132900Z.csv',
    sha256,
    etag: '"fixture-etag-1"',
    lastModified: 'Tue, 09 Mar 2027 12:00:00 GMT',
    fetchedAt: '2027-03-10T13:29:00.000Z',
  };
}

function linkPage(hrefs: readonly string[]): string {
  return `<html><body>${hrefs.map((href) => `<a href="${href}">List</a>`).join('')}</body></html>`;
}

describe('makeTableAdapter', () => {
  it('is a single-file adapter whose identity and request mode come from the configuration', () => {
    const county = makeTableAdapter(COUNTY);
    expect(county).toMatchObject({
      id: 'zz-fixture-county',
      state: 'ZZ',
      class: 'single_file',
      conditional: true,
      coversLocalOffices: true,
    });
    const state = makeTableAdapter(STATE);
    expect(state).toMatchObject({ conditional: false, coversLocalOffices: false });
    const ownState: TableAdapterConfig = { ...COUNTY, jurisdiction_key: 'state:ZZ' };
    expect(makeTableAdapter(ownState).coversLocalOffices).toBe(false);
  });

  it('parses its saved list with no personal data', () => {
    const result = makeTableAdapter(COUNTY).parse(
      new TextEncoder().encode(fixture('zz-fixture-county.html')),
      zzParseContext,
    );
    expect(result.rows).toHaveLength(8);
    expectNoPersonalData(result.rows);
  });
});

describe('the fetch', () => {
  it('downloads a configured url into raw/filings/ with the last validators of that url', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({});
    const adapter = makeTableAdapter(COUNTY, { fetcher });
    const snapshot = await adapter.fetch(
      context(bucket, previousOf(COUNTY.url ?? '', 'c'.repeat(64))),
    );
    expect(calls.map((call) => call.method)).toEqual(['download']);
    expect(calls[0]?.req).toMatchObject({
      url: COUNTY.url,
      class: 'adapter',
      state: 'ZZ',
      purpose: 'snapshot:zz-fixture-county',
      conditional: { etag: '"fixture-etag-1"', lastModified: 'Tue, 09 Mar 2027 12:00:00 GMT' },
    });
    expect(snapshot).toMatchObject({
      bodyKey: 'raw/filings/ZZ/2027-03-10/zz-fixture-county/142900Z.html',
      url: COUNTY.url,
      etag: '"fixture-etag-2"',
      sha256: 'b'.repeat(64),
    });
    expect(bucket.keys()).toContain('raw/filings/ZZ/2027-03-10/zz-fixture-county/142900Z.json');
    expect(bucket.keys().some((key) => key.startsWith('cache/'))).toBe(false);
  });

  it('returns null when the source answers not modified', async () => {
    const { fetcher, bucket } = fakeFetcher({
      download: { kind: 'not_modified', finalUrl: COUNTY.url ?? '' },
    });
    const adapter = makeTableAdapter(COUNTY, { fetcher });
    expect(
      await adapter.fetch(context(bucket, previousOf(COUNTY.url ?? '', 'c'.repeat(64)))),
    ).toBeNull();
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
  });

  it('follows the newest linked list and sends no validators when not conditional', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({ html: linkPage([LIST_2026, LIST_2027]) });
    const adapter = makeTableAdapter(STATE, { fetcher });
    const snapshot = await adapter.fetch(context(bucket, previousOf(LIST_2027, 'c'.repeat(64))));
    expect(calls.map((call) => call.method)).toEqual(['fetch', 'download']);
    expect(calls[0]?.req.url).toBe(STATE.page);
    expect(calls[1]?.req.url).toBe(LIST_2027);
    expect(calls[1]?.req.conditional).toBeUndefined();
    expect(snapshot?.bodyKey).toBe('raw/filings/ZZ/2027-03-10/zz-fixture-state/142900Z.csv');
  });

  it('treats a body equal to the last one as not modified, keeping only an unchanged sidecar', async () => {
    const same = 'd'.repeat(64);
    const { fetcher, bucket } = fakeFetcher({ html: linkPage([LIST_2027]), sha256: same });
    const adapter = makeTableAdapter(STATE, { fetcher });
    expect(await adapter.fetch(context(bucket, previousOf(LIST_2027, same)))).toBeNull();
    const raw = bucket.keys().filter((key) => key.startsWith('raw/'));
    expect(raw).toEqual(['raw/filings/ZZ/2027-03-10/zz-fixture-state/142900Z.json']);
    const sidecar = await bucket.getJson(raw[0] ?? '', FilingSidecarSchema);
    expect(sidecar).toMatchObject({ unchanged: true, sha256: same, url: LIST_2027 });
    // The same body under another address is a new list.
    const other = fakeFetcher({ html: linkPage([LIST_2027]), sha256: same });
    const fresh = await makeTableAdapter(STATE, { fetcher: other.fetcher }).fetch(
      context(other.bucket, previousOf(LIST_2026, same)),
    );
    expect(fresh?.sha256).toBe(same);
  });

  it('stores a workbook under its own extension', async () => {
    const { fetcher, bucket } = fakeFetcher({});
    const workbook: TableAdapterConfig = { ...COUNTY, format: 'xlsx' };
    const snapshot = await makeTableAdapter(workbook, { fetcher }).fetch(context(bucket, null));
    expect(snapshot?.bodyKey).toBe('raw/filings/ZZ/2027-03-10/zz-fixture-county/142900Z.xlsx');
  });

  it('fails when the page links no https list', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({
      html: linkPage(['http://files.example.test/state/Candidates_2027.csv', '/other.pdf']),
    });
    await expect(
      makeTableAdapter(STATE, { fetcher }).fetch(context(bucket, null)),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'fetch_failed' });
    expect(calls.map((call) => call.method)).toEqual(['fetch']);
  });

  it('maps the fetch layer refusals', async () => {
    const cases: [FetchResult, string][] = [
      [{ kind: 'disallowed', reason: 'blocked_host' }, 'disallowed'],
      [{ kind: 'challenge', status: 403 }, 'challenge'],
      [{ kind: 'error', status: 500, reason: 'http_status' }, 'fetch_failed'],
    ];
    for (const [download, reason] of cases) {
      const { fetcher, bucket } = fakeFetcher({ download });
      await expect(
        makeTableAdapter(COUNTY, { fetcher }).fetch(context(bucket, null)),
      ).rejects.toMatchObject({ name: 'FilingFetchError', reason });
    }
  });
});
