import { describe, expect, it } from 'vitest';
import { PERF_SEARCH_QUESTIONS } from './api.ts';
import type { RunMeta } from './api.ts';
import {
  LOAD_DEFAULTS,
  LOAD_TARGETS,
  LoadArgsError,
  RESTART_SETTLE_MS,
  TILE_PLAN_TOTAL,
  buildBudgetRecords,
  buildRunRecord,
  createPool,
  evaluateRun,
  forwardedAddress,
  inRestartWindow,
  laneRate,
  loadEmail,
  loadHandle,
  main,
  parseLoadArgs,
  partnerOf,
  planTiles,
} from './load.ts';
import type {
  BudgetRecord,
  EndpointId,
  LoadDeps,
  LoadRunRecord,
  RunFacts,
  Sample,
  SocketLike,
} from './load.ts';
import { LOOKUP_POINTS } from './lookup-points.ts';
import { TILE_PERF_GROUPS, mulberry32 } from './tiles.ts';

const LOCAL = 'http://localhost:8080';
const STAGING = 'https://staging.example.test';
const CODE = '482913';
const TOKEN = 'tok_marker_9f3';
const SLUG = 'fixture-office-marker';
const TILE_VERSION = 'fixtureversion1';
const START = Date.UTC(2027, 0, 15, 12);
/** A whole simulated run on a slow hosted runner. */
const RUN_TIMEOUT_MS = 120_000;

function argsError(argv: readonly string[]): string {
  try {
    parseLoadArgs(argv);
  } catch (error) {
    if (error instanceof LoadArgsError) {
      return error.message;
    }
    throw error;
  }
  throw new Error('expected a LoadArgsError');
}

describe('arguments', () => {
  const base = ['--base-url', LOCAL, '--out', '/tmp/run.json'];

  it('takes the standard run as its defaults', () => {
    expect(parseLoadArgs(base)).toEqual({
      mode: 'run',
      baseUrl: LOCAL,
      out: '/tmp/run.json',
      budgetOut: null,
      restartCommand: null,
      readyCommand: null,
      sampleCommand: null,
      notes: [],
      ...LOAD_DEFAULTS,
    });
  });

  it('refuses each broken rule by the name of its flag', () => {
    const cases: [string[], string][] = [
      [['--out', '/tmp/run.json'], '--base-url'],
      [['--base-url', LOCAL], '--out'],
      [['--base-url', LOCAL, '--check-points-only'], '--out'],
      [['--base-url', 'ftp://files.example.test', '--out', 'a.json'], '--base-url'],
      [['--base-url', 'http://files.example.test', '--out', 'a.json'], '--base-url'],
      [['--base-url', LOCAL, '--out', '/tmp/run.txt'], '--out'],
      [[...base, '--budget-out', '/tmp/budget.json'], '--budget-out'],
      [[...base, '--check-points-only', '--budget-out', '/tmp/{budget}.json'], '--budget-out'],
      [[...base, '--users', '51'], '--users'],
      [[...base, '--users', '3'], '--users'],
      [[...base, '--users', '0'], '--users'],
      [[...base, '--users', '4.0'], '--users'],
      [[...base, '--sockets', '251'], '--sockets'],
      [[...base, '--users', '4', '--sockets', '21'], '--sockets'],
      [[...base, '--duration-s', '29'], '--duration-s'],
      [[...base, '--duration-s', '1201'], '--duration-s'],
      [[...base, '--sends-per-second', '41'], '--sends-per-second'],
      [[...base, '--restart-at-s', '30'], '--restart-at-s'],
      [[...base, '--restart-at-s', '600'], '--restart-at-s'],
      [[...base, '--duration-s', '120', '--restart-command', 'restart-marker'], '--restart-at-s'],
      [[...base, '--ready-command', 'ready-marker'], '--ready-command'],
      [[...base, '--sample-every-s', '4'], '--sample-every-s'],
      [[...base, '--max-extend-s', '601'], '--max-extend-s'],
      [[...base, '--note', 'n'.repeat(201)], '--note'],
      [[...base, '--check-points-only', '--delete-accounts'], '--delete-accounts'],
      [[...base, '--create-accounts', '--check-points-only'], '--check-points-only'],
      [[...base, '--delete-accounts', '--create-accounts'], '--create-accounts'],
      [[...base, '--first-account', '2'], '--first-account'],
      [['--base-url', LOCAL, '--create-accounts', '--first-account', '51'], '--first-account'],
      [[...base, '--sockets'], '--sockets'],
      [[...base, '--out', '/tmp/other.json'], '--out'],
      [[...base, '--fast=yes-marker'], '--fast'],
    ];
    for (const [argv, flag] of cases) {
      expect(argsError(argv), argv.join(' ')).toContain(flag);
    }
  });

  it('never repeats a value in a message', () => {
    for (const argv of [
      ['--base-url', 'http://private-marker.example.test', '--out', 'a.json'],
      ['--base-url', LOCAL, '--out', '/tmp/private-marker'],
      [...base, '--users', 'private-marker'],
      [...base, '--sample-command=private-marker'],
      [...base, 'private-marker'],
      [...base, '--note', `private-marker${'n'.repeat(200)}`],
    ]) {
      expect(argsError(argv)).not.toContain('private-marker');
    }
  });

  it('needs no file to create or delete accounts, and keeps the sockets under the cap', () => {
    const create = parseLoadArgs(['--base-url', LOCAL, '--create-accounts', '--users', '6']);
    expect(create).toMatchObject({ mode: 'create-accounts', out: null, users: 6, sockets: 30 });
    const remove = parseLoadArgs(['--delete-accounts', '--base-url', `${STAGING}/`]);
    expect(remove).toMatchObject({ mode: 'delete-accounts', baseUrl: STAGING });
  });
});

describe('accounts', () => {
  it('names, pairs and addresses the load accounts', () => {
    expect(loadEmail(1)).toBe('load_01@example.test');
    expect(loadEmail(50)).toBe('load_50@example.test');
    expect(loadHandle(7, 'a3f9')).toBe('load_07_a3f9');
    expect(loadHandle(50, 'a3f9')).toMatch(/^[a-z0-9_]{3,20}$/);
    expect([1, 2, 50].map(partnerOf)).toEqual([2, 1, 49]);
    expect(forwardedAddress(12)).toBe('192.0.2.12');
  });
});

describe('createPool', () => {
  it('never runs more than its limit and settles each promise with its own outcome', async () => {
    const pool = createPool(3);
    const gates: { resolve: (value: number) => void; reject: (error: Error) => void }[] = [];
    let running = 0;
    let most = 0;
    const results = Array.from({ length: 10 }, (_, i) =>
      pool(async () => {
        running += 1;
        most = Math.max(most, running);
        try {
          return await new Promise<number>((resolve, reject) => {
            gates[i] = { resolve, reject };
          });
        } finally {
          running -= 1;
        }
      }),
    );
    const settled = Promise.allSettled(results);
    for (let i = 0; i < 10; i += 1) {
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
      expect(running).toBe(Math.min(3, 10 - i));
      if (i === 4) {
        gates[i]?.reject(new Error('task 4 failed'));
      } else {
        gates[i]?.resolve(i * 10);
      }
    }
    const outcomes = await settled;
    expect(most).toBe(3);
    expect(
      outcomes.map((outcome) =>
        outcome.status === 'fulfilled' ? outcome.value : String(outcome.reason),
      ),
    ).toEqual([0, 10, 20, 30, 'Error: task 4 failed', 50, 60, 70, 80, 90]);
  });
});

describe('laneRate', () => {
  it('fills what the loop sends leave of the target', () => {
    expect(laneRate(20, 0)).toBe(20);
    expect(laneRate(20, 30)).toBe(17);
    expect(laneRate(20, 250)).toBe(0);
  });
});

describe('inRestartWindow', () => {
  const window = { startMs: 300_000, readyMs: 320_000 };
  const inside = (atMs: number): boolean => inRestartWindow(atMs, atMs, window);

  it('runs from the restart to 15 seconds after readiness, both ends included', () => {
    expect(RESTART_SETTLE_MS).toBe(15_000);
    expect([300_000, 335_000].map(inside)).toEqual([true, true]);
    expect([299_999, 335_001].map(inside)).toEqual([false, false]);
  });

  it('holds a request the restart cut off, and has no end while the api is not ready', () => {
    expect(inRestartWindow(299_000, 300_500, window)).toBe(true);
    expect(inRestartWindow(900_000, 900_000, { startMs: 300_000, readyMs: null })).toBe(true);
  });

  it('holds nothing without a restart', () => {
    expect(inRestartWindow(300_000, 300_000, null)).toBe(false);
  });
});

describe('planTiles', () => {
  it('plans each tile once and lets the groups take turns', () => {
    const tiles = planTiles(TILE_VERSION, ['lower48']);
    expect(tiles).toHaveLength(TILE_PLAN_TOTAL);
    expect(new Set(tiles.map(({ path }) => path)).size).toBe(TILE_PLAN_TOTAL);
    expect(new Set(tiles.slice(0, TILE_PERF_GROUPS.length).map(({ group }) => group)).size).toBe(
      TILE_PERF_GROUPS.length,
    );
    expect(tiles[0]?.path).toMatch(/^\/tiles\/[^/]+\/offices\/9\/\d+\/\d+\.mvt$/);
  });
});

const STANDARD_ARGS = [
  ...['--base-url', LOCAL, '--out', '/tmp/run.json'],
  ...['--restart-command', 'restart', '--sample-command', 'count'],
];

function sample(endpoint: EndpointId, serverMs: number | null, more: Partial<Sample> = {}): Sample {
  return {
    endpoint,
    atMs: 1_000,
    serverMs,
    status: endpoint === 'send' ? 201 : 200,
    code: null,
    inRestartWindow: false,
    group: null,
    ...more,
  };
}

const TILE_GROUPS = TILE_PERF_GROUPS.map(({ layer, band }) => `${layer}:${String(band)}`);
const SINGLE_ENDPOINTS: readonly EndpointId[] = [
  'feed.build',
  'feed.page',
  'office',
  'search',
  'list',
  'lookup',
  'lookup.check',
  'send',
  'money',
  'record',
];

/** A standard run in which every rule is met. */
function goodFacts(): RunFacts {
  return {
    config: parseLoadArgs(STANDARD_ARGS),
    actualDurationS: 600,
    samples: [
      ...SINGLE_ENDPOINTS.map((endpoint) => sample(endpoint, 40)),
      ...TILE_GROUPS.map((group) => sample('tile', 40, { group })),
    ],
    frames: [{ atMs: 1_000, ms: 80 }],
    framesMissed: 0,
    excludedFromFrame: 0,
    sends: { loop: 1_800, lane: 10_200 },
    socketSamples: [{ atS: 0, open: 250 }],
    socketCloses: {},
    reconnects: 0,
    restart: {
      startedAtS: 300,
      readyAtS: 310,
      windowEndAtS: 325,
      notObserved: false,
      failed: false,
    },
    connectionSamples: [
      { atS: 240, count: 41, reason: null },
      { atS: 490, count: 41, reason: null },
    ],
    lookup: LOOKUP_POINTS.map(({ id, expect: expected }) => ({
      id,
      expect: expected,
      got: expected === 'outside' ? 'outside_us' : expected,
      attempted: true,
    })),
    tilesExhausted: false,
    tileVersion: TILE_VERSION,
  };
}

function withSamples(...added: Sample[]): RunFacts {
  const facts = goodFacts();
  return { ...facts, samples: [...facts.samples, ...added] };
}

/** The facts with an endpoint's samples replaced by the one given. */
function replacing(replacement: Sample): RunFacts {
  const facts = goodFacts();
  return {
    ...facts,
    samples: [
      ...facts.samples.filter(
        ({ endpoint, group }) => endpoint !== replacement.endpoint || group !== replacement.group,
      ),
      replacement,
    ],
  };
}

function withPoint(id: string, change: { got?: string | null; attempted?: boolean }): RunFacts {
  const facts = goodFacts();
  return {
    ...facts,
    lookup: facts.lookup.map((point) => (point.id === id ? { ...point, ...change } : point)),
  };
}

const PASSED = { standard: true, valid: true, pass: true, reasons: [] };
const missed = (...reasons: string[]) => ({ standard: true, valid: true, pass: false, reasons });
const invalid = (...reasons: string[]) => ({ standard: true, valid: false, pass: true, reasons });

describe('the pass rule', () => {
  it('passes a run that meets every item', () => {
    expect(evaluateRun(goodFacts())).toEqual(PASSED);
  });

  it('holds each budget strictly under its target', () => {
    const cases: [Sample, string][] = [
      [sample('feed.build', 300), 'BUD-api-feed:300'],
      [sample('office', 150), 'BUD-api-office:150'],
      [sample('search', 250), 'BUD-api-explore:250'],
      [sample('list', 251.5), 'BUD-api-explore:251.5'],
      [sample('lookup', 100), 'BUD-api-lookup:100'],
      [sample('tile', 150, { group: 'mask:2' }), 'BUD-tile-uncached:150'],
      [sample('send', 250), 'BUD-load-messages:250'],
      [sample('money', 250), 'PC12C-39:250'],
      [sample('record', 260), 'PC12C-39:260'],
    ];
    for (const [value, reason] of cases) {
      expect(evaluateRun(replacing(value))).toEqual(missed(reason));
      const under = { ...value, serverMs: (value.serverMs ?? 0) - 15 };
      expect(evaluateRun(replacing(under)), reason).toEqual(PASSED);
    }
  });

  it('misses a budget with no sample', () => {
    const facts = goodFacts();
    const without = (endpoint: EndpointId, group: string | null = null): RunFacts => ({
      ...facts,
      samples: facts.samples.filter((one) => one.endpoint !== endpoint || one.group !== group),
    });
    expect(evaluateRun(without('feed.build'))).toEqual(missed('BUD-api-feed:none'));
    expect(evaluateRun(without('search'))).toEqual(missed('BUD-api-explore:none'));
    expect(evaluateRun(without('tile', 'offices:p'))).toEqual(missed('BUD-tile-uncached:none'));
    expect(evaluateRun({ ...facts, frames: [] })).toEqual(missed('commit-to-frame:none'));
  });

  it('takes commit-to-frame up to one second', () => {
    const at = (ms: number) => evaluateRun({ ...goodFacts(), frames: [{ atMs: 0, ms }] });
    expect(at(1_000)).toEqual(PASSED);
    expect(at(1_001)).toEqual(missed('commit-to-frame:1001'));
  });

  it('keeps every connection sample under 80', () => {
    const at = (count: number) =>
      evaluateRun({
        ...goodFacts(),
        connectionSamples: [
          { atS: 240, count: 41, reason: null },
          { atS: 490, count, reason: null },
        ],
      });
    expect(at(79)).toEqual(PASSED);
    expect(at(80)).toEqual(missed('connections:80'));
  });

  it('excuses only refusals, and only inside the restart window', () => {
    const inside = { inRestartWindow: true };
    const internal = { status: 500, code: 'internal' };
    const unavailable = { status: 503, code: 'unavailable' };
    const network = { status: 'network' as const };
    expect(evaluateRun(withSamples(sample('office', 1, internal)))).toEqual(missed('5xx:office:1'));
    expect(evaluateRun(withSamples(sample('office', 1, { ...unavailable, ...inside })))).toEqual(
      PASSED,
    );
    expect(evaluateRun(withSamples(sample('office', 1, unavailable)))).toEqual(
      missed('5xx:office:1'),
    );
    expect(evaluateRun(withSamples(sample('office', 1, { ...internal, ...inside })))).toEqual(
      missed('5xx:office:1'),
    );
    expect(evaluateRun(withSamples(sample('send', null, { ...network, ...inside })))).toEqual(
      PASSED,
    );
    expect(
      evaluateRun(withSamples(sample('send', null, network), sample('send', null, network))),
    ).toEqual(missed('network:send:2'));
  });

  it('fails a point that resolves elsewhere', () => {
    expect(evaluateRun(withPoint('intpt-ak', { got: 'WA' }))).toEqual(missed('point:intpt-ak'));
    expect(evaluateRun(withPoint('offshore-gulf', { got: 'LA' }))).toEqual(
      missed('point:offshore-gulf'),
    );
  });

  it('leaves a person route without a page unmeasured instead of failing it', () => {
    const facts = goodFacts();
    const absent: RunFacts = {
      ...facts,
      samples: [
        ...facts.samples.filter(({ endpoint }) => endpoint !== 'money' && endpoint !== 'record'),
        sample('money', 2, { status: 404, code: 'not_found' }),
        sample('record', 2, { status: 404, code: 'not_found' }),
      ],
    };
    expect(evaluateRun(absent)).toEqual(PASSED);
    const record = buildRunRecord(absent, META);
    expect(record.budgets.map(({ id }) => id)).not.toContain('PC12C-39');
    expect(record.notes.filter((note) => note.includes('not measured'))).toHaveLength(2);
  });
});

describe('validity', () => {
  it('is lost when the load was not applied', () => {
    const facts = goodFacts();
    const { restart } = facts;
    if (restart === null) {
      throw new Error('the facts hold a restart');
    }
    const limited = { status: 429, code: 'rate_limited' };
    const cases: [RunFacts, string][] = [
      [withSamples(sample('search', 1, limited)), 'rate_limited:search'],
      [
        withSamples(sample('search', 1, { ...limited, inRestartWindow: true })),
        'rate_limited:search',
      ],
      [
        withSamples(sample('feed.page', 1, { status: 409, code: 'snapshot_expired' })),
        'unexpected:feed.page:409:snapshot_expired',
      ],
      [{ ...facts, sends: { loop: 1_800, lane: 9_540 } }, 'send_rate'],
      [{ ...facts, socketSamples: [{ atS: 0, open: 237 }] }, 'sockets_open'],
      [{ ...facts, socketCloses: { '4409': 1 } }, 'socket_4409'],
      [{ ...facts, restart: { ...restart, notObserved: true } }, 'restart_not_observed'],
      [{ ...facts, restart: { ...restart, failed: true } }, 'restart_not_observed'],
      [{ ...facts, restart: null }, 'restart_not_observed'],
      [
        {
          ...facts,
          connectionSamples: [
            { atS: 240, count: null, reason: 'command_failed' },
            { atS: 490, count: 41, reason: null },
          ],
        },
        'sample_missing',
      ],
      [{ ...facts, connectionSamples: [{ atS: 400, count: 41, reason: null }] }, 'sample_missing'],
      [{ ...facts, tilesExhausted: true }, 'tiles_exhausted'],
      [withPoint('intpt-hi', { got: null, attempted: false }), 'point_not_attempted:intpt-hi'],
    ];
    for (const [changed, reason] of cases) {
      expect(evaluateRun(changed), reason).toEqual(invalid(reason));
    }
  });

  it('accepts a mean of 19 sends a second and 238 open sockets', () => {
    expect(
      evaluateRun({
        ...goodFacts(),
        sends: { loop: 1_800, lane: 9_600 },
        socketSamples: [
          { atS: 0, open: 238 },
          { atS: 10, open: 0 },
          { atS: 20, open: 250 },
        ],
      }),
    ).toEqual(PASSED);
  });

  it('marks a run with other settings as not standard', () => {
    for (const more of [
      ['--users', '48', '--sockets', '240'],
      ['--duration-s', '900'],
      ['--restart-at-s', '240'],
    ]) {
      const config = parseLoadArgs([...STANDARD_ARGS, ...more]);
      expect(evaluateRun({ ...goodFacts(), config }).standard, more.join(' ')).toBe(false);
    }
    const config = parseLoadArgs(STANDARD_ARGS.slice(0, 4));
    expect(evaluateRun({ ...goodFacts(), config }).reasons).toEqual(['not_standard']);
  });
});

const META: RunMeta = {
  date: '2027-01-15T12:00:00.000Z',
  gitSha: 'f'.repeat(40),
  environment: 'local',
  device: { kind: 'host', model: 'fixture', cpu: 'fixture', memoryGb: 1 },
  notes: ['a note'],
};

function budgetRecord(facts: RunFacts, id: string): BudgetRecord {
  const found = buildBudgetRecords(facts, META).find(({ budget }) => budget === id);
  if (found === undefined) {
    throw new Error(`no record for ${id}`);
  }
  return found;
}

describe('budget records', () => {
  const upTo = (n: number, endpoint: EndpointId): RunFacts => {
    const facts = goodFacts();
    return {
      ...facts,
      samples: [
        ...facts.samples.filter((one) => one.endpoint !== endpoint),
        ...Array.from({ length: n }, (_, i) => sample(endpoint, n - i)),
      ],
    };
  };

  it('takes the nearest rank', () => {
    expect(budgetRecord(upTo(74, 'lookup'), 'BUD-api-lookup').statistic).toEqual({
      kind: 'nearest-rank p95',
      valueMs: 71,
    });
    expect(budgetRecord(upTo(20, 'lookup'), 'BUD-api-lookup').statistic.valueMs).toBe(19);
  });

  it('judges a budget with parts by its largest part', () => {
    const explore = budgetRecord(upTo(100, 'list'), 'BUD-api-explore');
    expect(explore.statistic.valueMs).toBe(95);
    expect(Object.keys(explore.parts ?? {})).toEqual(['search', 'list']);
    expect(explore.samples).toHaveLength(101);
    expect(explore.samples[0]).toBe(40);
    const tiles = budgetRecord(goodFacts(), 'BUD-tile-uncached');
    expect(Object.keys(tiles.parts ?? {})).toEqual(TILE_GROUPS);
  });

  it('keeps the send times apart from the commit-to-frame part', () => {
    const facts = { ...goodFacts(), frames: [{ atMs: 0, ms: 1_200 }] };
    const messages = budgetRecord(facts, 'BUD-load-messages');
    expect(messages).toMatchObject({
      samples: [40],
      statistic: { valueMs: 40 },
      target: { lt: 250, unit: 'ms' },
      parts: {
        send: { sampleSize: 1, samples: [40], p95Ms: 40 },
        commitToFrame: {
          samples: [1_200],
          p95Ms: 1_200,
          target: { lte: 1_000, unit: 'ms' },
          pass: false,
        },
      },
    });
  });
});

/** Time that moves only when every pending step has run and something sleeps. */
class FakeClock {
  now = START;
  readonly slept: number[] = [];
  private timers: { at: number; wake: () => void }[] = [];

  sleep = (ms: number): Promise<void> => {
    this.slept.push(ms);
    return new Promise((resolve) => {
      const at = this.now + ms;
      let low = 0;
      let high = this.timers.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if ((this.timers[middle]?.at ?? 0) > at) {
          low = middle + 1;
        } else {
          high = middle;
        }
      }
      this.timers.splice(low, 0, { at, wake: resolve });
    });
  };

  async drive<T>(work: Promise<T>): Promise<T> {
    const state = { settled: false };
    const mark = (): void => {
      state.settled = true;
    };
    work.then(mark, mark);
    for (let idle = 0; !state.settled && idle < 1_000;) {
      await new Promise((resolve) => {
        setImmediate(resolve);
      });
      const next = this.timers.pop();
      if (next === undefined) {
        idle += 1;
        continue;
      }
      idle = 0;
      this.now = Math.max(this.now, next.at);
      next.wake();
    }
    if (!state.settled) {
      throw new Error('nothing is left to wait for');
    }
    return work;
  }
}

type Seen = { method: string; path: string; headers: Headers; body: unknown; atMs: number };
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };
type Override = (request: Seen, account: number | null) => Reply | 'network' | null;

const reply = (status: number, code: string, headers: Record<string, string> = {}): Reply => ({
  status,
  body: { error: { code } },
  headers,
});

type FakeOptions = {
  override?: Override;
  /** The accounts that exist and have finished onboarding; all of them when absent. */
  existing?: (index: number) => boolean;
  /** A restart that leaves the API as it was. */
  quietRestart?: boolean;
  env?: Readonly<Record<string, string | undefined>>;
};

/** The API, its sockets and the operator's commands, answering in process on a fake clock. */
class FakeStack {
  readonly clock = new FakeClock();
  readonly requests: Seen[] = [];
  readonly printed: string[] = [];
  readonly files = new Map<string, string>();
  readonly commands: { command: string; env: Readonly<Record<string, string>>; atMs: number }[] =
    [];
  readonly socketHeaders: Readonly<Record<string, string>>[] = [];
  readyFailures = 0;
  readyCommandFailures = 2;
  private readonly options: FakeOptions;
  private readonly steps = new Map<number, string>();
  private readonly located = new Map<number, string>();
  private readonly sockets: {
    index: number;
    open: boolean;
    text: ((t: string) => void)[];
    close: (code: number) => void;
  }[] = [];
  private ids = 0;

  constructor(options: FakeOptions = {}) {
    this.options = options;
  }

  private stepOf(index: number): string {
    return this.steps.get(index) ?? 'done';
  }

  private exists(index: number): boolean {
    return this.steps.has(index) || (this.options.existing?.(index) ?? true);
  }

  private answer(request: Seen, account: number | null): Reply {
    const { method } = request;
    const url = new URL(request.path, LOCAL);
    const path = url.pathname;
    const ok = (body: unknown): Reply => ({ status: 200, body });
    if (path === '/readyz') {
      this.readyFailures -= 1;
      return this.readyFailures >= 0 ? { status: 503 } : ok({});
    }
    if (path === '/v1/map/meta') return ok({ tileVersion: TILE_VERSION });
    if (path === '/v1/coverage') return ok({ areas: ['lower48'] });
    if (path.startsWith('/tiles/')) return { status: this.requests.length % 7 === 0 ? 204 : 200 };
    if (path === '/v1/auth/email/start') {
      const { email } = request.body as { email: string }; // the script's own request body
      return ok({ pendingToken: `pending-${String(Number(email.slice(5, 7)))}` });
    }
    if (path === '/v1/auth/email/verify') {
      const body = request.body as { pendingToken: string; code: string; signup?: object }; // as above
      const index = Number(body.pendingToken.slice('pending-'.length));
      if (body.code !== CODE) return reply(422, 'code_invalid');
      if (!this.exists(index)) {
        if (body.signup === undefined) return reply(422, 'signup_details_required');
        this.steps.set(index, 'photo');
      }
      return ok({ token: `${TOKEN}_${String(index)}` });
    }
    if (account === null) return reply(401, 'unauthenticated');
    const next = (step: string): Reply => {
      this.steps.set(account, step);
      return ok({});
    };
    if (path === '/v1/me' && method === 'DELETE') return { status: 202, body: {} };
    if (path === '/v1/me') {
      return ok({ id: `user-${String(account)}`, onboardingStep: this.stepOf(account) });
    }
    if (path === '/v1/me/onboarding/skip') return next('handle');
    if (path === '/v1/me/handle') return next('issues');
    if (path === '/v1/me/issues') return next('location');
    if (path === '/v1/issues') {
      return ok({ items: [6, 5, 4, 3, 2, 1].map((n) => ({ id: `issue-${String(n)}`, sort: n })) });
    }
    if (path === '/v1/me/location') {
      const { lat, lng } = request.body as { lat: number; lng: number }; // as above
      const point = LOOKUP_POINTS.find((one) => one.lat === lat && one.lng === lng);
      if (this.stepOf(account) === 'location') this.steps.set(account, 'done');
      if (point === undefined || point.expect === 'outside') return reply(422, 'outside_us');
      this.located.set(account, point.expect);
      return ok({ outcome: 'matched' });
    }
    if (/^\/v1\/users\/user-\d+\/follow$/.test(path)) return ok({});
    if (path === '/v1/conversations') {
      return { status: 201, body: { conversation: { id: 'pair', state: 'active' } } };
    }
    if (path === '/v1/conversations/pair/messages') {
      const { id } = request.body as { id: string }; // as above
      void this.clock.sleep(50).then(() => {
        this.frame(account, id);
        this.frame(partnerOf(account), id);
      });
      return { status: 201, body: {} };
    }
    if (path === '/v1/feed') {
      return ok({ items: Array.from({ length: 12 }, () => ({})), nextCursor: 'cursor-marker' });
    }
    if (path === '/v1/search') return ok({ items: [] });
    if (path === '/v1/offices' && url.searchParams.get('scope') === 'mine') {
      return ok({ items: [{ state: this.located.get(account) }], nextCursor: null });
    }
    if (path === '/v1/offices') {
      const from = url.searchParams.has('cursor') ? 50 : 0;
      const items = Array.from({ length: 50 }, (_, i) => ({ slug: `${SLUG}-${String(from + i)}` }));
      return ok({ items, nextCursor: from === 0 ? 'page-2' : null });
    }
    if (path.startsWith('/v1/offices/')) {
      return ok({ officeholders: [{ person: { id: `person-${path.slice(-1)}` } }] });
    }
    if (/^\/v1\/people\/person-\d\/(money|record)$/.test(path)) return ok({});
    throw new Error(`the fake has no route for ${method} ${path}`);
  }

  private frame(index: number, messageId: string): void {
    for (const socket of this.sockets) {
      if (socket.index === index && socket.open) {
        for (const text of socket.text) {
          text(JSON.stringify({ type: 'message', conversationId: 'pair', messageId }));
        }
      }
    }
  }

  private closeSockets(code: number): void {
    for (const socket of this.sockets.filter(({ open }) => open)) {
      socket.close(code);
    }
  }

  readonly fetch = ((input: string, init: RequestInit = {}): Promise<Response> => {
    const headers = new Headers(init.headers);
    const token = /_(\d+)$/.exec(headers.get('Authorization') ?? '')?.[1];
    const account = token === undefined ? null : Number(token);
    const url = new URL(input);
    const request: Seen = {
      method: init.method ?? 'GET',
      path: `${url.pathname}${url.search}`,
      headers,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
      atMs: this.clock.now - START,
    };
    this.requests.push(request);
    const answer = this.options.override?.(request, account) ?? this.answer(request, account);
    if (answer === 'network') {
      return Promise.reject(new TypeError('fetch failed'));
    }
    return Promise.resolve(
      new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
        status: answer.status,
        headers: {
          'Content-Type': 'application/json',
          'Server-Timing': 'app;dur=42',
          ...answer.headers,
        },
      }),
    );
  }) as typeof fetch; // the script passes a string and an init object only

  private readonly openSocket = (
    _url: string,
    headers: Readonly<Record<string, string>>,
  ): SocketLike => {
    this.socketHeaders.push(headers);
    const opened: (() => void)[] = [];
    const closed: ((code: number) => void)[] = [];
    const socket = {
      index: Number(/_(\d+)$/.exec(headers.Authorization ?? '')?.[1]),
      open: false,
      text: [] as ((t: string) => void)[],
      close: (code: number) => {
        socket.open = false;
        for (const cb of closed) cb(code);
      },
    };
    this.sockets.push(socket);
    void this.clock.sleep(5).then(() => {
      socket.open = true;
      for (const cb of opened) cb();
    });
    return {
      isOpen: () => socket.open,
      close: socket.close,
      onOpen: (cb) => opened.push(cb),
      onText: (cb) => socket.text.push(cb),
      onClose: (cb) => closed.push(cb),
    };
  };

  private readonly exec: LoadDeps['exec'] = (command, env) => {
    this.commands.push({ command, env, atMs: this.clock.now - START });
    if (command === 'restart' && this.options.quietRestart !== true) {
      this.readyFailures = 2;
      this.closeSockets(1001);
    }
    if (command === 'ready') {
      this.readyCommandFailures -= 1;
      return Promise.resolve({ code: this.readyCommandFailures >= 0 ? 1 : 0, stdout: '' });
    }
    return Promise.resolve({ code: 0, stdout: command === 'count' ? '41\n' : 'private-marker' });
  };

  run(argv: readonly string[]): Promise<number> {
    const random = mulberry32(7);
    return this.clock.drive(
      main(argv, {
        fetch: this.fetch,
        openSocket: this.openSocket,
        nowMs: () => this.clock.now,
        sleep: this.clock.sleep,
        random,
        newId: () => `message-${String((this.ids += 1))}`,
        exec: this.exec,
        env: this.options.env ?? { PERF_REVIEW_CODE: CODE },
        writeFile: (path, text) => {
          this.files.set(path, text);
          return Promise.resolve();
        },
        print: (line) => {
          this.printed.push(line);
        },
        gitSha: () => META.gitSha,
        device: () => META.device,
      }),
    );
  }

  record(path = '/tmp/run.json'): LoadRunRecord {
    return JSON.parse(this.files.get(path) ?? 'null') as LoadRunRecord; // written by the script
  }

  to(prefix: string): Seen[] {
    return this.requests.filter(({ path }) => path.startsWith(prefix));
  }
}

const SHORT = [
  ...['--duration-s', '61', '--users', '2', '--sockets', '2', '--sends-per-second', '2'],
  ...['--out', '/tmp/run.json'],
];

const wholeRun = (() => {
  let made: Promise<{ stack: FakeStack; code: number }> | null = null;
  return (): Promise<{ stack: FakeStack; code: number }> => {
    made ??= (async () => {
      const stack = new FakeStack({ existing: () => false });
      const code = await stack.run([
        ...['--base-url', LOCAL, '--duration-s', '600', '--users', '4', '--sockets', '20'],
        ...['--restart-at-s', '300', '--restart-command', 'restart', '--sample-command', 'count'],
        ...[
          '--sample-every-s',
          '10',
          '--out',
          '/tmp/run.json',
          '--budget-out',
          '/tmp/{budget}.json',
        ],
      ]);
      return { stack, code };
    })();
    return made;
  };
})();

describe('a whole run on fakes', () => {
  it(
    'writes the run record and the budget records of a run that only lacks the standard size',
    async () => {
      const { stack, code } = await wholeRun();
      const record = stack.record();
      expect(record.reasons).toEqual(['not_standard']);
      expect(code).toBe(1);
      expect(Object.keys(record)).toEqual([
        ...['test', 'date', 'gitSha', 'environment', 'device', 'standard', 'valid', 'pass'],
        ...['reasons', 'config', 'tileVersion', 'endpoints', 'budgets', 'tiles', 'messages'],
        ...['sockets', 'lookup', 'restart', 'connections', 'notes'],
      ]);
      expect([...stack.files.keys()].sort()).toEqual([
        '/tmp/BUD-api-explore.json',
        '/tmp/BUD-api-feed.json',
        '/tmp/BUD-api-lookup.json',
        '/tmp/BUD-api-office.json',
        '/tmp/BUD-load-messages.json',
        '/tmp/BUD-tile-uncached.json',
        '/tmp/PC12C-39.json',
        '/tmp/run.json',
      ]);
      expect(record.budgets.map(({ p95Ms }) => p95Ms)).toEqual(record.budgets.map(() => 42));
      expect(record.lookup).toMatchObject({ points: 74, asExpected: 74 });
      expect(stack.printed.at(-1)).toBe('TEST-load: miss (not_standard)');
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'samples the connections from a minute before the restart to three minutes after readiness',
    async () => {
      const { stack } = await wholeRun();
      const { restart, connections, sockets } = stack.record();
      const readyAtS = restart?.readyAtS ?? 0;
      expect(restart).toMatchObject({ startedAtS: 300, failed: false, notObserved: false });
      expect(readyAtS).toBeGreaterThan(300);
      expect(restart?.windowEndAtS).toBeCloseTo(readyAtS + 15, 3);
      const samples = connections?.samples ?? [];
      expect(samples[0]?.atS).toBe(240);
      expect(samples.at(-1)?.atS).toBeGreaterThanOrEqual(readyAtS + 180);
      expect(samples.at(-1)?.atS).toBeLessThan(readyAtS + 190);
      expect(new Set(samples.map(({ count }) => count))).toEqual(new Set([41]));
      expect(sockets).toMatchObject({ closes: { '1001': 20 }, reconnects: 20, medianOpen: 20 });
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'keeps the send rate, times each frame and builds a feed every 31 seconds at most',
    async () => {
      const { stack } = await wholeRun();
      const { messages, endpoints } = stack.record();
      expect(messages.sendsPerSecondMean).toBeGreaterThan(19.5);
      expect(messages.sendsPerSecondMean).toBeLessThan(20.5);
      expect(messages).toMatchObject({ frameP95Ms: 50, framesMissed: 0 });
      expect(messages.loopSends).toBeGreaterThan(0);
      expect(messages.excludedFromFrame).toBeGreaterThan(0);
      expect(endpoints['feed.build'].requests).toBeLessThanOrEqual(4 * 20);
      const builds = stack
        .to('/v1/feed?refresh=1')
        .filter(({ headers }) => (headers.get('Authorization') ?? '').endsWith('_1'));
      const gaps = builds.slice(1).map(({ atMs }, i) => atMs - (builds[i]?.atMs ?? 0));
      expect(gaps.length).toBeGreaterThan(5);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(31_000);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'requests each tile once, without a session',
    async () => {
      const { stack } = await wholeRun();
      const tiles = stack.to('/tiles/');
      expect(tiles.length).toBeGreaterThan(100);
      expect(new Set(tiles.map(({ path }) => path)).size).toBe(tiles.length);
      expect(tiles.some(({ headers }) => headers.has('Authorization'))).toBe(false);
      expect(stack.to('/v1/').every(({ headers }) => headers.has('X-OS-Client'))).toBe(true);
      expect(stack.requests.some(({ headers }) => headers.has('Origin'))).toBe(false);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'puts nothing private into a printed line or a file',
    async () => {
      const { stack } = await wholeRun();
      const output = [...stack.printed, ...stack.files.values()].join('\n');
      const latitudes = LOOKUP_POINTS.map(({ lat }) => String(lat)).filter((text) =>
        /\.\d{4,}$/.test(text),
      );
      expect(latitudes.length).toBeGreaterThan(40);
      for (const secret of [
        ...[CODE, TOKEN, '@example.test', SLUG, 'load_0', 'user-', 'person-', 'message-'],
        ...['private-marker', 'cursor-marker', 'Load test', '192.0.2.'],
        ...PERF_SEARCH_QUESTIONS,
        ...latitudes,
      ]) {
        expect(output.includes(secret), secret).toBe(false);
      }
    },
    RUN_TIMEOUT_MS,
  );
});

describe('the restart', () => {
  const RESTARTED = [
    ...['--base-url', LOCAL, '--duration-s', '61', '--users', '2', '--sockets', '2'],
    ...['--sends-per-second', '2', '--out', '/tmp/run.json', '--restart-at-s', '60'],
    ...['--restart-command', 'restart', '--sample-command', 'count'],
  ];

  it(
    'gives the ready command the time the restart command got',
    async () => {
      const stack = new FakeStack();
      await stack.run([...RESTARTED, '--ready-command', 'ready']);
      const restarts = stack.commands.filter(({ command }) => command === 'restart');
      const readies = stack.commands.filter(({ command }) => command === 'ready');
      expect(restarts).toHaveLength(1);
      expect(readies).toHaveLength(3);
      const at = restarts[0]?.env.LOAD_RESTART_AT ?? '';
      expect(Date.parse(at) - START).toBe(restarts[0]?.atMs);
      expect(readies.map(({ env }) => env.LOAD_RESTART_AT)).toEqual([at, at, at]);
      expect(stack.record().restart?.readyAtS).toBe(70);
      // The run went on until the sampling ended.
      expect(stack.record().config).toMatchObject({ durationS: 61 });
      expect(stack.record().config.actualDurationS).toBeGreaterThanOrEqual(250);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'is not observed when readiness never failed, and the run decides nothing',
    async () => {
      const stack = new FakeStack({ quietRestart: true });
      expect(await stack.run(RESTARTED)).toBe(3);
      expect(stack.record().restart).toMatchObject({ readyAtS: 120, notObserved: true });
      expect(stack.record().reasons).toContain('restart_not_observed');
      expect(stack.printed.at(-1)).toMatch(/^TEST-load: invalid/);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'counts refusals inside its window apart and asks a cut-off point again',
    async () => {
      const base = START;
      const stack: FakeStack = new FakeStack({
        override: ({ path }) => {
          const restarted = stack.commands.find(({ command }) => command === 'restart');
          const now = stack.clock.now - base;
          if (restarted === undefined || now > restarted.atMs + 5_000 || path === '/readyz') {
            return null;
          }
          return path.startsWith('/v1/me/location') ? 'network' : reply(503, 'unavailable');
        },
      });
      // Point 8 starts 62.6 seconds into the run, 2.6 seconds after the restart.
      await stack.run([...RESTARTED.slice(0, 2), '--duration-s', '700', ...RESTARTED.slice(4)]);
      const record = stack.record();
      expect(record.reasons).toEqual(['not_standard']);
      expect(record.endpoints.lookup).toMatchObject({
        requests: 75,
        excludedInWindow: 1,
        status: { network: 1 },
      });
      expect(record.lookup.asExpected).toBe(74);
      expect(record.endpoints.send.excludedInWindow).toBeGreaterThan(0);
      expect(record.endpoints.send.codes).toEqual({
        unavailable: record.endpoints.send.excludedInWindow,
      });
    },
    RUN_TIMEOUT_MS,
  );
});

describe('requests', () => {
  it(
    'carry the documentation address in a local run',
    async () => {
      const { stack } = await wholeRun();
      const third = stack.requests.filter(({ headers }) =>
        (headers.get('Authorization') ?? '').endsWith('_3'),
      );
      expect(third.length).toBeGreaterThan(100);
      expect(new Set(third.map(({ headers }) => headers.get('X-Real-IP')))).toEqual(
        new Set(['192.0.2.3']),
      );
      const signIns = stack
        .to('/v1/auth/email/start')
        .map(({ headers }) => headers.get('X-Real-IP'));
      expect(signIns.sort()).toEqual([1, 2, 3, 4].map(forwardedAddress));
      expect(stack.socketHeaders.every((headers) => 'X-Real-IP' in headers)).toBe(true);
    },
    RUN_TIMEOUT_MS,
  );

  it(
    'carry no address against staging',
    async () => {
      const stack = new FakeStack();
      await stack.run(['--base-url', STAGING, ...SHORT]);
      expect(stack.record().environment).toBe('staging');
      expect(stack.requests.some(({ headers }) => headers.has('X-Real-IP'))).toBe(false);
      expect(stack.socketHeaders.some((headers) => 'X-Real-IP' in headers)).toBe(false);
    },
    RUN_TIMEOUT_MS,
  );

  it('stop the run when the answers carry no server time', async () => {
    const stack = new FakeStack({
      override: ({ path }) =>
        path.startsWith('/v1/search') ? { status: 200, headers: { 'Server-Timing': '' } } : null,
    });
    expect(await stack.run(['--base-url', LOCAL, ...SHORT])).toBe(4);
    expect(stack.printed.at(-1)).toBe('responses carry no Server-Timing');
    expect(stack.files.size).toBe(0);
  });

  it('are not made without the review code', async () => {
    for (const env of [{}, { PERF_REVIEW_CODE: '48291' }]) {
      const stack = new FakeStack({ env });
      expect(await stack.run(['--base-url', LOCAL, ...SHORT])).toBe(4);
      expect(stack.printed).toEqual(['PERF_REVIEW_CODE is not set']);
      expect(stack.requests).toHaveLength(0);
    }
  });

  it('are not made with bad arguments', async () => {
    const stack = new FakeStack();
    expect(await stack.run([])).toBe(2);
    expect(stack.printed[0]).toMatch(/--base-url.*--out/);
    expect(stack.requests).toHaveLength(0);
  });
});

describe('the sign-in', () => {
  const points = ['--check-points-only', '--base-url', LOCAL, '--out', '/tmp/p.json'];

  it('waits for the sign-in limit and tries again', async () => {
    let limited = 0;
    const stack = new FakeStack({
      override: ({ path, headers }) =>
        path === '/v1/auth/email/start' &&
        headers.get('X-Real-IP') === '192.0.2.1' &&
        (limited += 1) === 1
          ? reply(429, 'rate_limited', { 'Retry-After': '2' })
          : null,
    });
    expect(await stack.run([...points, '--users', '2'])).toBe(0);
    expect(limited).toBe(2);
    expect(stack.clock.slept[0]).toBe(3_000);
    expect(stack.printed).toContain('setup: waiting 3 s for the sign-in limit');
  });

  it('stops at any other limit', async () => {
    const stack = new FakeStack({
      override: ({ path }) => (path === '/v1/me' ? reply(429, 'rate_limited') : null),
    });
    expect(await stack.run([...points, '--users', '2'])).toBe(4);
    expect(stack.printed.at(-1)).toMatch(
      /^setup failed: account \d GET \/v1\/me answered 429 rate_limited$/,
    );
    expect(stack.clock.slept).toEqual([]);
  });

  it('names a refused account by its index only', async () => {
    const stack = new FakeStack({
      override: ({ path, headers }) =>
        path === '/v1/auth/email/verify' && headers.get('X-Real-IP') === '192.0.2.2'
          ? reply(403, 'account_deleting')
          : null,
    });
    expect(await stack.run([...points, '--users', '2'])).toBe(4);
    expect(stack.printed.at(-1)).toBe(
      'setup failed: account 2 sign-in answered 403 account_deleting',
    );
  });

  it('gives a new account its home state, its issues and its home point', async () => {
    const stack = new FakeStack({
      existing: () => false,
      override: ({ path, body }) => {
        const { signup } = (body ?? {}) as { signup?: { state?: string } }; // the script's own body
        return path === '/v1/auth/email/verify' && signup !== undefined && !('state' in signup)
          ? {
              status: 400,
              body: { error: { code: 'invalid_request', fields: { 'signup.state': 'required' } } },
            }
          : null;
      },
    });
    expect(await stack.run(['--create-accounts', '--base-url', LOCAL, '--users', '2'])).toBe(0);
    const signup = stack.to('/v1/auth/email/verify')[2]?.body;
    expect(signup).toMatchObject({ signup: { state: 'AK', age: { method: 'none' } } });
    expect(stack.to('/v1/me/issues')[0]?.body).toEqual({
      issues: [1, 2, 3, 4, 5].map((n) => ({ issueId: `issue-${String(n)}`, starred: n <= 2 })),
    });
    expect(stack.to('/v1/me/location').map(({ body }) => body)).toEqual(
      LOOKUP_POINTS.slice(0, 2).map(({ lat, lng }) => ({ lat, lng, precision: 'exact' })),
    );
  });

  it('takes another tag when a handle is held', async () => {
    let refused = 0;
    const stack = new FakeStack({
      existing: () => false,
      override: ({ path }) =>
        path === '/v1/me/handle' && (refused += 1) <= 3 ? reply(409, 'handle_taken') : null,
    });
    const argv = ['--create-accounts', '--base-url', LOCAL, '--users', '2'];
    expect(await stack.run(argv)).toBe(0);
    const handles = stack
      .to('/v1/me/handle')
      .map(({ body }) => (body as { handle: string }).handle); // as above
    expect(new Set(handles.slice(0, 4)).size).toBe(4);
    expect(handles[0]).toMatch(/^load_01_[0-9a-f]{4}$/);

    const held = new FakeStack({
      existing: () => false,
      override: ({ path }) => (path === '/v1/me/handle' ? reply(409, 'handle_taken') : null),
    });
    expect(await held.run(argv)).toBe(4);
    expect(held.to('/v1/me/handle')).toHaveLength(4);
  });
});

describe('the sign-up limit', () => {
  /** Accounts 1 and 2 can be created; the third sign-up of the day is refused. */
  const limited = (): FakeStack =>
    new FakeStack({
      existing: () => false,
      override: ({ path, body, headers }) =>
        path === '/v1/auth/email/verify' &&
        headers.get('X-Real-IP') === '192.0.2.3' &&
        typeof body === 'object' &&
        body !== null &&
        'signup' in body
          ? reply(429, 'signup_limit_reached', { 'Retry-After': '36000' })
          : null,
    });

  it('stops a run and is never waited on', async () => {
    const stack = limited();
    expect(await stack.run(['--base-url', LOCAL, '--out', '/tmp/run.json', '--users', '6'])).toBe(
      4,
    );
    expect(stack.printed.at(-1)).toBe(
      'setup failed: account 3 is new and the sign-up limit is reached; create the accounts first with --create-accounts',
    );
    expect(stack.clock.now - START).toBeLessThan(60_000);
  });

  it('ends the day of --create-accounts at the account it met', async () => {
    const stack = limited();
    const argv = ['--create-accounts', '--first-account', '1', '--users', '6', '--base-url', LOCAL];
    expect(await stack.run(argv)).toBe(0);
    expect(stack.printed).toEqual([
      'created 2, existing 0; sign-up limit reached at account 3: run again after 00:00 UTC with --first-account 3',
    ]);
    const emails = stack.to('/v1/auth/email/start').map(({ body }) => body);
    expect(emails).toEqual([1, 2, 3].map((index) => ({ email: loadEmail(index) })));
    expect(stack.files.size).toBe(0);
  });

  it('does not matter to accounts that exist', async () => {
    const stack = new FakeStack();
    const argv = ['--create-accounts', '--first-account', '3', '--users', '4', '--base-url', LOCAL];
    expect(await stack.run(argv)).toBe(0);
    expect(stack.printed).toEqual(['created 0, existing 2; accounts 3 to 4 exist']);
  });
});

describe('--check-points-only', () => {
  const argv = [
    ...['--check-points-only', '--base-url', LOCAL, '--out', '/tmp/points.json'],
    ...['--users', '4'],
  ];

  it('looks every point up in order, 7 seconds apart for one account', async () => {
    const stack = new FakeStack();
    expect(await stack.run(argv)).toBe(0);
    const written = JSON.parse(stack.files.get('/tmp/points.json') ?? '') as {
      asExpected: number;
      results: { id: string }[];
    }; // written by the script
    expect(Object.keys(written)).toEqual([
      ...['test', 'date', 'gitSha', 'environment', 'asExpected', 'results'],
    ]);
    expect(written.asExpected).toBe(74);
    expect(written.results.map(({ id }) => id)).toEqual(LOOKUP_POINTS.map(({ id }) => id));
    const first = stack
      .to('/v1/me/location')
      .filter(({ headers }) => headers.get('X-Real-IP') === '192.0.2.1')
      .map(({ atMs }) => atMs);
    expect(first).toHaveLength(19);
    expect(first.slice(1).every((at, i) => at - (first[i] ?? 0) >= 7_000)).toBe(true);
    expect(stack.to('/v1/conversations')).toHaveLength(0);
    expect(stack.socketHeaders).toHaveLength(0);
  });

  it('exits 1 and names the point that resolves elsewhere', async () => {
    const stack = new FakeStack({
      override: ({ path, body }) =>
        path === '/v1/me/location' && (body as { lat: number }).lat === 36 // the script's own body
          ? { status: 200, body: { outcome: 'not_covered_yet' } }
          : null,
    });
    expect(await stack.run(argv)).toBe(1);
    expect(stack.printed.slice(-2)).toEqual([
      'point offshore-atlantic: expected outside, got not_covered_yet',
      'lookup points as expected: 73 of 74',
    ]);
  });
});

describe('--delete-accounts', () => {
  const argv = ['--delete-accounts', '--base-url', LOCAL, '--users', '4'];

  it('deletes the accounts that exist and creates none', async () => {
    const stack = new FakeStack({ existing: (index) => index !== 2 });
    expect(await stack.run(argv)).toBe(0);
    expect(stack.printed).toEqual(['deleted 3, absent 1 of 4']);
    expect(stack.requests.filter(({ method }) => method === 'DELETE')).toHaveLength(3);
    const bodies = stack.to('/v1/auth/email/verify').map(({ body }) => body);
    expect(bodies.some((body) => typeof body === 'object' && 'signup' in (body ?? {}))).toBe(false);
  });

  it('exits 4 when an account is left, after trying the others', async () => {
    const stack = new FakeStack({
      override: ({ method }, account) =>
        method === 'DELETE' && account === 1 ? reply(403, 'recent_sign_in_required') : null,
    });
    expect(await stack.run(argv)).toBe(4);
    expect(stack.printed).toEqual([
      'not deleted: account 1 DELETE /v1/me answered 403 recent_sign_in_required',
      'deleted 3, absent 0 of 4',
    ]);
  });
});

describe('LOAD_TARGETS', () => {
  it('holds the figures of the pass rule', () => {
    expect(LOAD_TARGETS).toEqual({
      'BUD-api-feed': 300,
      'BUD-api-office': 150,
      'BUD-api-explore': 250,
      'BUD-api-lookup': 100,
      'BUD-tile-uncached': 150,
      'BUD-load-messages': 250,
      'PC12C-39': 250,
      commitToFrameMs: 1_000,
      connections: 80,
    });
  });
});
