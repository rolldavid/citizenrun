import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bucketKeys } from '../bucket.ts';
import type { DataBucket } from '../bucket.ts';
import { repoRoot } from '../paths.ts';
import {
  AUTHORIZATION_HOSTS,
  ForbiddenHostError,
  HEADERS_TIMEOUT_MS,
  MAX_HEADERS_TIMEOUT_MS,
  createFetcher,
  effectiveHeadersTimeoutMs,
  modeFromRegisterOnly,
  strikesHost,
  termsUnreadSourceIds,
} from './fetcher.ts';
import type { BrowserPathOpenOptions } from './fetcher.ts';
import { HostModesFileSchema, readHostModes } from './host-modes.ts';
import {
  FetchQueueSchema,
  HOST_MIN_GAP_MS,
  HostRegistrySchema,
  KEYED_API_LIMIT_SHARE,
  RATE_LIMIT_RETRY_MS,
  readQueue,
} from './hosts.ts';
import type { SourceHostRules } from './hosts.ts';
import { compileModeRules } from './modes.ts';
import type { ModeRule, SourceMode } from './modes.ts';
import type { BrowserPath, FetchRequest, FetchResult } from './types.ts';
import { DAILY_CAP, MIN_GAP_MS } from './rate.ts';
import {
  FakeTransport,
  TestClock,
  makeFetcher,
  removeStateDirs,
  robotsAnswer,
  tempStateDir,
} from './test-fakes.ts';
import type { Handler, Scripted } from './test-fakes.ts';
import { productToken, userAgent } from './user-agent.ts';

const HOST = 'a.example.test';
const PAGE = `https://${HOST}/page`;
const CHALLENGE_BODY = '<html><head><title>Just a moment...</title></head></html>';

afterEach(async () => {
  await removeStateDirs();
});

/** Answers robots.txt from `robots` (404 when a host has none) and every other path with `page`. */
function site(
  page: (url: URL) => Scripted | 'network_error',
  robots: Readonly<Record<string, Scripted>> = {},
): Handler {
  return (_req, url) => (url.pathname === '/robots.txt' ? robotsAnswer(url, robots) : page(url));
}

const ok = (body = '<p>fixture</p>', headers: Record<string, string> = {}): Scripted => ({
  status: 200,
  headers: { 'content-type': 'text/html', ...headers },
  body,
});

function starts(transport: FakeTransport, host: string): number[] {
  return transport.requests.filter((req) => req.host === host).map((req) => req.startedAt);
}

function expectGaps(times: readonly number[]): void {
  for (let i = 1; i < times.length; i += 1) {
    expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(MIN_GAP_MS);
  }
}

/** The fetch.done lines of a run, parsed. */
function doneLines(lines: readonly { parsed: Record<string, unknown> }[]) {
  return lines.filter((line) => line.parsed.event === 'fetch.done').map((line) => line.parsed);
}

const DISALLOW_ALL: Scripted = { status: 200, body: 'User-agent: *\nDisallow: /\n' };

describe('reads and records robots.txt, never refusing for it (D-982)', () => {
  it('a disallowed path is requested and recorded as disallowed_read', async () => {
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: site(() => ok(), {
        [HOST]: { status: 200, body: 'User-agent: *\nDisallow: /private\n' },
      }),
    });
    const result = await fetcher.fetch({ url: `https://${HOST}/private/x`, class: 'dataset' });
    expect(result.kind).toBe('ok');
    expect(transport.requests.map((req) => req.path)).toEqual(['/robots.txt', '/private/x']);
    expect(doneLines(lines)).toEqual([
      expect.objectContaining({ host: HOST, result: 'ok', status: 200, robots: 'disallowed_read' }),
    ]);
  });

  it('a group naming our token that disallows everything is read and recorded too', async () => {
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: site(() => ok(), {
        [HOST]: {
          status: 200,
          body: `User-agent: ${productToken()}\nDisallow: /\n\nUser-agent: *\nAllow: /\n`,
        },
      }),
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    expect(transport.pages(HOST)).toHaveLength(1);
    expect(doneLines(lines)[0]).toMatchObject({ robots: 'disallowed_read' });
  });

  it('an allowed path is recorded as allowed, and a host with no robots.txt as absent', async () => {
    const { log, lines } = captureLogger();
    const { fetcher } = await makeFetcher({
      log,
      handler: site(() => ok(), {
        [HOST]: { status: 200, body: 'User-agent: *\nDisallow: /private\n' },
      }),
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    expect((await fetcher.fetch({ url: 'https://b.example.test/x', class: 'dataset' })).kind).toBe(
      'ok',
    );
    expect(doneLines(lines).map((line) => line.robots)).toEqual(['allowed', 'absent']);
  });

  it('robots is cached for at most 24 hours', async () => {
    const { fetcher, transport, clock } = await makeFetcher({ handler: site(() => ok()) });
    const start = clock.now();
    expect((await fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    expect(transport.robots()).toHaveLength(1);
    clock.set(start + 23 * 60 * 60 * 1000);
    expect((await fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    expect(transport.robots()).toHaveLength(1);
    clock.set(start + 25 * 60 * 60 * 1000);
    expect((await fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    expect(transport.robots()).toHaveLength(2);
  });

  it('404 robots allows', async () => {
    const { fetcher, transport } = await makeFetcher({ handler: site(() => ok()) });
    const result = await fetcher.fetch({ url: PAGE, class: 'dataset' });
    expect(result.kind).toBe('ok');
    expect(transport.pages()).toHaveLength(1);
  });

  it('a 503 robots.txt no longer refuses the host: the page is fetched, recorded unavailable', async () => {
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: site(() => ok(), { [HOST]: { status: 503, body: 'unavailable' } }),
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    expect(transport.pages()).toHaveLength(1);
    expect(doneLines(lines)[0]).toMatchObject({ result: 'ok', robots: 'unavailable' });
  });

  it('a robots.txt status outside 100 to 599 is recorded unavailable and the page fetched', async () => {
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: site(() => ok(), { [HOST]: { status: 999, body: 'odd' } }),
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    expect(transport.pages()).toHaveLength(1);
    expect(doneLines(lines)[0]).toMatchObject({ robots: 'unavailable' });
  });

  it('robots.txt behind a challenge is still treated as a blocked host', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok(), { [HOST]: { status: 403, body: CHALLENGE_BODY } }),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'challenge',
      status: 403,
    });
    expect(fetcher.stoppedHosts()).toEqual([HOST]);
    expect(transport.pages()).toHaveLength(0);
  });

  it('robots.txt behind a challenge in CI marks the host and queues the URL', async () => {
    const { fetcher, bucket, transport } = await makeFetcher({
      isCi: true,
      handler: site(() => ok(), { [HOST]: { status: 503, body: CHALLENGE_BODY } }),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'crawl', state: 'NC' })).toEqual({
      kind: 'challenge',
      status: 503,
    });
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.status).toBe('blocked_from_ci');
    expect(transport.pages()).toHaveLength(0);
  });

  it('a disallowed path keeps our user agent, never another', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok(), { [HOST]: DISALLOW_ALL }),
    });
    await fetcher.fetch({ url: PAGE, class: 'crawl', headers: { 'User-Agent': 'Mozilla/5.0' } });
    expect(transport.requests).toHaveLength(2);
    for (const req of transport.requests) {
      expect(req.headers['User-Agent']).toBe(userAgent('0.0.0'));
    }
  });

  it('disallowed paths keep the two-second spacing and one connection per host', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok('x'.repeat(20_000)), { [HOST]: DISALLOW_ALL }),
    });
    const results = await Promise.all(
      ['/a', '/b', '/c'].map((path) =>
        fetcher.fetch({ url: `https://${HOST}${path}`, class: 'crawl' }),
      ),
    );
    expect(results.map((result) => result.kind)).toEqual(['ok', 'ok', 'ok']);
    const times = starts(transport, HOST);
    expect(times).toHaveLength(4);
    expectGaps(times);
    expect(transport.maxOpenPerHost.get(HOST)).toBe(1);
  });

  it('a disallowed path is refused at the daily cap, robots.txt counted in the day', async () => {
    const stateDir = await tempStateDir();
    const clock = new TestClock('2026-12-05T12:00:00.000Z');
    const counts = join(stateDir, 'counts', '2026-12-05');
    await mkdir(counts, { recursive: true });
    await writeFile(join(counts, HOST), String(DAILY_CAP - 2));
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok(), { [HOST]: DISALLOW_ALL }),
      clock,
      stateDir,
    });
    // robots.txt and the first page take the last two requests of the day.
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    expect(await readFile(join(counts, HOST), 'utf8')).toBe(String(DAILY_CAP));
    expect(await fetcher.fetch({ url: `https://${HOST}/next`, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'daily_cap',
    });
    expect(transport.requests.map((req) => req.path)).toEqual(['/robots.txt', '/page']);
  });

  it('with a host daily cap of 0 a request past the default cap is sent and counted', async () => {
    const stateDir = await tempStateDir();
    const clock = new TestClock('2026-12-05T12:00:00.000Z');
    const counts = join(stateDir, 'counts', '2026-12-05');
    await mkdir(counts, { recursive: true });
    await writeFile(join(counts, HOST), String(DAILY_CAP));
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok(), { [HOST]: DISALLOW_ALL }),
      clock,
      stateDir,
      hostDailyCap: 0,
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    expect((await fetcher.fetch({ url: `https://${HOST}/next`, class: 'crawl' })).kind).toBe('ok');
    expect(transport.requests.map((req) => req.path)).toEqual(['/robots.txt', '/page', '/next']);
    expect(await readFile(join(counts, HOST), 'utf8')).toBe(String(DAILY_CAP + 3));
  });

  it('a disallowed path still backs off on 429 and blocks the host after three', async () => {
    const { fetcher, transport, clock } = await makeFetcher({
      handler: site(() => ({ status: 429 }), { [HOST]: DISALLOW_ALL }),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'challenge',
      status: 429,
    });
    expect(clock.sleeps.filter((ms) => ms > MIN_GAP_MS)).toEqual([4000, 8000, 16_000]);
    expect(transport.pages()).toHaveLength(4);
    expect(fetcher.stoppedHosts()).toEqual([HOST]);
  });

  it('a disallowed path still backs off on 503 and honours Retry-After', async () => {
    let calls = 0;
    const { fetcher, clock } = await makeFetcher({
      handler: site(
        () => {
          calls += 1;
          return calls === 1 ? { status: 503, headers: { 'retry-after': '30' } } : ok();
        },
        { [HOST]: DISALLOW_ALL },
      ),
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    expect(clock.sleeps.filter((ms) => ms > MIN_GAP_MS)).toEqual([30_000]);
  });

  it('a disallowed path that answers a challenge or a bot-detection 403 stops the host', async () => {
    for (const answer of [
      { status: 503, body: CHALLENGE_BODY },
      { status: 403, body: 'Forbidden' },
    ]) {
      const { fetcher, transport } = await makeFetcher({
        handler: site(() => answer, { [HOST]: DISALLOW_ALL }),
      });
      expect(await fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual({
        kind: 'challenge',
        status: answer.status,
      });
      expect(fetcher.stoppedHosts()).toEqual([HOST]);
      const before = transport.requests.length;
      expect(await fetcher.fetch({ url: `https://${HOST}/other`, class: 'crawl' })).toEqual({
        kind: 'disallowed',
        reason: 'blocked_host',
      });
      expect(transport.requests).toHaveLength(before);
    }
  });

  it('a forbidden host is never requested, whatever its robots.txt says', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok()),
      hostRules: { forbiddenHosts: ['ncsl.org'], resultsHosts: [], keyedApis: [] },
    });
    await expect(fetcher.fetch({ url: 'https://www.ncsl.org/x', class: 'crawl' })).rejects.toThrow(
      ForbiddenHostError,
    );
    await expect(fetcher.robotsFor('https://www.ncsl.org/x')).rejects.toThrow(ForbiddenHostError);
    expect(transport.requests).toHaveLength(0);
  });

  it('a redirect reads robots.txt on each host and records the final one', async () => {
    const { log, lines } = captureLogger();
    const tarball = 'https://api.github.com/repos/openstates/people/tarball/main';
    const codeload = 'https://codeload.github.com/openstates/people/legacy.tar.gz/refs/heads/main';
    const { fetcher, transport, bucket } = await makeFetcher({
      log,
      handler: site(
        (url) =>
          url.hostname === 'api.github.com'
            ? { status: 302, headers: { location: codeload } }
            : { status: 200, headers: { 'content-type': 'application/x-gzip' }, body: 'tar' },
        { 'api.github.com': DISALLOW_ALL, 'codeload.github.com': DISALLOW_ALL },
      ),
    });
    const result = await fetcher.download(
      { url: tarball, class: 'dataset' },
      'datasets/x/main.tar.gz',
    );
    expect(result).toMatchObject({ kind: 'ok', finalUrl: codeload, bytes: 3 });
    expect(transport.requests.map((req) => `${req.host}${req.path}`)).toEqual([
      'api.github.com/robots.txt',
      'api.github.com/repos/openstates/people/tarball/main',
      'codeload.github.com/robots.txt',
      'codeload.github.com/openstates/people/legacy.tar.gz/refs/heads/main',
    ]);
    expect(await bucket.getBytes('datasets/x/main.tar.gz')).not.toBeNull();
    expect(doneLines(lines)[0]).toMatchObject({
      host: 'codeload.github.com',
      robots: 'disallowed_read',
    });
  });
});

describe('robotsFor (D-982)', () => {
  it('reports the robots reading for the record, a stopped host as a challenge', async () => {
    const { fetcher } = await makeFetcher({
      handler: site(() => ({ status: 403, body: CHALLENGE_BODY }), { [HOST]: DISALLOW_ALL }),
    });
    expect(await fetcher.robotsFor(PAGE)).toMatchObject({
      verdict: { kind: 'rules' },
      decision: 'disallowed',
    });
    expect(await fetcher.robotsFor('https://b.example.test/x')).toMatchObject({
      verdict: { kind: 'absent' },
      decision: 'absent',
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('challenge');
    expect((await fetcher.robotsFor(PAGE)).verdict.kind).toBe('challenge');
  });
});

describe('keyed public APIs (D-981)', () => {
  const API = 'api.open.fec.gov';
  const API_URL = `https://${API}/v1/committee/C00401224/`;
  // A made-up key: never a real one.
  const KEY = 'fixture-keyed-api-key-0123456789abcdef';
  const RULES: SourceHostRules = {
    forbiddenHosts: [],
    resultsHosts: [],
    keyedApis: [
      { host: API, keyVariable: 'FEC_API_KEY', keyHeader: 'X-Api-Key', limitPerHour: 1000 },
    ],
  };
  const DISALLOW_V1: Scripted = { status: 200, body: 'User-agent: *\nDisallow: /v1/*\n' };
  const ROBOTS = {
    [API]: DISALLOW_V1,
    [`sub.${API}`]: DISALLOW_V1,
    [HOST]: DISALLOW_ALL,
  };
  const json = () => ok('{"results":[]}', { 'content-type': 'application/json' });

  it('a request carrying the key reads robots.txt like any other and records it', async () => {
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: site(json, ROBOTS),
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    const result = await fetcher.fetch({
      url: API_URL,
      class: 'api',
      headers: { 'X-Api-Key': KEY },
    });
    expect(result.kind).toBe('ok');
    expect(transport.robots(API)).toHaveLength(1);
    expect(transport.pages(API)).toHaveLength(1);
    // The user agent is ours as always.
    expect(transport.pages(API)[0]?.headers['User-Agent']).toBe(userAgent('0.0.0'));
    const done = lines.find((line) => line.parsed.event === 'fetch.done');
    expect(done?.parsed).toMatchObject({
      host: API,
      class: 'api',
      status: 200,
      result: 'ok',
      robots: 'disallowed_read',
    });
  });

  it('the header name is matched in any case', async () => {
    const { fetcher } = await makeFetcher({
      handler: site(json, ROBOTS),
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    const result = await fetcher.fetch({
      url: API_URL,
      class: 'api',
      headers: { 'x-api-key': KEY },
    });
    expect(result.kind).toBe('ok');
  });

  it('the same host without the key, or with another value, is fetched too, at the API pace', async () => {
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: site(json, ROBOTS),
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    expect((await fetcher.fetch({ url: API_URL, class: 'api' })).kind).toBe('ok');
    expect(
      (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'X-Api-Key': 'DEMO_KEY' } }))
        .kind,
    ).toBe('ok');
    // The key in another header is not the key.
    expect(
      (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'X-Other': KEY } })).kind,
    ).toBe('ok');
    expect(transport.pages(API)).toHaveLength(3);
    expect(doneLines(lines).map((line) => line.robots)).toEqual([
      'disallowed_read',
      'disallowed_read',
      'disallowed_read',
    ]);
    const times = starts(transport, API);
    const gaps = times.slice(1).map((at, i) => at - (times[i] ?? 0));
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(4000);
  });

  it('a registered host is fetched while its key is not set', async () => {
    for (const apiKeys of [{}, { FEC_API_KEY: null }, { FEC_API_KEY: '' }]) {
      const { fetcher, transport } = await makeFetcher({
        handler: site(json, ROBOTS),
        hostRules: RULES,
        apiKeys,
      });
      expect(
        (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'X-Api-Key': KEY } })).kind,
      ).toBe('ok');
      expect(transport.pages(API)).toHaveLength(1);
    }
  });

  it('an unregistered host with a disallow is fetched too, key or not, at the two-second pace', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(json, ROBOTS),
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    expect(
      (await fetcher.fetch({ url: PAGE, class: 'api', headers: { 'X-Api-Key': KEY } })).kind,
    ).toBe('ok');
    // A subdomain of a keyed host is not the keyed host.
    const sub = `sub.${API}`;
    for (const path of ['/v1/a', '/v1/b']) {
      expect(
        (
          await fetcher.fetch({
            url: `https://${sub}${path}`,
            class: 'api',
            headers: { 'X-Api-Key': KEY },
          })
        ).kind,
      ).toBe('ok');
    }
    const times = starts(transport, sub);
    expect(times).toHaveLength(3);
    expectGaps(times);
    expect(Math.min(...times.slice(1).map((at, i) => at - (times[i] ?? 0)))).toBeLessThan(4000);
  });

  it('keeps to 900 requests an hour: starts at least 4,000 ms apart, also when sent at once', async () => {
    expect(Math.floor(1000 * KEYED_API_LIMIT_SHARE)).toBe(900);
    const { fetcher, transport } = await makeFetcher({
      handler: site(json, ROBOTS),
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    const req = (i: number) => ({
      url: `${API_URL}?page=${String(i)}`,
      class: 'api' as const,
      headers: { 'X-Api-Key': KEY },
    });
    for (let i = 0; i < 5; i += 1) {
      expect((await fetcher.fetch(req(i))).kind).toBe('ok');
    }
    const results = await Promise.all([5, 6, 7, 8].map((i) => fetcher.fetch(req(i))));
    expect(results.map((r) => r.kind)).toEqual(['ok', 'ok', 'ok', 'ok']);
    const times = starts(transport, API);
    // robots.txt and nine pages.
    expect(times).toHaveLength(10);
    const gaps = times.slice(1).map((at, i) => at - (times[i] ?? 0));
    const least = Math.min(...gaps);
    expect(least).toBeGreaterThanOrEqual(4000);
    // Starts that far apart put at most 900 in any hour: under OpenFEC's 1,000.
    expect(Math.ceil(3_600_000 / least)).toBeLessThanOrEqual(900);
    // One connection to the host at a time.
    expect(transport.maxOpenPerHost.get(API)).toBe(1);
  });

  it('the daily cap does not refuse a keyed request, and still refuses one without the key', async () => {
    const stateDir = await tempStateDir();
    const clock = new TestClock('2026-12-05T12:00:00.000Z');
    const counts = join(stateDir, 'counts', '2026-12-05');
    await mkdir(counts, { recursive: true });
    await writeFile(join(counts, API), String(DAILY_CAP));
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: site(json, ROBOTS),
      clock,
      stateDir,
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    const keyed = { url: API_URL, class: 'api' as const, headers: { 'X-Api-Key': KEY } };
    expect((await fetcher.fetch(keyed)).kind).toBe('ok');
    expect((await fetcher.fetch({ ...keyed, url: `${API_URL}?page=2` })).kind).toBe('ok');
    // The day's count still records keyed requests.
    expect(await readFile(join(counts, API), 'utf8')).toBe(String(DAILY_CAP + 2));
    // The cap refuses the request without the key, before robots.txt or the page is asked for.
    expect(await fetcher.fetch({ url: `${API_URL}?page=3`, class: 'api' })).toEqual({
      kind: 'disallowed',
      reason: 'daily_cap',
    });
    expect(transport.pages(API)).toHaveLength(2);
    // robots.txt is never read past the cap: the keyed requests go on and record it unavailable.
    expect(transport.robots(API)).toHaveLength(0);
    expect(doneLines(lines).map((line) => line.robots)).toEqual([
      'unavailable',
      'unavailable',
      undefined,
    ]);
  });

  it('a keyed request reads robots.txt once, counted in the day, and skips the cap after it', async () => {
    const stateDir = await tempStateDir();
    const clock = new TestClock('2026-12-05T12:00:00.000Z');
    const counts = join(stateDir, 'counts', '2026-12-05');
    await mkdir(counts, { recursive: true });
    await writeFile(join(counts, API), String(DAILY_CAP - 1));
    const { fetcher, transport } = await makeFetcher({
      handler: site(json, ROBOTS),
      clock,
      stateDir,
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    const keyed = { url: API_URL, class: 'api' as const, headers: { 'X-Api-Key': KEY } };
    expect((await fetcher.fetch(keyed)).kind).toBe('ok');
    expect((await fetcher.fetch({ ...keyed, url: `${API_URL}?page=2` })).kind).toBe('ok');
    expect(transport.robots(API)).toHaveLength(1);
    expect(transport.pages(API)).toHaveLength(2);
    expect(await readFile(join(counts, API), 'utf8')).toBe(String(DAILY_CAP + 2));
  });

  it('a URL that holds a key is refused before anything is sent', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(json, ROBOTS),
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    let thrown: unknown = null;
    try {
      await fetcher.fetch({ url: `${API_URL}?api_key=${KEY}`, class: 'api' });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).not.toContain(KEY);
    expect(transport.requests).toHaveLength(0);
  });

  describe('a key on a redirect', () => {
    const CONGRESS = 'api.congress.gov';
    /** API_URL answers a redirect to `location`; every other URL answers JSON. */
    const redirecting = (location: string) =>
      site(
        (url) => (url.href === API_URL ? { status: 302, headers: { location } } : json()),
        ROBOTS,
      );
    const carriesKey = (headers: Readonly<Record<string, string>>): boolean =>
      Object.entries(headers).some(
        ([name, value]) => value === KEY || name.toLowerCase() === 'x-api-key',
      );

    it('never reaches a host the key is not registered for', async () => {
      const { log, lines } = captureLogger();
      const { fetcher, transport } = await makeFetcher({
        log,
        handler: redirecting(`https://${HOST}/elsewhere`),
        hostRules: RULES,
        apiKeys: { FEC_API_KEY: KEY },
      });
      const result = await fetcher.fetch({
        url: API_URL,
        class: 'api',
        headers: { 'X-Api-Key': KEY, Accept: 'application/json' },
      });
      expect(result).toMatchObject({ kind: 'ok', finalUrl: `https://${HOST}/elsewhere` });
      expect(carriesKey(transport.pages(API)[0]?.headers ?? {})).toBe(true);
      const elsewhere = transport.pages(HOST);
      expect(elsewhere).toHaveLength(1);
      expect(carriesKey(elsewhere[0]?.headers ?? {})).toBe(false);
      // Headers that carry no key still go on.
      expect(elsewhere[0]?.headers.Accept).toBe('application/json');
      // Nor does the key reach that host's robots.txt.
      for (const request of transport.requests) {
        if (request.host !== API) {
          expect(carriesKey(request.headers)).toBe(false);
        }
      }
      const withheld = lines.find((line) => line.parsed.event === 'fetch.key_withheld');
      expect(withheld?.parsed).toMatchObject({ from: API, to: HOST });
      for (const line of lines) {
        expect(line.raw).not.toContain(KEY);
      }
    });

    it('is withheld from a subdomain of the keyed host and in a header of another name', async () => {
      const { fetcher, transport } = await makeFetcher({
        handler: redirecting(`https://sub.${API}/v1/x`),
        hostRules: RULES,
        apiKeys: { FEC_API_KEY: KEY },
      });
      expect(
        (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'X-Other': KEY } })).kind,
      ).toBe('ok');
      const sub = transport.pages(`sub.${API}`);
      expect(sub).toHaveLength(1);
      expect(carriesKey(sub[0]?.headers ?? {})).toBe(false);
    });

    it('is withheld while its variable is not set, by the header it travels in', async () => {
      const { fetcher, transport } = await makeFetcher({
        handler: redirecting(`https://${HOST}/elsewhere`),
        hostRules: RULES,
        apiKeys: {},
      });
      expect(
        (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'x-api-key': KEY } })).kind,
      ).toBe('ok');
      expect(carriesKey(transport.pages(HOST)[0]?.headers ?? {})).toBe(false);
    });

    it('is withheld after a redirect to an http URL upgraded to https', async () => {
      const { fetcher, transport } = await makeFetcher({
        handler: redirecting(`http://${HOST}/elsewhere`),
        hostRules: RULES,
        apiKeys: { FEC_API_KEY: KEY },
      });
      expect(
        (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'X-Api-Key': KEY } })).kind,
      ).toBe('ok');
      expect(carriesKey(transport.pages(HOST)[0]?.headers ?? {})).toBe(false);
    });

    it('stays withheld when a later redirect returns to a registered host', async () => {
      const { fetcher, transport } = await makeFetcher({
        handler: site((url) => {
          if (url.href === API_URL) {
            return { status: 302, headers: { location: `https://${HOST}/bounce` } };
          }
          if (url.hostname === HOST) {
            return { status: 302, headers: { location: `https://${API}/v1/after/` } };
          }
          return json();
        }, ROBOTS),
        hostRules: RULES,
        apiKeys: { FEC_API_KEY: KEY },
      });
      expect(
        (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'X-Api-Key': KEY } })).kind,
      ).toBe('ok');
      const pages = transport.pages(API);
      expect(pages).toHaveLength(2);
      expect(carriesKey(pages[1]?.headers ?? {})).toBe(false);
      expect(carriesKey(transport.pages(HOST)[0]?.headers ?? {})).toBe(false);
    });

    it('goes on within the same host', async () => {
      const { fetcher, transport } = await makeFetcher({
        handler: redirecting(`https://${API}/v1/moved/`),
        hostRules: RULES,
        apiKeys: { FEC_API_KEY: KEY },
      });
      expect(
        (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'X-Api-Key': KEY } })).kind,
      ).toBe('ok');
      const pages = transport.pages(API);
      expect(pages).toHaveLength(2);
      expect(pages[1]?.headers['X-Api-Key']).toBe(KEY);
    });

    it('goes on to api.congress.gov, registered for the same key', async () => {
      const { log, lines } = captureLogger();
      const { fetcher, transport } = await makeFetcher({
        log,
        handler: redirecting(`https://${CONGRESS}/v3/member/Z000001?format=json`),
        hostRules: RULES,
        apiKeys: { FEC_API_KEY: KEY },
      });
      expect(
        (await fetcher.fetch({ url: API_URL, class: 'api', headers: { 'X-Api-Key': KEY } })).kind,
      ).toBe('ok');
      expect(transport.pages(CONGRESS)[0]?.headers['X-Api-Key']).toBe(KEY);
      expect(lines.some((line) => line.parsed.event === 'fetch.key_withheld')).toBe(false);
    });

    it('a key api.congress.gov was sent goes back to OpenFEC but not elsewhere', async () => {
      const { fetcher, transport } = await makeFetcher({
        handler: site((url) => {
          if (url.hostname === CONGRESS && url.pathname === '/v3/a') {
            return { status: 302, headers: { location: API_URL.replace('/v1/', '/v1/b/') } };
          }
          if (url.hostname === CONGRESS && url.pathname === '/v3/c') {
            return { status: 302, headers: { location: `https://${HOST}/d` } };
          }
          return json();
        }, ROBOTS),
        hostRules: RULES,
        apiKeys: { FEC_API_KEY: KEY },
      });
      const headers = { 'X-Api-Key': KEY };
      expect(
        (await fetcher.fetch({ url: `https://${CONGRESS}/v3/a`, class: 'api', headers })).kind,
      ).toBe('ok');
      expect(transport.pages(API)[0]?.headers['X-Api-Key']).toBe(KEY);
      expect(
        (await fetcher.fetch({ url: `https://${CONGRESS}/v3/c`, class: 'api', headers })).kind,
      ).toBe('ok');
      expect(carriesKey(transport.pages(HOST)[0]?.headers ?? {})).toBe(false);
    });
  });

  it('the key never appears in a log line, whatever the answer', async () => {
    const { log, lines } = captureLogger();
    let answer: Scripted = { status: 200, body: '{}' };
    const { fetcher } = await makeFetcher({
      log,
      handler: site(() => answer, ROBOTS),
      hostRules: RULES,
      apiKeys: { FEC_API_KEY: KEY },
    });
    const keyed = { url: API_URL, class: 'api' as const, headers: { 'X-Api-Key': KEY } };
    expect((await fetcher.fetch(keyed)).kind).toBe('ok');
    answer = { status: 500, body: KEY };
    expect((await fetcher.fetch(keyed)).kind).toBe('error');
    answer = { status: 302, headers: { location: `https://${HOST}/elsewhere` } };
    expect((await fetcher.fetch(keyed)).kind).toBe('error');
    answer = { status: 429, headers: { 'retry-after': '1' }, body: KEY };
    expect((await fetcher.fetch(keyed)).kind).toBe('challenge');
    await expect(fetcher.fetch({ ...keyed, url: `${API_URL}?api_key=${KEY}` })).rejects.toThrow();
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.some((line) => line.parsed.event === 'fetch.done')).toBe(true);
    for (const line of lines) {
      expect(line.raw).not.toContain(KEY);
    }
  });
});

describe('two seconds per host', () => {
  it('two requests to one host start at least 2,000 ms apart', async () => {
    const { fetcher, transport } = await makeFetcher({ handler: site(() => ok()) });
    await fetcher.fetch({ url: PAGE, class: 'dataset' });
    await fetcher.fetch({ url: `https://${HOST}/second`, class: 'dataset' });
    const times = starts(transport, HOST);
    expect(times).toHaveLength(3);
    expectGaps(times);
  });

  it('one request in flight per host', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok('x'.repeat(50_000))),
    });
    const [first, second] = await Promise.all([
      fetcher.fetch({ url: `https://${HOST}/one`, class: 'dataset' }),
      fetcher.fetch({ url: `https://${HOST}/two`, class: 'dataset' }),
    ]);
    expect(first.kind).toBe('ok');
    expect(second.kind).toBe('ok');
    expect(transport.maxOpenPerHost.get(HOST)).toBe(1);
    const [one, two] = transport.pages(HOST);
    expect(one?.endedAt).not.toBeNull();
    expect(two?.startedAt ?? 0).toBeGreaterThanOrEqual(one?.endedAt ?? Infinity);
  });

  it('two fetchers on one state folder never hold one host at once and start 2,000 ms apart', async () => {
    const stateDir = await tempStateDir();
    const clock = new TestClock();
    const transport = new FakeTransport(
      clock,
      site(() => ok('x'.repeat(40_000))),
    );
    const a = await makeFetcher({ handler: site(() => ok()), clock, transport, stateDir });
    const b = await makeFetcher({
      handler: site(() => ok()),
      clock,
      transport,
      stateDir,
      bucket: createMemoryBucket(),
    });
    const results = await Promise.all([
      a.fetcher.fetch({ url: PAGE, class: 'dataset' }),
      b.fetcher.fetch({ url: PAGE, class: 'dataset' }),
    ]);
    expect(results.map((result) => result.kind)).toEqual(['ok', 'ok']);
    expect(transport.maxOpenPerHost.get(HOST)).toBe(1);
    const times = starts(transport, HOST);
    expect(times).toHaveLength(4);
    expectGaps(times);
  });

  it('a count of 2,000 for the host and day refuses with daily_cap and no transport call', async () => {
    const stateDir = await tempStateDir();
    const clock = new TestClock('2026-11-26T12:00:00.000Z');
    await mkdir(join(stateDir, 'counts', '2026-11-26'), { recursive: true });
    await writeFile(join(stateDir, 'counts', '2026-11-26', HOST), String(DAILY_CAP));
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok()),
      clock,
      stateDir,
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'disallowed',
      reason: 'daily_cap',
    });
    expect(transport.requests).toHaveLength(0);
    expect(existsSync(join(stateDir, 'locks', HOST))).toBe(false);
  });
});

describe('conditional and polite', () => {
  it('conditional headers are sent and 304 is not_modified', async () => {
    const { fetcher, transport } = await makeFetcher({ handler: site(() => ({ status: 304 })) });
    const result = await fetcher.fetch({
      url: PAGE,
      class: 'dataset',
      conditional: { etag: '"fixture-etag"', lastModified: 'Wed, 21 Oct 2026 07:28:00 GMT' },
    });
    expect(result).toEqual({ kind: 'not_modified', finalUrl: PAGE });
    const [page] = transport.pages();
    expect(page?.headers['If-None-Match']).toBe('"fixture-etag"');
    expect(page?.headers['If-Modified-Since']).toBe('Wed, 21 Oct 2026 07:28:00 GMT');
  });

  it('Retry-After is honoured and 429 backs off', async () => {
    // A 429 with Retry-After: 30, then a page.
    let calls = 0;
    const first = await makeFetcher({
      handler: site(() => {
        calls += 1;
        return calls === 1 ? { status: 429, headers: { 'retry-after': '30' } } : ok();
      }),
    });
    expect((await first.fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    expect(first.clock.sleeps.filter((ms) => ms > MIN_GAP_MS)).toEqual([30_000]);

    // 429 every time: 4 s, 8 s and 16 s, then it stops after three retries.
    const second = await makeFetcher({ handler: site(() => ({ status: 429 })) });
    expect(await second.fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'challenge',
      status: 429,
    });
    expect(second.clock.sleeps.filter((ms) => ms > MIN_GAP_MS)).toEqual([4000, 8000, 16_000]);
    expect(second.transport.pages()).toHaveLength(4);
    expect(second.fetcher.stoppedHosts()).toEqual([HOST]);
  });

  it('503 backs off and ends as an error, not a block', async () => {
    const { fetcher, transport } = await makeFetcher({ handler: site(() => ({ status: 503 })) });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'error',
      status: 503,
      reason: 'http_status',
    });
    expect(transport.pages()).toHaveLength(4);
    expect(fetcher.stoppedHosts()).toEqual([]);
  });
});

describe('a long Retry-After on a crawl request (D-884)', () => {
  it('defers the host and refuses later crawl requests to it without a request', async () => {
    const { fetcher, transport, clock } = await makeFetcher({
      handler: site(() => ({ status: 503, headers: { 'retry-after': '7200' } })),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'retry_later',
    });
    expect(transport.pages()).toHaveLength(1);
    expect(clock.sleeps.filter((ms) => ms > MIN_GAP_MS)).toEqual([]);
    expect(await fetcher.fetch({ url: `https://${HOST}/other`, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'retry_later',
    });
    expect(transport.pages()).toHaveLength(1);
    // The wait is not capped at an hour: the host is still deferred after 61 minutes.
    clock.set(clock.now() + 61 * 60 * 1000);
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('disallowed');
    expect(transport.pages()).toHaveLength(1);
    clock.set(clock.now() + 60 * 60 * 1000);
    await fetcher.fetch({ url: PAGE, class: 'crawl' });
    expect(transport.pages()).toHaveLength(2);
  });

  it('a non-crawl request with a long Retry-After rests the busy host for the whole run without sleeping', async () => {
    const { fetcher, transport, clock } = await makeFetcher({
      handler: site(() => ({ status: 503, headers: { 'retry-after': '300' } })),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'adapter' })).toEqual({
      kind: 'disallowed',
      reason: 'retry_later',
    });
    expect(transport.pages()).toHaveLength(1);
    expect(clock.sleeps.filter((ms) => ms > MIN_GAP_MS)).toEqual([]);

    // Later adapter (forms guard) and dataset (snapshot list) requests skip the host for this run.
    clock.set(clock.now() + 600_000);
    expect(await fetcher.fetch({ url: `https://${HOST}/form-2.pdf`, class: 'adapter' })).toEqual({
      kind: 'disallowed',
      reason: 'retry_later',
    });
    expect(await fetcher.fetch({ url: `https://${HOST}/list.csv`, class: 'dataset' })).toEqual({
      kind: 'disallowed',
      reason: 'retry_later',
    });
    expect(transport.pages()).toHaveLength(1);
  });

  it('a host whose 503 retries are spent rests for the remainder of the run across forms and lists', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ({ status: 503 })),
    });
    // First form spends one series of tries (initial + 3 retries = 4 requests).
    expect(await fetcher.fetch({ url: `https://${HOST}/form-1.pdf`, class: 'adapter' })).toEqual({
      kind: 'error',
      status: 503,
      reason: 'http_status',
    });
    expect(transport.pages()).toHaveLength(4);
    expect(fetcher.stoppedHosts()).toEqual([]);

    // Remaining forms and snapshot lists rest the host immediately with zero additional hits.
    expect(await fetcher.fetch({ url: `https://${HOST}/form-2.pdf`, class: 'adapter' })).toEqual({
      kind: 'disallowed',
      reason: 'retry_later',
    });
    expect(await fetcher.fetch({ url: `https://${HOST}/roster.csv`, class: 'dataset' })).toEqual({
      kind: 'disallowed',
      reason: 'retry_later',
    });
    expect(transport.pages()).toHaveLength(4);
  });

  it('a crawl request still retries after a short Retry-After', async () => {
    let calls = 0;
    const { fetcher, clock } = await makeFetcher({
      handler: site(() => {
        calls += 1;
        return calls === 1 ? { status: 429, headers: { 'retry-after': '60' } } : ok();
      }),
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    expect(clock.sleeps.filter((ms) => ms > MIN_GAP_MS)).toEqual([60_000]);
  });
});

describe('user agent', () => {
  it('every request carries our user agent, robots.txt included', async () => {
    const { fetcher, transport } = await makeFetcher({ handler: site(() => ok()) });
    await fetcher.fetch({ url: PAGE, class: 'dataset', headers: { 'user-agent': 'Other/1.0' } });
    expect(transport.requests).toHaveLength(2);
    for (const req of transport.requests) {
      expect(req.headers['User-Agent']).toBe(userAgent('0.0.0'));
      expect(req.headers['user-agent']).toBeUndefined();
    }
  });

  it('a cookie is never sent, and Authorization only to the api.data.gov hosts', async () => {
    const { fetcher, transport } = await makeFetcher({ handler: site(() => ok()) });
    await expect(
      fetcher.fetch({ url: PAGE, class: 'dataset', headers: { Cookie: 'a=b' } }),
    ).rejects.toThrow('cookie');
    await expect(
      fetcher.fetch({
        url: PAGE,
        class: 'adapter',
        anonymousSession: true,
        headers: { Cookie: 'a=b' },
      }),
    ).rejects.toThrow('cookie');
    await expect(
      fetcher.fetch({ url: PAGE, class: 'api', headers: { Authorization: 'fixture' } }),
    ).rejects.toThrow('Authorization');
    expect(transport.requests).toHaveLength(0);
  });

  it('replays in-memory anonymous session cookies only to the same host when anonymousSession is enabled and clears on close', async () => {
    const OTHER_HOST = 'other.example.gov';
    const OTHER_PAGE = `https://${OTHER_HOST}/page`;
    const { fetcher, transport } = await makeFetcher({
      handler: (req) => {
        if (req.url.endsWith('/robots.txt')) {
          return { status: 404, body: '' };
        }
        if (req.method === 'GET' && req.url === PAGE) {
          return {
            status: 200,
            headers: {
              'content-type': 'text/html',
              'set-cookie': 'ASP.NET_SessionId=anon-session-42; path=/; HttpOnly',
            },
            body: '<html>index</html>',
          };
        }
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: '<html>ok</html>',
        };
      },
    });

    const drain = async (body: AsyncIterable<Uint8Array>) => {
      let bytes = 0;
      for await (const chunk of body) {
        bytes += chunk.byteLength;
      }
      expect(bytes).toBeGreaterThan(0);
      return 'done' as const;
    };

    // First stream captures the anonymous session cookie for HOST.
    const first = await fetcher.stream(
      { url: PAGE, class: 'adapter', transientStream: true, anonymousSession: true },
      drain,
    );
    expect(first.kind).toBe('streamed');

    // Follow-up POST to the same host with anonymousSession replays the cookie.
    const second = await fetcher.stream(
      {
        url: PAGE,
        class: 'adapter',
        method: 'POST',
        body: Buffer.from('__EVENTTARGET=ShowAll', 'utf8'),
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        transientStream: true,
        anonymousSession: true,
      },
      drain,
    );
    expect(second.kind).toBe('streamed');

    // A request without anonymousSession never sends the cookie.
    await fetcher.stream({ url: PAGE, class: 'adapter', transientStream: true }, drain);

    // A request to another host with anonymousSession never receives HOST's cookie.
    await fetcher.stream(
      { url: OTHER_PAGE, class: 'adapter', transientStream: true, anonymousSession: true },
      drain,
    );

    const pageReqs = transport.requests.filter((r) => !r.url.endsWith('/robots.txt'));
    expect(pageReqs).toHaveLength(4);
    expect(pageReqs[0]?.headers['Cookie']).toBeUndefined();
    expect(pageReqs[1]?.headers['Cookie']).toBe('ASP.NET_SessionId=anon-session-42');
    expect(pageReqs[2]?.headers['Cookie']).toBeUndefined();
    expect(pageReqs[3]?.headers['Cookie']).toBeUndefined();

    // Closing the fetcher clears the in-memory jar.
    await fetcher.close();
    await fetcher.stream(
      {
        url: PAGE,
        class: 'adapter',
        method: 'POST',
        body: Buffer.from('__EVENTTARGET=ShowAll', 'utf8'),
        transientStream: true,
        anonymousSession: true,
      },
      drain,
    );
    const afterClose = transport.requests.filter((r) => !r.url.endsWith('/robots.txt')).at(-1);
    expect(afterClose?.headers['Cookie']).toBeUndefined();
  });
});

describe('blocked hosts are marked, not evaded', () => {
  it('a Cloudflare challenge marks the host in CI', async () => {
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 403, body: CHALLENGE_BODY })),
    });
    expect(
      await fetcher.fetch({ url: PAGE, class: 'adapter', state: 'NC', purpose: 'cache' }),
    ).toEqual({ kind: 'challenge', status: 403 });
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.status).toBe('blocked_from_ci');
    expect(registry?.[HOST]?.reason).toBe('challenge');
    expect(registry?.[HOST]?.last_status).toBe(403);
    const queue = await bucket.getJson(bucketKeys.fetchQueue(HOST), FetchQueueSchema);
    expect(queue?.map((entry) => [entry.url, entry.class, entry.state, entry.purpose])).toEqual([
      [PAGE, 'adapter', 'NC', 'cache'],
    ]);
    expect(fetcher.stoppedHosts()).toEqual([]);
  });

  it('a host marked in CI is skipped and its URL queued once', async () => {
    const { fetcher, bucket, transport } = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 403, body: CHALLENGE_BODY })),
    });
    await fetcher.fetch({ url: PAGE, class: 'dataset' });
    const before = transport.requests.length;
    expect(await fetcher.fetch({ url: `https://${HOST}/other`, class: 'dataset' })).toEqual({
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    expect(transport.requests).toHaveLength(before);
    const queue = await bucket.getJson(bucketKeys.fetchQueue(HOST), FetchQueueSchema);
    expect(queue?.map((entry) => entry.url)).toEqual([PAGE, `https://${HOST}/other`]);
  });

  it('the same challenge locally stops the host and marks nothing', async () => {
    const { fetcher, bucket, transport } = await makeFetcher({
      handler: site(() => ({ status: 503, body: CHALLENGE_BODY })),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'challenge',
      status: 503,
    });
    const before = transport.requests.length;
    expect(await fetcher.fetch({ url: `https://${HOST}/other`, class: 'dataset' })).toEqual({
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    expect(transport.requests).toHaveLength(before);
    expect(fetcher.stoppedHosts()).toEqual([HOST]);
    expect(await bucket.head(bucketKeys.hosts())).toBeNull();
    expect(await bucket.head(bucketKeys.fetchQueue(HOST))).toBeNull();
  });

  it('a redirect to a host that never answers leaves that host uncontacted', async () => {
    const other = 'b.example.test';
    let calls = 0;
    const { fetcher } = await makeFetcher({
      handler: site((url) => {
        if (url.hostname === HOST) {
          return { status: 301, headers: { location: `https://${other}/moved` } };
        }
        calls += 1;
        return calls === 1 ? 'network_error' : { status: 403, body: 'Forbidden' };
      }),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'error',
      status: null,
      reason: 'network',
    });
    // The redirect's 301 is not the new host's answer, so its first answer is still a 403 on the first request.
    expect(await fetcher.fetch({ url: `https://${other}/x`, class: 'dataset' })).toEqual({
      kind: 'challenge',
      status: 403,
    });
    expect(fetcher.stoppedHosts()).toEqual([other]);
  });

  it('a 403 on the first request blocks', async () => {
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 403, body: 'Forbidden' })),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'challenge',
      status: 403,
    });
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.reason).toBe('first_request_403');

    // A 403 after the host has answered once is an ordinary error.
    let calls = 0;
    const later = await makeFetcher({
      isCi: true,
      handler: site(() => {
        calls += 1;
        return calls === 1 ? ok() : { status: 403, body: 'Forbidden' };
      }),
    });
    expect((await later.fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    expect(await later.fetcher.fetch({ url: `https://${HOST}/x`, class: 'dataset' })).toEqual({
      kind: 'error',
      status: 403,
      reason: 'http_status',
    });
    expect(await later.bucket.head(bucketKeys.hosts())).toBeNull();
  });

  it('an api 403 that asks for a token is an answer with its body head, not a block (D-984)', async () => {
    const tokenBody = '{"Code":"","Message":"Token is required"}';
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 403, body: tokenBody })),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'api' })).toEqual({
      kind: 'error',
      status: 403,
      reason: 'http_status',
      bodyHead: tokenBody,
    });
    expect(await bucket.head(bucketKeys.hosts())).toBeNull();
    expect(fetcher.stoppedHosts()).toEqual([]);

    // Any other 403 on an api host's first request still blocks it.
    const other = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 403, body: 'Forbidden' })),
    });
    expect(await other.fetcher.fetch({ url: PAGE, class: 'api' })).toEqual({
      kind: 'challenge',
      status: 403,
    });
  });

  it("a plain 403 on shared object storage is that object's answer: no block, no stop", async () => {
    const storage = 's3-us-west-2.amazonaws.com';
    const missing = `https://${storage}/fixture-bucket/20261103/missing.xlsx`;
    // S3's answer for a key that does not exist in a bucket nobody may list.
    const accessDenied = {
      status: 403,
      body: '<?xml version="1.0" encoding="UTF-8"?>\n<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>',
    };
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site((url) => (url.pathname.endsWith('missing.xlsx') ? accessDenied : ok())),
    });
    expect(await fetcher.fetch({ url: missing, class: 'adapter', state: 'LA' })).toEqual({
      kind: 'error',
      status: 403,
      reason: 'http_status',
    });
    // The host stays open: the next object is read, and nothing is marked or queued.
    const present = `https://${storage}/fixture-bucket/20261103/present.xlsx`;
    expect((await fetcher.fetch({ url: present, class: 'adapter', state: 'LA' })).kind).toBe('ok');
    expect(await bucket.head(bucketKeys.hosts())).toBeNull();
    expect(await bucket.head(bucketKeys.fetchQueue(storage))).toBeNull();
    expect(fetcher.stoppedHosts()).toEqual([]);

    // The other storage hosts, and outside CI as well.
    for (const url of [
      'https://fixture-bucket.s3.amazonaws.com/missing.csv',
      'https://s3.us-gov-west-1.amazonaws.com/fixture-bucket/missing.csv',
      'https://storage.googleapis.com/fixture-bucket/missing.csv',
      'https://fixturestore.blob.core.windows.net/fixture/missing.csv',
    ]) {
      const local = await makeFetcher({ handler: site(() => accessDenied) });
      expect(await local.fetcher.fetch({ url, class: 'dataset' }), url).toEqual({
        kind: 'error',
        status: 403,
        reason: 'http_status',
      });
      expect(local.fetcher.stoppedHosts(), url).toEqual([]);
    }
  });

  it('a challenge page on shared object storage still blocks it, and other hosts keep the 403 rule', async () => {
    const missing = 'https://s3-us-west-2.amazonaws.com/fixture-bucket/missing.xlsx';
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 403, body: CHALLENGE_BODY })),
    });
    expect(await fetcher.fetch({ url: missing, class: 'adapter' })).toEqual({
      kind: 'challenge',
      status: 403,
    });
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.['s3-us-west-2.amazonaws.com']?.reason).toBe('challenge');
    // A host that only looks like storage keeps the first-request rule.
    for (const host of [
      's3.example.test',
      'xs3.amazonaws.com',
      'storage.googleapis.com.example.test',
    ]) {
      const other = await makeFetcher({
        handler: site(() => ({ status: 403, body: 'Forbidden' })),
      });
      expect(
        await other.fetcher.fetch({ url: `https://${host}/x`, class: 'dataset' }),
        host,
      ).toEqual({ kind: 'challenge', status: 403 });
    }
  });

  it('in CI a first-request 403 mark on shared object storage is lifted; every other mark stays', async () => {
    const bucket = createMemoryBucket();
    const clock = new TestClock('2026-12-15T12:00:00.000Z');
    const since = '2026-12-15T00:00:00.000Z';
    const mark = (reason: 'first_request_403' | 'challenge') => ({
      status: 'blocked_from_ci' as const,
      since,
      last_status: 403,
      last_checked_at: since,
      reason,
    });
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        's3-us-west-2.amazonaws.com': mark('first_request_403'),
        'fixture-bucket.s3.amazonaws.com': mark('challenge'),
        [HOST]: mark('first_request_403'),
      },
      HostRegistrySchema,
    );
    const { log, lines } = captureLogger();
    const { fetcher } = await makeFetcher({
      isCi: true,
      bucket,
      clock,
      log,
      handler: site(() => ok()),
    });
    const workbook = 'https://s3-us-west-2.amazonaws.com/fixture-bucket/20261103/results.xlsx';
    expect((await fetcher.fetch({ url: workbook, class: 'adapter', state: 'LA' })).kind).toBe('ok');
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(Object.keys(registry ?? {}).sort()).toEqual([HOST, 'fixture-bucket.s3.amazonaws.com']);
    expect(lines.map((line) => line.parsed)).toContainEqual(
      expect.objectContaining({
        event: 'fetch.hosts_lifted',
        reason: 'shared_storage_403',
        hosts: 's3-us-west-2.amazonaws.com',
      }),
    );
    // A challenge mark on storage, and a first-request mark elsewhere, still refuse.
    for (const url of [PAGE, 'https://fixture-bucket.s3.amazonaws.com/x.csv']) {
      expect(await fetcher.fetch({ url, class: 'adapter' }), url).toEqual({
        kind: 'disallowed',
        reason: 'blocked_host',
      });
    }
  });

  it('an api error keeps the first 4 KB of its body, other classes keep none (D-984)', async () => {
    const message = 'Agency not found';
    const long = `${message}${'x'.repeat(10_000)}`;
    const { log, lines } = captureLogger();
    const { fetcher } = await makeFetcher({
      log,
      handler: site((url) =>
        url.pathname === '/long'
          ? { status: 500, body: long }
          : url.pathname === '/empty'
            ? { status: 400 }
            : { status: 500, body: message },
      ),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'api' })).toEqual({
      kind: 'error',
      status: 500,
      reason: 'http_status',
      bodyHead: message,
    });
    const longResult = await fetcher.fetch({ url: `https://${HOST}/long`, class: 'api' });
    expect(longResult.kind === 'error' ? longResult.bodyHead : undefined).toBe(long.slice(0, 4096));
    expect(await fetcher.fetch({ url: `https://${HOST}/empty`, class: 'api' })).toEqual({
      kind: 'error',
      status: 400,
      reason: 'http_status',
      bodyHead: '',
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'error',
      status: 500,
      reason: 'http_status',
    });
    // The body is never logged.
    expect(JSON.stringify(lines)).not.toContain(message);
  });

  it('reportChallenge marks the host in CI and stops it locally', async () => {
    const entry = { url: PAGE, class: 'adapter' as const, state: 'WA', purpose: 'snapshot:wa-sos' };
    const ci = await makeFetcher({ isCi: true, handler: site(() => ok()) });
    await ci.fetcher.reportChallenge(HOST, 403, entry);
    const registry = await ci.bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.status).toBe('blocked_from_ci');
    expect(registry?.[HOST]?.reason).toBe('challenge');
    const queue = await ci.bucket.getJson(bucketKeys.fetchQueue(HOST), FetchQueueSchema);
    expect(queue?.map((item) => item.purpose)).toEqual(['snapshot:wa-sos']);
    expect(await ci.fetcher.fetch({ url: PAGE, class: 'adapter' })).toEqual({
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    expect(ci.transport.requests).toHaveLength(0);

    const local = await makeFetcher({ handler: site(() => ok()) });
    await local.fetcher.reportChallenge(HOST, 403, entry);
    expect(local.fetcher.stoppedHosts()).toEqual([HOST]);
    expect(await local.bucket.head(bucketKeys.hosts())).toBeNull();
    expect(await local.fetcher.fetch({ url: PAGE, class: 'adapter' })).toEqual({
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    expect(local.transport.requests).toHaveLength(0);
  });

  it('a host blocked 30 days ago is tried once from CI and marked ok when it answers', async () => {
    const clock = new TestClock('2026-11-26T12:00:00.000Z');
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        [HOST]: {
          status: 'blocked_from_ci',
          since: '2026-10-27T12:00:00.000Z',
          last_status: 403,
          last_checked_at: '2026-10-27T12:00:00.000Z',
          reason: 'challenge',
        },
      },
      HostRegistrySchema,
    );
    const { fetcher } = await makeFetcher({ isCi: true, clock, bucket, handler: site(() => ok()) });
    expect((await fetcher.fetch({ url: PAGE, class: 'dataset' })).kind).toBe('ok');
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.status).toBe('ok');
    expect(registry?.[HOST]?.last_status).toBe(200);
  });

  it('an existing repeated_429 entry in CI lifts after 6 hours while challenge and first_request_403 stay blocked', async () => {
    const sinceMs = Date.parse('2026-12-26T06:00:00.000Z');
    const since = new Date(sinceMs).toISOString();
    const wikidataHost = 'query.wikidata.org';
    const challengeHost = 'walled.example.test';
    const forbiddenHost = 'forbidden.example.test';
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        [wikidataHost]: {
          status: 'blocked_from_ci',
          since,
          last_status: 429,
          last_checked_at: since,
          reason: 'repeated_429',
        },
        [challengeHost]: {
          status: 'blocked_from_ci',
          since,
          last_status: 403,
          last_checked_at: since,
          reason: 'challenge',
        },
        [forbiddenHost]: {
          status: 'blocked_from_ci',
          since,
          last_status: 403,
          last_checked_at: since,
          reason: 'first_request_403',
        },
      },
      HostRegistrySchema,
    );

    // Before 6 hours have elapsed, repeated_429 still cools the host down.
    const beforeCooldown = await makeFetcher({
      isCi: true,
      clock: new TestClock(new Date(sinceMs + RATE_LIMIT_RETRY_MS - 1).toISOString()),
      bucket,
      handler: site(() => ok('{}', { 'content-type': 'application/json' })),
    });
    expect(
      await beforeCooldown.fetcher.fetch({
        url: `https://${wikidataHost}/sparql?query=1`,
        class: 'api',
      }),
    ).toEqual({ kind: 'disallowed', reason: 'blocked_host' });

    // Once 6 hours pass, repeated_429 is tried and lifted; challenge and first_request_403 stay blocked.
    const afterCooldown = await makeFetcher({
      isCi: true,
      clock: new TestClock(new Date(sinceMs + RATE_LIMIT_RETRY_MS).toISOString()),
      bucket,
      handler: site(() => ok('{}', { 'content-type': 'application/json' })),
    });
    expect(
      (
        await afterCooldown.fetcher.fetch({
          url: `https://${wikidataHost}/sparql?query=1`,
          class: 'api',
        })
      ).kind,
    ).toBe('ok');
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[wikidataHost]).toMatchObject({
      status: 'ok',
      last_status: 200,
      reason: null,
    });
    for (const blocked of [challengeHost, forbiddenHost]) {
      expect(
        await afterCooldown.fetcher.fetch({ url: `https://${blocked}/page`, class: 'dataset' }),
        blocked,
      ).toEqual({ kind: 'disallowed', reason: 'blocked_host' });
    }
  });

  it('query.wikidata.org keeps its gentler per-host gap between requests', async () => {
    const wikidataHost = 'query.wikidata.org';
    const expectedGap = HOST_MIN_GAP_MS[wikidataHost] ?? 0;
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok('{}', { 'content-type': 'application/json' })),
    });
    expect(
      (await fetcher.fetch({ url: `https://${wikidataHost}/sparql?query=1`, class: 'api' })).kind,
    ).toBe('ok');
    expect(
      (await fetcher.fetch({ url: `https://${wikidataHost}/sparql?query=2`, class: 'api' })).kind,
    ).toBe('ok');
    const times = starts(transport, wikidataHost);
    expect(times).toHaveLength(3);
    expect(expectedGap).toBeGreaterThan(MIN_GAP_MS);
    for (let i = 1; i < times.length; i += 1) {
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(expectedGap);
    }
  });
});

describe('forbidden sources', () => {
  it('a forbidden host is never requested', async () => {
    const hosts = ['ballotpedia.org', 'ballotready.org', 'cicerodata.com', 'ncsl.org', 'csg.org'];
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ok()),
      hostRules: { forbiddenHosts: hosts, resultsHosts: [], keyedApis: [] },
    });
    for (const host of hosts) {
      for (const name of [host, `www.${host}`]) {
        await expect(fetcher.fetch({ url: `https://${name}/x`, class: 'crawl' })).rejects.toThrow(
          ForbiddenHostError,
        );
        await expect(
          fetcher.download({ url: `http://${name}/x.csv`, class: 'dataset' }, 'datasets/x/1/x.csv'),
        ).rejects.toThrow(ForbiddenHostError);
      }
    }
    expect(transport.requests).toHaveLength(0);
  });

  it('a redirect to a forbidden host is never followed', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(() => ({ status: 302, headers: { location: 'https://www.ncsl.org/table' } })),
      hostRules: { forbiddenHosts: ['ncsl.org'], resultsHosts: [], keyedApis: [] },
    });
    await expect(fetcher.fetch({ url: PAGE, class: 'adapter' })).rejects.toThrow(
      ForbiddenHostError,
    );
    expect(transport.requests.every((req) => req.host === HOST)).toBe(true);
  });
});

describe('the request path', () => {
  it('an http URL that fails over https is not_https', async () => {
    const { fetcher, transport } = await makeFetcher({ handler: site(() => 'network_error') });
    expect(await fetcher.fetch({ url: `http://${HOST}/page`, class: 'dataset' })).toEqual({
      kind: 'disallowed',
      reason: 'not_https',
    });
    expect(transport.pages()[0]?.url).toBe(PAGE);
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'error',
      status: null,
      reason: 'network',
    });
  });

  it('only http and https URLs are accepted', async () => {
    const { fetcher } = await makeFetcher({ handler: site(() => ok()) });
    await expect(
      fetcher.fetch({ url: 'ftp://a.example.test/x', class: 'dataset' }),
    ).rejects.toThrow('only https');
  });

  it('redirects read robots on the new host and follow a disallowed target (D-982)', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site(
        (url) =>
          url.hostname === HOST
            ? { status: 302, headers: { location: 'https://b.example.test/y' } }
            : ok(),
        { 'b.example.test': { status: 200, body: 'User-agent: *\nDisallow: /y\n' } },
      ),
    });
    const result = await fetcher.fetch({ url: PAGE, class: 'dataset' });
    expect(result.kind === 'ok' ? result.finalUrl : result.kind).toBe('https://b.example.test/y');
    expect(transport.requests.map((req) => `${req.host}${req.path}`)).toEqual([
      `${HOST}/robots.txt`,
      `${HOST}/page`,
      'b.example.test/robots.txt',
      'b.example.test/y',
    ]);
  });

  it('a redirect the request refuses is not followed and its host is never contacted', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: site((url) =>
        url.hostname === HOST && url.pathname === '/page'
          ? { status: 302, headers: { location: 'https://login.b.example.test/sign-in' } }
          : url.pathname === '/old'
            ? { status: 301, headers: { location: '/moved' } }
            : ok(),
      ),
    });
    const sameHost = (url: string): boolean => new URL(url).hostname === HOST;
    expect(await fetcher.fetch({ url: PAGE, class: 'crawl', followRedirect: sameHost })).toEqual({
      kind: 'error',
      status: 302,
      reason: 'redirect_refused',
    });
    expect(transport.requests.every((req) => req.host === HOST)).toBe(true);
    // A redirect the request accepts is followed as before.
    const moved = await fetcher.fetch({
      url: `https://${HOST}/old`,
      class: 'crawl',
      followRedirect: sameHost,
    });
    expect(moved.kind === 'ok' ? moved.finalUrl : moved.kind).toBe(`https://${HOST}/moved`);
  });

  it('six redirects is too_many_redirects', async () => {
    const chain = (hopsToPage: number): Handler =>
      site((url) => {
        const n = Number(url.pathname.slice(2));
        return n < hopsToPage ? { status: 301, headers: { location: `/r${String(n + 1)}` } } : ok();
      });
    const six = await makeFetcher({ handler: chain(6) });
    expect(await six.fetcher.fetch({ url: `https://${HOST}/r0`, class: 'dataset' })).toEqual({
      kind: 'error',
      status: 301,
      reason: 'too_many_redirects',
    });
    const five = await makeFetcher({ handler: chain(5) });
    const result = await five.fetcher.fetch({ url: `https://${HOST}/r0`, class: 'dataset' });
    expect(result.kind).toBe('ok');
    expect(result.kind === 'ok' ? result.finalUrl : null).toBe(`https://${HOST}/r5`);
  });

  it('a body over maxBytes is too_large', async () => {
    const { fetcher, bucket } = await makeFetcher({
      handler: site(() => ({ ...ok('x'.repeat(11)), chunkSize: 4 })),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset', maxBytes: 10 })).toEqual({
      kind: 'error',
      status: 200,
      reason: 'too_large',
    });
    expect(
      await fetcher.download(
        { url: `https://${HOST}/data.csv`, class: 'dataset', maxBytes: 10 },
        'datasets/fixture/2026/data.csv',
      ),
    ).toEqual({ kind: 'error', status: 200, reason: 'too_large' });
    expect(await bucket.head('datasets/fixture/2026/data.csv')).toBeNull();
    expect((await fetcher.fetch({ url: PAGE, class: 'dataset', maxBytes: 11 })).kind).toBe('ok');
  });

  it('fetch stores the body in the raw cache; download streams it to its key only', async () => {
    const memory = createMemoryBucket();
    const { fetcher } = await makeFetcher({
      bucket: memory,
      handler: site((url) =>
        url.pathname.endsWith('.csv')
          ? {
              status: 200,
              headers: { 'content-type': 'text/csv', etag: '"e1"' },
              body: 'a,b\n1,2\n',
            }
          : ok(),
      ),
    });
    const page = await fetcher.fetch({ url: PAGE, class: 'dataset' });
    expect(page.kind === 'ok' ? page.cacheKey : null).toMatch(/^cache\/raw\/[0-9a-f]{64}\.html$/u);
    const again = await fetcher.fetch({ url: PAGE, class: 'dataset' });
    expect(again.kind === 'ok' ? again.cacheKey : null).toBe(
      page.kind === 'ok' ? page.cacheKey : '',
    );
    const key = 'datasets/fixture/2026/data.csv';
    const list = await fetcher.download({ url: `https://${HOST}/data.csv`, class: 'dataset' }, key);
    expect(list).toMatchObject({ kind: 'ok', status: 200, etag: '"e1"', bytes: 8, cacheKey: key });
    expect(new TextDecoder().decode((await memory.getBytes(key)) ?? new Uint8Array())).toBe(
      'a,b\n1,2\n',
    );
    expect(memory.keys().filter((name) => name.startsWith('cache/raw/'))).toHaveLength(1);
  });

  it('crawl class is fetched at any hour of the week', async () => {
    const make = (at: string) =>
      makeFetcher({
        clock: new TestClock(at),
        handler: site(() => ok()),
        zoneForState: (state) => (state === 'TX' ? 'America/Chicago' : null),
      });
    // Tuesday 2027-03-02 at 10:00 and 19:00, and Saturday 2027-03-06 at 10:00, in Chicago.
    for (const at of [
      '2027-03-02T16:00:00.000Z',
      '2027-03-03T01:00:00.000Z',
      '2027-03-06T16:00:00.000Z',
    ]) {
      const { fetcher, transport } = await make(at);
      expect((await fetcher.fetch({ url: PAGE, class: 'crawl', state: 'TX' })).kind).toBe('ok');
      expect(transport.requests.map((req) => req.url)).toEqual([
        `https://${HOST}/robots.txt`,
        PAGE,
      ]);
    }
  });

  it('adapter requests to a results host wait out election night', async () => {
    const make = (at: string) =>
      makeFetcher({
        clock: new TestClock(at),
        handler: site(() => ok()),
        hostRules: { forbiddenHosts: [], resultsHosts: [HOST], keyedApis: [] },
        zoneForState: (state) => (state === 'WA' ? 'America/Los_Angeles' : null),
        electionDatesForState: (state) => (state === 'WA' ? ['2026-11-03'] : []),
      });
    // 17:30 local on the election date.
    const night = await make('2026-11-04T01:30:00.000Z');
    expect(await night.fetcher.fetch({ url: PAGE, class: 'adapter', state: 'WA' })).toEqual({
      kind: 'disallowed',
      reason: 'election_night',
    });
    expect(night.transport.requests).toHaveLength(0);
    // 06:00 local the next day.
    const morning = await make('2026-11-04T14:00:00.000Z');
    expect((await morning.fetcher.fetch({ url: PAGE, class: 'adapter', state: 'WA' })).kind).toBe(
      'ok',
    );
  });

  describe('results on election night where the terms allow it (D-945)', () => {
    const READER = 'reader.example.test';
    const READER_PAGE = `https://${READER}/results.csv`;
    const rules: SourceHostRules = {
      forbiddenHosts: [],
      resultsHosts: [HOST, READER],
      keyedApis: [],
      electionNightHosts: [{ host: READER, pollsCloseLocal: '20:00' }],
    };
    const make = (at: string, stateDir?: string) =>
      makeFetcher({
        clock: new TestClock(at),
        handler: site(() => ok()),
        hostRules: rules,
        ...(stateDir === undefined ? {} : { stateDir }),
        zoneForState: (state) => (state === 'WA' ? 'America/Los_Angeles' : null),
        electionDatesForState: (state) => (state === 'WA' ? ['2026-11-03'] : []),
      });

    it('an allowed results host is read after polls close', async () => {
      // 20:00 and 05:59 the next morning, Los Angeles.
      for (const at of ['2026-11-04T04:00:00.000Z', '2026-11-04T13:59:00.000Z']) {
        const { fetcher, transport } = await make(at);
        const result = await fetcher.fetch({ url: READER_PAGE, class: 'adapter', state: 'WA' });
        expect(result.kind, at).toBe('ok');
        expect(transport.requests.map((req) => req.url)).toEqual([
          `https://${READER}/robots.txt`,
          READER_PAGE,
        ]);
      }
    });

    it('a second request within 30 minutes is refused with election_night_pace', async () => {
      const first = await make('2026-11-04T04:00:00.000Z');
      expect(
        (await first.fetcher.fetch({ url: READER_PAGE, class: 'adapter', state: 'WA' })).kind,
      ).toBe('ok');
      // Another process on the machine, 29 minutes later: the pace is kept in the shared folder.
      const second = await make('2026-11-04T04:29:00.000Z', first.stateDir);
      expect(
        await second.fetcher.fetch({ url: READER_PAGE, class: 'adapter', state: 'WA' }),
      ).toEqual({ kind: 'disallowed', reason: 'election_night_pace' });
      expect(second.transport.requests).toHaveLength(0);
      // Thirty minutes after the first request the host is asked again.
      const third = await make('2026-11-04T04:30:00.000Z', first.stateDir);
      expect(
        (await third.fetcher.fetch({ url: READER_PAGE, class: 'adapter', state: 'WA' })).kind,
      ).toBe('ok');
      // A dataset or crawl request is not an adapter request and keeps no election-night pace.
      const dataset = await make('2026-11-04T04:31:00.000Z', first.stateDir);
      expect(
        (await dataset.fetcher.fetch({ url: READER_PAGE, class: 'dataset', state: 'WA' })).kind,
      ).toBe('ok');
    });

    it('a host without election night reads is still refused', async () => {
      const { fetcher, transport } = await make('2026-11-04T05:00:00.000Z');
      expect(await fetcher.fetch({ url: PAGE, class: 'adapter', state: 'WA' })).toEqual({
        kind: 'disallowed',
        reason: 'election_night',
      });
      expect(transport.requests).toHaveLength(0);
    });

    it('before polls close every results host is refused', async () => {
      // 19:59 local on the election date: election night has begun, the polls are still open.
      const { fetcher, transport } = await make('2026-11-04T03:59:00.000Z');
      for (const url of [READER_PAGE, PAGE]) {
        expect(await fetcher.fetch({ url, class: 'adapter', state: 'WA' })).toEqual({
          kind: 'disallowed',
          reason: 'election_night',
        });
      }
      expect(transport.requests).toHaveLength(0);
    });
  });

  it('fetch.done never carries the URL', async () => {
    const { log, lines } = captureLogger();
    const { fetcher } = await makeFetcher({
      log,
      handler: site(() => ok()),
    });
    await fetcher.fetch({ url: `${PAGE}/secret-path?q=secret-query`, class: 'dataset' });
    await fetcher.fetch({ url: `https://${HOST}/blocked-path`, class: 'api' });
    const done = lines.filter((line) => line.parsed.event === 'fetch.done');
    expect(done).toHaveLength(2);
    expect(done[0]?.parsed).toMatchObject({
      host: HOST,
      class: 'dataset',
      status: 200,
      result: 'ok',
      robots: 'absent',
      cached: false,
    });
    for (const line of lines) {
      expect(line.raw).not.toContain('secret-path');
      expect(line.raw).not.toContain('secret-query');
      expect(line.raw).not.toContain('blocked-path');
    }
  });
});

/** A browser path that records its calls and answers from a script. */
function fakePath(answer: (req: FetchRequest) => FetchResult = () => renderedOk()) {
  const calls = { render: [] as string[], download: [] as [string, string][], closed: 0 };
  const path: BrowserPath = {
    render: (req) => {
      calls.render.push(req.url);
      return Promise.resolve(answer(req));
    },
    download: (req, key) => {
      calls.download.push([req.url, key]);
      return Promise.resolve(answer(req));
    },
    form: () => Promise.reject(new Error('no form session in this fake')),
    close: () => {
      calls.closed += 1;
      return Promise.resolve();
    },
  };
  return { path, calls };
}

function renderedOk(): FetchResult {
  return {
    kind: 'ok',
    finalUrl: PAGE,
    status: 200,
    contentType: 'text/html',
    etag: null,
    lastModified: null,
    sha256: 'b'.repeat(64),
    bytes: 10,
    cacheKey: bucketKeys.rawCache('b'.repeat(64), 'html'),
    via: 'browser',
  };
}

function modeRule(mode: SourceMode, url = PAGE): ModeRule {
  return {
    sourceId: 'fixture-source',
    mode,
    reason:
      mode === 'http' ? null : mode === 'browser' ? 'script_rendered' : 'challenge_honest_browser',
    checkedOn: '2026-11-30',
    url,
    urlTemplate: null,
    hosts: [],
  };
}

/** A real fetcher with the browser settings, over a fake transport and a fake browser path. */
async function modeFetcher(opts: {
  rules?: readonly ModeRule[];
  browser?: boolean;
  isCi?: boolean;
  bucket?: DataBucket;
  clock?: TestClock;
  handler?: Handler;
  path?: BrowserPath;
  termsUnread?: readonly string[];
}) {
  const clock = opts.clock ?? new TestClock('2026-12-01T12:00:00.000Z');
  const transport = new FakeTransport(clock, opts.handler ?? site(() => ok()));
  const bucket = opts.bucket ?? createMemoryBucket();
  const opened: BrowserPathOpenOptions[] = [];
  const { log, lines } = captureLogger();
  const fetcher = createFetcher({
    transport,
    clock,
    bucket,
    log,
    isCi: opts.isCi ?? false,
    userAgent: userAgent('0.0.0'),
    repoRoot: repoRoot(),
    hostRules: { forbiddenHosts: [], resultsHosts: [], keyedApis: [] },
    apiKeys: {},
    zoneForState: () => null,
    electionDatesForState: () => [],
    stateDir: await tempStateDir(),
    browser: opts.browser,
    browserHostCap: 500,
    modeRules: compileModeRules(opts.rules ?? []),
    ...(opts.termsUnread === undefined ? {} : { termsUnreadSources: new Set(opts.termsUnread) }),
    runId: 'run-1',
    openBrowserPath: (_fetcher, given) => {
      opened.push(given);
      return Promise.resolve(opts.path ?? fakePath().path);
    },
  });
  return { fetcher, transport, bucket, clock, opened, lines };
}

describe('collection modes (D-1005)', () => {
  it('a browser URL whose register row records no terms reading is terms_unread, with no request', async () => {
    for (const isCi of [true, false]) {
      const { path, calls } = fakePath();
      const { fetcher, transport, opened, lines } = await modeFetcher({
        rules: [modeRule('browser')],
        browser: true,
        isCi,
        path,
        termsUnread: ['fixture-source'],
      });
      expect(await fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual({
        kind: 'disallowed',
        reason: 'terms_unread',
      });
      expect(await fetcher.download({ url: PAGE, class: 'dataset' }, 'datasets/x/1/x.csv')).toEqual(
        { kind: 'disallowed', reason: 'terms_unread' },
      );
      expect(transport.requests).toEqual([]);
      expect(opened).toEqual([]);
      expect(calls.render).toEqual([]);
      const logged = lines.filter((line) => line.parsed.event === 'fetch.terms_unread');
      expect(logged).toHaveLength(2);
      expect(logged[0]?.parsed.host).toBe(HOST);
      expect(logged[0]?.raw).not.toContain('/page');
    }
  });

  it('termsUnreadSourceIds takes the browser rows with no terms reading', () => {
    expect([
      ...termsUnreadSourceIds([
        { id: 'unread', mode: 'browser', terms_read_on: null },
        { id: 'read', mode: 'browser', terms_read_on: '2026-12-05' },
        { id: 'http', mode: 'http', terms_read_on: null },
        { id: 'local', mode: 'browser-local', terms_read_on: null },
      ]),
    ]).toEqual(['unread']);
  });

  it('a browser row with a terms reading renders, and an http row or a struck host is not held', async () => {
    const { path, calls } = fakePath();
    const at = '2026-12-01T02:00:00.000Z';
    const { fetcher, transport } = await modeFetcher({
      rules: [
        modeRule('browser'),
        { ...modeRule('http'), sourceId: 'plain-source', url: `https://${HOST}/plain` },
      ],
      browser: true,
      path,
      // Another row is unread; this one is not.
      termsUnread: ['other-source', 'plain-source'],
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual(renderedOk());
    expect(calls.render).toEqual([PAGE]);
    expect((await fetcher.fetch({ url: `https://${HOST}/plain`, class: 'crawl' })).kind).toBe('ok');
    expect(transport.pages(HOST).map((req) => req.path)).toEqual(['/plain']);
    // A host the runs struck to `browser`, with no browser row, is rendered: the gate holds rows only.
    const struck = await modeFetcher({
      browser: true,
      path: fakePath().path,
      termsUnread: ['fixture-source'],
    });
    await struck.bucket.putJson(
      bucketKeys.browserHostModes(),
      {
        [HOST]: {
          mode: 'browser',
          consecutive_challenges: 1,
          last_result: 'challenge',
          last_checked_at: at,
          since: at,
          strike_basis: 'challenge_page',
        },
      },
      HostModesFileSchema,
    );
    expect((await struck.fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    expect(struck.transport.requests).toEqual([]);
  });

  it('a browser URL with no browser is needs_browser and makes no transport call', async () => {
    const { fetcher, transport, opened, lines } = await modeFetcher({
      rules: [modeRule('browser')],
      browser: false,
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'needs_browser',
    });
    expect(transport.requests).toEqual([]);
    expect(opened).toEqual([]);
    const logged = lines.find((line) => line.parsed.event === 'fetch.needs_browser');
    expect(logged?.parsed.host).toBe(HOST);
    expect(logged?.raw).not.toContain('/page');
  });

  it('a provisional unread browser crawl_host on another path does not block a reviewed plain-HTTP directory adapter', async () => {
    const charterUrl = `https://${HOST}/government/charter`;
    const dirUrl = `https://${HOST}/directory`;
    const { fetcher, transport } = await modeFetcher({
      rules: [
        {
          ...modeRule('browser', charterUrl),
          sourceId: 'provisional-charter',
          hosts: [HOST],
          reason: 'refused_plain_client',
          termsReadOn: null,
        },
        {
          ...modeRule('http', dirUrl),
          sourceId: 'reviewed-directory',
          hosts: [HOST],
          reason: null,
          termsReadOn: '2026-12-22',
        },
      ],
      browser: false,
      termsUnread: ['provisional-charter'],
    });
    expect((await fetcher.fetch({ url: dirUrl, class: 'adapter' })).kind).toBe('ok');
    expect(transport.pages(HOST).map((req) => req.path)).toEqual(['/directory']);
    expect(await fetcher.fetch({ url: charterUrl, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'terms_unread',
    });
  });

  it("with a browser it calls the path's render, and download for a download", async () => {
    const { path, calls } = fakePath();
    const { fetcher, transport, opened } = await modeFetcher({
      rules: [modeRule('browser')],
      browser: true,
      path,
    });
    expect(await fetcher.fetch({ url: 'http://a.example.test/page', class: 'crawl' })).toEqual(
      renderedOk(),
    );
    expect(calls.render).toEqual([PAGE]);
    await fetcher.download({ url: PAGE, class: 'dataset' }, 'datasets/x/1/x.csv');
    expect(calls.download).toEqual([[PAGE, 'datasets/x/1/x.csv']]);
    // One path per fetcher, with the cap and the run's id.
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ hostCap: 500, runId: 'run-1' });
    expect(opened[0]?.sourceIdFor(PAGE)).toBe('fixture-source');
    expect(transport.requests).toEqual([]);
    // Another URL of the host that no row covers is fetched over HTTP.
    expect((await fetcher.fetch({ url: `https://${HOST}/other`, class: 'crawl' })).kind).toBe('ok');
    expect(transport.pages(HOST).map((req) => req.path)).toEqual(['/other']);
  });

  it('a transient stream never renders, queues, or falls back to HTTP when the host requires a browser', async () => {
    for (const mode of ['browser', 'browser-local'] as const) {
      const { path, calls } = fakePath();
      const { fetcher, transport, bucket } = await modeFetcher({
        rules: [modeRule(mode)],
        browser: true,
        path,
        isCi: true,
      });
      const result = await fetcher.stream(
        { url: PAGE, class: 'adapter', transientStream: true },
        () => Promise.resolve('done' as const),
      );
      expect(result).toEqual({
        kind: 'disallowed',
        reason: mode === 'browser' ? 'needs_browser' : 'local_only',
      });
      expect(calls.render).toEqual([]);
      expect(transport.requests).toEqual([]);
      expect(await readQueue(bucket, HOST)).toEqual([]);
    }
  });

  it('a stream of a browser URL hands the rendered document to the consumer', async () => {
    const bucket = createMemoryBucket();
    const cacheKey = bucketKeys.rawCache('c'.repeat(64), 'html');
    await bucket.putBytes(cacheKey, Buffer.from('<p>rendered</p>'), 'text/html');
    const { path } = fakePath(() => ({ ...renderedOk(), cacheKey, bytes: 15 }));
    const { fetcher } = await modeFetcher({
      rules: [modeRule('browser')],
      browser: true,
      bucket,
      path,
    });
    let seen = '';
    const result = await fetcher.stream({ url: PAGE, class: 'crawl' }, async (body) => {
      for await (const chunk of body) {
        seen += Buffer.from(chunk as Uint8Array).toString('utf8');
      }
      return 'done';
    });
    expect(result).toEqual({
      kind: 'streamed',
      finalUrl: PAGE,
      status: 200,
      bytes: 15,
      aborted: false,
    });
    expect(seen).toBe('<p>rendered</p>');
  });

  it('a manual hold never signals an eligible local citation', async () => {
    for (const mode of ['manual', 'browser-local'] as const) {
      const { fetcher } = await modeFetcher({ rules: [modeRule(mode)] });
      expect(await fetcher.fetch({ url: PAGE, class: 'crawl', checkCitation: true })).toEqual({
        kind: 'disallowed',
        reason: 'local_only',
        ...(mode === 'browser-local' ? { localBrowser: true } : {}),
      });
    }
  });

  it('a browser-local URL in CI is local_only and queued for collect-local with its purpose', async () => {
    const { fetcher, transport, bucket } = await modeFetcher({
      rules: [modeRule('browser-local')],
      browser: true,
      isCi: true,
    });
    expect(
      await fetcher.fetch({ url: PAGE, class: 'adapter', state: 'NC', purpose: 'snapshot:x' }),
    ).toEqual({ kind: 'disallowed', reason: 'local_only' });
    expect(transport.requests).toEqual([]);
    const queue = await bucket.getJson(bucketKeys.fetchQueue(HOST), FetchQueueSchema);
    expect(queue?.map((entry) => [entry.url, entry.purpose, entry.state])).toEqual([
      [PAGE, 'snapshot:x', 'NC'],
    ]);
    // A manual URL outside CI is local_only and queues nothing.
    const local = await modeFetcher({ rules: [modeRule('manual')] });
    expect(await local.fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'local_only',
    });
    expect(await local.bucket.head(bucketKeys.fetchQueue(HOST))).toBeNull();
  });

  it('a host the runs made browser-local is local_only whatever the register says', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.browserHostModes(),
      {
        [HOST]: {
          mode: 'browser-local',
          consecutive_challenges: 2,
          last_result: 'challenge',
          last_checked_at: '2026-12-01T02:37:00.000Z',
          since: '2026-12-01T02:37:00.000Z',
          strike_basis: 'challenge_page',
        },
      },
      HostModesFileSchema,
    );
    const { fetcher, transport } = await modeFetcher({ bucket, browser: true });
    expect(await fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'local_only',
    });
    expect(transport.requests).toEqual([]);
  });

  it('a 200 Incapsula page is a challenge with its marker and is not cached', async () => {
    const { fetcher, bucket } = await modeFetcher({
      isCi: true,
      handler: site(() =>
        ok('<html><head><script src="/_Incapsula_Resource?SWJIYLWA=1"></script></head></html>'),
      ),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual({
      kind: 'challenge',
      status: 200,
      marker: 'incapsula',
    });
    const cached: string[] = [];
    for await (const info of bucket.list('cache/raw/')) {
      cached.push(info.key);
    }
    expect(cached).toEqual([]);
    // The strike makes the host browser for its next CI run (PIPE-host-registry).
    expect((await readHostModes(bucket))[HOST]).toMatchObject({
      mode: 'browser',
      consecutive_challenges: 1,
    });
  });

  it('a small 2xx download that sets an Incapsula cookie is a challenge and is not stored', async () => {
    const { fetcher, bucket } = await modeFetcher({
      handler: site(() => ({
        status: 200,
        headers: { 'content-length': '20', 'set-cookie': 'incap_ses_1=abc; path=/' },
        body: '<html>wait</html>   ',
      })),
    });
    const key = 'datasets/x/1/x.csv';
    expect(await fetcher.download({ url: PAGE, class: 'dataset' }, key)).toEqual({
      kind: 'challenge',
      status: 200,
      marker: 'incapsula',
    });
    expect(await bucket.head(key)).toBeNull();
    // A small file without a marker is stored as before.
    const plain = await modeFetcher({
      handler: site(() => ({ status: 200, headers: { 'content-length': '4' }, body: 'a,b\n' })),
    });
    expect(await plain.fetcher.download({ url: PAGE, class: 'dataset' }, key)).toMatchObject({
      kind: 'ok',
      bytes: 4,
      cacheKey: key,
    });
    expect(await plain.bucket.getBytes(key)).toEqual(new Uint8Array(Buffer.from('a,b\n')));
  });

  it('an ok resets a strike', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.browserHostModes(),
      {
        [HOST]: {
          mode: 'browser',
          consecutive_challenges: 1,
          last_result: 'challenge',
          last_checked_at: '2026-12-01T02:37:00.000Z',
          since: '2026-12-01T02:37:00.000Z',
          strike_basis: 'challenge_page',
        },
      },
      HostModesFileSchema,
    );
    const { path, calls } = fakePath();
    const { fetcher } = await modeFetcher({ bucket, browser: true, isCi: true, path });
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    expect(calls.render).toEqual([PAGE]);
    expect((await readHostModes(bucket))[HOST]).toMatchObject({
      mode: 'browser',
      consecutive_challenges: 0,
      last_result: 'ok',
    });
  });

  it('a browser-marked host re-probes plain HTTP after 1 day on a transient stream, clears on 200, and stays marked on a challenge', async () => {
    const staleSince = '2026-11-30T00:00:00.000Z';
    const seedStaleBrowser = async () => {
      const bucket = createMemoryBucket();
      await bucket.putJson(
        bucketKeys.browserHostModes(),
        {
          [HOST]: {
            mode: 'browser',
            consecutive_challenges: 0,
            last_result: 'ok',
            last_checked_at: '2026-11-30T12:00:00.000Z',
            since: staleSince,
            strike_basis: 'challenge_page',
          },
        },
        HostModesFileSchema,
      );
      return bucket;
    };

    // Case 1: plain HTTP returns 200 -> clears the stale browser mark and allows subsequent requests.
    const okBucket = await seedStaleBrowser();
    const okRun = await modeFetcher({
      bucket: okBucket,
      browser: true,
      isCi: true,
      clock: new TestClock('2026-12-01T02:37:00.000Z'),
      handler: site(() => ({
        status: 200,
        headers: { 'content-type': 'text/plain' },
        body: 'ID\tName\n1\tAlex Sample\n',
      })),
    });
    const drain = async (body: AsyncIterable<unknown>): Promise<'done'> => {
      let count = 0;
      for await (const chunk of body) {
        count += chunk instanceof Uint8Array ? chunk.byteLength : 0;
      }
      return count >= 0 ? 'done' : 'done';
    };
    const firstStream = await okRun.fetcher.stream(
      { url: PAGE, class: 'adapter', transientStream: true },
      drain,
    );
    expect(firstStream).toMatchObject({ kind: 'streamed', status: 200 });
    expect((await readHostModes(okBucket))[HOST]).toBeUndefined();
    const secondStream = await okRun.fetcher.stream(
      { url: `${PAGE}/second`, class: 'adapter', transientStream: true },
      drain,
    );
    expect(secondStream).toMatchObject({ kind: 'streamed', status: 200 });

    // Case 2: plain HTTP re-probe returns a challenge -> never bypassed, stays marked.
    const blockedBucket = await seedStaleBrowser();
    const blockedRun = await modeFetcher({
      bucket: blockedBucket,
      browser: false,
      isCi: true,
      clock: new TestClock('2026-12-01T02:37:00.000Z'),
      handler: site(() => ({
        status: 403,
        headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' },
        body: '<html><head><title>Just a moment...</title></head><body>Checking browser</body></html>',
      })),
    });
    const challenged = await blockedRun.fetcher.stream(
      { url: PAGE, class: 'adapter', transientStream: true },
      () => Promise.resolve('done'),
    );
    expect(challenged).toMatchObject({ kind: 'challenge', status: 403 });
    expect((await readHostModes(blockedBucket))[HOST]).toMatchObject({
      mode: 'browser',
      consecutive_challenges: 1,
      last_result: 'challenge',
    });
  });

  it('a blocked_from_ci host with effective mode browser is rendered, not queued, and an ok clears its mark', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        [HOST]: {
          status: 'blocked_from_ci',
          since: '2026-11-30T12:00:00.000Z',
          last_status: 403,
          last_checked_at: '2026-11-30T12:00:00.000Z',
          reason: 'challenge',
        },
      },
      HostRegistrySchema,
    );
    const { path, calls } = fakePath();
    const { fetcher, transport } = await modeFetcher({
      bucket,
      rules: [modeRule('browser')],
      browser: true,
      isCi: true,
      path,
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('ok');
    expect(calls.render).toEqual([PAGE]);
    expect(transport.requests).toEqual([]);
    expect(await bucket.head(bucketKeys.fetchQueue(HOST))).toBeNull();
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.status).toBe('ok');
    // Without a browser the blocked host's URL is queued as before.
    const queued = await modeFetcher({
      bucket: createMemoryBucket(),
      rules: [modeRule('browser')],
      isCi: true,
    });
    await queued.bucket.putJson(
      bucketKeys.hosts(),
      {
        [HOST]: {
          status: 'blocked_from_ci',
          since: '2026-12-01T00:00:00.000Z',
          last_status: 403,
          last_checked_at: '2026-12-01T00:00:00.000Z',
          reason: 'challenge',
        },
      },
      HostRegistrySchema,
    );
    expect(await queued.fetcher.fetch({ url: PAGE, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    expect(
      (await queued.bucket.getJson(bucketKeys.fetchQueue(HOST), FetchQueueSchema))?.map(
        (entry) => entry.url,
      ),
    ).toEqual([PAGE]);
  });

  it('Authorization goes to corpuslaw.us and trueprodigyapi.com and still nowhere else new', async () => {
    expect([...AUTHORIZATION_HOSTS].sort()).toEqual([
      'api.congress.gov',
      'api.data.gov',
      'api.github.com',
      'corpuslaw.us',
      'prod-container.trueprodigyapi.com',
      'raw.githubusercontent.com',
    ]);
    const { fetcher, transport } = await makeFetcher({ handler: site(() => ok()) });
    expect(
      (
        await fetcher.fetch({
          url: 'https://corpuslaw.us/mcp',
          class: 'api',
          headers: { Authorization: 'Bearer fixture-token' },
        })
      ).kind,
    ).toBe('ok');
    const sent = transport.pages('corpuslaw.us')[0];
    expect(sent?.headers.Authorization).toBe('Bearer fixture-token');
    expect(
      (
        await fetcher.fetch({
          url: 'https://prod-container.trueprodigyapi.com/public/meetingboardmembers',
          class: 'api',
          headers: { Authorization: 'public-session-token' },
        })
      ).kind,
    ).toBe('ok');
    expect(transport.pages('prod-container.trueprodigyapi.com')[0]?.headers.Authorization).toBe(
      'public-session-token',
    );
    await expect(
      fetcher.fetch({
        url: 'https://law.example.test/mcp',
        class: 'api',
        headers: { Authorization: 'Bearer fixture-token' },
      }),
    ).rejects.toThrow('Authorization');
    expect(transport.pages('law.example.test')).toEqual([]);
  });

  it('close() closes an opened browser path and is a no-op when none was opened', async () => {
    const none = await modeFetcher({ rules: [modeRule('browser')], browser: true });
    await none.fetcher.close();
    expect(none.opened).toEqual([]);
    const { path, calls } = fakePath();
    const { fetcher } = await modeFetcher({ rules: [modeRule('browser')], browser: true, path });
    await fetcher.fetch({ url: PAGE, class: 'crawl' });
    await fetcher.close();
    expect(calls.closed).toBe(1);
    await fetcher.close();
    expect(calls.closed).toBe(1);
  });
});

describe('strikes come from challenge pages only (D-1005)', () => {
  const RATE_LIMITED = {
    status: 403,
    headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0' },
    body: '{"message":"API rate limit exceeded for 192.0.2.1."}',
  };

  it("GitHub's rate-limit 403 is an error: no block, no strike", async () => {
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site(() => RATE_LIMITED),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'api' })).toMatchObject({
      kind: 'error',
      status: 403,
      reason: 'http_status',
    });
    expect(await bucket.head(bucketKeys.hosts())).toBeNull();
    expect(await readHostModes(bucket)).toEqual({});
  });

  it('a 403 with Retry-After on a first request is an error, not a block', async () => {
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 403, headers: { 'retry-after': '120' }, body: 'slow down' })),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'error',
      status: 403,
      reason: 'http_status',
    });
    expect(await bucket.head(bucketKeys.hosts())).toBeNull();
    expect(await readHostModes(bucket)).toEqual({});
  });

  it('three 429s block the host as before but never strike it', async () => {
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 429 })),
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'dataset' })).toEqual({
      kind: 'challenge',
      status: 429,
    });
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.reason).toBe('repeated_429');
    expect(await readHostModes(bucket)).toEqual({});
  });

  it('a plain 403 to the first request blocks as before but never strikes', async () => {
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: site(() => ({ status: 403, body: 'Forbidden' })),
    });
    expect((await fetcher.fetch({ url: PAGE, class: 'crawl' })).kind).toBe('challenge');
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[HOST]?.reason).toBe('first_request_403');
    expect(await readHostModes(bucket)).toEqual({});
  });

  it('a challenge page strikes on a crawl request, not on an api or dataset request', async () => {
    for (const [cls, strikes] of [
      ['crawl', true],
      ['adapter', true],
      ['api', false],
      ['dataset', false],
    ] as const) {
      const { fetcher, bucket } = await makeFetcher({
        isCi: true,
        handler: site(() => ({ status: 403, body: CHALLENGE_BODY })),
      });
      expect((await fetcher.fetch({ url: PAGE, class: cls })).kind).toBe('challenge');
      const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
      expect(registry?.[HOST]?.reason, cls).toBe('challenge');
      expect(HOST in (await readHostModes(bucket)), cls).toBe(strikes);
    }
  });

  it('reportChallenge strikes for a challenge page or a reload loop, never for forbidden_first', async () => {
    const entry = { url: PAGE, class: 'adapter' as const, state: 'WA', purpose: 'cache' };
    for (const [marker, strikes] of [
      ['cloudflare', true],
      ['reload_loop', true],
      ['forbidden_first', false],
      [undefined, false],
    ] as const) {
      const { fetcher, bucket } = await makeFetcher({ isCi: true, handler: site(() => ok()) });
      await fetcher.reportChallenge(HOST, 403, entry, marker);
      expect(HOST in (await readHostModes(bucket)), String(marker)).toBe(strikes);
    }
  });

  it('a host the runs made browser-local is still fetched over HTTP for an api or dataset request', async () => {
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.browserHostModes(),
      {
        [HOST]: {
          mode: 'browser-local',
          consecutive_challenges: 2,
          last_result: 'challenge',
          last_checked_at: '2026-12-01T02:37:00.000Z',
          since: '2026-12-01T02:37:00.000Z',
          strike_basis: 'challenge_page',
        },
      },
      HostModesFileSchema,
    );
    const { fetcher, transport } = await modeFetcher({ bucket, browser: false });
    expect((await fetcher.fetch({ url: PAGE, class: 'api' })).kind).toBe('ok');
    expect((await fetcher.fetch({ url: `https://${HOST}/data.csv`, class: 'dataset' })).kind).toBe(
      'ok',
    );
    expect(await fetcher.fetch({ url: `https://${HOST}/news`, class: 'crawl' })).toEqual({
      kind: 'disallowed',
      reason: 'local_only',
    });
    expect(transport.pages(HOST).map((req) => req.path)).toEqual(['/page', '/data.csv']);
  });

  it('a register row still sets the mode of an api request', async () => {
    const { fetcher, transport } = await modeFetcher({
      rules: [modeRule('browser')],
      browser: false,
    });
    expect(await fetcher.fetch({ url: PAGE, class: 'api' })).toEqual({
      kind: 'disallowed',
      reason: 'needs_browser',
    });
    expect(transport.requests).toEqual([]);
  });

  it('the strike and register-only rules, case by case', () => {
    expect(strikesHost('cloudflare', 403, 'crawl', false)).toBe(true);
    expect(strikesHost('cloudflare', 429, 'crawl', false)).toBe(false);
    expect(strikesHost('cloudflare', 403, 'crawl', true)).toBe(false);
    expect(strikesHost('akamai', 403, null, false)).toBe(true);
    expect(strikesHost('forbidden_first', 403, 'crawl', false)).toBe(false);
    expect(strikesHost(undefined, 403, 'adapter', false)).toBe(false);
    expect(modeFromRegisterOnly('api', false)).toBe(true);
    expect(modeFromRegisterOnly('dataset', false)).toBe(true);
    expect(modeFromRegisterOnly('crawl', true)).toBe(true);
    expect(modeFromRegisterOnly('adapter', false)).toBe(false);
  });
});

describe('the GitHub token (GITHUB_TOKEN) goes to GitHub only', () => {
  const TOKEN = 'fixture-github-job-token-0123456789abcdef';
  const COMMIT = 'https://api.github.com/repos/fixture-owner/fixture-repo/commits/main';
  const TARBALL = 'https://api.github.com/repos/fixture-owner/fixture-repo/tarball/main';
  const ARCHIVE = 'https://codeload.github.com/fixture-owner/fixture-repo/legacy.tar.gz/main';
  const RAW = 'https://raw.githubusercontent.com/fixture-owner/fixture-repo/main/data.csv';
  const OTHERS = [
    'https://github.com/fixture-owner/fixture-repo',
    ARCHIVE,
    'https://objects.githubusercontent.com/fixture',
    'https://sub.api.github.com/fixture',
    'https://api.github.com.example.test/fixture',
    PAGE,
  ];
  const carriesToken = (headers: Readonly<Record<string, string>>): boolean =>
    Object.entries(headers).some(
      ([name, value]) => value.includes(TOKEN) || name.toLowerCase() === 'authorization',
    );
  const github = (location: string | null) =>
    site((url) =>
      location !== null && url.href === TARBALL
        ? { status: 302, headers: { location } }
        : { status: 200, headers: { 'content-type': 'application/json' }, body: '{}' },
    );

  it('sends it as a bearer token to api.github.com and raw.githubusercontent.com, and to no other host or robots.txt', async () => {
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: github(null),
      apiKeys: { GITHUB_TOKEN: TOKEN },
    });
    for (const url of [COMMIT, RAW]) {
      expect((await fetcher.fetch({ url, class: 'api' })).kind, url).toBe('ok');
    }
    for (const url of OTHERS) {
      expect((await fetcher.fetch({ url, class: 'dataset' })).kind, url).toBe('ok');
    }
    for (const host of ['api.github.com', 'raw.githubusercontent.com']) {
      const sent = transport.pages(host);
      expect(sent, host).toHaveLength(1);
      expect(sent[0]?.headers.Authorization, host).toBe(`Bearer ${TOKEN}`);
    }
    for (const request of transport.requests) {
      const page = request.path !== '/robots.txt';
      const github =
        request.host === 'api.github.com' || request.host === 'raw.githubusercontent.com';
      expect(carriesToken(request.headers), `${request.host}${request.path}`).toBe(page && github);
    }
    expect(transport.pages('codeload.github.com')).toHaveLength(1);
    for (const line of lines) {
      expect(line.raw).not.toContain(TOKEN);
    }
  });

  it("is withheld when GitHub's archive endpoint redirects to codeload.github.com", async () => {
    const { log, lines } = captureLogger();
    const { fetcher, transport } = await makeFetcher({
      log,
      handler: github(ARCHIVE),
      apiKeys: { GITHUB_TOKEN: TOKEN },
    });
    const result = await fetcher.fetch({ url: TARBALL, class: 'dataset' });
    expect(result).toMatchObject({ kind: 'ok', finalUrl: ARCHIVE });
    expect(transport.pages('api.github.com')[0]?.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    const archive = transport.pages('codeload.github.com');
    expect(archive).toHaveLength(1);
    expect(carriesToken(archive[0]?.headers ?? {})).toBe(false);
    expect(lines.find((line) => line.parsed.event === 'fetch.key_withheld')?.parsed).toMatchObject({
      from: 'api.github.com',
      to: 'codeload.github.com',
    });
    for (const line of lines) {
      expect(line.raw).not.toContain(TOKEN);
    }
  });

  it('without the token no request carries one, and the token never travels in a URL', async () => {
    const { fetcher, transport } = await makeFetcher({ handler: github(null) });
    expect((await fetcher.fetch({ url: COMMIT, class: 'api' })).kind).toBe('ok');
    expect(carriesToken(transport.pages('api.github.com')[0]?.headers ?? {})).toBe(false);
    const keyed = await makeFetcher({ handler: github(null), apiKeys: { GITHUB_TOKEN: TOKEN } });
    await expect(
      keyed.fetcher.fetch({ url: `${RAW}?token=${TOKEN}`, class: 'dataset' }),
    ).rejects.toThrow('never in a URL');
    expect(keyed.transport.requests).toHaveLength(0);
  });
});

describe('registered district board rendering', () => {
  const url = PAGE + '/board-of-education',
    request: FetchRequest = { url, class: 'crawl', schoolShell: true };
  it('uses the browser only for the explicit public GET, with no HTTP fallback', async () => {
    const { path, calls } = fakePath();
    const { fetcher, transport } = await modeFetcher({ browser: true, path });
    expect((await fetcher.fetch(request)).kind).toBe('ok');
    for (const invalid of [
      { url: PAGE },
      { class: 'dataset' as const },
      { headers: {} },
      { conditional: { etag: 'abc', lastModified: null } },
      { formPdf: true as const },
      { method: 'HEAD' as const },
    ]) {
      expect((await fetcher.fetch({ ...request, ...invalid })).kind).toBe('disallowed');
    }
    expect(calls.render).toEqual([url]);
    expect(transport.requests).toEqual([]);
  });
  it('neither overrides reviewed collection modes nor requests a page when the browser is disabled', async () => {
    for (const mode of ['http', 'manual', 'browser-local', 'browser', null] as const) {
      const { fetcher, transport, opened } = await modeFetcher({
        browser: !!mode,
        rules: mode ? [modeRule(mode, url)] : [],
      });
      expect((await fetcher.fetch(request)).kind).toBe('disallowed');
      expect(transport.requests).toEqual([]);
      expect(opened).toEqual([]);
    }
  });
});

describe('per-request pre-answer headers timeout', () => {
  it('clamps opt-in headersTimeoutMs safely between 1ms and MAX_HEADERS_TIMEOUT_MS', () => {
    expect(MAX_HEADERS_TIMEOUT_MS).toBe(120_000);
    expect(effectiveHeadersTimeoutMs(undefined)).toBe(HEADERS_TIMEOUT_MS);
    expect(effectiveHeadersTimeoutMs(0)).toBe(HEADERS_TIMEOUT_MS);
    expect(effectiveHeadersTimeoutMs(-500)).toBe(HEADERS_TIMEOUT_MS);
    expect(effectiveHeadersTimeoutMs(Number.NaN)).toBe(HEADERS_TIMEOUT_MS);
    expect(effectiveHeadersTimeoutMs(30_000)).toBe(30_000);
    expect(effectiveHeadersTimeoutMs(120_000)).toBe(120_000);
    expect(effectiveHeadersTimeoutMs(240_000)).toBe(MAX_HEADERS_TIMEOUT_MS);
  });

  it('honours per-request headersTimeoutMs on slow dataset CSV streams', async () => {
    const slowUrl = `https://${HOST}/slow-export.csv`;
    const slowTransport = {
      send: async (req: { url: string; signal: AbortSignal }) => {
        if (new URL(req.url).pathname === '/robots.txt') {
          return { status: 404, headers: new Headers(), body: null };
        }
        return await new Promise<{
          status: number;
          headers: Headers;
          body: AsyncIterable<Uint8Array>;
        }>((resolve, reject) => {
          const delay = setTimeout(() => {
            resolve({
              status: 200,
              headers: new Headers({ 'content-type': 'text/csv' }),
              body: (async function* () {
                await Promise.resolve();
                yield new TextEncoder().encode('col\nval\n');
              })(),
            });
          }, 120);
          req.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(delay);
              reject(new Error('aborted'));
            },
            { once: true },
          );
        });
      },
    };
    const stateDir = await tempStateDir();
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const fetcher = createFetcher({
      transport: slowTransport,
      clock: new TestClock(),
      bucket,
      log,
      isCi: false,
      userAgent: userAgent('0.0.0-test'),
      repoRoot: repoRoot(),
      hostRules: { forbiddenHosts: [], resultsHosts: [], keyedApis: [] },
      apiKeys: {},
      zoneForState: () => null,
      electionDatesForState: () => [],
      stateDir,
    });

    // A short headersTimeoutMs aborts a slower server-side export preparation.
    expect(
      await fetcher.stream({ url: slowUrl, class: 'dataset', headersTimeoutMs: 30 }, () =>
        Promise.resolve('done' as const),
      ),
    ).toEqual({ kind: 'error', status: null, reason: 'timeout' });

    // A longer opt-in headersTimeoutMs succeeds when headers arrive before the deadline.
    let bodyText = '';
    const extended = await fetcher.stream(
      { url: slowUrl, class: 'dataset', headersTimeoutMs: 500 },
      async (body) => {
        for await (const chunk of body) {
          bodyText += Buffer.from(chunk as Uint8Array).toString('utf8');
        }
        return 'done';
      },
    );
    expect(extended).toMatchObject({ kind: 'streamed', status: 200 });
    expect(bodyText).toBe('col\nval\n');
  });
});

describe('live fetch soft-block and magic-byte guard', () => {
  it('blocks HTTP 200 Cloudflare, Akamai, and DataDome soft-block HTML and never caches them', async () => {
    const responses: Record<
      string,
      { body: Uint8Array; contentType: string; withLength?: boolean }
    > = {
      '/cf.pdf': {
        body: Buffer.from(
          '<!DOCTYPE html><html><head><title>Just a moment...</title></head><body>Enable JavaScript and cookies to continue</body></html>',
          'utf8',
        ),
        contentType: 'text/html',
      },
      '/akamai.xlsx': {
        body: Buffer.from(
          '<html><body><h1>Access Denied</h1><p>Reference #18.abc123</p></body></html>',
          'utf8',
        ),
        contentType: 'text/html',
      },
      '/datadome.json': {
        body: Buffer.from(
          '<!DOCTYPE html><html><head><script src="https://geo.captcha-delivery.com/captcha/"></script></head><body>DataDome</body></html>',
          'utf8',
        ),
        contentType: 'text/html',
      },
      '/maintenance.csv': {
        body: Buffer.from('<!DOCTYPE html><html><body><h1>Maintenance</h1></body></html>', 'utf8'),
        contentType: 'text/html',
      },
      '/valid.pdf': {
        body: Buffer.from('%PDF-1.7\n%valid\n', 'utf8'),
        contentType: 'application/pdf',
      },
      '/valid.xlsx': {
        body: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]),
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    };

    const makeTestFetcher = async (host: string) => {
      const stateDir = await tempStateDir();
      const bucket = createMemoryBucket();
      const { log } = captureLogger();
      const fetcher = createFetcher({
        transport: {
          send: (req) => {
            const path = new URL(req.url).pathname;
            if (path === '/robots.txt') {
              return Promise.resolve({ status: 404, headers: new Headers(), body: null });
            }
            const entry = responses[path];
            if (entry === undefined) {
              return Promise.resolve({ status: 404, headers: new Headers(), body: null });
            }
            const headers = new Headers({ 'content-type': entry.contentType });
            if (entry.withLength) {
              headers.set('content-length', String(entry.body.byteLength));
            }
            return Promise.resolve({
              status: 200,
              headers,
              body: (async function* () {
                await Promise.resolve();
                yield entry.body;
              })(),
            });
          },
        },
        clock: new TestClock(),
        bucket,
        log,
        isCi: false,
        userAgent: userAgent('0.0.0-test'),
        repoRoot: repoRoot(),
        hostRules: { forbiddenHosts: [], resultsHosts: [], keyedApis: [] },
        apiKeys: {},
        zoneForState: () => null,
        electionDatesForState: () => [],
        stateDir,
      });
      return { fetcher, bucket, url: (p: string) => `https://${host}${p}` };
    };

    // 1. Cloudflare soft-block HTML disguised as HTTP 200 PDF via fetch()
    const cf = await makeTestFetcher('cf.example.gov');
    expect(
      await cf.fetcher.fetch({ url: cf.url('/cf.pdf'), class: 'adapter', expectedKind: 'pdf' }),
    ).toEqual({ kind: 'challenge', status: 200, marker: 'cloudflare' });
    expect(cf.bucket.keys().filter((k) => k.startsWith('cache/raw/'))).toEqual([]);

    // 2. Akamai soft-block HTML disguised as HTTP 200 XLSX via chunked download() (no Content-Length)
    const ak = await makeTestFetcher('ak.example.gov');
    expect(
      await ak.fetcher.download(
        { url: ak.url('/akamai.xlsx'), class: 'dataset', expectedKind: 'xlsx' },
        'datasets/ak/2026/file.xlsx',
      ),
    ).toEqual({ kind: 'challenge', status: 200, marker: 'akamai' });
    expect(await ak.bucket.head('datasets/ak/2026/file.xlsx')).toBeNull();

    // 3. DataDome soft-block HTML disguised as HTTP 200 JSON via fetch()
    const dd = await makeTestFetcher('dd.example.gov');
    expect(
      await dd.fetcher.fetch({
        url: dd.url('/datadome.json'),
        class: 'adapter',
        expectedKind: 'json',
      }),
    ).toEqual({ kind: 'challenge', status: 200, marker: 'datadome' });
    expect(dd.bucket.keys().filter((k) => k.startsWith('cache/raw/'))).toEqual([]);

    // 4. Generic maintenance HTML disguised as CSV returns unexpected_payload without caching or stopping host
    const okHost = await makeTestFetcher('ok.example.gov');
    expect(
      await okHost.fetcher.fetch({
        url: okHost.url('/maintenance.csv'),
        class: 'adapter',
        expectedKind: 'csv',
      }),
    ).toEqual({ kind: 'error', status: 200, reason: 'unexpected_payload' });
    expect(okHost.bucket.keys().filter((k) => k.startsWith('cache/raw/'))).toEqual([]);

    // 5. Valid PDF and XLSX on the same host succeed and are stored cleanly
    const pdfRes = await okHost.fetcher.fetch({
      url: okHost.url('/valid.pdf'),
      class: 'adapter',
      expectedKind: 'pdf',
    });
    expect(pdfRes.kind).toBe('ok');

    const xlsxRes = await okHost.fetcher.download(
      { url: okHost.url('/valid.xlsx'), class: 'dataset', expectedKind: 'xlsx' },
      'datasets/ok/2026/valid.xlsx',
    );
    expect(xlsxRes.kind).toBe('ok');
    expect(await okHost.bucket.head('datasets/ok/2026/valid.xlsx')).not.toBeNull();
  });

  it('treats HTTP 202 with an empty or whitespace-only body as a refusal/challenge without caching', async () => {
    const bucket = createMemoryBucket();
    const { fetcher } = await makeFetcher({
      isCi: true,
      bucket,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        if (url.pathname === '/waf-empty') return { status: 202, body: '' };
        if (url.pathname === '/waf-spaces') return { status: 202, body: '   \n\t  ' };
        if (url.pathname === '/real-202') {
          return { status: 202, contentType: 'application/json', body: '{"accepted":true}' };
        }
        return { status: 404, body: 'missing' };
      },
    });

    // Empty 202 on fetch() is treated as a challenge/refusal and never cached.
    expect(
      await fetcher.fetch({ url: 'https://waf-empty.example.gov/waf-empty', class: 'crawl' }),
    ).toEqual({ kind: 'challenge', status: 202 });
    expect(bucket.keys().filter((k) => k.startsWith('cache/raw/'))).toEqual([]);

    // Whitespace-only 202 on download() is also treated as a challenge/refusal and never stored.
    expect(
      await fetcher.download(
        { url: 'https://waf-spaces.example.gov/waf-spaces', class: 'adapter' },
        'downloads/waf.html',
      ),
    ).toEqual({ kind: 'challenge', status: 202 });
    expect(await bucket.head('downloads/waf.html')).toBeNull();

    // A 202 with an actual payload still succeeds normally.
    const accepted = await fetcher.fetch({
      url: 'https://api-202.example.gov/real-202',
      class: 'api',
    });
    expect(accepted.kind).toBe('ok');
  });

  it('treats a 202 with a short non-HTML waiting body as an error for a page read, never as the page', async () => {
    const stub = 'Accepted, queued for processing'.padEnd(200, ' ');
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        if (url.pathname === '/whole') return { status: 202, body: 'x'.repeat(4096) };
        return { status: 202, contentType: 'text/plain', body: stub };
      },
    });
    const waiting = { kind: 'error', status: 202, reason: 'http_status' };
    expect(
      await fetcher.fetch({ url: 'https://wait.example.gov/list', class: 'adapter' }),
    ).toMatchObject(waiting);
    expect(
      await fetcher.stream({ url: 'https://wait.example.gov/list.pdf', class: 'adapter' }, () =>
        Promise.resolve('done' as const),
      ),
    ).toMatchObject(waiting);
    // It is no strike: the host is asked again.
    expect((await readHostModes(bucket))['wait.example.gov']).toBeUndefined();
    expect(
      (await fetcher.fetch({ url: 'https://wait.example.gov/whole', class: 'adapter' })).kind,
    ).toBe('ok');
  });

  it('names a short HTML 202 check page as a challenge and never stores it', async () => {
    const checkPage =
      '<html><head><meta http-equiv="refresh" content="0;/check/?r=%2Flist%2F"></head></html>';
    const { fetcher, bucket } = await makeFetcher({
      isCi: true,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        return { status: 202, contentType: 'text/html', body: checkPage };
      },
    });
    expect(
      await fetcher.fetch({ url: 'https://check.example.gov/list', class: 'adapter' }),
    ).toEqual({ kind: 'challenge', status: 202 });
    const dlKey = 'raw/check-202-test.html';
    expect(
      await fetcher.download(
        {
          url: 'https://check-dl.example.gov/list',
          class: 'adapter',
        },
        dlKey,
      ),
    ).toEqual({ kind: 'challenge', status: 202 });
    expect(await bucket.getBytes(dlKey)).toBeNull();
  });

  it('asks a host with a browser mark again after 1 day in a job without a browser', async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const t0 = Date.parse('2026-12-01T12:00:00.000Z');
    const since = new Date(t0).toISOString();
    for (const [status, cleared] of [
      [200, true],
      [404, false],
    ] as const) {
      const clock = new TestClock(new Date(t0 + 60 * 60 * 1000).toISOString());
      const { fetcher, bucket, transport } = await makeFetcher({
        isCi: true,
        clock,
        handler: (_req, url) => {
          if (url.pathname === '/robots.txt') return robotsAnswer(url);
          return { status, contentType: 'text/html', body: '<html><body>Officers</body></html>' };
        },
      });
      await bucket.putBytes(
        bucketKeys.browserHostModes(),
        Buffer.from(
          JSON.stringify({
            'files.example.gov': {
              mode: 'browser',
              consecutive_challenges: 0,
              last_result: 'ok',
              last_checked_at: since,
              since,
              strike_basis: 'challenge_page',
            },
          }),
        ),
        'application/json',
      );
      const ask = (path: string) =>
        fetcher.fetch({ url: 'https://files.example.gov/' + path, class: 'adapter' });
      expect(await ask('a')).toEqual({ kind: 'disallowed', reason: 'needs_browser' });
      expect(transport.requests).toHaveLength(0);

      clock.set(new Date(t0 + DAY_MS).toISOString());
      expect((await ask('a')).kind).toBe(cleared ? 'ok' : 'error');
      expect((await readHostModes(bucket))['files.example.gov'] === undefined).toBe(cleared);
      expect((await ask('b')).kind).toBe(cleared ? 'ok' : 'disallowed');
    }
  });

  it('re-probes an expired browser-local host once after 1 day and resets it on clean 200 OK', async () => {
    const DAY_MS = 24 * 60 * 60 * 1000;
    const t0 = Date.parse('2026-12-01T12:00:00.000Z');
    const since = new Date(t0).toISOString();
    const probeAt = new Date(t0 + DAY_MS).toISOString();
    const clock = new TestClock(new Date(t0 + 12 * 60 * 60 * 1000).toISOString());

    const { fetcher, bucket, transport } = await makeFetcher({
      isCi: true,
      clock,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        return {
          status: 200,
          contentType: 'text/html',
          body: '<html><body><h1>City Council</h1><p>Welcome to our public page.</p></body></html>',
        };
      },
    });
    await bucket.putBytes(
      bucketKeys.browserHostModes(),
      Buffer.from(
        JSON.stringify({
          'reopen.example.gov': {
            mode: 'browser-local',
            consecutive_challenges: 2,
            last_result: 'challenge',
            last_checked_at: since,
            since,
            next_probe_at: probeAt,
            strike_basis: 'challenge_page',
          },
        }),
      ),
      'application/json',
    );

    // Before 14 days elapse, requests stay local_only and never hit the transport.
    expect(
      await fetcher.fetch({ url: 'https://reopen.example.gov/council', class: 'crawl' }),
    ).toEqual({ kind: 'disallowed', reason: 'local_only' });
    expect(transport.requests).toHaveLength(0);

    // At 14 days, a single clean re-probe runs; on 200 OK it clears browser-local from host-modes.json.
    clock.set(probeAt);
    const probed = await fetcher.fetch({
      url: 'https://reopen.example.gov/council',
      class: 'crawl',
    });
    expect(probed.kind).toBe('ok');
    expect((await readHostModes(bucket))['reopen.example.gov']).toBeUndefined();

    // Subsequent requests proceed normally without browser-local blocking.
    const next = await fetcher.fetch({
      url: 'https://reopen.example.gov/meetings',
      class: 'crawl',
    });
    expect(next.kind).toBe('ok');
  });

  it('isolates plain 403/404 responses per Legistar client slug without globally blocking webapi.legistar.com', async () => {
    for (const isCi of [true, false]) {
      const bucket = createMemoryBucket();
      const { fetcher, transport } = await makeFetcher({
        isCi,
        bucket,
        handler: (_req, url) => {
          if (url.pathname === '/robots.txt') return robotsAnswer(url);
          if (url.pathname.startsWith('/v1/disabledcity/')) {
            return { status: 403, body: 'Access denied for disabled tenant' };
          }
          if (url.pathname.startsWith('/v1/missingcity/')) {
            return { status: 404, body: 'Client not found' };
          }
          if (url.pathname.startsWith('/v1/seattle/') || url.pathname.startsWith('/v1/a2gov/')) {
            return ok('[{"BodyId":1}]', { 'content-type': 'application/json' });
          }
          return { status: 404, body: 'Not found' };
        },
      });

      // 1. A disabled tenant returning plain 403 errors only for that tenant, never blocking webapi.legistar.com.
      const disabledFirst = await fetcher.fetch({
        url: 'https://webapi.legistar.com/v1/disabledcity/Bodies?$top=1',
        class: 'api',
      });
      expect(disabledFirst).toMatchObject({ kind: 'error', status: 403, reason: 'http_status' });
      const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
      expect(registry?.['webapi.legistar.com']).toBeUndefined();

      // 2. Subsequent requests to the disabled tenant are stopped without hitting the wire.
      const callsBefore = transport.pages().length;
      expect(
        await fetcher.fetch({
          url: 'https://webapi.legistar.com/v1/disabledcity/Events?$top=1',
          class: 'api',
        }),
      ).toEqual({ kind: 'disallowed', reason: 'blocked_host' });
      expect(transport.pages()).toHaveLength(callsBefore);

      // 3. A 404 tenant returns error without blocking other tenants.
      expect(
        await fetcher.fetch({
          url: 'https://webapi.legistar.com/v1/missingcity/Bodies?$top=1',
          class: 'api',
        }),
      ).toMatchObject({ kind: 'error', status: 404, reason: 'http_status' });

      // 4. Other public Legistar cities continue succeeding cleanly in the same run.
      expect(
        (
          await fetcher.fetch({
            url: 'https://webapi.legistar.com/v1/seattle/Bodies?$top=1',
            class: 'api',
          })
        ).kind,
      ).toBe('ok');
      expect(
        (
          await fetcher.fetch({
            url: 'https://webapi.legistar.com/v1/a2gov/Bodies?$top=1',
            class: 'api',
          })
        ).kind,
      ).toBe('ok');
    }
  });

  it('lifts a pre-existing first_request_403 mark on webapi.legistar.com at CI startup', async () => {
    const bucket = createMemoryBucket();
    const at = '2026-12-25T12:00:00.000Z';
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        'webapi.legistar.com': {
          status: 'blocked_from_ci',
          since: at,
          last_status: 403,
          last_checked_at: at,
          reason: 'first_request_403',
        },
      },
      HostRegistrySchema,
    );
    const { fetcher } = await makeFetcher({
      isCi: true,
      bucket,
      clock: new TestClock('2026-12-25T13:00:00.000Z'),
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : ok('[]', { 'content-type': 'application/json' }),
    });
    const res = await fetcher.fetch({
      url: 'https://webapi.legistar.com/v1/seattle/Bodies?$top=1',
      class: 'api',
    });
    expect(res.kind).toBe('ok');
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.['webapi.legistar.com']).toBeUndefined();
  });

  it('retries query.wikidata.org 429s across >60s backoff / Retry-After and avoids writing a global CI host block', async () => {
    const wikidataHost = 'query.wikidata.org';
    const wikidataUrl = `https://${wikidataHost}/sparql?query=SELECT+1`;
    const bucket = createMemoryBucket();

    // Case 1: Transient 429s with Retry-After recover cleanly on retry without blocking.
    let transientCalls = 0;
    const recoveryClock = new TestClock('2026-12-26T12:00:00.000Z');
    const recovery = await makeFetcher({
      isCi: true,
      bucket,
      clock: recoveryClock,
      handler: (_req, url) => {
        if (url.pathname === '/robots.txt') return robotsAnswer(url);
        transientCalls += 1;
        if (transientCalls === 1) {
          return { status: 429, headers: { 'retry-after': '65' }, body: 'Too Many Requests' };
        }
        return ok('{"results":{"bindings":[]}}', { 'content-type': 'application/json' });
      },
    });
    const recovered = await recovery.fetcher.fetch({ url: wikidataUrl, class: 'api' });
    expect(recovered.kind).toBe('ok');
    expect(recoveryClock.sleeps).toContain(65_000);

    // Case 2: Exhausted 429s wait >60s across retries, cool down only locally, and NEVER poison shared hosts.json.
    const exhaustedClock = new TestClock('2026-12-26T13:00:00.000Z');
    const job1 = await makeFetcher({
      isCi: true,
      bucket,
      clock: exhaustedClock,
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 429, body: 'Rate limit exceeded' },
    });
    const failed = await job1.fetcher.fetch({ url: wikidataUrl, class: 'api' });
    expect(failed).toEqual({ kind: 'error', status: 429, reason: 'http_status' });
    expect(exhaustedClock.sleeps.filter((ms) => ms >= 20_000)).toEqual([20_000, 40_000, 80_000]);

    // Shared hosts.json must NOT contain a 6-hour global block on query.wikidata.org.
    const registry = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(registry?.[wikidataHost]).toBeUndefined();

    // Within job1's local 60s cooldown, immediate calls defer locally with retry_later.
    expect(await job1.fetcher.fetch({ url: wikidataUrl, class: 'api' })).toEqual({
      kind: 'disallowed',
      reason: 'retry_later',
    });

    // A parallel CI state job sharing the exact same bucket is NOT blocked and succeeds immediately.
    const job2 = await makeFetcher({
      isCi: true,
      bucket,
      clock: new TestClock('2026-12-26T13:02:30.000Z'),
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : ok('{"results":{"bindings":[]}}', { 'content-type': 'application/json' }),
    });
    expect((await job2.fetcher.fetch({ url: wikidataUrl, class: 'api' })).kind).toBe('ok');
  });

  it('refuses disguised HTTP 200 bot-check HTML on both fetch() and chunked download() even without expectedKind', async () => {
    const verifyHtml =
      '<!DOCTYPE html><html><head><title>Security Check</title></head><body><h1>Verify you are human</h1><p>Please complete the security check to continue.</p></body></html>';
    const fetchCase = await makeFetcher({
      isCi: true,
      handler: site(() => ok(verifyHtml, { 'content-type': 'text/html; charset=utf-8' })),
    });
    const fetchResult = await fetchCase.fetcher.fetch({ url: PAGE, class: 'crawl' });
    expect(fetchResult).toEqual({
      kind: 'challenge',
      status: 200,
      marker: 'client_challenge',
    });

    // Chunked HTTP 200 download with NO Content-Length header and NO expectedKind must also refuse and store nothing.
    const downloadKey = 'downloads/test-chunked-challenge.html';
    const downloadCase = await makeFetcher({
      isCi: true,
      handler: site(() => ({
        status: 200,
        headers: { 'content-type': 'text/html' },
        body: verifyHtml,
      })),
    });
    const downloadResult = await downloadCase.fetcher.download(
      { url: PAGE, class: 'crawl' },
      downloadKey,
    );
    expect(downloadResult).toEqual({
      kind: 'challenge',
      status: 200,
      marker: 'client_challenge',
    });
    expect(await downloadCase.bucket.head(downloadKey)).toBeNull();
  });
});

describe('redirect hops check closed hosts at every step', () => {
  it('refuses a redirect from an open county host onto a CI-blocked vendor host without contacting it', async () => {
    const openHost = 'open-county.example.test';
    const closedHost = 'closed-vendor.example.test';
    const clock = new TestClock('2026-12-29T12:00:00.000Z');
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        [closedHost]: {
          status: 'blocked_from_ci',
          reason: 'first_request_403',
          last_status: 403,
          since: '2026-12-29T10:00:00.000Z',
          last_checked_at: '2026-12-29T10:00:00.000Z',
          consecutive_blocks: 1,
        },
      },
      HostRegistrySchema,
    );
    const { fetcher, transport } = await makeFetcher({
      isCi: true,
      bucket,
      clock,
      handler: site((url) => {
        if (url.hostname === openHost) {
          return {
            status: 302,
            headers: { location: `https://${closedHost}/files/summary.pdf` },
          };
        }
        return ok('should never be reached');
      }),
    });

    const res = await fetcher.fetch({
      url: `https://${openHost}/elections/2026/summary.pdf`,
      class: 'adapter',
      state: 'WY',
    });
    expect(res).toEqual({ kind: 'disallowed', reason: 'blocked_host' });
    expect(transport.pages(closedHost)).toHaveLength(0);
    expect(transport.requests.filter((r) => new URL(r.url).hostname === closedHost)).toHaveLength(
      0,
    );
  });

  it('refuses a multi-hop redirect chain when a later hop lands on a forbidden or CI-blocked host', async () => {
    const openHost = 'county-portal.example.test';
    const hopHost = 'cdn-bridge.example.test';
    const forbiddenHost = 'closed-archive.example.test';
    const clock = new TestClock('2026-12-29T12:00:00.000Z');
    const { fetcher, transport } = await makeFetcher({
      isCi: true,
      clock,
      hostRules: {
        forbiddenHosts: [forbiddenHost],
        resultsHosts: [],
        keyedApis: [],
      },
      handler: site((url) => {
        if (url.hostname === openHost) {
          return { status: 302, headers: { location: `https://${hopHost}/step2` } };
        }
        if (url.hostname === hopHost) {
          return { status: 301, headers: { location: `https://${forbiddenHost}/file.pdf` } };
        }
        return ok('unreachable');
      }),
    });

    await expect(
      fetcher.fetch({
        url: `https://${openHost}/step1`,
        class: 'adapter',
        state: 'WY',
      }),
    ).rejects.toThrow(ForbiddenHostError);
    expect(
      transport.requests.filter((r) => new URL(r.url).hostname === forbiddenHost),
    ).toHaveLength(0);
  });

  it('stops a robots.txt redirect onto a CI-blocked host without contacting the blocked host', async () => {
    const openHost = 'robots-redirect.example.test';
    const closedHost = 'blocked-robots-target.example.test';
    const clock = new TestClock('2026-12-29T12:00:00.000Z');
    const bucket = createMemoryBucket();
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        [closedHost]: {
          status: 'blocked_from_ci',
          reason: 'challenge',
          last_status: 403,
          since: '2026-12-29T11:00:00.000Z',
          last_checked_at: '2026-12-29T11:00:00.000Z',
          consecutive_blocks: 1,
        },
      },
      HostRegistrySchema,
    );
    const { fetcher, transport } = await makeFetcher({
      isCi: true,
      bucket,
      clock,
      handler: (_req, url) => {
        if (url.hostname === openHost && url.pathname === '/robots.txt') {
          return { status: 302, headers: { location: `https://${closedHost}/robots.txt` } };
        }
        return ok('page body');
      },
    });

    const res = await fetcher.fetch({
      url: `https://${openHost}/results.pdf`,
      class: 'adapter',
      state: 'WY',
    });
    expect(res.kind).toBe('ok');
    expect(transport.requests.filter((r) => new URL(r.url).hostname === closedHost)).toHaveLength(
      0,
    );
  });
});
