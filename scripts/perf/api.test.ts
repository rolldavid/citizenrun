import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  GetMyDistrictsResponseSchema,
  SEARCH_RERANK_MODEL,
  isRerankHoldout,
  normalizeQuery,
} from '@citizenrun/shared';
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
  clientAddressFor,
  environmentOf,
  fundingSchedule,
  locationSchedule,
  main,
  MODEL_ARM_WAIT_MS,
  MODEL_SOURCE_BUCKET,
  PerfStop,
  SEARCH_MODEL_WAIT_MS,
  STANDIN_DATA_BUCKET,
  SYNTHETIC_MODELS_SOURCE,
  assertLocalStore,
  assertStandInDatabase,
  checkMeasuringAccount,
  feedOnlySchedule,
  mineStateCheck,
  modelObjectKeys,
  nearUtcDayEnd,
  nearestRankP95,
  parsePerfApiArgs,
  readPeopleFile,
  recordPathFor,
  recordsSchedule,
  rankerVersionString,
  rerankCheck,
  rerankExpectation,
  searchModelObjectKeys,
  serverTimingMs,
  snapshotArmMatches,
  withFeedArm,
  withSearchModel,
  writeRecordFile,
} from './api.ts';
import type {
  FeedArmDb,
  FeedArmPorts,
  FeedArmStore,
  PartStat,
  PerfDeps,
  QueryRow,
  RunMeta,
} from './api.ts';
import { PERF_ACCOUNT_PATTERN as SHARED_PATTERN } from './perf-account.ts';
import { CAPITOLS, PERF_POINTS } from './points.ts';

const BASE = 'http://localhost:8080';
const OUT = '/p/m03-address.json';
// A coordinate run's arguments: one file per budget, so never --out.
const RUN = ['--base-url', BASE, '--out-dir', '/p', '--prefix', 'm03-'];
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

  it('refuses both or neither output', () => {
    expect(() => parsePerfApiArgs([...RUN, '--out', OUT])).toThrow(PerfArgsError);
    expect(() => parsePerfApiArgs([...RUN, '--address', '--out', OUT])).toThrow(PerfArgsError);
    expect(() => parsePerfApiArgs(['--base-url', BASE])).toThrow(PerfArgsError);
    expect(() => parsePerfApiArgs(['--base-url', BASE, '--address'])).toThrow(PerfArgsError);
  });

  it('--out needs --address', () => {
    for (const extra of [[], ['--budgets', 'BUD-api-office']]) {
      const error = argsError(['--base-url', BASE, '--out', '/tmp/a.json', ...extra]);
      expect(error.message).toContain('--out is allowed only with --address');
      expect(error.message).not.toContain('/tmp');
    }
  });

  it('one file per budget', () => {
    const args = parsePerfApiArgs(['--base-url', BASE, '--out-dir', '/tmp/x', '--prefix', 'm10-']);
    expect(
      (['BUD-api-feed', 'BUD-api-office', 'BUD-api-explore', 'BUD-api-lookup'] as const).map((id) =>
        recordPathFor(args, id),
      ),
    ).toEqual([
      '/tmp/x/m10-BUD-api-feed.json',
      '/tmp/x/m10-BUD-api-office.json',
      '/tmp/x/m10-BUD-api-explore.json',
      '/tmp/x/m10-BUD-api-lookup.json',
    ]);
  });

  it('arguments', () => {
    expect(argsError(['--out', OUT]).message).toContain('--base-url');
    expect(argsError(['--base-url', BASE]).message).toContain('--out');
    expect(argsError(['--base-url', BASE, '--address', '--out', '/p/m03.txt']).message).toContain(
      '--out must end in .json',
    );
    expect(
      argsError(['--base-url', BASE, '--out', 'a.json', '--address', '--budgets', 'BUD-api-office'])
        .message,
    ).toContain('--budgets');
    expect(argsError([...RUN, '--budgets', 'BUD-api-address-lookup']).message).toContain(
      '--budgets',
    );
    const unknown = argsError([...RUN, '--fast']);
    expect(unknown.message).toContain('--fast');

    const address = parsePerfApiArgs(['--base-url', BASE, '--address', '--out', 'a.json']);
    expect(address.address).toBe(true);
    expect(address.budgets).toEqual(['BUD-api-address-lookup']);
    expect(address.out).toBe('a.json');

    const defaults = parsePerfApiArgs(RUN);
    expect(defaults.budgets).toEqual(COORDINATE_BUDGETS);
    expect(defaults.budgets).toEqual([
      'BUD-api-feed',
      'BUD-api-lookup',
      'BUD-api-office',
      'BUD-api-explore',
    ]);
  });

  it('never repeats a value in its message', () => {
    const secret = 'x'.repeat(201);
    const error = argsError([...RUN, '--note', secret]);
    expect(error.message).toContain('--note');
    expect(error.message).not.toContain(secret);
    const url = argsError(['--base-url', 'http://example.test', '--out', OUT]);
    expect(url.message).toContain('--base-url');
    expect(url.message).not.toContain('example.test');
  });

  it('orders a budget subset and takes notes', () => {
    const args = parsePerfApiArgs([
      ...RUN,
      '--budgets',
      'BUD-api-explore,BUD-api-office',
      '--note',
      'one',
      '--note',
      'two',
    ]);
    expect(args.budgets).toEqual(['BUD-api-office', 'BUD-api-explore']);
    expect(args.notes).toEqual(['one', 'two']);
    expect(parsePerfApiArgs([...RUN, '--budgets', 'BUD-api-office']).budgets).toEqual([
      'BUD-api-office',
    ]);
    expect(argsError([...RUN, '--budgets', '']).message).toContain('--budgets');
    expect(argsError(['--base-url', BASE, '--out']).message).toContain('--out');
    expect(argsError(['--base-url', 'ftp://localhost', '--out', OUT]).message).toContain(
      '--base-url',
    );
  });

  it('the visitor run', () => {
    const run = ['--base-url', 'http://localhost:8080', '--out-dir', '/p', '--visitor'];
    expect(parsePerfApiArgs(run)).toMatchObject({
      visitor: true,
      budgets: ['BUD-api-office', 'BUD-api-explore'],
    });
    expect(parsePerfApiArgs([...run, '--budgets', 'BUD-api-office']).budgets).toEqual([
      'BUD-api-office',
    ]);
    expect(() => parsePerfApiArgs([...run, '--budgets', 'BUD-api-feed'])).toThrow(/--budgets/);
    expect(() => parsePerfApiArgs([...run, '--email', 'load_01@example.test'])).toThrow(/--email/);
    expect(() => parsePerfApiArgs([...run, '--address'])).toThrow(/--address/);
    expect(() => parsePerfApiArgs([...run, '--visitor'])).toThrow(/twice/);
  });

  it('the email option', () => {
    expect(parsePerfApiArgs([...RUN, '--email', 'load_01@example.test']).email).toBe(
      'load_01@example.test',
    );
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
    expect(parsePerfApiArgs(RUN).email).toBe('perf_01@example.test');
    expect(PERF_EMAIL).toBe('perf_01@example.test');
    for (const bad of [
      'someone@example.test',
      'load_51@example.test',
      'perf_01@example.com',
      'PERF_01@example.test',
    ]) {
      const error = argsError([...RUN, '--email', bad]);
      expect(error.message).toContain('--email');
      expect(error.message).not.toContain(bad);
    }
    expect(argsError([...RUN, '--email']).message).toContain('--email');
    expect(
      argsError([...RUN, '--email', 'load_01@example.test', '--email', 'load_02@example.test'])
        .message,
    ).toContain('--email');
  });

  it('email defaults to the perf account', () => {
    expect(parsePerfApiArgs(['--base-url', BASE, '--out-dir', '/tmp/x'])).toMatchObject({
      email: 'perf_01@example.test',
      address: false,
      prefix: '',
    });
  });

  it('accepts the load accounts', () => {
    for (const email of ['load_01@example.test', 'load_50@example.test']) {
      expect(parsePerfApiArgs([...RUN, '--email', email]).email).toBe(email);
    }
  });

  it('refuses another address', () => {
    for (const email of ['someone@example.com', 'load_51@example.test', 'PERF_01@example.test']) {
      const error = argsError([...RUN, '--email', email]);
      expect(error.message).toContain('--email');
      expect(error.message).not.toContain(email);
    }
  });

  it('the pattern is re-exported', () => {
    expect(PERF_ACCOUNT_PATTERN).toBe(SHARED_PATTERN);
  });

  it('record paths', () => {
    expect(recordPathFor(parsePerfApiArgs(RUN), 'BUD-api-office')).toBe(
      '/p/m03-BUD-api-office.json',
    );
    const address = parsePerfApiArgs(['--base-url', BASE, '--address', '--out', OUT]);
    expect(recordPathFor(address, 'BUD-api-address-lookup')).toBe(OUT);
  });
});

describe('clientAddressFor', () => {
  it('one address per account', () => {
    expect(clientAddressFor('perf_01@example.test')).toBe('192.0.2.101');
    expect(clientAddressFor('load_07@example.test')).toBe('192.0.2.7');
    expect(clientAddressFor('load_50@example.test')).toBe('192.0.2.50');
    let error: unknown = null;
    try {
      clientAddressFor('someone@example.com');
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(PerfArgsError);
    expect((error as PerfArgsError).message).not.toContain('someone');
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

describe('location updates', () => {
  it('location updates are spaced', () => {
    const calls = locationSchedule(20);
    const updates = calls.filter((call) => call.kind === 'location');
    expect(updates).toHaveLength(20);
    for (const update of updates.slice(0, 10)) {
      const builds = calls.filter(
        (call) => call.kind === 'feed' && call.pointIndex === update.pointIndex,
      );
      expect(builds).toHaveLength(6);
      expect(builds[0]?.atMs).toBeGreaterThan(update.atMs);
      for (let i = 1; i < builds.length; i += 1) {
        expect((builds[i]?.atMs ?? 0) - (builds[i - 1]?.atMs ?? 0)).toBe(31_000);
      }
    }
    for (let i = 1; i < updates.length; i += 1) {
      const gap = (updates[i]?.atMs ?? 0) - (updates[i - 1]?.atMs ?? 0);
      expect(gap).toBeGreaterThanOrEqual(i > 10 ? 6_500 : 6_000);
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

  it('a record holds no account', () => {
    const run = { ...META, email: 'load_02@example.test', code: '123456' };
    const text = JSON.stringify(
      buildRecord(
        'BUD-api-lookup',
        Array.from({ length: 20 }, (_, i) => i + 1),
        run,
      ),
    );
    expect(text).not.toContain('@');
    expect(text).not.toContain('load_02');
    expect(text).not.toContain('123456');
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
    const of = (state: string, level = 'county') => ({ state, level });
    expect(mineStateCheck([of('NC'), of('NC')], 'NC')).toBe(true);
    expect(mineStateCheck([of('NC'), of('VA'), of('NC')], 'NC')).toBe(false);
  });

  it("a cooperative of the neighbouring state doesn't count", () => {
    const coop = { state: 'WY', level: 'special' };
    expect(mineStateCheck([{ state: 'CO', level: 'county' }, coop], 'CO')).toBe(true);
    expect(mineStateCheck([{ state: 'WY', level: 'county' }, coop], 'CO')).toBe(false);
    expect(mineStateCheck([coop], 'WY')).toBe(false);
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
  /** How late a feed request reaches the API. */
  feedArrival?: (index: number) => number;
  mineDelay?: number;
  /** The account's onboarding step when it signs in; `done` when absent. */
  onboardingStep?: 'photo' | 'location';
  mineState?: (pointIndex: number) => string;
  officeDur?: (index: number) => number;
  locationTiming?: boolean;
  searchStatus?: (index: number) => number;
  /** What GET /v1/search answers for a question; a null searchId and no item when absent. */
  search?: (question: string, index: number) => { searchId: string | null; items: unknown[] };
  /** How many districts GET /v1/me/districts lists. */
  districts?: number;
  me?: { id: string; personalize: boolean };
  /** Answers with no account, in pages of 24 (D-1088). */
  visitors?: boolean;
};

/** An account id outside the permanent holdout, and one inside it (L-feed-arm). */
const SERVED_ID = '01960000-0000-7000-8000-000000000001';
const HOLDOUT_ID = '01960000-0000-7000-8000-000000000008';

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
  const requests: string[] = [];
  let signedInAs = '';
  let verifyCalls = 0;
  let currentPoint = -1;
  let step: string = overrides.onboardingStep ?? 'done';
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
    requests.push(`${method} ${url.pathname}`);
    const body: unknown = raw === '' ? null : JSON.parse(raw);
    clock += 3;
    const path = url.pathname;
    const respond = (): Response => {
      if (method === 'POST' && path === '/v1/auth/email/start') {
        note('start');
        signedInAs = (body as { email: string }).email;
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
      if (overrides.visitors !== true && headers.get('Authorization') !== `Bearer ${TOKEN}`) {
        return error(401, 'unauthenticated');
      }
      if (method === 'GET' && path === '/v1/me') {
        return json(200, {
          id: overrides.me?.id ?? SERVED_ID,
          personalize: overrides.me?.personalize ?? true,
          email: signedInAs,
          onboardingStep: step,
        });
      }
      if (method === 'POST' && path === '/v1/me/onboarding/skip') {
        if (raw !== JSON.stringify({ step })) return error(409, 'step_mismatch');
        step = step === 'photo' ? 'handle' : 'done';
        return json(200, { onboardingStep: step });
      }
      if (method === 'PUT' && path === '/v1/me/handle') {
        if (step === 'handle') step = 'issues';
        return json(200, { id: 'fixture' });
      }
      if (method === 'GET' && path === '/v1/me/districts') {
        const districts = Array.from({ length: overrides.districts ?? 1 }, () => ({ exact: true }));
        return json(200, { districts });
      }
      if (method === 'GET' && path === '/v1/feed' && url.search === '?refresh=1') {
        if (step !== 'done') return error(403, 'onboarding_incomplete');
        const index = feedPoints.length;
        feedPoints.push(currentPoint);
        clock += overrides.feedArrival?.(index) ?? 0;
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
        if (step === 'issues') step = 'location';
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
              { slug: 'fixture-mine-1', state: point?.state, level: 'county' },
              { slug: 'fixture-mine-2', state, level: 'county' },
            ],
            nextCursor: null,
            total: 2,
          });
        }
        if (q.get('scope') === 'nation' && q.get('limit') === '50') {
          const size = overrides.visitors === true ? 24 : 50;
          const page = Number(/[0-9]+$/.exec(q.get('cursor') ?? '')?.[0] ?? -1) + 1;
          const items = Array.from({ length: size }, (_, i) => ({
            slug: slugOf(page * size + i),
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
        const answer = overrides.search?.(url.searchParams.get('q') ?? '', searchCalls - 1) ?? {
          searchId: null,
          items: [],
        };
        return json(200, { ...answer, intent: 'power', powers: [] }, 40);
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
    requests,
    sleeps,
    verifyCalls: () => verifyCalls,
    locationCalls: () => locationCalls,
  };
}

// The three budgets without the feed: no 31-second builds.
const RUN_ARGS = [
  ...RUN,
  '--budgets',
  'BUD-api-lookup,BUD-api-office,BUD-api-explore',
  '--note',
  'fixture run',
];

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
    const h = harness({ onboardingStep: 'location', mineDelay: 1800 });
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

  it('a new account is onboarded without a location', async () => {
    const h = harness({ onboardingStep: 'photo' });
    expect(await main(RUN_ARGS, h.deps)).toBe(0);
    const first = h.requests.indexOf('PUT /v1/me/location');
    expect(h.requests.slice(0, first)).toEqual([
      'POST /v1/auth/email/start',
      'POST /v1/auth/email/verify',
      'POST /v1/auth/email/verify',
      'GET /v1/me',
      'POST /v1/me/onboarding/skip',
      'GET /v1/me',
      'PUT /v1/me/handle',
      'GET /v1/me',
      'GET /v1/issues',
      'PUT /v1/me/issues',
      'GET /v1/me',
      'POST /v1/me/onboarding/skip',
      'GET /v1/me',
    ]);
    const skips = h.bodies.filter((_, i) => h.requests[i] === 'POST /v1/me/onboarding/skip');
    expect(skips).toEqual(['{"step":"photo"}', '{"step":"location"}']);
    expect(h.locationCalls()).toBe(20);
    for (const headers of h.headersSeen) {
      expect(headers.get('x-real-ip')).toBe('192.0.2.101');
    }
  });

  it('names no client address to a deployed host', async () => {
    const h = harness();
    const staging = RUN_ARGS.map((arg) => (arg === BASE ? 'https://staging.example.test' : arg));
    expect(await main(staging, h.deps)).toBe(0);
    expect(h.headersSeen.length).toBeGreaterThan(0);
    for (const headers of h.headersSeen) {
      expect(headers.get('x-real-ip')).toBeNull();
    }
  });

  it('prints an argument error on standard error', async () => {
    const h = harness();
    const errors: string[] = [];
    const deps: PerfDeps = { ...h.deps, printError: (line) => errors.push(line) };
    expect(await main([...RUN, '--email', 'someone@example.com'], deps)).toBe(2);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('--email');
    expect(errors[0]).not.toContain('someone');
    expect(h.printed).toEqual([]);
    expect(h.headersSeen).toHaveLength(0);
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

  it('a feed request that arrives late leaves the next one the whole reuse window', async () => {
    // Every other request reaches the API 1.2 seconds after it was sent, as on a loaded machine.
    const h = harness({ feedArrival: (i) => (i % 2 === 0 ? 1200 : 0) });
    expect(await main([...DIR_ARGS, '--budgets', 'BUD-api-feed'], h.deps)).toBe(0);
    const builds = h.starts.get('feed') ?? [];
    expect(builds).toHaveLength(60);
    for (const [i, time] of builds.entries()) {
      if (i > 0) expect(time - (builds[i - 1] ?? Infinity)).toBeGreaterThanOrEqual(30_000);
    }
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
          : failure.status !== 200
            ? 'GET /v1/feed answered 503'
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

  it('a visitor run signs in no account and measures the office page and Explore', async () => {
    const h = harness({ visitors: true }, {});
    const args = ['--base-url', 'http://localhost:8080', '--visitor', '--out-dir', '/p'];
    expect(await main(args, h.deps)).toBe(0);
    expect([...h.written.keys()].sort()).toEqual([
      '/p/BUD-api-explore-visitor.json',
      '/p/BUD-api-office-visitor.json',
    ]);
    expect(Object.fromEntries(h.counts)).toEqual({ list: 5 + 200, office: 200, search: 200 });
    const times = h.starts.get('office') ?? [];
    for (let i = 1; i < times.length; i += 1) {
      expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(500);
    }
    for (const headers of h.headersSeen) {
      expect(headers.get('Authorization')).toBeNull();
      expect(headers.get('Cookie')).toBeNull();
      expect(headers.get('x-real-ip')).toBe('192.0.2.201');
    }
    for (const text of h.written.values()) {
      const record = JSON.parse(text) as { viewer?: string; method: string };
      expect(record.viewer).toBe('visitor');
      expect(record.method).toContain('with no account');
      expect(record.method).not.toContain('five issues');
    }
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
      expect(headers.get('x-real-ip')).toBe('192.0.2.2');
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
    const plain = parsePerfApiArgs(RUN);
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
    expect(parsePerfApiArgs(RUN).records).toBe(false);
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

const VERSION = '20270316-aaaaaaa';
const FEED_NAMES = ['feed_engage', 'feed_deep', 'feed_hide'];

// A stand-in in memory: model_versions, feed_snapshots, search_log, users, the two buckets and the clock.

type ModelRow = {
  id: string;
  name: string;
  version: string;
  status: 'candidate' | 'active' | 'retired';
  hasModel: boolean;
  retiredAt: number | null;
};

function standIn(
  h: ReturnType<typeof harness>,
  options: {
    snapshot?: (build: number) => { arm: string; model_version: string | null } | null;
    registers?: boolean;
    rows?: ModelRow[];
    userId?: string;
    source?: boolean;
    /** The models the worker registers and the source bucket holds. */
    names?: readonly string[];
    /** The rows of search_log. */
    searchLog?: () => number;
  } = {},
) {
  const rows: ModelRow[] = options.rows ?? [];
  const buckets = new Map<string, Map<string, Uint8Array>>([
    [MODEL_SOURCE_BUCKET, new Map()],
    [STANDIN_DATA_BUCKET, new Map()],
  ]);
  const encode = (text: string) => new TextEncoder().encode(text);
  if (options.source ?? true) {
    for (const key of (options.names ?? FEED_NAMES).flatMap((name) =>
      ['model', 'metrics', 'parity'].map((file) => `models/${name}/${VERSION}/${file}.json`),
    )) {
      const body = key.endsWith('/model.json')
        ? JSON.stringify({ format: 'gbdt-v1', trees: Array.from({ length: 300 }, () => ({})) })
        : '{}';
      buckets.get(MODEL_SOURCE_BUCKET)?.set(key, encode(body));
    }
  }
  const log: string[] = [];
  let dbOpen = 0;
  let dbClosed = 0;
  let enqueued = 0;
  let signalHandler: (() => Promise<void>) | null = null;
  let uninstalled = 0;
  let snapshotBuild = 0;
  const nowMs = () => h.deps.nowMs();

  const query = (text: string, params: readonly unknown[] = []) => {
    const sql = text.replace(/\s+/g, ' ').trim();
    log.push(sql);
    const result = (list: QueryRow[], rowCount = list.length) =>
      Promise.resolve({ rows: list, rowCount });
    if (sql.includes('clock_timestamp()')) return result([{ ms: nowMs() }]);
    if (sql.startsWith("select name, version from model_versions where status = 'active'")) {
      const names = params[0] as string[];
      return result(
        rows.filter((r) => r.status === 'active' && names.includes(r.name)).map((r) => ({ ...r })),
      );
    }
    if (sql.startsWith('select id from users')) {
      return result(options.userId === undefined ? [{ id: SERVED_ID }] : [{ id: options.userId }]);
    }
    if (sql.includes('max(retired_at)')) {
      const names = params[0] as string[];
      const times = rows
        .filter((r) => names.includes(r.name))
        .map((r) => r.retiredAt)
        .filter((t): t is number => t !== null);
      return result([{ ms: times.length === 0 ? null : Math.max(...times) }]);
    }
    if (sql.startsWith('select model is not null as has_model')) {
      const row = rows.find((r) => r.name === params[0] && r.version === params[1]);
      return result(row === undefined ? [] : [{ has_model: row.hasModel }]);
    }
    if (sql.startsWith('select name, version, status, id from model_versions')) {
      const names = params[0] as string[];
      return result(
        rows
          .filter((r) => r.version === params[1] && names.includes(r.name))
          .map((r) => ({ ...r })),
      );
    }
    if (sql === 'select count(*)::int as n from search_log') {
      return result([{ n: options.searchLog?.() ?? 0 }]);
    }
    if (sql.includes('from feed_snapshots')) {
      snapshotBuild += 1;
      const row =
        options.snapshot !== undefined
          ? options.snapshot(snapshotBuild)
          : rows.some((r) => r.status === 'active')
            ? { arm: 'model', model_version: rankerVersionString(VERSION) }
            : { arm: 'rules', model_version: null };
      return result(row === null ? [] : [row]);
    }
    if (sql.includes("set status = 'retired'") && sql.includes('name = any($1)')) {
      const names = params[0] as string[];
      const hit = rows.filter((r) => names.includes(r.name) && r.status === 'active');
      for (const r of hit) {
        r.status = 'retired';
        r.retiredAt = nowMs();
      }
      return result([], hit.length);
    }
    if (sql.includes("set status = 'retired'") && sql.includes('name = $1')) {
      const hit = rows.filter((r) => r.name === params[0] && r.status === 'active');
      for (const r of hit) {
        r.status = 'retired';
        r.retiredAt = nowMs();
      }
      return result([], hit.length);
    }
    if (sql.includes("set status = 'active'")) {
      const row = rows.find((r) => r.name === params[0] && r.version === params[1]);
      if (row === undefined || !row.hasModel) return result([], 0);
      row.status = 'active';
      row.retiredAt = null;
      return result([], 1);
    }
    if (sql.includes('jsonb_array_length')) return result([{ trees: 300, bytes: 4_000_000 }]);
    throw new Error(`unexpected statement: ${sql}`);
  };
  const db: FeedArmDb = {
    query,
    transaction: async (body) => {
      await body(query);
    },
    close: () => {
      dbClosed += 1;
      return Promise.resolve();
    },
  };
  const store: FeedArmStore = {
    get: (bucket, key) => Promise.resolve(buckets.get(bucket)?.get(key) ?? null),
    put: (bucket, key, body) => {
      buckets.get(bucket)?.set(key, body);
      return Promise.resolve();
    },
    remove: (bucket, keys) => {
      for (const key of keys) buckets.get(bucket)?.delete(key);
      return Promise.resolve();
    },
    list: (bucket, prefix) =>
      Promise.resolve([...(buckets.get(bucket)?.keys() ?? [])].filter((k) => k.startsWith(prefix))),
  };
  const ports: FeedArmPorts = {
    openDb: () => {
      dbOpen += 1;
      return db;
    },
    openStore: () => store,
    enqueueModelsPoll: () => {
      enqueued += 1;
      if (options.registers ?? true) {
        for (const [i, name] of (options.names ?? FEED_NAMES).entries()) {
          if (!rows.some((r) => r.name === name && r.version === VERSION)) {
            rows.push({
              id: `row-${String(i)}`,
              name,
              version: VERSION,
              status: 'candidate',
              hasModel: true,
              retiredAt: null,
            });
          }
        }
      }
      return Promise.resolve();
    },
    onSignal: (handler) => {
      signalHandler = handler;
      return () => {
        uninstalled += 1;
      };
    },
  };
  h.deps.feedArm = ports;
  return {
    rows,
    buckets,
    log,
    dataKeys: () => [...(buckets.get(STANDIN_DATA_BUCKET)?.keys() ?? [])],
    dbOpen: () => dbOpen,
    dbClosed: () => dbClosed,
    enqueued: () => enqueued,
    signal: () => signalHandler,
    uninstalled: () => uninstalled,
  };
}

describe('feed-arm runs (L-feed-arm)', () => {
  const ARM_OUT = '/p/m13-api-feed-model.json';

  it('the feed arm takes one output', () => {
    const args = parsePerfApiArgs([
      '--base-url',
      BASE,
      '--feed-arm',
      'rules',
      '--out',
      '/tmp/a.json',
    ]);
    expect(args).toMatchObject({
      feedArm: 'rules',
      out: '/tmp/a.json',
      outDir: null,
      modelSetup: true,
      modelsVersion: null,
      listDataModels: false,
      budgets: ['BUD-api-feed'],
      databaseUrl: 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
    });
    const dir = parsePerfApiArgs([
      '--base-url',
      BASE,
      '--feed-arm',
      'rules',
      '--out-dir',
      '/tmp/x',
      '--prefix',
      'm13-',
    ]);
    expect(recordPathFor(dir, 'BUD-api-feed')).toBe('/tmp/x/m13-BUD-api-feed.json');
    expect(argsError(['--base-url', BASE, '--feed-arm', 'rules']).message).toContain('--out');
    expect(
      argsError([
        '--base-url',
        BASE,
        '--feed-arm',
        'rules',
        '--out',
        '/tmp/a.json',
        '--out-dir',
        '/tmp/x',
      ]).message,
    ).toContain('--out-dir');
    expect(argsError(['--base-url', BASE, '--feed-arm', 'both', '--out', 'a.json']).message).toBe(
      '--feed-arm must be rules or model',
    );
  });

  it('the model arm needs a version', () => {
    const missing = argsError(['--base-url', BASE, '--feed-arm', 'model', '--out', '/tmp/a.json']);
    expect(missing.message).toContain('--models-version');
    const malformed = argsError([
      '--base-url',
      BASE,
      '--feed-arm',
      'model',
      '--out',
      '/tmp/a.json',
      '--models-version',
      '2027-03-16',
    ]);
    expect(malformed.message).toContain('--models-version');
    expect(malformed.message).not.toContain('2027-03-16');
    const onRules = argsError([
      '--base-url',
      BASE,
      '--feed-arm',
      'rules',
      '--out',
      '/tmp/a.json',
      '--models-version',
      VERSION,
    ]);
    expect(onRules.message).toContain('--models-version');
    expect(
      argsError(['--base-url', BASE, '--out', OUT, '--models-version', VERSION]).message,
    ).toContain('--models-version');
  });

  it('the feed arm is local unless the owner set the models up', () => {
    const staging = [
      '--feed-arm',
      'model',
      '--models-version',
      VERSION,
      '--out',
      '/tmp/a.json',
      '--base-url',
      'https://staging.example.test',
    ];
    const error = argsError(staging);
    expect(error.message).toContain('--base-url');
    expect(error.message).not.toContain('staging.example.test');
    const args = parsePerfApiArgs([...staging, '--no-model-setup']);
    expect(args.modelSetup).toBe(false);
    expect(args.feedArm).toBe('model');
    expect(args.modelsVersion).toBe(VERSION);
    expect(
      argsError(['--base-url', 'http://127.0.0.1:8080', '--feed-arm', 'rules', '--out', 'a.json'])
        .message,
    ).toContain('--base-url');
    expect(
      parsePerfApiArgs(['--base-url', `${BASE}/`, '--feed-arm', 'rules', '--out', 'a.json'])
        .baseUrl,
    ).toBe(BASE);
    const otherDb = argsError([
      '--base-url',
      BASE,
      '--feed-arm',
      'rules',
      '--out',
      'a.json',
      '--database-url',
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
    ]);
    expect(otherDb.message).toContain('--database-url');
    expect(
      argsError(['--base-url', BASE, '--out', OUT, '--database-url', 'postgresql://localhost/x'])
        .message,
    ).toContain('--database-url');
  });

  it('no setup only on the model arm', () => {
    expect(
      argsError(['--base-url', BASE, '--feed-arm', 'rules', '--no-model-setup', '--out', 'a.json'])
        .message,
    ).toContain('--no-model-setup');
    expect(argsError(['--base-url', BASE, '--no-model-setup', '--out', OUT]).message).toContain(
      '--no-model-setup',
    );
  });

  it('the feed arm and the address run exclude each other', () => {
    const error = argsError([
      '--base-url',
      BASE,
      '--feed-arm',
      'rules',
      '--address',
      '--out',
      'a.json',
    ]);
    expect(error.message).toContain('--feed-arm');
    expect(error.message).toContain('--address');
    expect(
      argsError([
        '--base-url',
        BASE,
        '--feed-arm',
        'rules',
        '--budgets',
        'BUD-api-feed',
        '--out-dir',
        '/tmp/x',
      ]).message,
    ).toContain('--budgets');
  });

  it('the stand-in database only', () => {
    for (const url of [
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
      'postgresql://citizenrun:secretpass@db.example.test:5432/citizenrun_standin',
      'postgresql://citizenrun:secretpass@localhost:5432/citizenrun_standin?host=db.example.test',
    ]) {
      let caught: unknown = null;
      try {
        assertStandInDatabase(url);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(PerfArgsError);
      const message = (caught as Error).message;
      expect(message).not.toContain('citizenrun_e2e');
      expect(message).not.toContain('db.example.test');
      expect(message).not.toContain('secretpass');
    }
    expect(() => {
      assertStandInDatabase('postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin');
    }).not.toThrow();
    expect(() => {
      assertStandInDatabase('postgres://citizenrun:citizenrun@127.0.0.1:55432/citizenrun_standin');
    }).not.toThrow();
  });

  it('the local store only', () => {
    expect(() => {
      assertLocalStore('https://t3.storageapi.dev');
    }).toThrow(PerfArgsError);
    expect(() => {
      assertLocalStore('http://localhost:8333');
    }).not.toThrow();
  });

  it('listing takes nothing else', () => {
    const args = parsePerfApiArgs(['--list-data-models']);
    expect(args.listDataModels).toBe(true);
    expect(argsError(['--list-data-models', '--feed-arm', 'rules']).message).toContain(
      '--list-data-models',
    );
    expect(argsError(['--list-data-models', '--base-url', BASE]).message).toContain(
      '--list-data-models',
    );
  });

  it('the feed-only schedule', () => {
    const calls = feedOnlySchedule();
    expect(calls.filter((call) => call.kind === 'location')).toHaveLength(10);
    expect(calls.filter((call) => call.kind === 'feed')).toHaveLength(60);
    expect(calls).toEqual(locationSchedule(20).slice(0, 70));
    for (let point = 0; point < 10; point += 1) {
      const group = calls.slice(point * 7, point * 7 + 7);
      expect(group[0]).toMatchObject({ kind: 'location', pointIndex: point });
      for (let build = 1; build < 7; build += 1) {
        expect(group[build]).toMatchObject({ kind: 'feed', pointIndex: point });
        if (build > 1) {
          expect((group[build]?.atMs ?? 0) - (group[build - 1]?.atMs ?? 0)).toBe(31_000);
        }
      }
    }
    const locations = calls.filter((call) => call.kind === 'location').map((call) => call.atMs);
    for (let i = 1; i < locations.length; i += 1) {
      expect((locations[i] ?? 0) - (locations[i - 1] ?? 0)).toBeGreaterThanOrEqual(6_000);
    }
  });

  it('the measuring account', () => {
    const stopOf = (me: { id: string; personalize: boolean }, arm: 'rules' | 'model') => {
      try {
        checkMeasuringAccount(me, arm);
      } catch (error) {
        return error;
      }
      return null;
    };
    const holdout = stopOf({ id: HOLDOUT_ID, personalize: true }, 'model');
    expect(holdout).toBeInstanceOf(PerfStop);
    expect((holdout as PerfStop).reason).toBe('holdout_account');
    const off = stopOf({ id: SERVED_ID, personalize: false }, 'model');
    expect(off).toBeInstanceOf(PerfStop);
    expect((off as PerfStop).reason).toBe('personalize_off');
    expect(stopOf({ id: SERVED_ID, personalize: true }, 'model')).toBeNull();
    expect(stopOf({ id: HOLDOUT_ID, personalize: true }, 'rules')).toBeNull();
  });

  it('the copied keys', () => {
    const keys = modelObjectKeys(VERSION);
    expect(keys).toHaveLength(9);
    const expected = ['feed_engage', 'feed_deep', 'feed_hide'].flatMap((name) =>
      ['model', 'metrics', 'parity'].map((file) => `models/${name}/${VERSION}/${file}.json`),
    );
    expect(keys).toEqual(expected);
    expect(rankerVersionString(VERSION)).toBe(`${VERSION}+${VERSION}+${VERSION}`);
  });

  it('the arm of a snapshot', () => {
    const model = { arm: 'model' as const, modelVersion: rankerVersionString(VERSION) };
    const rules = { arm: 'rules' as const, modelVersion: null };
    expect(
      snapshotArmMatches(model, { arm: 'model', model_version: rankerVersionString(VERSION) }),
    ).toBe(true);
    expect(
      snapshotArmMatches(model, {
        arm: 'model',
        model_version: rankerVersionString('20270317-bbbbbbb'),
      }),
    ).toBe(false);
    expect(snapshotArmMatches(model, { arm: 'rules', model_version: null })).toBe(false);
    expect(snapshotArmMatches(rules, { arm: 'rules', model_version: null })).toBe(true);
  });

  it('a feed-arm record holds no account', () => {
    const meta: RunMeta = {
      date: '2027-03-16T10:00:00.000Z',
      gitSha: 'b'.repeat(40),
      environment: 'local',
      device: { kind: 'host', model: 'Fixture1,1', cpu: 'Fixture CPU', memoryGb: 16 },
      notes: ['run as load_14'],
    };
    const samples = Array.from({ length: 60 }, (_, i) => 100 + i);
    const sized = { version: VERSION, bytes: 4_200_000, trees: 300 };
    const record = withFeedArm(buildRecord('BUD-api-feed', samples, meta), {
      arm: 'model',
      modelVersion: rankerVersionString(VERSION),
      models: { feed_engage: sized, feed_deep: sized, feed_hide: sized },
      armCheck: 'feed_snapshots',
      modelsSource: SYNTHETIC_MODELS_SOURCE,
      modelsBytesSource: 'stored',
    });
    const text = JSON.stringify(record);
    expect(text).not.toContain('@');
    expect(text).not.toContain('123456');
    expect(record).toMatchObject({
      arm: 'model',
      modelVersion: rankerVersionString(VERSION),
      models: { feed_engage: sized },
      sampleSize: 60,
      statistic: { valueMs: 156 },
    });
    const keys = Object.keys(record);
    expect(keys.slice(-6)).toEqual([
      'arm',
      'modelVersion',
      'models',
      'armCheck',
      'modelsSource',
      'modelsBytesSource',
    ]);
    expect(keys.slice(0, 2)).toEqual(['budget', 'date']);
  });

  const MODEL_ARGS = [
    '--base-url',
    BASE,
    '--feed-arm',
    'model',
    '--models-version',
    VERSION,
    '--email',
    'load_14@example.test',
    '--out',
    ARM_OUT,
  ];

  function expectNothingPrivate(h: ReturnType<typeof harness>): void {
    const text = [...h.printed, ...h.written.values()].join('\n');
    expect(text).not.toMatch(/@[a-z]/);
    expect(text).not.toContain(CODE);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(SERVED_ID);
    expect(text).not.toContain('fixture-snapshot');
    expect(text).not.toMatch(/"lat"|"lng"/);
  }

  it('a staging base URL exits 2 before any request', async () => {
    const h = harness();
    let calls = 0;
    h.deps.fetch = () => {
      calls += 1;
      return Promise.reject(new Error('no network in this test'));
    };
    const argv = [
      '--base-url',
      'https://staging.example.test',
      '--feed-arm',
      'model',
      '--models-version',
      VERSION,
      '--out',
      '/tmp/x.json',
    ];
    expect(await main(argv, h.deps)).toBe(2);
    expect(calls).toBe(0);
  });

  it('a model run copies, registers, activates, checks every build and cleans up', async () => {
    const h = harness();
    const s = standIn(h);
    expect(await main(MODEL_ARGS, h.deps)).toBe(0);
    expect(s.enqueued()).toBe(1);
    expect(h.feedPoints).toHaveLength(60);
    expect(s.log.filter((sql) => sql.includes('from feed_snapshots'))).toHaveLength(60);
    // Every build starts after the cache has had its minute.
    const activatedAt = h.printed.findIndex((line) => line.startsWith('perf.activated'));
    expect(activatedAt).toBeGreaterThan(-1);
    expect(h.sleeps).toContain(MODEL_ARM_WAIT_MS);
    const record = JSON.parse(h.written.get(ARM_OUT) ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({
      budget: 'BUD-api-feed',
      environment: 'local',
      sampleSize: 60,
      arm: 'model',
      modelVersion: rankerVersionString(VERSION),
      armCheck: 'feed_snapshots',
      modelsSource: SYNTHETIC_MODELS_SOURCE,
      models: { feed_engage: { version: VERSION, trees: 300 } },
    });
    expect(record.modelsBytesSource).toBeUndefined();
    expect(s.rows.every((r) => r.status === 'retired')).toBe(true);
    expect(s.dataKeys()).toEqual([]);
    expect(h.printed).toContain('perf.teardown deactivated=3 removed=9 data_model_keys=0');
    expect(s.uninstalled()).toBe(1);
    expect(s.dbClosed()).toBe(1);
    expect(h.printed.every((line) => line.startsWith('perf.'))).toBe(true);
    expectNothingPrivate(h);
  });

  it('a feed-arm build waits the whole reuse window after a request that arrived late', async () => {
    const h = harness({ feedArrival: (i) => (i % 2 === 0 ? 1200 : 0) });
    standIn(h);
    expect(await main(MODEL_ARGS, h.deps)).toBe(0);
    const builds = h.starts.get('feed') ?? [];
    expect(builds).toHaveLength(60);
    for (const [i, time] of builds.entries()) {
      if (i > 0) expect(time - (builds[i - 1] ?? Infinity)).toBeGreaterThanOrEqual(30_000);
    }
  });

  it('a version already registered is activated from its rows and sized from the store', async () => {
    const h = harness();
    const rows: ModelRow[] = ['feed_engage', 'feed_deep', 'feed_hide'].map((name, i) => ({
      id: `kept-${String(i)}`,
      name,
      version: VERSION,
      status: 'retired',
      hasModel: true,
      retiredAt: -120_000,
    }));
    const s = standIn(h, { rows, source: false });
    expect(await main(MODEL_ARGS, h.deps)).toBe(0);
    expect(s.enqueued()).toBe(0);
    const record = JSON.parse(h.written.get(ARM_OUT) ?? '{}') as Record<string, unknown>;
    expect(record.modelsBytesSource).toBe('stored');
    expect(record.models).toMatchObject({ feed_hide: { trees: 300, bytes: 4_000_000 } });
    expect(h.printed).toContain('perf.teardown deactivated=3 removed=0 data_model_keys=0');
  });

  it('a holdout or unpersonalised account stops with exit 5 before anything changes', async () => {
    for (const me of [
      { id: HOLDOUT_ID, personalize: true },
      { id: SERVED_ID, personalize: false },
    ]) {
      const h = harness({ me });
      const s = standIn(h);
      expect(await main(MODEL_ARGS, h.deps)).toBe(5);
      expect(h.printed.at(-1)).toBe(
        `perf.stop reason=${me.id === HOLDOUT_ID ? 'holdout_account' : 'personalize_off'}`,
      );
      expect(s.dbOpen()).toBe(0);
      expect(s.dataKeys()).toEqual([]);
      expect(h.counts.get('location') ?? 0).toBe(0);
      expect(h.written.size).toBe(0);
    }
  });

  it('an active feed model or another database stops the preflight', async () => {
    const active = harness();
    standIn(active, {
      rows: [
        {
          id: 'x',
          name: 'feed_engage',
          version: '20270101-ccccccc',
          status: 'active',
          hasModel: true,
          retiredAt: null,
        },
      ],
    });
    expect(await main(MODEL_ARGS, active.deps)).toBe(2);
    expect(active.printed.at(-1)).toBe('perf.failed step=preflight reason=models_active');

    const other = harness();
    const s = standIn(other, { userId: '01960000-0000-7000-8000-0000000000ff' });
    expect(await main(MODEL_ARGS, other.deps)).toBe(2);
    expect(other.printed.at(-1)).toBe('perf.failed step=preflight reason=api_database_mismatch');
    expect(s.dataKeys()).toEqual([]);
  });

  it('an arm mismatch keeps no sample and tears down first', async () => {
    const h = harness();
    const s = standIn(h, {
      snapshot: (build) =>
        build === 4
          ? { arm: 'rules', model_version: null }
          : { arm: 'model', model_version: rankerVersionString(VERSION) },
    });
    expect(await main(MODEL_ARGS, h.deps)).toBe(1);
    const teardown = h.printed.findIndex((line) => line.startsWith('perf.teardown'));
    const failure = h.printed.findIndex(
      (line) => line === 'perf.failed step=measure reason=arm_mismatch build=4',
    );
    expect(teardown).toBeGreaterThan(-1);
    expect(failure).toBeGreaterThan(teardown);
    expect(h.written.size).toBe(0);
    expect(s.rows.every((r) => r.status === 'retired')).toBe(true);
    expect(s.dataKeys()).toEqual([]);

    const missing = harness();
    standIn(missing, { snapshot: () => null });
    expect(await main(MODEL_ARGS, missing.deps)).toBe(1);
    expect(missing.printed.at(-1)).toBe('perf.failed step=measure reason=arm_mismatch build=1');
  });

  it('a missing source, a differing target or a registration that never comes fails after the teardown', async () => {
    const source = harness();
    const s1 = standIn(source, { source: false });
    expect(await main(MODEL_ARGS, source.deps)).toBe(1);
    expect(source.printed.at(-1)).toBe(
      'perf.failed step=copy reason=source_missing name=feed_engage',
    );
    expect(s1.dataKeys()).toEqual([]);

    const differs = harness();
    const s2 = standIn(differs);
    const key = modelObjectKeys(VERSION)[3] ?? '';
    s2.buckets.get(STANDIN_DATA_BUCKET)?.set(key, new TextEncoder().encode('{"other":1}'));
    expect(await main(MODEL_ARGS, differs.deps)).toBe(1);
    expect(differs.printed.at(-1)).toBe(
      'perf.failed step=copy reason=target_differs name=feed_deep',
    );
    // The first model's copies are removed; the differing file is not this run's.
    expect(s2.dataKeys()).toEqual([key]);

    const silent = harness();
    const s3 = standIn(silent, { registers: false });
    expect(await main(MODEL_ARGS, silent.deps)).toBe(1);
    expect(silent.printed.at(-1)).toBe('perf.failed step=register reason=timeout');
    expect(s3.dataKeys()).toEqual([]);

    const rejected = harness();
    const s4 = standIn(rejected, { registers: false });
    s4.buckets
      .get(STANDIN_DATA_BUCKET)
      ?.set(`models/feed_hide/${VERSION}/rejected.json`, new TextEncoder().encode('{}'));
    expect(await main(MODEL_ARGS, rejected.deps)).toBe(1);
    expect(rejected.printed.at(-1)).toBe(
      'perf.failed step=register reason=rejected name=feed_hide',
    );
    expect(s4.dataKeys()).toEqual([]);
  });

  it('a signal during the run runs the teardown', async () => {
    const h = harness();
    const s = standIn(h);
    let fired = false;
    const sleep = h.deps.sleep;
    h.deps.sleep = async (ms) => {
      const handler = s.signal();
      if (!fired && ms === MODEL_ARM_WAIT_MS && handler !== null) {
        fired = true;
        await handler();
      }
      return sleep(ms);
    };
    await main(MODEL_ARGS, h.deps);
    expect(fired).toBe(true);
    expect(h.printed.filter((line) => line.startsWith('perf.teardown'))).toEqual([
      'perf.teardown deactivated=3 removed=9 data_model_keys=0',
    ]);
  });

  it('a rules run waits out a recent retirement and checks every build on the rules arm', async () => {
    const h = harness();
    const s = standIn(h, {
      rows: [
        {
          id: 'r',
          name: 'feed_deep',
          version: VERSION,
          status: 'retired',
          hasModel: true,
          retiredAt: -1_000,
        },
      ],
    });
    const argv = [
      '--base-url',
      BASE,
      '--feed-arm',
      'rules',
      '--email',
      'load_14@example.test',
      '--out',
      '/p/r.json',
    ];
    expect(await main(argv, h.deps)).toBe(0);
    expect(h.sleeps[0]).toBeGreaterThanOrEqual(MODEL_ARM_WAIT_MS - 1_000 - 100);
    expect(s.enqueued()).toBe(0);
    expect(s.log.filter((sql) => sql.includes('from feed_snapshots'))).toHaveLength(60);
    const record = JSON.parse(h.written.get('/p/r.json') ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({ arm: 'rules', modelVersion: null, armCheck: 'feed_snapshots' });
    expect(record.models).toBeUndefined();
    expect(record.modelsSource).toBeUndefined();
    expectNothingPrivate(h);
  });

  it('a run without model setup checks the arm by rule and touches no database', async () => {
    const h = harness();
    const s = standIn(h);
    const argv = [
      '--base-url',
      'https://staging.example.test',
      '--feed-arm',
      'model',
      '--models-version',
      VERSION,
      '--no-model-setup',
      '--out',
      ARM_OUT,
    ];
    expect(await main(argv, h.deps)).toBe(0);
    expect(s.dbOpen()).toBe(0);
    const record = JSON.parse(h.written.get(ARM_OUT) ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({
      environment: 'staging',
      arm: 'model',
      modelVersion: rankerVersionString(VERSION),
      armCheck: 'by-rule',
    });
    expect(record.models).toBeUndefined();
    expect(record.modelsSource).toBeUndefined();
  });

  it('lists the model keys of the data bucket', async () => {
    const h = harness({}, {});
    const s = standIn(h);
    expect(await main(['--list-data-models'], h.deps)).toBe(0);
    expect(h.printed).toEqual(['perf.data_models keys=0']);
    s.buckets.get(STANDIN_DATA_BUCKET)?.set('models/feed_engage/x/model.json', new Uint8Array());
    expect(await main(['--list-data-models'], h.deps)).toBe(0);
    expect(h.printed.at(-1)).toBe('perf.data_models keys=1');
    const remote = harness({}, { DATA_ENDPOINT: 'https://t3.storageapi.dev' });
    standIn(remote);
    expect(await main(['--list-data-models'], remote.deps)).toBe(2);
    expect(remote.printed).toEqual(['perf.failed step=args reason=store_not_local']);
  });
});

describe('search-model runs (L-search-rerank)', () => {
  const ON_OUT = '/p/m13-api-explore-rerank.json';
  const DAY = '2027-03-05T12:00:00.000Z';
  const ON = ['--search-model', 'on', '--search-model-version', VERSION];
  const ON_ARGS = ['--base-url', BASE, ...ON, '--email', 'load_21@example.test', '--out', ON_OUT];
  const OFF_ARGS = [
    '--base-url',
    BASE,
    '--search-model',
    'off',
    '--email',
    'load_21@example.test',
    '--out',
    ON_OUT,
  ];

  it('the search model takes one output', () => {
    const args = parsePerfApiArgs([
      '--base-url',
      BASE,
      '--search-model',
      'off',
      '--out',
      '/tmp/a.json',
    ]);
    expect(args).toMatchObject({
      searchModel: 'off',
      searchModelVersion: null,
      feedArm: null,
      modelSetup: true,
      out: '/tmp/a.json',
      outDir: null,
      budgets: ['BUD-api-explore'],
      databaseUrl: 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_standin',
    });
    const dir = parsePerfApiArgs([
      ...['--base-url', BASE, '--search-model', 'off'],
      ...['--out-dir', '/tmp/x', '--prefix', 'm13-'],
    ]);
    expect(recordPathFor(dir, 'BUD-api-explore')).toBe('/tmp/x/m13-BUD-api-explore.json');
    expect(argsError(['--base-url', BASE, '--search-model', 'off']).message).toContain('--out');
    expect(
      argsError([
        ...['--base-url', BASE, '--search-model', 'off'],
        ...['--out', 'a.json', '--out-dir', '/tmp/x'],
      ]).message,
    ).toContain('--out-dir');
    expect(
      argsError(['--base-url', BASE, '--search-model', 'both', '--out', 'a.json']).message,
    ).toBe('--search-model must be on or off');
  });

  it('the search model needs a version when on', () => {
    const on = ['--base-url', BASE, '--search-model', 'on', '--out', '/tmp/a.json'];
    expect(argsError(on).message).toContain('--search-model-version');
    const malformed = argsError([...on, '--search-model-version', '2027-03-06']);
    expect(malformed.message).toContain('--search-model-version');
    expect(malformed.message).not.toContain('2027-03-06');
    expect(
      argsError([
        ...['--base-url', BASE, '--search-model', 'off', '--out', '/tmp/a.json'],
        ...['--search-model-version', '20270306-abcdef0'],
      ]).message,
    ).toContain('--search-model-version');
    expect(
      argsError(['--base-url', BASE, '--out', OUT, '--search-model-version', '20270306-abcdef0'])
        .message,
    ).toContain('--search-model-version');
  });

  it('the search model is local unless the owner set it up', () => {
    const staging = [...ON, '--out', '/tmp/a.json', '--base-url', 'https://staging.example.test'];
    const error = argsError(staging);
    expect(error.message).toContain('--base-url');
    expect(error.message).not.toContain('staging.example.test');
    expect(parsePerfApiArgs([...staging, '--no-model-setup'])).toMatchObject({
      searchModel: 'on',
      searchModelVersion: VERSION,
      modelSetup: false,
    });
    const otherDb = argsError([
      ...ON_ARGS,
      '--database-url',
      'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
    ]);
    expect(otherDb.message).toContain('--database-url');
    expect(otherDb.message).not.toContain('citizenrun_e2e');
  });

  it('the search model measures one budget', () => {
    const off = ['--base-url', BASE, '--search-model', 'off', '--out', 'a.json'];
    for (const extra of [
      ['--feed-arm', 'rules'],
      ['--address'],
      ['--budgets', 'BUD-api-explore'],
      ['--records'],
      ['--list-data-models'],
    ]) {
      expect(argsError([...off, ...extra]).message, extra[0]).toContain(extra[0]);
    }
  });

  it('no setup only with the model on', () => {
    expect(
      argsError([
        ...['--base-url', BASE, '--search-model', 'off'],
        ...['--no-model-setup', '--out', '/tmp/a.json'],
      ]).message,
    ).toContain('--no-model-setup');
  });

  it('the copied keys', () => {
    expect(searchModelObjectKeys('20270306-abcdef0')).toEqual([
      'models/search_rerank/20270306-abcdef0/model.json',
      'models/search_rerank/20270306-abcdef0/metrics.json',
      'models/search_rerank/20270306-abcdef0/parity.json',
    ]);
  });

  it('which searches are held out', () => {
    const question = 'Who sets my electric rates?';
    expect(rerankExpectation(question, new Date('2027-03-05T12:00:00Z'), 'on')).toBe('holdout');
    expect(rerankExpectation(question, new Date('2027-03-06T12:00:00Z'), 'on')).toBe('reranked');
    expect(rerankExpectation(question, new Date('2027-03-05T12:00:00Z'), 'off')).toBe('rules');
  });

  it('the rerank check', () => {
    expect(rerankCheck('reranked', 3, null)).toBe(true);
    expect(rerankCheck('reranked', 3, 'x.y')).toBe(false);
    expect(rerankCheck('holdout', 3, 'x.y')).toBe(true);
    expect(rerankCheck('holdout', 3, null)).toBe(false);
    expect(rerankCheck('holdout', 0, null)).toBe(true);
    expect(rerankCheck('holdout', 0, 'x.y')).toBe(false);
    expect(rerankCheck('rules', 2, 'x.y')).toBe(true);
    expect(rerankCheck('rules', 2, null)).toBe(false);
  });

  it('near the end of the UTC day', () => {
    expect(nearUtcDayEnd(new Date('2027-03-05T22:59:59Z'))).toBe(false);
    expect(nearUtcDayEnd(new Date('2027-03-05T23:00:00Z'))).toBe(true);
  });

  it('a search-model record holds no account and no question', () => {
    const samples = Array.from({ length: 400 }, (_, i) => 1 + (i % 200));
    // The run's account and code sit beside the metadata and must not reach the record.
    const meta = { ...META, email: 'load_21@example.test', code: '123456' };
    const record = withSearchModel(
      buildRecord('BUD-api-explore', samples, meta, {
        search: part(samples.slice(0, 200)),
        list: part(samples.slice(200)),
      }),
      {
        searchModel: 'on',
        searchModelVersion: VERSION,
        searchModelFile: { bytes: 1_600_000, trees: 300 },
        rerankCheck: {
          searches: 200,
          reranked: 150,
          holdout: 40,
          holdoutLogged: 40,
          noOffices: 10,
          logDelta: 40,
        },
        modelsSource: SYNTHETIC_MODELS_SOURCE,
      },
    );
    const text = JSON.stringify(record);
    expect(text).not.toContain('@');
    expect(text).not.toContain('123456');
    for (const question of PERF_SEARCH_QUESTIONS) {
      expect(text).not.toContain(question);
    }
    expect(record.statistic.valueMs).toBe(190);
    expect(Object.keys(record).slice(-6)).toEqual([
      'notes',
      'searchModel',
      'searchModelVersion',
      'searchModelFile',
      'rerankCheck',
      'modelsSource',
    ]);
  });

  /**
   * An API over the stand-in in memory: with search_rerank active it logs only the holdout, else
   * every search; a search that shows no office is never logged.
   */
  function searchStandIn(
    options: {
      districts?: number;
      at?: string;
      rows?: ModelRow[];
      source?: boolean;
      registers?: boolean;
      /** Changes the answer of one search (1-based). */
      tamper?: { sample: number; searchId: string | null };
      /** Rows another writer adds to search_log during the search part. */
      strayRows?: number;
    } = {},
  ) {
    const start = Date.parse(options.at ?? DAY);
    const rows = options.rows ?? [];
    let logRows = 479;
    let counted = false;
    const now = (): Date => new Date(start + h.deps.nowMs());
    const h = harness({
      districts: options.districts ?? 1,
      search: (question, index) => {
        // One question of the forty finds a person only.
        const office = index % PERF_SEARCH_QUESTIONS.length !== 7;
        const items = office
          ? [{ kind: 'person' }, { kind: 'office' }, { kind: 'office' }]
          : [{ kind: 'person' }];
        const active = rows.some((r) => r.name === SEARCH_RERANK_MODEL && r.status === 'active');
        const inRulesOrder = !active || isRerankHoldout(normalizeQuery(question) ?? '', now());
        const logged = office && inRulesOrder;
        if (logged) logRows += 1;
        const searchId = logged ? `fixture-search-${String(index)}` : null;
        return options.tamper?.sample === index + 1
          ? { searchId: options.tamper.searchId, items }
          : { searchId, items };
      },
    });
    h.deps.now = now;
    const s = standIn(h, {
      rows,
      names: [SEARCH_RERANK_MODEL],
      ...(options.source === undefined ? {} : { source: options.source }),
      ...(options.registers === undefined ? {} : { registers: options.registers }),
      searchLog: () => {
        if (counted) logRows += options.strayRows ?? 0;
        counted = true;
        return logRows;
      },
    });
    return { h, s };
  }

  function expectNoQuestion(h: ReturnType<typeof harness>): void {
    const text = [...h.printed, ...h.written.values()].join('\n');
    expect(text).not.toMatch(/@[a-z]/);
    for (const secret of [CODE, TOKEN, SERVED_ID, 'fixture-search']) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toMatch(/"lat"|"lng"/);
    for (const question of PERF_SEARCH_QUESTIONS) {
      expect(text).not.toContain(question);
    }
  }

  const retired = (over: Partial<ModelRow> = {}): ModelRow => ({
    id: 'kept',
    name: SEARCH_RERANK_MODEL,
    version: VERSION,
    status: 'retired',
    hasModel: true,
    retiredAt: -120_000,
    ...over,
  });

  it('a run with the model on sets it up, checks every search and cleans up', async () => {
    const { h, s } = searchStandIn();
    expect(await main(ON_ARGS, h.deps)).toBe(0);
    expect(s.enqueued()).toBe(1);
    expect(h.sleeps).toContain(SEARCH_MODEL_WAIT_MS);
    expect(h.counts.get('search')).toBe(200);
    expect(h.counts.get('location') ?? 0).toBe(0);
    // The five passes over the 39 questions that show an office, by the date's holdout.
    const heldOut = PERF_SEARCH_QUESTIONS.filter(
      (question, i) => i !== 7 && isRerankHoldout(normalizeQuery(question) ?? '', new Date(DAY)),
    ).length;
    expect(heldOut).toBeGreaterThan(0);
    const record = JSON.parse(h.written.get(ON_OUT) ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({
      budget: 'BUD-api-explore',
      environment: 'local',
      sampleSize: 400,
      searchModel: 'on',
      searchModelVersion: VERSION,
      searchModelFile: { trees: 300 },
      rerankCheck: {
        searches: 200,
        reranked: 195 - heldOut * 5,
        holdout: heldOut * 5,
        holdoutLogged: heldOut * 5,
        noOffices: 5,
        logDelta: heldOut * 5,
      },
      modelsSource: SYNTHETIC_MODELS_SOURCE,
    });
    expect(Object.keys(record.parts as object)).toHaveLength(12);
    expect(s.rows.map((r) => r.status)).toEqual(['retired']);
    expect(s.dataKeys()).toEqual([]);
    expect(h.printed).toContain('perf.teardown deactivated=1 removed=3 data_model_keys=0');
    expect(s.uninstalled()).toBe(1);
    expect(s.dbClosed()).toBe(1);
    expect(h.printed.every((line) => line.startsWith('perf.'))).toBe(true);
    expectNoQuestion(h);
  });

  it('a viewer with no district is located once', async () => {
    // The scripted answer's key is the contract's.
    expect(Object.keys(GetMyDistrictsResponseSchema.shape)).toEqual(['districts']);
    const { h } = searchStandIn({ districts: 0 });
    expect(await main(ON_ARGS, h.deps)).toBe(0);
    expect(h.counts.get('location')).toBe(1);
    expect(h.bodies.filter((body) => body.includes('"lat"'))).toEqual([
      JSON.stringify({ lat: PERF_POINTS[0]?.lat, lng: PERF_POINTS[0]?.lng, precision: 'exact' }),
    ]);
  });

  it('a run with the model off waits out a retirement and finds every search logged', async () => {
    const { h, s } = searchStandIn({ rows: [retired({ retiredAt: -1_000 })] });
    expect(await main(OFF_ARGS, h.deps)).toBe(0);
    expect(h.sleeps[0]).toBeGreaterThanOrEqual(SEARCH_MODEL_WAIT_MS - 1_000 - 100);
    expect(s.enqueued()).toBe(0);
    expect(h.printed.some((line) => line.startsWith('perf.teardown'))).toBe(false);
    const record = JSON.parse(h.written.get(ON_OUT) ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({ searchModel: 'off', searchModelVersion: null, sampleSize: 400 });
    for (const key of ['searchModelFile', 'rerankCheck', 'modelsSource']) {
      expect(record).not.toHaveProperty(key);
    }
    expectNoQuestion(h);
  });

  it('the model off runs in the last hour of the UTC day and the model on does not', async () => {
    const late = '2027-03-05T23:00:00.000Z';
    const on = searchStandIn({ at: late });
    expect(await main(ON_ARGS, on.h.deps)).toBe(5);
    expect(on.h.printed).toEqual(['perf.stop reason=utc_day_end']);
    expect(on.h.headersSeen).toHaveLength(0);
    expect(on.s.dbOpen()).toBe(0);
    const off = searchStandIn({ at: late });
    expect(await main(OFF_ARGS, off.h.deps)).toBe(0);
  });

  it('an active search model stops the preflight and an active feed model does not', async () => {
    for (const argv of [ON_ARGS, OFF_ARGS]) {
      const active = searchStandIn({ rows: [retired({ status: 'active', retiredAt: null })] });
      expect(await main(argv, active.h.deps)).toBe(2);
      expect(active.h.printed.at(-1)).toBe('perf.failed step=preflight reason=models_active');
      // A model this run did not put into service stays as it was.
      expect(active.s.rows[0]?.status).toBe('active');
      expect(active.h.written.size).toBe(0);
    }
    const feed = searchStandIn({
      rows: [retired({ name: 'feed_deep', status: 'active', retiredAt: null })],
    });
    expect(await main(ON_ARGS, feed.h.deps)).toBe(0);
    expect(feed.s.rows.find((r) => r.name === 'feed_deep')?.status).toBe('active');
  });

  it('a search served against its expectation fails after the teardown with no record', async () => {
    const logged = searchStandIn({ tamper: { sample: 42, searchId: 'fixture-search-x' } });
    const heldOut = isRerankHoldout(
      normalizeQuery(PERF_SEARCH_QUESTIONS[1] ?? '') ?? '',
      new Date(DAY),
    );
    expect(heldOut).toBe(false);
    expect(await main(ON_ARGS, logged.h.deps)).toBe(1);
    expect(logged.h.printed.at(-1)).toBe(
      'perf.failed step=measure reason=rerank_mismatch sample=42',
    );
    expect(logged.h.printed.at(-2)).toBe('perf.teardown deactivated=1 removed=3 data_model_keys=0');
    expect(logged.h.written.size).toBe(0);

    const unlogged = searchStandIn({ tamper: { sample: 3, searchId: null } });
    expect(await main(OFF_ARGS, unlogged.h.deps)).toBe(1);
    expect(unlogged.h.printed.at(-1)).toBe(
      'perf.failed step=measure reason=rerank_mismatch sample=3',
    );
  });

  it('a search_log that grew by anything else fails the run', async () => {
    for (const argv of [ON_ARGS, OFF_ARGS]) {
      const { h, s } = searchStandIn({ strayRows: 1 });
      expect(await main(argv, h.deps)).toBe(1);
      expect(h.printed.at(-1)).toMatch(/^perf\.failed step=measure reason=log_mismatch /);
      expect(h.written.size).toBe(0);
      expect(s.dataKeys()).toEqual([]);
    }
  });

  it('a missing source changes nothing and a registration that never comes is cleaned up', async () => {
    const source = searchStandIn({ source: false });
    expect(await main(ON_ARGS, source.h.deps)).toBe(1);
    expect(source.h.printed.at(-1)).toBe(
      'perf.failed step=copy reason=source_missing name=search_rerank',
    );
    expect(source.s.dataKeys()).toEqual([]);
    const silent = searchStandIn({ registers: false });
    expect(await main(ON_ARGS, silent.h.deps)).toBe(1);
    expect(silent.h.printed.at(-1)).toBe('perf.failed step=register reason=timeout');
    expect(silent.s.dataKeys()).toEqual([]);
  });

  it('a library error is named by its class only', async () => {
    class FixtureStoreError extends Error {}
    const { h } = searchStandIn();
    const ports = h.deps.feedArm;
    if (ports === undefined) throw new Error('the stand-in sets the ports');
    h.deps.feedArm = {
      ...ports,
      enqueueModelsPoll: () => Promise.reject(new FixtureStoreError('secretpass at a host')),
    };
    expect(await main(ON_ARGS, h.deps)).toBe(1);
    expect(h.printed.at(-1)).toBe('perf.failed step=register reason=FixtureStoreError');
  });

  it('a run without model setup checks every search and touches no database', async () => {
    const { h, s } = searchStandIn({ rows: [retired({ status: 'active', retiredAt: null })] });
    const argv = [
      ...['--base-url', 'https://staging.example.test', ...ON],
      ...['--no-model-setup', '--out', ON_OUT],
    ];
    expect(await main(argv, h.deps)).toBe(0);
    expect(s.dbOpen()).toBe(0);
    expect(s.rows[0]?.status).toBe('active');
    const record = JSON.parse(h.written.get(ON_OUT) ?? '{}') as Record<string, unknown>;
    expect(record).toMatchObject({
      environment: 'staging',
      searchModel: 'on',
      searchModelVersion: VERSION,
      rerankCheck: { searches: 200, noOffices: 5 },
    });
    expect(record.rerankCheck).not.toHaveProperty('logDelta');
    expect(record).not.toHaveProperty('searchModelFile');
    expect(record).not.toHaveProperty('modelsSource');
  });

  it('a staging base URL exits 2 before any request', async () => {
    const { h } = searchStandIn();
    const argv = [...ON, '--base-url', 'https://staging.example.test', '--out', '/tmp/x.json'];
    expect(await main(argv, h.deps)).toBe(2);
    expect(h.headersSeen).toHaveLength(0);
  });
});
