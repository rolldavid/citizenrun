import { beforeEach, describe, expect, it } from 'vitest';
import { SnapshotSidecarSchema } from '../crawlers/archiver.ts';
import type { PipelineEnv } from '../env.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { bucketKeys } from './bucket.ts';
import type { DataBucket } from './bucket.ts';
import { HostRegistry, queueForLocalFetch, readQueue } from './fetch/hosts.ts';
import { TestClock, makeFetcher, robotsAnswer } from './fetch/test-fakes.ts';
import type { Scripted } from './fetch/test-fakes.ts';
import type { BrowserSession } from './fetch/browser.ts';
import { storeRawBody } from './fetch/cache.ts';
import type { BrowserPath, FetchRequest, FetchResult } from './fetch/types.ts';
import { runLocalFetch } from './local-fetch.ts';
import { createRunContext } from './runner.ts';

const HOST = 'blocked.example.test';
const NOW = '2026-11-26T12:00:00.000Z';
const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

/** No snapshot entries, and a browser that is never opened. */
const NO_SNAPSHOTS = {
  snapshots: [],
  browser: (): Promise<BrowserSession> => Promise.reject(new Error('no browser in this test')),
} as const;

beforeEach(async () => {
  await resetStorage();
});

async function blockHost(bucket: DataBucket, urls: readonly string[]): Promise<void> {
  const registry = new HostRegistry(bucket);
  await registry.load();
  registry.markBlocked(HOST, 403, 'challenge', NOW);
  await registry.save();
  for (const url of urls) {
    await queueForLocalFetch(bucket, HOST, {
      url,
      class: 'crawl',
      state: 'NC',
      purpose: 'cache',
      queued_at: NOW,
    });
  }
}

async function context(bucket: DataBucket, page: (url: URL) => Scripted) {
  const { log, lines } = captureLogger();
  const made = await makeFetcher({
    bucket,
    log,
    clock: new TestClock(Date.parse('2026-11-28T16:00:00.000Z')),
    handler: (_req, url) => (url.pathname === '/robots.txt' ? robotsAnswer(url) : page(url)),
  });
  const ctx = createRunContext({
    env: ENV,
    now: new Date(NOW),
    bucket,
    fetcher: made.fetcher,
    log,
  });
  return { ctx, lines, transport: made.transport };
}

describe('pnpm pipeline fetch --hosts blocked', () => {
  it('nothing blocked, nothing to do', async () => {
    const { bucket } = await getTestBucket('data');
    const { ctx, lines, transport } = await context(bucket, () => ({ status: 200 }));
    expect(await runLocalFetch(ctx, { state: null, ...NO_SNAPSHOTS })).toEqual({
      exitCode: 0,
      fetched: 0,
      left: 0,
    });
    expect(lines.some((line) => line.parsed.event === 'local_fetch.none')).toBe(true);
    expect(transport.requests).toHaveLength(0);
  });

  it('a queued URL is fetched into the cache and removed from the queue', async () => {
    const { bucket } = await getTestBucket('data');
    await blockHost(bucket, [`https://${HOST}/a`, `https://${HOST}/b`]);
    const { ctx } = await context(bucket, (url) => ({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: `<p>${url.pathname}</p>`,
    }));
    expect(await runLocalFetch(ctx, { state: null, ...NO_SNAPSHOTS })).toEqual({
      exitCode: 0,
      fetched: 2,
      left: 0,
    });
    expect(await readQueue(bucket, HOST)).toEqual([]);
    const cached: string[] = [];
    for await (const info of bucket.list(bucketKeys.rawCachePrefix())) {
      cached.push(info.key);
    }
    expect(cached).toHaveLength(2);
    // The registry is unchanged: only CI marks and lifts.
    const registry = new HostRegistry(bucket);
    await registry.load();
    expect(registry.blockedHosts()).toEqual([HOST]);
  });

  it('a state filter leaves other states queued', async () => {
    const { bucket } = await getTestBucket('data');
    await blockHost(bucket, [`https://${HOST}/a`]);
    const { ctx, transport } = await context(bucket, () => ({ status: 200, body: 'x' }));
    expect(await runLocalFetch(ctx, { state: 'WA', ...NO_SNAPSHOTS })).toEqual({
      exitCode: 0,
      fetched: 0,
      left: 0,
    });
    expect(transport.requests).toHaveLength(0);
    expect((await readQueue(bucket, HOST)).map((entry) => entry.url)).toEqual([
      `https://${HOST}/a`,
    ]);
  });

  it('a challenge stops the host and keeps its queue', async () => {
    const { bucket } = await getTestBucket('data');
    await blockHost(bucket, [`https://${HOST}/a`, `https://${HOST}/b`]);
    const { ctx, transport } = await context(bucket, () => ({
      status: 403,
      body: '<title>Attention Required! | Cloudflare</title>',
    }));
    expect(await runLocalFetch(ctx, { state: null, ...NO_SNAPSHOTS })).toEqual({
      exitCode: 1,
      fetched: 0,
      left: 2,
    });
    expect(transport.pages()).toHaveLength(1);
    expect((await readQueue(bucket, HOST)).map((entry) => entry.url)).toEqual([
      `https://${HOST}/a`,
      `https://${HOST}/b`,
    ]);
  });

  it('a queued snapshot URL is stored as the archiver would', async () => {
    const { bucket } = await getTestBucket('data');
    const listUrl = `https://${HOST}/lists/Candidate_Listing_2026.csv`;
    const registry = new HostRegistry(bucket);
    await registry.load();
    registry.markBlocked(HOST, 403, 'challenge', NOW);
    await registry.save();
    await queueForLocalFetch(bucket, HOST, {
      url: listUrl,
      class: 'adapter',
      state: 'NC',
      purpose: 'snapshot:nc-sbe',
      queued_at: NOW,
    });
    const { ctx, lines } = await context(bucket, () => ({
      status: 200,
      headers: { 'content-type': 'text/csv', etag: '"fixture-etag"' },
      body: 'county,contest\nFixture County,Fixture Office\n',
    }));
    expect(await runLocalFetch(ctx, { state: null, ...NO_SNAPSHOTS })).toEqual({
      exitCode: 0,
      fetched: 1,
      left: 0,
    });
    expect(await readQueue(bucket, HOST)).toEqual([]);
    const keys: string[] = [];
    for await (const info of bucket.list('')) {
      keys.push(info.key);
    }
    const listKey = 'raw/filings/NC/2026-11-26/nc-sbe/120000Z.csv';
    const sidecarKey = 'raw/filings/NC/2026-11-26/nc-sbe/120000Z.json';
    expect(keys).toContain(listKey);
    expect(keys).toContain(sidecarKey);
    // The list never reaches the raw cache.
    expect(keys.filter((key) => key.startsWith(bucketKeys.rawCachePrefix()))).toEqual([]);
    const sidecar = await bucket.getJson(sidecarKey, SnapshotSidecarSchema);
    expect(sidecar).toMatchObject({
      url: listUrl,
      fetched_at: NOW,
      status: 200,
      etag: '"fixture-etag"',
      bytes: 45,
    });
    expect(sidecar?.unchanged).toBeUndefined();
    const done = lines.filter((line) => line.parsed.event === 'snapshot.done');
    expect(done.map((line) => line.parsed.result)).toEqual(['saved']);
    expect(lines.some((line) => line.raw.includes('Fixture County'))).toBe(false);
  });
});

describe('a queued posted filing', () => {
  it('a queued fec_raw entry is written to raw/fec-filings/<committee>/<n>.fec and no cache/raw/ key is created', async () => {
    const { bucket } = await getTestBucket('data');
    const host = 'docquery.fec.gov';
    const url = 'https://docquery.fec.gov/dcdev/posted/1000001.fec';
    const registry = new HostRegistry(bucket);
    await registry.load();
    registry.markBlocked(host, 403, 'challenge', NOW);
    await registry.save();
    await queueForLocalFetch(bucket, host, {
      url,
      class: 'adapter',
      state: null,
      purpose: 'fec_raw:C00000001',
      queued_at: NOW,
    });
    // A made-up filing body; nobody is named in it.
    const body = 'HDR\u001cFEC\u001c8.5\n';
    const { ctx } = await context(bucket, () => ({ status: 200, body }));
    const result = await runLocalFetch(ctx, { state: null, ...NO_SNAPSHOTS });
    expect(result).toEqual({ exitCode: 0, fetched: 1, left: 0 });
    const key = bucketKeys.rawFecFiling('C00000001', 1000001);
    expect(new TextDecoder().decode((await bucket.getBytes(key)) ?? new Uint8Array())).toBe(body);
    const keys: string[] = [];
    for await (const info of bucket.list('cache/raw/')) {
      keys.push(info.key);
    }
    expect(keys).toEqual([]);
    expect(await readQueue(bucket, host)).toEqual([]);
  });
});

describe('collect-local: queued pages through the headed browser path', () => {
  /** A headed path that renders every page as `answer` says and records what it was asked for. */
  function headedPath(
    bucket: DataBucket,
    answer: (req: FetchRequest) => FetchResult | 'page',
  ): { pages: () => Promise<BrowserPath>; rendered: string[] } {
    const rendered: string[] = [];
    const path: BrowserPath = {
      async render(req) {
        rendered.push(req.url);
        const given = answer(req);
        if (given !== 'page') {
          return given;
        }
        const body = new Uint8Array(Buffer.from('<html><p>rendered fixture</p></html>', 'utf8'));
        const stored = await storeRawBody(bucket, body, 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256: stored.sha256,
          bytes: body.byteLength,
          cacheKey: stored.key,
          via: 'browser',
        };
      },
      download: () => Promise.reject(new Error('a queued file is read by the fetcher')),
      form: () => Promise.reject(new Error('no form session here')),
      close: () => Promise.resolve(),
    };
    return { pages: () => Promise.resolve(path), rendered };
  }

  it('a queued page is rendered by the headed path, and a queued file is read by the fetcher', async () => {
    const { bucket } = await getTestBucket('data');
    await blockHost(bucket, [`https://${HOST}/council`, `https://${HOST}/minutes.pdf`]);
    const { ctx, transport } = await context(bucket, () => ({
      status: 200,
      headers: { 'content-type': 'application/pdf' },
      body: '%PDF-1.4 fixture',
    }));
    const headed = headedPath(bucket, () => 'page');
    expect(await runLocalFetch(ctx, { state: null, ...NO_SNAPSHOTS, pages: headed.pages })).toEqual(
      { exitCode: 0, fetched: 2, left: 0 },
    );
    expect(headed.rendered).toEqual([`https://${HOST}/council`]);
    expect(transport.pages().map((req) => req.path)).toEqual(['/minutes.pdf']);
    expect(await readQueue(bucket, HOST)).toEqual([]);
    const cached: string[] = [];
    for await (const info of bucket.list(bucketKeys.rawCachePrefix())) {
      cached.push(info.key);
    }
    expect(cached.filter((key) => key.endsWith('.html'))).toHaveLength(1);
    expect(cached.filter((key) => key.endsWith('.pdf'))).toHaveLength(1);
  });

  it('a challenge on the headed path stops the host and keeps its queue', async () => {
    const { bucket } = await getTestBucket('data');
    await blockHost(bucket, [`https://${HOST}/a`, `https://${HOST}/b`]);
    const { ctx, transport } = await context(bucket, () => ({ status: 200, body: 'x' }));
    const headed = headedPath(bucket, () => ({
      kind: 'challenge',
      status: 403,
      marker: 'cloudflare',
    }));
    expect(await runLocalFetch(ctx, { state: null, ...NO_SNAPSHOTS, pages: headed.pages })).toEqual(
      { exitCode: 1, fetched: 0, left: 2 },
    );
    expect(headed.rendered).toEqual([`https://${HOST}/a`]);
    expect(transport.pages()).toHaveLength(0);
    expect((await readQueue(bucket, HOST)).map((entry) => entry.url)).toEqual([
      `https://${HOST}/a`,
      `https://${HOST}/b`,
    ]);
  });
});
