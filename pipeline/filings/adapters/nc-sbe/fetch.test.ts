import { describe, expect, it } from 'vitest';
import type { FetchRequest, FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFetchError } from '../../types.ts';
import type { AdapterContext, PreviousSnapshot } from '../../types.ts';
import { ncParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { NC_LIST_PAGE, fetchNcList, newestListLink } from './fetch.ts';

const LIST_2026 = 'https://files.example.test/Elections/2026/Candidate_Listing_2026.csv';
const LIST_2027 = 'https://files.example.test/Elections/2027/Candidate_Listing_2027.csv';
const PAGE_CACHE_KEY = 'cache/raw/fixture-page.html';

/** A list page built for the test, linking the given hrefs. */
function page(hrefs: readonly string[]): string {
  const links = hrefs.map((href) => `<li><a href="${href}">Fixture list</a></li>`).join('');
  return `<html><body><ul>${links}</ul></body></html>`;
}

type Call = { method: 'fetch' | 'download'; req: FetchRequest; key: string | null };

/** A fetcher that answers the page with `html` and the list download with `download`, recording each call. */
function fakeFetcher(input: { html: string; pageResult?: FetchResult; download?: FetchResult }): {
  fetcher: Fetcher;
  calls: Call[];
  bucket: ReturnType<typeof memoryBucket>;
} {
  const bucket = memoryBucket();
  const calls: Call[] = [];
  const fetcher: Fetcher = {
    async fetch(req) {
      calls.push({ method: 'fetch', req, key: null });
      if (input.pageResult !== undefined) {
        return input.pageResult;
      }
      const bytes = new TextEncoder().encode(input.html);
      await bucket.putBytes(PAGE_CACHE_KEY, bytes, 'text/html');
      return {
        kind: 'ok',
        finalUrl: NC_LIST_PAGE,
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: 'a'.repeat(64),
        bytes: bytes.length,
        cacheKey: PAGE_CACHE_KEY,
      };
    },
    async download(req, key) {
      calls.push({ method: 'download', req, key });
      const result = input.download ?? {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/csv',
        etag: '"fixture-etag-2"',
        lastModified: 'Mon, 30 Nov 2026 12:00:00 GMT',
        sha256: 'b'.repeat(64),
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

function adapterContext(
  bucket: ReturnType<typeof memoryBucket>,
  previous: PreviousSnapshot | null,
): AdapterContext {
  return {
    run: filingsRunContext({ bucket, now: '2026-12-01T10:29:00.000Z' }),
    parse: ncParseContext,
    previous,
  };
}

const PREVIOUS: PreviousSnapshot = {
  url: LIST_2026,
  rawKey: 'raw/filings/NC/2026-11-30/nc-sbe/092900Z.csv',
  sha256: 'c'.repeat(64),
  etag: '"fixture-etag-1"',
  lastModified: 'Sun, 25 Oct 2026 16:00:05 GMT',
  fetchedAt: '2026-11-30T09:29:00.000Z',
};

describe('fetch uses conditional requests', () => {
  it('sends the previous validators for the same file and returns null when not modified', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({
      html: page([
        LIST_2026,
        'https://files.example.test/Elections/2025/Candidate_Listing_2025.csv',
      ]),
      download: { kind: 'not_modified', finalUrl: LIST_2026 },
    });
    const result = await fetchNcList(adapterContext(bucket, PREVIOUS), fetcher);
    expect(result).toBeNull();
    const download = calls.find((call) => call.method === 'download');
    expect(download?.req.url).toBe(LIST_2026);
    expect(download?.req.conditional).toEqual({
      etag: PREVIOUS.etag,
      lastModified: PREVIOUS.lastModified,
    });
    expect(bucket.keys().filter((key) => key.startsWith('raw/'))).toEqual([]);
  });

  it('fetches a newer year whole, with no conditional headers', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({ html: page([LIST_2026, LIST_2027]) });
    const result = await fetchNcList(adapterContext(bucket, PREVIOUS), fetcher);
    const download = calls.find((call) => call.method === 'download');
    expect(download?.req.url).toBe(LIST_2027);
    expect(download?.req.conditional).toBeUndefined();
    expect(result).toMatchObject({
      bodyKey: 'raw/filings/NC/2026-12-01/nc-sbe/102900Z.csv',
      url: LIST_2027,
      etag: '"fixture-etag-2"',
      lastModified: 'Mon, 30 Nov 2026 12:00:00 GMT',
    });
    // The sidecar beside the body, in the archiver's layout.
    expect(bucket.keys()).toContain('raw/filings/NC/2026-12-01/nc-sbe/102900Z.json');
  });

  it('throws fetch_failed when the page links no candidate file', async () => {
    const { fetcher, bucket } = fakeFetcher({
      html: page(['https://files.example.test/Elections/2026/Candidate_Listing_2026_rev1.csv']),
    });
    await expect(fetchNcList(adapterContext(bucket, null), fetcher)).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'fetch_failed',
    });
  });

  it('maps the fetch layer refusals', async () => {
    const challenged = fakeFetcher({ html: '', pageResult: { kind: 'challenge', status: 403 } });
    await expect(
      fetchNcList(adapterContext(challenged.bucket, null), challenged.fetcher),
    ).rejects.toMatchObject({ reason: 'challenge' });

    const listChallenged = fakeFetcher({
      html: page([LIST_2026]),
      download: { kind: 'challenge', status: 503 },
    });
    await expect(
      fetchNcList(adapterContext(listChallenged.bucket, null), listChallenged.fetcher),
    ).rejects.toMatchObject({ reason: 'challenge' });

    const robots = fakeFetcher({
      html: '',
      pageResult: { kind: 'disallowed', reason: 'blocked_host' },
    });
    await expect(
      fetchNcList(adapterContext(robots.bucket, null), robots.fetcher),
    ).rejects.toMatchObject({ reason: 'disallowed' });

    const failed = fakeFetcher({
      html: page([LIST_2026]),
      download: { kind: 'error', status: 500, reason: 'http_status' },
    });
    const error: unknown = await fetchNcList(adapterContext(failed.bucket, null), failed.fetcher)
      .then(() => null)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(FilingFetchError);
    expect((error as FilingFetchError).reason).toBe('fetch_failed');
  });

  it('never takes an http link', async () => {
    const http2027 = LIST_2027.replace('https:', 'http:');
    expect(newestListLink(page([http2027]), NC_LIST_PAGE)).toBeNull();
    const { fetcher, calls, bucket } = fakeFetcher({ html: page([LIST_2026, http2027]) });
    await fetchNcList(adapterContext(bucket, null), fetcher);
    expect(calls.find((call) => call.method === 'download')?.req.url).toBe(LIST_2026);
  });

  it('resolves a relative link against the page', () => {
    expect(newestListLink(page(['/files/Candidate_Listing_2026.csv']), NC_LIST_PAGE)).toBe(
      'https://www.ncsbe.gov/files/Candidate_Listing_2026.csv',
    );
  });

  it('requests the list with download only, marked as a snapshot; the page carries no purpose', async () => {
    const { fetcher, calls, bucket } = fakeFetcher({ html: page([LIST_2026]) });
    await fetchNcList(adapterContext(bucket, null), fetcher);
    const fetched = calls.filter((call) => call.method === 'fetch');
    expect(fetched.map((call) => call.req.url)).toEqual([NC_LIST_PAGE]);
    expect(fetched[0]?.req.purpose).toBeUndefined();
    expect(fetched[0]?.req.class).toBe('adapter');
    const downloads = calls.filter((call) => call.method === 'download');
    expect(downloads).toHaveLength(1);
    expect(downloads[0]?.req).toMatchObject({
      url: LIST_2026,
      class: 'adapter',
      state: 'NC',
      purpose: 'snapshot:nc-sbe',
    });
    expect(downloads[0]?.key).toMatch(/^raw\/filings\/NC\/2026-12-01\/nc-sbe\/\d{6}Z\.csv$/);
  });
});
