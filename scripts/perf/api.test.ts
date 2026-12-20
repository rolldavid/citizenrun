import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  COORDINATE_BUDGETS,
  FUNDING_P95_TARGET_MS,
  FUNDING_PEOPLE_MAX,
  FUNDING_REQUEST_SPACING_MS,
  PERF_ACCOUNT_PATTERN,
  PERF_CLIENT,
  PERF_EMAIL,
  PERF_SEARCH_QUESTIONS,
  PerfArgsError,
  RECORDS_CLIENT,
  SPACING_MS,
  TARGET_MS,
  buildRecord,
  environmentOf,
  fundingSchedule,
  locationSchedule,
  main,
  mineStateCheck,
  nearestRankP95,
  parsePerfApiArgs,
  readPeopleFile,
  recordPathFor,
  recordsSchedule,
  serverTimingMs,
  writeRecordFile,
} from './api.ts';
import type { PartStat, PerfDeps, RunMeta } from './api.ts';
import { PERF_ACCOUNT_PATTERN as SHARED_PATTERN } from './perf-account.ts';
import { CAPITOLS, PERF_POINTS } from './points.ts';

const BASE = 'http://localhost:8080';
const OUT = '/p/m03-{budget}.json';
const DIR_ARGS = ['--base-url', BASE, '--out-dir', '/tmp/x', '--prefix', 'm06-'];

function argsError(argv: readonly string[]): PerfArgsError {
  try {
    parsePerfApiArgs(argv);
  } catch (error) {
    if (error instanceof PerfArgsError) {
      return error;
    }
    throw error;
  }
  throw new Error('expected a PerfArgsError');
}

describe('parsePerfApiArgs', () => {
  it('accepts exactly one of --out and --out-dir', () => {
    expect(parsePerfApiArgs(DIR_ARGS)).toMatchObject({
      out: null,
      outDir: '/tmp/x',
      prefix: 'm06-',
      email: PERF_EMAIL,
      address: false,
    });
    for (const argv of [
      ['--base-url', BASE],
      [...DIR_ARGS, '--out', OUT],
    ]) {
      const message = argsError(argv).message;
      expect(message).toContain('--out-dir');
      expect(message).toMatch(/--out\b(?!-)/);
      expect(message).not.toContain('/tmp');
    }
    expect(parsePerfApiArgs(['--base-url', BASE, '--out', OUT]).outDir).toBeNull();
    expect(
      parsePerfApiArgs(['--base-url', BASE, '--out', '/tmp/a.json', '--address']),
    ).toMatchObject({
      outDir: null,
      out: '/tmp/a.json',
      prefix: '',
    });
    expect(argsError([...DIR_ARGS, '--prefix', 'x']).message).toContain('--prefix');
    expect(argsError([...DIR_ARGS, '--out-dir', 'x']).message).toContain('--out-dir');
    expect(argsError([...DIR_ARGS.slice(0, 4), '--prefix', '../']).message).toContain('--prefix');
  });

  it('writes one file per budget in the output directory', () => {
    const args = parsePerfApiArgs(DIR_ARGS);
    expect(args.budgets).toHaveLength(4);
    expect(args.budgets.map((id) => recordPathFor(args, id)).sort()).toEqual([
      '/tmp/x/m06-BUD-api-explore.json',
      '/tmp/x/m06-BUD-api-feed.json',
      '/tmp/x/m06-BUD-api-lookup.json',
      '/tmp/x/m06-BUD-api-office.json',
    ]);
    const address = parsePerfApiArgs([...DIR_ARGS.slice(0, 4), '--address']);
    expect(address.budgets).toEqual(['BUD-api-address-lookup']);
    expect(recordPathFor(address, 'BUD-api-address-lookup')).toBe(
      '/tmp/x/BUD-api-address-lookup.json',
    );
  });

  it('arguments', () => {
    expect(argsError(['--out', OUT]).message).toContain('--base-url');
    expect(argsError(['--base-url', BASE]).message).toContain('--out');
    expect(argsError(['--base-url', BASE, '--out', '/p/m03-{budget}.txt']).message).toContain(
      '--out',
    );
    expect(argsError(['--base-url', BASE, '--out', '/p/m03.json']).message).toContain('--out');
    expect(
      argsError(['--base-url', BASE, '--out', 'a.json', '--address', '--budgets', 'BUD-api-office'])
        .message,
    ).toContain('--budgets');
    expect(
      argsError(['--base-url', BASE, '--out', OUT, '--budgets', 'BUD-api-feed']).message,
    ).toContain('--budgets');
    const unknown = argsError(['--base-url', BASE, '--out', OUT, '--fast']);
    expect(unknown.message).toContain('--fast');

    const address = parsePerfApiArgs(['--base-url', BASE, '--address', '--out', 'a.json']);
    expect(address.address).toBe(true);
    expect(address.budgets).toEqual(['BUD-api-address-lookup']);
    expect(address.out).toBe('a.json');

    const defaults = parsePerfApiArgs(['--base-url', BASE, '--out', OUT]);
    expect(defaults.budgets).toEqual(COORDINATE_BUDGETS);
    expect(defaults.budgets).toEqual(['BUD-api-lookup', 'BUD-api-office', 'BUD-api-explore']);
  });

  it('never repeats a value in its message', () => {
    const secret = 'x'.repeat(201);
    const error = argsError(['--base-url', BASE, '--out', OUT, '--note', secret]);
    expect(error.message).toContain('--note');
    expect(error.message).not.toContain(secret);
    const url = argsError(['--base-url', 'http://example.test', '--out', OUT]);
    expect(url.message).toContain('--base-url');
    expect(url.message).not.toContain('example.test');
  });

  it('orders a budget subset and takes notes', () => {
    const args = parsePerfApiArgs([
      '--base-url',
      BASE,
      '--out',
      OUT,
      '--budgets',
      'BUD-api-explore,BUD-api-office',
      '--note',
      'one',
      '--note',
      'two',
    ]);
    expect(args.budgets).toEqual(['BUD-api-office', 'BUD-api-explore']);
    expect(args.notes).toEqual(['one', 'two']);
    expect(
      parsePerfApiArgs(['--base-url', BASE, '--out', 'a.json', '--budgets', 'BUD-api-office'])
        .budgets,
    ).toEqual(['BUD-api-office']);
    expect(argsError(['--base-url', BASE, '--out', OUT, '--budgets', '']).message).toContain(
      '--budgets',
    );
    expect(argsError(['--base-url', BASE, '--out']).message).toContain('--out');
    expect(argsError(['--base-url', 'ftp://localhost', '--out', OUT]).message).toContain(
      '--base-url',
    );
  });

  it('the email option', () => {
    expect(
      parsePerfApiArgs(['--base-url', BASE, '--out', OUT, '--email', 'load_01@example.test']).email,
    ).toBe('load_01@example.test');
    expect(
      parsePerfApiArgs([
        '--base-url',
        BASE,
        '--address',
        '--out',
        'a.json',
        '--email',
        'load_50@example.test',
      ]).email,
    ).toBe('load_50@example.test');
    expect(parsePerfApiArgs(['--base-url', BASE, '--out', OUT]).email).toBe('perf_01@example.test');
    expect(PERF_EMAIL).toBe('perf_01@example.test');
    for (const bad of [
      'someone@example.test',
      'load_51@example.test',
      'perf_01@example.com',
      'PERF_01@example.test',
    ]) {
      const error = argsError(['--base-url', BASE, '--out', OUT, '--email', bad]);
      expect(error.message).toContain('--email');
      expect(error.message).not.toContain(bad);
    }
    expect(argsError(['--base-url', BASE, '--out', OUT, '--email']).message).toContain('--email');
    expect(
      argsError([
        '--base-url',
        BASE,
        '--out',
        OUT,
        '--email',
        'load_01@example.test',
        '--email',
        'load_02@example.test',
      ]).message,
    ).toContain('--email');
  });

  it('the pattern is re-exported', () => {
    expect(PERF_ACCOUNT_PATTERN).toBe(SHARED_PATTERN);
  });

  it('record paths', () => {
    const args = parsePerfApiArgs(['--base-url', BASE, '--out', OUT]);
    expect(recordPathFor(args, 'BUD-api-office')).toBe('/p/m03-BUD-api-office.json');
  });
});

describe('serverTimingMs', () => {
  it('server timing', () => {
    expect(serverTimingMs('app;dur=123.4')).toBe(123.4);
    expect(serverTimingMs('db;dur=5, app;dur=88')).toBe(88);
    expect(serverTimingMs('app;dur=41')).toBe(41);
    expect(serverTimingMs('cache;desc="x", app;dur=12.5')).toBe(12.5);
    for (const bad of [null, 'app', 'app;dur=', 'app;dur=-1', 'db;dur=3']) {
      expect(() => serverTimingMs(bad)).toThrow();
    }
  });
});

describe('nearestRankP95', () => {
  const range = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

  it('nearest rank', () => {
    expect(nearestRankP95(range(60).map((n) => 1 + ((n * 17) % 60)))).toBe(57);
    expect(nearestRankP95(range(200))).toBe(190);
    expect(nearestRankP95(range(20))).toBe(19);
    expect(nearestRankP95(range(10))).toBe(10);
    expect(nearestRankP95([7])).toBe(7);
    expect(() => nearestRankP95([])).toThrow();
    const input = [5, 3, 9, 1];
    nearestRankP95(input);
    expect(input).toEqual([5, 3, 9, 1]);
  });
});

describe('locationSchedule', () => {
  it('spaces builds across points and reserves the last ten locations for lookup only', () => {
    const calls = locationSchedule(20);
    expect(calls).toHaveLength(80);
    const locations = calls.filter((call) => call.kind === 'location');
    expect(locations).toHaveLength(20);
    expect(calls.filter((call) => call.kind === 'feed')).toHaveLength(60);
    for (let i = 0; i < 10; i += 1) {
      expect(calls[i * 7]).toEqual({ kind: 'location', pointIndex: i, atMs: i * 186_000 });
      for (let j = 0; j < 6; j += 1) {
        expect(calls[i * 7 + j + 1]).toEqual({
          kind: 'feed',
          pointIndex: i,
          atMs: 1000 + (6 * i + j) * 31_000,
        });
      }
    }
    for (const [index, call] of locations.entries()) {
      expect(call.pointIndex).toBe(index);
      if (index > 0)
        expect(call.atMs - (locations[index - 1]?.atMs ?? Infinity)).toBeGreaterThanOrEqual(6500);
    }
    expect((calls[70]?.atMs ?? 0) - (calls[69]?.atMs ?? Infinity)).toBeGreaterThanOrEqual(6500);
    expect(locationSchedule(0)).toEqual([]);
    expect(locationSchedule(1)).toEqual(calls.slice(0, 7));
    for (const count of [-1, 0.5, 21, Infinity]) {
      expect(() => locationSchedule(count)).toThrow(RangeError);
    }
  });
});

describe('environmentOf', () => {
  it('environment', () => {
    expect(environmentOf('http://localhost:8080')).toBe('local');
    expect(environmentOf('http://127.0.0.1:8080')).toBe('local');
    expect(environmentOf('https://staging.example.test')).toBe('staging');
    expect(() => environmentOf('http://example.test')).toThrow(PerfArgsError);
  });
});

const META: RunMeta = {
  date: '2026-01-01T00:00:00.000Z',
  gitSha: 'f'.repeat(40),
  environment: 'local',
  device: { kind: 'host', model: 'Fixture1,1', cpu: 'Fixture CPU', memoryGb: 16 },
  notes: ['fixture'],
};

function part(samples: number[]): PartStat {
  return { sampleSize: samples.length, samples, p95Ms: nearestRankP95(samples) };
}

describe('buildRecord', () => {
  it('keeps only durations and run metadata in a feed record', () => {
    const meta = { ...META, email: PERF_EMAIL, code: '123456', token: TOKEN, lat: 1, lng: 2 };
    const samples = Array.from({ length: 60 }, (_, i) => 60 - i);
    const record = buildRecord('BUD-api-feed', samples, meta);
    expect(record).toMatchObject({
      budget: 'BUD-api-feed',
      sampleSize: 60,
      samples,
      statistic: { kind: 'nearest-rank p95', valueMs: 57 },
      target: { lt: 300, unit: 'ms' },
      pass: true,
    });
    expect(JSON.stringify(record)).not.toMatch(/@|123456|"lat"|"lng"|tokenFixture/);
    expect(buildRecord('BUD-api-feed', Array<number>(60).fill(300), META).pass).toBe(false);
  });

  it('the record', () => {
    const record = buildRecord('BUD-api-office', Array<number>(20).fill(150), META);
    expect(Object.keys(record)).toEqual([
      'budget',
      'date',
      'gitSha',
      'environment',
      'device',
      'method',
      'sampleSize',
      'samples',
      'statistic',
      'target',
      'pass',
      'parts',
      'notes',
    ]);
    expect(record.statistic).toEqual({ kind: 'nearest-rank p95', valueMs: 150 });
    expect(record.target).toEqual({ lt: 150, unit: 'ms' });
    expect(record.pass).toBe(false);
    expect(record.parts).toBeNull();
    expect(record.sampleSize).toBe(20);
    expect(buildRecord('BUD-api-office', Array<number>(20).fill(149), META).pass).toBe(true);

    const explore = buildRecord('BUD-api-explore', [10, 20, 30, 240], META, {
      search: part([10, 240]),
      list: part([20, 30]),
    });
    expect(explore.statistic.valueMs).toBe(240);
    expect(explore.pass).toBe(true);
    const slowList = buildRecord('BUD-api-explore', [1, 300], META, {
      search: part([1]),
      list: part([300]),
    });
    expect(slowList.statistic.valueMs).toBe(300);
    expect(slowList.pass).toBe(false);
    expect(TARGET_MS['BUD-api-lookup']).toBe(100);
    expect(TARGET_MS['BUD-api-explore']).toBe(250);
  });
});

describe('mineStateCheck', () => {
  it('the state check', () => {
    expect(mineStateCheck([], 'NC')).toBe(false);
    expect(mineStateCheck([{ state: 'NC' }, { state: 'NC' }], 'NC')).toBe(true);
    expect(mineStateCheck([{ state: 'NC' }, { state: 'VA' }, { state: 'NC' }], 'NC')).toBe(false);
  });
});

describe('PERF_SEARCH_QUESTIONS', () => {
  it('the search questions', () => {
    expect(PERF_SEARCH_QUESTIONS).toHaveLength(40);
    const fixture = readFileSync(
      resolve(
        import.meta.dirname,
        '../../apps/api/src/services/search/__fixtures__/questions.fixtures.ts',
      ),
      'utf8',
    );
    let last = -1;
    for (const question of PERF_SEARCH_QUESTIONS) {
      const at = fixture.indexOf(question, last + 1);
      expect(at, question).toBeGreaterThan(last);
      last = at;
    }
  });
});

// A scripted API: every route answers as the API would, with a Server-Timing duration.

const CODE = '424242';
const TOKEN = 'tokenFixture0000000000000000000000000000000';
const PENDING = 'pendingFixture00000000000000000000000000000';

type Kind =
  'start' | 'verify' | 'issues' | 'setIssues' | 'location' | 'list' | 'office' | 'search' | 'feed';

type Overrides = {
  feed?: (index: number) => { status: number; snapshotId: string | null; timing: number | null };
  mineDelay?: number;
  needsOnboarding?: boolean;
  mineState?: (pointIndex: number) => string;
  officeDur?: (index: number) => number;
  locationTiming?: boolean;
  searchStatus?: (index: number) => number;
};

function slugOf(i: number): string {
  return `fixture-office-${String(i).padStart(3, '0')}`;
}

function harness(
  overrides: Overrides = {},
  env: Record<string, string | undefined> = { PERF_REVIEW_CODE: CODE },
) {
  let clock = 0;
  const sleeps: number[] = [];
  const printed: string[] = [];
  const written = new Map<string, string>();
  const starts = new Map<Kind, number[]>();
  const counts = new Map<Kind, number>();
  const headersSeen: Headers[] = [];
  const bodies: string[] = [];
  let verifyCalls = 0;
  let currentPoint = -1;
  let needsLocation = overrides.needsOnboarding ?? false;
  const feedPoints: number[] = [];
  let locationCalls = 0;
  let officeCalls = 0;
  let searchCalls = 0;

  const json = (status: number, body: unknown, dur: number | null = 20): Response => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (dur !== null) {
      headers.set('Server-Timing', `app;dur=${String(dur)}`);
    }
    return new Response(JSON.stringify(body), { status, headers });
  };
  const error = (status: number, code: string, fields: Record<string, string> = {}): Response =>
    json(status, { error: { code, message: 'fixture', fields } });

  const note = (kind: Kind): void => {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
    const list = starts.get(kind) ?? [];
    list.push(clock);
    starts.set(kind, list);
  };

  const fetchFake = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    const method = init?.method ?? 'GET';
    const headers = new Headers(init?.headers);
    headersSeen.push(headers);
    const raw = typeof init?.body === 'string' ? init.body : '';
    bodies.push(raw);
    const body: unknown = raw === '' ? null : JSON.parse(raw);
    clock += 3;
    const path = url.pathname;
    const respond = (): Response => {
      if (method === 'POST' && path === '/v1/auth/email/start') {
        note('start');
        return json(200, {
          pendingToken: PENDING,
          expiresAt: '2026-01-01T00:10:00.000Z',
          resendAvailableAt: '2026-01-01T00:00:30.000Z',
        });
      }
      if (method === 'POST' && path === '/v1/auth/email/verify') {
        note('verify');
        verifyCalls += 1;
        const record = body as Record<string, unknown>;
        if (record.code !== CODE || record.pendingToken !== PENDING) {
          return error(422, 'code_invalid');
        }
        if (record.signup === undefined) {
          return error(422, 'signup_details_required');
        }
        return json(200, { token: TOKEN, created: true, expiresAt: '2026-04-01T00:00:00.000Z' });
      }
      if (headers.get('Authorization') !== `Bearer ${TOKEN}`) {
        return error(401, 'unauthenticated');
      }
      if (method === 'GET' && path === '/v1/me') {
        return json(200, { onboardingStep: needsLocation ? 'location' : 'done' });
      }
      if (method === 'POST' && path === '/v1/me/onboarding/skip' && raw === '{"step":"location"}') {
        needsLocation = false;
        return json(200, { onboardingStep: 'done' });
      }
      if (method === 'GET' && path === '/v1/feed' && url.search === '?refresh=1') {
        if (needsLocation) return error(403, 'onboarding_incomplete');
        const index = feedPoints.length;
        feedPoints.push(currentPoint);
        note('feed');
        const result = overrides.feed?.(index) ?? {
          status: 200,
          snapshotId: `fixture-snapshot-${String(index)}`,
          timing: index + 0.5,
        };
        return json(result.status, { snapshotId: result.snapshotId }, result.timing);
      }
      if (method === 'GET' && path === '/v1/issues') {
        note('issues');
        const items = ['housing', 'energy', 'schools', 'transit', 'water', 'jobs', 'health'].map(
          (id, i) => ({ id, name: id, icon: id, sort: (i * 3) % 7 }),
        );
        return json(200, { items, nextCursor: null });
      }
      if (method === 'PUT' && path === '/v1/me/issues') {
        note('setIssues');
        return json(200, { id: 'fixture' });
      }
      if (method === 'PUT' && path === '/v1/me/location') {
        note('location');
        const record = body as { lat: number; lng: number };
        currentPoint = PERF_POINTS.findIndex((p) => p.lat === record.lat && p.lng === record.lng);
        locationCalls += 1;
        return json(
          200,
          {
            outcome: 'matched',
            territory: null,
            districts: [],
            exactDistrictCount: 3,
            officeCount: 9,
          },
          overrides.locationTiming === false ? null : 30,
        );
      }
      if (method === 'GET' && path === '/v1/offices') {
        note('list');
        const q = url.searchParams;
        if (q.get('scope') === 'mine') {
          if (currentPoint === 0) clock += overrides.mineDelay ?? 0;
          const point = PERF_POINTS[currentPoint];
          const state = overrides.mineState?.(currentPoint) ?? point?.state ?? 'ZZ';
          return json(200, {
            items: [
              { slug: 'fixture-mine-1', state: point?.state },
              { slug: 'fixture-mine-2', state },
            ],
            nextCursor: null,
            total: 2,
          });
        }
        if (q.get('scope') === 'nation' && q.get('limit') === '50') {
          const page = q.get('cursor') === null ? 0 : 1;
          const items = Array.from({ length: 50 }, (_, i) => ({
            slug: slugOf(page * 50 + i),
            state: 'ZZ',
          }));
          return json(200, { items, nextCursor: `fixtureCursor${String(page)}`, total: null });
        }
        return json(200, { items: [], nextCursor: null, total: null }, 35);
      }
      if (method === 'GET' && path.startsWith('/v1/offices/')) {
        note('office');
        const dur = overrides.officeDur?.(officeCalls) ?? 25;
        officeCalls += 1;
        return json(200, { slug: path.slice('/v1/offices/'.length) }, dur);
      }
      if (method === 'GET' && path === '/v1/search') {
        note('search');
        const status = overrides.searchStatus?.(searchCalls) ?? 200;
        searchCalls += 1;
        if (status === 429) {
          return error(429, 'rate_limited');
        }
        if (status !== 200) {
          return error(status, 'internal');
        }
        return json(200, { searchId: null, intent: 'power', powers: [], items: [] }, 40);
      }
      return error(404, 'not_found');
    };
    return Promise.resolve(respond());
  };

  const deps: PerfDeps = {
    fetch: fetchFake,
    sleep: (ms) => {
      sleeps.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    nowMs: () => clock,
    env,
    writeFile: (path, text) => {
      written.set(path, text);
      return Promise.resolve();
    },
    print: (line) => {
      printed.push(line);
    },
    gitSha: () => 'a'.repeat(40),
    device: () => ({ kind: 'host', model: 'Fixture1,1', cpu: 'Fixture CPU', memoryGb: 16 }),
  };
  return {
    deps,
    printed,
    written,
    starts,
    feedPoints,
    counts,
    headersSeen,
    bodies,
    sleeps,
    verifyCalls: () => verifyCalls,
    locationCalls: () => locationCalls,
  };
}

const RUN_ARGS = ['--base-url', BASE, '--out', OUT, '--note', 'fixture run'];

function recordAt(written: Map<string, string>, budget: string): Record<string, unknown> {
  const text = written.get(`/p/m03-${budget}.json`);
  expect(text, budget).toBeDefined();
  expect(text?.endsWith('\n')).toBe(true);
  return JSON.parse(text ?? '{}') as Record<string, unknown>;
}

function expectNoSecretPrinted(printed: readonly string[]): void {
  const text = printed.join('\n');
  expect(text).not.toContain(CODE);
  expect(text).not.toContain(TOKEN);
  expect(text).not.toContain(PENDING);
  expect(text).not.toContain(PERF_EMAIL);
  expect(text).not.toContain('fixture-office');
  expect(text).not.toContain('fixture-mine');
  for (const point of PERF_POINTS) {
    expect(text).not.toContain(String(point.lat));
    expect(text).not.toContain(String(point.lng));
  }
  for (const question of PERF_SEARCH_QUESTIONS) {
    expect(text).not.toContain(question);
  }
}

describe('main', () => {
  it('checks each location and samples 60 fresh builds before measuring office and explore', async () => {
    const h = harness({ needsOnboarding: true, mineDelay: 1800 });
    expect(await main(DIR_ARGS, h.deps)).toBe(0);
    expect(h.written.size).toBe(4);
    expect(h.feedPoints).toEqual(Array.from({ length: 60 }, (_, i) => Math.floor(i / 6)));
    const builds = h.starts.get('feed') ?? [];
    const locations = h.starts.get('location') ?? [];
    const lists = h.starts.get('list') ?? [];
    expect(locations).toHaveLength(20);
    expect(lists).toHaveLength(222);
    for (const [i, time] of builds.entries()) {
      if (i > 0) expect(time - (builds[i - 1] ?? Infinity)).toBeGreaterThanOrEqual(31_000);
      expect(time).toBeGreaterThan(lists[Math.floor(i / 6)] ?? Infinity);
    }
    expect(lists[20]).toBeGreaterThan(locations[19] ?? Infinity);
    expect(h.starts.get('office')?.[0]).toBeGreaterThan(lists[21] ?? Infinity);
    expect(h.starts.get('search')?.[0]).toBeGreaterThan(h.starts.get('office')?.at(-1) ?? Infinity);
    const feed: unknown = JSON.parse(h.written.get('/tmp/x/m06-BUD-api-feed.json') ?? '{}');
    expect(feed).toMatchObject({
      sampleSize: 60,
      samples: Array.from({ length: 60 }, (_, i) => i + 0.5),
      statistic: { kind: 'nearest-rank p95', valueMs: 56.5 },
      environment: 'local',
    });
    expect(JSON.stringify(feed)).not.toMatch(/@|fixture-snapshot|"lat"|"lng"|tokenFixture/);
    expectNoSecretPrinted(h.printed);
  });

  it('records a feed-only miss without spending location updates on the other points', async () => {
    const h = harness({
      feed: (i) => ({ status: 200, snapshotId: String(i), timing: 300 }),
    });
    expect(await main([...DIR_ARGS, '--budgets', 'BUD-api-feed'], h.deps)).toBe(1);
    expect(h.locationCalls()).toBe(10);
    expect(h.feedPoints).toHaveLength(60);
    expect([...h.written.keys()]).toEqual(['/tmp/x/m06-BUD-api-feed.json']);
    expect(h.printed.at(-1)).toBe('BUD-api-feed p95 300 ms (target under 300 ms): miss');
  });

  it('retains finished feed results when a later lookup fails its state check', async () => {
    const h = harness({ mineState: (i) => (i === 10 ? 'ZZ' : (PERF_POINTS[i]?.state ?? 'ZZ')) });
    expect(await main(DIR_ARGS, h.deps)).toBe(4);
    expect(h.locationCalls()).toBe(11);
    expect([...h.written.keys()]).toEqual(['/tmp/x/m06-BUD-api-feed.json']);
    expect(h.counts.has('office')).toBe(false);
  });

  it('stops on a repeated snapshot across points, missing id, HTTP failure or missing timing', async () => {
    for (const failure of [
      { status: 200, snapshotId: 'same', timing: 2 },
      { status: 200, snapshotId: '0', timing: 2 },
      { status: 200, snapshotId: null, timing: 2 },
      { status: 503, snapshotId: 'other', timing: 2 },
      { status: 200, snapshotId: 'other', timing: null },
    ]) {
      const h = harness({
        feed: (i) =>
          i === 6
            ? failure
            : {
                status: 200,
                snapshotId: i === 5 ? 'same' : String(i),
                timing: 3,
              },
      });
      expect(await main(DIR_ARGS, h.deps)).toBe(4);
      expect(h.printed.at(-1)).toContain(
        failure.timing === null
          ? 'Server-Timing'
          : 'feed build skipped: the snapshot did not change',
      );
      expect(h.feedPoints).toHaveLength(7);
      expect(h.locationCalls()).toBe(2);
      expect(h.written.size).toBe(0);
    }
  });

  it('a full run against a fake API', async () => {
    const h = harness();
    expect(await main(RUN_ARGS, h.deps)).toBe(0);

    expect([...h.written.keys()].sort()).toEqual([
      '/p/m03-BUD-api-explore.json',
      '/p/m03-BUD-api-lookup.json',
      '/p/m03-BUD-api-office.json',
    ]);
    const lookup = recordAt(h.written, 'BUD-api-lookup');
    const office = recordAt(h.written, 'BUD-api-office');
    const explore = recordAt(h.written, 'BUD-api-explore');
    expect(lookup.sampleSize).toBe(20);
    expect(office.sampleSize).toBe(200);
    expect(explore.sampleSize).toBe(400);
    expect(lookup.environment).toBe('local');
    expect(lookup.notes).toEqual(['fixture run']);
    expect(lookup.statistic).toEqual({ kind: 'nearest-rank p95', valueMs: 30 });
    expect(explore.statistic).toEqual({ kind: 'nearest-rank p95', valueMs: 40 });
    const parts = explore.parts as Record<string, PartStat>;
    expect(Object.keys(parts)).toEqual([
      'search',
      'list',
      'list:opportunity/state',
      'list:opportunity/nation',
      'list:impact/state',
      'list:impact/nation',
      'list:ease/state',
      'list:ease/nation',
      'list:pay/state',
      'list:pay/nation',
      'list:deadline/state',
      'list:deadline/nation',
    ]);
    expect(parts.search?.sampleSize).toBe(200);
    expect(parts.list?.sampleSize).toBe(200);
    expect(parts['list:impact/state']?.sampleSize).toBe(20);
    expect(explore.samples).toEqual([
      ...Array<number>(200).fill(40),
      ...Array<number>(200).fill(35),
    ]);

    // One signup_details_required, then the retry with sign-up details.
    expect(h.verifyCalls()).toBe(2);
    expect(Object.fromEntries(h.counts)).toEqual({
      start: 1,
      verify: 2,
      issues: 1,
      setIssues: 1,
      location: 20,
      list: 20 + 2 + 200,
      office: 200,
      search: 200,
    });

    for (const [kind, spacing] of Object.entries(SPACING_MS)) {
      const times = h.starts.get(kind as 'location' | 'search' | 'list' | 'office') ?? [];
      for (let i = 1; i < times.length; i += 1) {
        expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(spacing);
      }
    }

    for (const headers of h.headersSeen) {
      expect(headers.get('X-OS-Client')).toBe(PERF_CLIENT);
      expect(headers.get('Origin')).toBeNull();
      expect(headers.get('Cookie')).toBeNull();
    }
    const issuesBody = h.bodies.find((b) => b.includes('"issueId"'));
    expect(JSON.parse(issuesBody ?? '{}')).toEqual({
      issues: [
        { issueId: 'housing', starred: true },
        { issueId: 'jobs', starred: true },
        { issueId: 'transit', starred: false },
        { issueId: 'energy', starred: false },
        { issueId: 'health', starred: false },
      ],
    });

    expect(h.printed).toContain('BUD-api-office p95 25 ms (target under 150 ms): pass');
    expectNoSecretPrinted(h.printed);
    const records = [...h.written.values()].join('\n');
    expect(records).not.toContain(CODE);
    expect(records).not.toContain(TOKEN);
    expect(records).not.toContain('@');
    expect(records).not.toContain('fixture-office');
  });

  it('sign-in goes through the shared helper', async () => {
    // Each run's requests as method, path and query, with the bodies.
    const record = (deps: PerfDeps): { deps: PerfDeps; requests: string[]; bodies: string[] } => {
      const requests: string[] = [];
      const bodies: string[] = [];
      return {
        requests,
        bodies,
        deps: {
          ...deps,
          fetch: (input: string | URL | Request, init?: RequestInit) => {
            const url = new URL(
              typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
            );
            requests.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`);
            bodies.push(typeof init?.body === 'string' ? init.body : '');
            return deps.fetch(input, init);
          },
        },
      };
    };
    const before = record(harness().deps);
    expect(await main(RUN_ARGS, before.deps)).toBe(0);
    const h = harness();
    const load = record(h.deps);
    expect(await main([...RUN_ARGS, '--email', 'load_02@example.test'], load.deps)).toBe(0);

    expect(load.requests).toEqual(before.requests);
    expect(load.requests.slice(0, 3)).toEqual([
      'POST /v1/auth/email/start',
      'POST /v1/auth/email/verify',
      'POST /v1/auth/email/verify',
    ]);
    expect(JSON.parse(load.bodies[0] ?? '{}')).toEqual({ email: 'load_02@example.test' });
    expect(JSON.parse(before.bodies[0] ?? '{}')).toEqual({ email: PERF_EMAIL });
    // The verify requests name the challenge, not the address (E-AUTH-02); the rest is unchanged.
    expect(load.bodies.slice(1)).toEqual(before.bodies.slice(1));
    const verify = JSON.parse(load.bodies[2] ?? '{}') as Record<string, unknown>;
    expect(verify.pendingToken).toBe(PENDING);
    expect(verify.signup).toBeDefined();
    for (const headers of h.headersSeen) {
      expect(headers.get('X-OS-Client')).toBe(PERF_CLIENT);
    }

    const printed = h.printed.join('\n');
    expect(printed).not.toContain('load_02');
    expect(printed).not.toContain('@');
    expect([...h.written.values()].join('\n')).not.toContain('load_02');
  });

  it('a miss exits 1', async () => {
    const h = harness({ officeDur: (i) => (i % 10 === 9 ? 500 : 20) });
    expect(await main(RUN_ARGS, h.deps)).toBe(1);
    expect(h.written.size).toBe(3);
    const office = recordAt(h.written, 'BUD-api-office');
    expect(office.pass).toBe(false);
    expect((office.statistic as { valueMs: number }).valueMs).toBe(500);
    expect(h.printed).toContain('BUD-api-office p95 500 ms (target under 150 ms): miss');
  });

  it('a point in the wrong state exits 4', async () => {
    const h = harness({
      mineState: (point) => (point === 3 ? 'VA' : (PERF_POINTS[point]?.state ?? 'ZZ')),
    });
    expect(await main(RUN_ARGS, h.deps)).toBe(4);
    const last = h.printed.at(-1) ?? '';
    expect(last).toContain('point 3');
    expect(last).toContain('LA');
    expect(h.written.size).toBe(0);
    expectNoSecretPrinted(h.printed);
  });

  it('missing Server-Timing exits 4', async () => {
    const h = harness({ locationTiming: false });
    expect(await main(RUN_ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toContain('PUT /v1/me/location');
    expect(h.printed.at(-1)).toContain('Server-Timing');
    expect(h.written.size).toBe(0);
  });

  it('a 429 exits 4 with the spacing hint', async () => {
    const h = harness({ searchStatus: (i) => (i === 0 ? 429 : 200) });
    expect(await main(RUN_ARGS, h.deps)).toBe(4);
    expect(h.printed.at(-1)).toBe(
      'perf:api: GET /v1/search answered 429 rate_limited; check SPACING_MS, or wait for the next UTC day for location calls (20 a day)',
    );
    expectNoSecretPrinted(h.printed);
  });

  it('a missing review code exits 3', async () => {
    for (const env of [{}, { PERF_REVIEW_CODE: '12345' }, { PERF_REVIEW_CODE: 'abcdef' }]) {
      const h = harness({}, env);
      expect(await main(RUN_ARGS, h.deps)).toBe(3);
      expect(h.printed).toEqual(['perf:api: PERF_REVIEW_CODE is not set']);
      expect(h.headersSeen).toHaveLength(0);
    }
  });

  it('a wrong review code exits 3 with the status and code only', async () => {
    const h = harness({}, { PERF_REVIEW_CODE: '000000' });
    expect(await main(RUN_ARGS, h.deps)).toBe(3);
    expect(h.printed.at(-1)).toBe('perf:api: sign-in failed: 422 code_invalid');
    expect(h.written.size).toBe(0);
  });

  it('bad arguments exit 2 before the review code is read', async () => {
    const h = harness({}, {});
    expect(await main(['--out', 'x.json'], h.deps)).toBe(2);
    expect(h.printed.at(-1)).toContain('--base-url');
    expect(h.headersSeen).toHaveLength(0);
  });

  it('a stopped run keeps finished records', async () => {
    const h = harness({ searchStatus: (i) => (i === 0 ? 500 : 200) });
    expect(await main(RUN_ARGS, h.deps)).toBe(4);
    expect([...h.written.keys()].sort()).toEqual([
      '/p/m03-BUD-api-lookup.json',
      '/p/m03-BUD-api-office.json',
    ]);
    expect(h.printed.at(-1)).toBe('perf:api: GET /v1/search answered 500 internal');
  });

  it('an address run measures the ten capitols', async () => {
    const h = harness();
    // The fake resolves a point by its coordinates; an address names no point, so the state comes
    // from the order of the capitols.
    let call = 0;
    const fetchBase = h.deps.fetch;
    const deps: PerfDeps = {
      ...h.deps,
      fetch: (input: string | URL | Request, init?: RequestInit) => {
        const href =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (init?.method === 'PUT' && href.endsWith('/v1/me/location')) {
          const capitol = CAPITOLS[call];
          call += 1;
          const point = PERF_POINTS.find((p) => p.state === capitol?.state);
          return fetchBase(input, {
            ...init,
            body: JSON.stringify({ lat: point?.lat, lng: point?.lng }),
          });
        }
        return fetchBase(input, init);
      },
    };
    expect(
      await main(['--base-url', BASE, '--address', '--out', '/p/m03-address.json'], deps),
    ).toBe(0);
    const record = JSON.parse(h.written.get('/p/m03-address.json') ?? '{}') as Record<
      string,
      unknown
    >;
    expect(record.budget).toBe('BUD-api-address-lookup');
    expect(record.sampleSize).toBe(10);
    expect(record.target).toEqual({ lt: 2000, unit: 'ms' });
    expect(h.counts.get('issues')).toBeUndefined();
  });
});

describe('writeRecordFile', () => {
  it('creates the missing folder of a record', async () => {
    const root = mkdtempSync(join(tmpdir(), 'perf-api-'));
    try {
      const path = join(root, 'perf-results', 'm03-staging-BUD-api-lookup.json');
      await writeRecordFile(path, '{}\n');
      expect(readFileSync(path, 'utf8')).toBe('{}\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the funding run (PC12C-39)', () => {
  const PEOPLE = '/p/people.txt';
  const FUNDING_OUT = '/p/m14-fnd-01.json';
  const FUNDING_ARGS = [
    '--base-url',
    BASE,
    '--funding',
    '--people-file',
    PEOPLE,
    '--out',
    FUNDING_OUT,
  ];
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('--funding needs --people-file and --out', () => {
    expect(argsError(['--base-url', BASE, '--funding', '--out', FUNDING_OUT]).message).toContain(
      '--people-file',
    );
    expect(argsError(['--base-url', BASE, '--funding', '--people-file', PEOPLE]).message).toContain(
      '--out',
    );
    expect(
      argsError(['--base-url', BASE, '--out', OUT, '--people-file', PEOPLE]).message,
    ).toContain('--people-file');
    const args = parsePerfApiArgs(FUNDING_ARGS);
    expect(args.funding).toBe(true);
    expect(args.peopleFile).toBe(PEOPLE);
    expect(args.budgets).toEqual(['PC12C-39']);
    expect(recordPathFor(args, 'PC12C-39')).toBe(FUNDING_OUT);
    const plain = parsePerfApiArgs(['--base-url', BASE, '--out', OUT]);
    expect(plain.funding).toBe(false);
    expect(plain.peopleFile).toBeNull();
  });

  it('--funding and --address together are refused', () => {
    const error = argsError([...FUNDING_ARGS, '--address']);
    expect(error.message).toContain('--funding');
    expect(error.message).toContain('--address');
  });

  it('--funding with --feed-arm, --search-model, --out-dir, --budgets or --list-data-models is refused', () => {
    for (const extra of [
      ['--feed-arm', 'rules'],
      ['--search-model', 'off'],
      ['--out-dir', '/p'],
      ['--list-data-models'],
      ['--budgets', 'BUD-api-office'],
      ['--budgets', 'PC12C-39'],
    ]) {
      expect(argsError([...FUNDING_ARGS, ...extra]).message, extra[0]).toContain(extra[0]);
    }
    expect(argsError([...FUNDING_ARGS, '--funding']).message).toContain('--funding');
  });

  it('readPeopleFile refuses a line that is not a uuid', () => {
    const secret = 'not-a-person-id';
    let error: unknown = null;
    try {
      readPeopleFile(`${uuid(1)}\n${secret}\n`);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(PerfArgsError);
    expect((error as PerfArgsError).message).toContain('line 2');
    expect((error as PerfArgsError).message).not.toContain(secret);
    expect(() => readPeopleFile('\n  \n')).toThrow(PerfArgsError);
  });

  it('readPeopleFile keeps at most 100 ids in file order', () => {
    const ids = Array.from({ length: 130 }, (_, i) => uuid(130 - i));
    const read = readPeopleFile(`\n${ids.join('\r\n')}\n\n`);
    expect(FUNDING_PEOPLE_MAX).toBe(100);
    expect(read).toEqual(ids.slice(0, 100));
    expect(readPeopleFile(`  ${uuid(3)}  \n\n${uuid(1)}`)).toEqual([uuid(3), uuid(1)]);
  });

  it('fundingSchedule requests each id twice, 400 ms apart', () => {
    const ids = Array.from({ length: 100 }, (_, i) => uuid(i));
    const schedule = fundingSchedule(ids);
    expect(FUNDING_REQUEST_SPACING_MS).toBe(400);
    expect(schedule).toHaveLength(200);
    expect(schedule.map((s) => s.personId)).toEqual([...ids, ...ids]);
    schedule.forEach((entry, i) => {
      expect(entry.atMs).toBe(i * 400);
    });
    expect(schedule.at(-1)?.atMs).toBe(79_600);
  });

  it('PC12C-39 passes at a p95 of 249 ms and misses at 250 ms', () => {
    expect(FUNDING_P95_TARGET_MS).toBe(250);
    expect(TARGET_MS['PC12C-39']).toBe(250);
    // 200 samples, nearest rank: the 190th smallest decides.
    const samples = (p95: number) => [
      ...Array<number>(189).fill(10),
      p95,
      ...Array<number>(10).fill(900),
    ];
    const pass = buildRecord('PC12C-39', samples(249), META);
    expect(pass.statistic).toEqual({ kind: 'nearest-rank p95', valueMs: 249 });
    expect(pass.pass).toBe(true);
    expect(pass.sampleSize).toBe(200);
    const miss = buildRecord('PC12C-39', samples(250), META);
    expect(miss.statistic.valueMs).toBe(250);
    expect(miss.pass).toBe(false);
    expect(miss.target).toEqual({ lt: 250, unit: 'ms' });
  });

  function fundingHarness(status: (i: number) => number = () => 200, dur = 40) {
    let clock = 0;
    const starts: number[] = [];
    const paths: string[] = [];
    const headersSeen: Headers[] = [];
    const printed: string[] = [];
    const written = new Map<string, string>();
    const deps: PerfDeps = {
      readText: (path) =>
        path === PEOPLE
          ? Promise.resolve([uuid(1), uuid(2), '', uuid(3)].join('\n'))
          : Promise.reject(new Error('no such file')),
      fetch: (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        starts.push(clock);
        paths.push(`${init?.method ?? 'GET'} ${url.pathname}`);
        headersSeen.push(new Headers(init?.headers));
        clock += 5;
        const code = status(paths.length - 1);
        const headers = new Headers({ 'Content-Type': 'application/json' });
        headers.set('Server-Timing', `app;dur=${String(dur)}`);
        const body = code === 200 ? { lines: [] } : { error: { code: 'not_found', message: 'x' } };
        return Promise.resolve(new Response(JSON.stringify(body), { status: code, headers }));
      },
      sleep: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
      nowMs: () => clock,
      env: {},
      writeFile: (path, text) => {
        written.set(path, text);
        return Promise.resolve();
      },
      print: (line) => {
        printed.push(line);
      },
      gitSha: () => 'a'.repeat(40),
      device: () => ({ kind: 'host', model: 'Fixture1,1', cpu: 'Fixture CPU', memoryGb: 16 }),
    };
    return { deps, starts, paths, headersSeen, printed, written };
  }

  it('reads each person twice, logged out and 400 ms apart, with no review code', async () => {
    const h = fundingHarness();
    expect(await main([...FUNDING_ARGS, '--note', 'fixture run'], h.deps)).toBe(0);
    const people = [uuid(1), uuid(2), uuid(3)];
    expect(h.paths).toEqual([...people, ...people].map((id) => `GET /v1/people/${id}/money`));
    for (let i = 1; i < h.starts.length; i += 1) {
      expect((h.starts[i] ?? 0) - (h.starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(400);
    }
    for (const headers of h.headersSeen) {
      expect(headers.get('Authorization')).toBeNull();
      expect(headers.get('Cookie')).toBeNull();
    }
    const record = JSON.parse(h.written.get(FUNDING_OUT) ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({
      budget: 'PC12C-39',
      environment: 'local',
      sampleSize: 6,
      statistic: { kind: 'nearest-rank p95', valueMs: 40 },
      target: { lt: 250, unit: 'ms' },
      pass: true,
      notes: ['fixture run'],
    });
    for (const id of people) {
      expect(h.printed.join('\n')).not.toContain(id);
      expect(h.written.get(FUNDING_OUT)).not.toContain(id);
    }
  });

  it('a miss exits 1', async () => {
    const h = fundingHarness(() => 200, 260);
    expect(await main(FUNDING_ARGS, h.deps)).toBe(1);
    expect(JSON.parse(h.written.get(FUNDING_OUT) ?? '{}')).toMatchObject({ pass: false });
  });

  it('stops at the first answer that is not 200, printing its index and status, never the id', async () => {
    const h = fundingHarness((i) => (i === 4 ? 404 : 200));
    expect(await main(FUNDING_ARGS, h.deps)).toBe(1);
    expect(h.paths).toHaveLength(5);
    expect(h.written.size).toBe(0);
    const last = h.printed.at(-1) ?? '';
    expect(last).toContain('request 5');
    expect(last).toContain('404');
    expect(h.printed.join('\n')).not.toContain(uuid(2));
  });

  it('a people file that cannot be read or holds a bad line exits 2 before any request', async () => {
    const h = fundingHarness();
    const missing = [
      '--base-url',
      BASE,
      '--funding',
      '--people-file',
      '/p/none.txt',
      '--out',
      FUNDING_OUT,
    ];
    expect(await main(missing, h.deps)).toBe(2);
    const bad: PerfDeps = { ...h.deps, readText: () => Promise.resolve('fixture-not-an-id\n') };
    expect(await main(FUNDING_ARGS, bad)).toBe(2);
    expect(h.paths).toEqual([]);
  });
});

describe('the records run (PC12C-39, E-REC-01)', () => {
  const PEOPLE = 'p.txt';
  const RECORDS_OUT = 'x.json';
  const RECORDS_ARGS = [
    '--base-url',
    BASE,
    '--records',
    '--people-file',
    PEOPLE,
    '--out',
    RECORDS_OUT,
  ];
  const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

  it('--records needs --people-file and --out', () => {
    const noPeople = argsError(['--records', '--out', 'x.json']);
    expect(noPeople.message).toContain('--people-file');
    expect(noPeople.message).not.toContain('x.json');
    const noOut = argsError(['--records', '--people-file', 'p.txt']);
    expect(noOut.message).toContain('--out');
    expect(noOut.message).not.toContain('p.txt');
    expect(argsError(['--base-url', BASE, '--records', '--out', 'x.json']).message).toContain(
      '--people-file',
    );
    expect(
      argsError(['--base-url', BASE, '--records', '--people-file', 'p.txt']).message,
    ).toContain('--out');
  });

  it('--records with --address or --funding is refused', () => {
    for (const extra of ['--address', '--funding']) {
      const error = argsError([...RECORDS_ARGS, extra]);
      expect(error).toBeInstanceOf(PerfArgsError);
      expect(error.message).toContain('--records');
      expect(error.message).toContain(extra);
    }
    expect(argsError([...RECORDS_ARGS, '--budgets', 'PC12C-39']).message).toContain('--budgets');
    expect(argsError([...RECORDS_ARGS, '--records']).message).toContain('--records');
  });

  it('--out needs a measuring mode', () => {
    // A people file without --funding or --records names no measurement.
    expect(
      argsError(['--base-url', BASE, '--people-file', PEOPLE, '--out', RECORDS_OUT]).message,
    ).toContain('--people-file');
    const args = parsePerfApiArgs(RECORDS_ARGS);
    expect(args.records).toBe(true);
    expect(args.funding).toBe(false);
    expect(args.address).toBe(false);
    expect(args.peopleFile).toBe(PEOPLE);
    expect(args.budgets).toEqual(['PC12C-39']);
    expect(recordPathFor(args, 'PC12C-39')).toBe(RECORDS_OUT);
    expect(parsePerfApiArgs(['--base-url', BASE, '--out', OUT]).records).toBe(false);
  });

  it('recordsSchedule requests each id twice, 400 ms apart', () => {
    const ids = [uuid(3), uuid(1), uuid(2)];
    const schedule = recordsSchedule(ids);
    expect(schedule).toHaveLength(6);
    expect(schedule.map((r) => r.path)).toEqual(
      [...ids, ...ids].map((id) => `/v1/people/${id}/record`),
    );
    schedule.forEach((request, i) => {
      expect(request.atMs).toBe(i * 400);
      expect(request.method).toBe('GET');
      expect(request.headers['X-OS-Client']).toBe('web');
      expect(Object.keys(request.headers).map((k) => k.toLowerCase())).not.toContain('cookie');
    });
    expect(RECORDS_CLIENT).toBe('web');
  });

  it('recordsSchedule keeps at most 100 ids', () => {
    const ids = Array.from({ length: 150 }, (_, i) => uuid(i));
    const schedule = recordsSchedule(ids);
    expect(schedule).toHaveLength(200);
    const first = ids.slice(0, 100).map((id) => `/v1/people/${id}/record`);
    expect(schedule.map((r) => r.path)).toEqual([...first, ...first]);
    expect(readPeopleFile(ids.join('\n'))).toHaveLength(100);
  });

  function recordsHarness(status: (i: number) => number = () => 200, dur = 40) {
    let clock = 0;
    const starts: number[] = [];
    const paths: string[] = [];
    const headersSeen: Headers[] = [];
    const printed: string[] = [];
    const written = new Map<string, string>();
    const deps: PerfDeps = {
      readText: (path) =>
        path === PEOPLE
          ? Promise.resolve([uuid(1), uuid(2), '', uuid(3)].join('\n'))
          : Promise.reject(new Error('no such file')),
      fetch: (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        );
        starts.push(clock);
        paths.push(`${init?.method ?? 'GET'} ${url.pathname}`);
        headersSeen.push(new Headers(init?.headers));
        clock += 5;
        const code = status(paths.length - 1);
        const headers = new Headers({ 'Content-Type': 'application/json' });
        headers.set('Server-Timing', `app;dur=${String(dur)}`);
        const body = code === 200 ? { bodies: [] } : { error: { code: 'not_found', message: 'x' } };
        return Promise.resolve(new Response(JSON.stringify(body), { status: code, headers }));
      },
      sleep: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
      nowMs: () => clock,
      env: {},
      writeFile: (path, text) => {
        written.set(path, text);
        return Promise.resolve();
      },
      print: (line) => {
        printed.push(line);
      },
      gitSha: () => 'a'.repeat(40),
      device: () => ({ kind: 'host', model: 'Fixture1,1', cpu: 'Fixture CPU', memoryGb: 16 }),
    };
    return { deps, starts, paths, headersSeen, printed, written };
  }

  it('reads each person twice, logged out as the web client, 400 ms apart', async () => {
    const h = recordsHarness();
    expect(await main([...RECORDS_ARGS, '--note', 'fixture run'], h.deps)).toBe(0);
    const people = [uuid(1), uuid(2), uuid(3)];
    expect(h.paths).toEqual([...people, ...people].map((id) => `GET /v1/people/${id}/record`));
    for (let i = 1; i < h.starts.length; i += 1) {
      expect((h.starts[i] ?? 0) - (h.starts[i - 1] ?? 0)).toBeGreaterThanOrEqual(400);
    }
    for (const headers of h.headersSeen) {
      expect(headers.get('X-OS-Client')).toBe('web');
      expect(headers.get('Authorization')).toBeNull();
      expect(headers.get('Cookie')).toBeNull();
    }
    const record = JSON.parse(h.written.get(RECORDS_OUT) ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({
      budget: 'PC12C-39',
      route: 'E-REC-01',
      environment: 'local',
      sampleSize: 6,
      statistic: { kind: 'nearest-rank p95', valueMs: 40 },
      target: { lt: 250, unit: 'ms' },
      pass: true,
      notes: ['fixture run'],
    });
    expect(String(record.method)).toContain('/v1/people/:id/record');
    for (const id of people) {
      expect(h.printed.join('\n')).not.toContain(id);
      expect(h.written.get(RECORDS_OUT)).not.toContain(id);
    }
  });

  it('a records answer that is not 200 stops the run', async () => {
    const h = recordsHarness((i) => (i === 2 ? 404 : 200));
    expect(await main(RECORDS_ARGS, h.deps)).toBe(1);
    expect(h.paths).toHaveLength(3);
    expect(h.written.size).toBe(0);
    const last = h.printed.at(-1) ?? '';
    expect(last).toContain('404');
    expect(last).toContain('index 2');
    for (const id of [uuid(1), uuid(2), uuid(3)]) {
      expect(h.printed.join('\n')).not.toContain(id);
    }
  });

  it('PC12C-39 passes at a p95 of 249 ms and misses at 250 ms', () => {
    // 200 samples, nearest rank: the 190th smallest decides.
    const samples = (p95: number) => [
      ...Array<number>(189).fill(10),
      p95,
      ...Array<number>(10).fill(900),
    ];
    const meta: RunMeta = { ...META, route: 'E-REC-01' };
    const pass = buildRecord('PC12C-39', samples(249), meta);
    expect(pass.pass).toBe(true);
    expect(pass.statistic).toEqual({ kind: 'nearest-rank p95', valueMs: 249 });
    expect(pass.budget).toBe('PC12C-39');
    expect(pass.route).toBe('E-REC-01');
    expect(pass.method).toContain('E-REC-01');
    const miss = buildRecord('PC12C-39', samples(250), meta);
    expect(miss.pass).toBe(false);
    expect(miss.target).toEqual({ lt: 250, unit: 'ms' });
    // The funding record keeps its shape: no route key.
    expect(Object.keys(buildRecord('PC12C-39', samples(249), META))).not.toContain('route');
  });

  it('a records miss exits 1 and still writes its record', async () => {
    const h = recordsHarness(() => 200, 260);
    expect(await main(RECORDS_ARGS, h.deps)).toBe(1);
    expect(JSON.parse(h.written.get(RECORDS_OUT) ?? '{}')).toMatchObject({
      pass: false,
      route: 'E-REC-01',
    });
  });
});
