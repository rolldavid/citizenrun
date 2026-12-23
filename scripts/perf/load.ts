// The launch load test (TEST-load), with the message load inside it (TEST-message-load):
//   tsx scripts/perf/load.ts --base-url <url> --out <file> [--budget-out <file with {budget}>]
//     [--restart-command <shell>] [--ready-command <shell>] [--sample-command <shell>] [--note <text>]
//   tsx scripts/perf/load.ts --check-points-only --base-url <url> --out <file>
//   tsx scripts/perf/load.ts --create-accounts --base-url <url> [--first-account <n>]
//   tsx scripts/perf/load.ts --delete-accounts --base-url <url>
// The load accounts sign in through the review sign-in with PERF_REVIEW_CODE from the environment
// (TC-32). Records hold durations, counts, labels, point ids and notes only: no account, code,
// token, coordinate or message. Importing this file runs nothing.
import { execFile, execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { TILE_VERSION_PATTERN } from '@citizenrun/db';
import {
  COVERAGE_AREAS,
  LEGAL_VERSIONS,
  RECONNECT_BASE_MS,
  RECONNECT_DEPLOY_SPREAD_MS,
  RECONNECT_MAX_MS,
  WS_CLOSE,
  WS_PATH,
  newId,
} from '@citizenrun/shared';
import type { LngLat, MapArea } from '@citizenrun/shared';
import { z } from 'zod';
import {
  FUNDING_P95_TARGET_MS,
  LIST_SCOPES,
  LIST_SORTS,
  PERF_CLIENT,
  PERF_SEARCH_QUESTIONS,
  deviceFor,
  environmentOf,
  mineStateCheck,
  nearestRankP95,
  serverTimingMs,
  writeRecordFile,
} from './api.ts';
import type { DeviceInfo, PartStat, RunMeta } from './api.ts';
import { LOOKUP_POINTS, homePointFor } from './lookup-points.ts';
import type { LookupExpect, LookupPoint } from './lookup-points.ts';
import { PERF_STATES } from './points.ts';
import { TILE_PERF_GROUPS, selectTiles, tilePath } from './tiles.ts';
import type { PerfGroup } from './tiles.ts';

export type LoadMode = 'run' | 'check-points' | 'delete-accounts' | 'create-accounts';

export type LoadArgs = {
  mode: LoadMode;
  baseUrl: string;
  out: string | null;
  budgetOut: string | null;
  users: number;
  firstAccount: number;
  durationS: number;
  sockets: number;
  sendsPerSecond: number;
  restartAtS: number;
  restartCommand: string | null;
  readyCommand: string | null;
  sampleCommand: string | null;
  sampleEveryS: number;
  maxExtendS: number;
  notes: readonly string[];
};

/** A bad argument; its message names the flag and never repeats a value. */
export class LoadArgsError extends Error {}

export const LOAD_DEFAULTS = {
  users: 50,
  firstAccount: 1,
  durationS: 600,
  sockets: 250,
  sendsPerSecond: 20,
  restartAtS: 300,
  sampleEveryS: 10,
  maxExtendS: 300,
} as const;
export const SOCKETS_PER_ACCOUNT_MAX = 5; // L-realtime-hub: the per-user socket cap on one replica
export const THINK_MS = 1_000; // TEST-load
export const FEED_BUILD_GAP_MS = 31_000; // E-FEED-01: one build per 30 seconds
export const FRAME_WAIT_MS = 10_000; // TEST-message-load
export const RESTART_SETTLE_MS = 15_000; // TEST-load: the restart window
export const SAMPLE_BEFORE_MS = 60_000; // OPS-load-test: from one minute before the restart
export const SAMPLE_AFTER_MS = 180_000; // OPS-load-test: to three minutes after it is back
export const POINT_GAP_MS = 7_200; // the 74 points start inside the first 540 seconds
export const TILE_PLAN_TOTAL = 8_000; // more than 50 users request in 10 minutes; each tile once
export const PEOPLE_GAP_MS = 1_000; // D-949: E-FND-01 and E-REC-01 in turn, beside the users' loops

export const LOAD_TARGETS = {
  // TEST-load: p95 strictly under
  'BUD-api-feed': 300,
  'BUD-api-office': 150,
  'BUD-api-explore': 250,
  'BUD-api-lookup': 100,
  'BUD-tile-uncached': 150,
  'BUD-load-messages': 250,
  'PC12C-39': FUNDING_P95_TARGET_MS,
  commitToFrameMs: 1_000, // TEST-message-load: at most
  connections: 80, // every sample strictly under (D-138)
} as const;

export type LoadBudgetId = Exclude<keyof typeof LOAD_TARGETS, 'commitToFrameMs' | 'connections'>;

const POOL_LIMIT = 80;
const SETUP_POOL = 5;
const REQUEST_TIMEOUT_MS = 30_000;
const READY_POLL_TIMEOUT_MS = 2_000;
const READY_POLL_MS = 500;
const READY_COMMAND_EVERY_MS = 5_000;
const READY_LIMIT_MS = 15 * 60_000;
const NOT_OBSERVED_MS = 60_000;
const DRAIN_MS = 10_000;
const SOCKET_OPEN_GAP_MS = 20;
const SOCKET_OPEN_WAIT_MS = 60_000;
const SOCKET_SAMPLE_MS = 10_000;
const LANE_WINDOW_MS = 10_000;
const LOOKUP_START_MS = 5_000;
const LOOKUP_RETRY_MS = 10_000;
const CHECK_POINT_GAP_MS = 7_000;
const EXEC_LIMIT_MS = 60_000;
/** The longest one sleep of a wait: a stopped run leaves no long timer behind. */
const PAUSE_SLICE_MS = 5_000;
const CODE_LIFE_MS = 600_000; // E-AUTH-01: a code lives 10 minutes
const DEFAULT_RETRY_AFTER_S = 60;
const FEED_PAGE = 12; // E-FEED-01: the default page
const LIST_LIMIT = 50;
const OFFICE_SLUGS = 100;
const ISSUES_PICKED = 5;
const ISSUES_STARRED = 2;
const HANDLE_RETRIES = 3;
const APPLIED_SHARE = 0.95;
const NOTE_MAX = 200;
const BUDGET_TOKEN = '{budget}';
const SECOND_MS = 1_000;

const EXIT_PASS = 0;
const EXIT_MISS = 1;
const EXIT_ARGS = 2;
const EXIT_NOT_APPLIED = 3;
const EXIT_SETUP = 4;

const MODE_FLAGS: ReadonlyMap<string, LoadMode> = new Map([
  ['--check-points-only', 'check-points'],
  ['--delete-accounts', 'delete-accounts'],
  ['--create-accounts', 'create-accounts'],
]);
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--base-url',
  '--out',
  '--budget-out',
  '--users',
  '--first-account',
  '--duration-s',
  '--sockets',
  '--sends-per-second',
  '--restart-at-s',
  '--restart-command',
  '--ready-command',
  '--sample-command',
  '--sample-every-s',
  '--max-extend-s',
]);
const USAGE =
  'usage: tsx scripts/perf/load.ts --base-url <url> --out <file> [--budget-out <file with {budget}>] [--restart-command <shell>] [--sample-command <shell>]';

/** Parses the run's arguments; any broken rule throws LoadArgsError. */
export function parseLoadArgs(argv: readonly string[]): LoadArgs {
  const values = new Map<string, string>();
  const notes: string[] = [];
  let mode: LoadMode = 'run';
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const chosen = MODE_FLAGS.get(arg);
    if (chosen !== undefined) {
      if (mode !== 'run') {
        throw new LoadArgsError(`${arg} cannot be combined with another mode`);
      }
      mode = chosen;
      continue;
    }
    if (arg !== '--note' && !VALUE_FLAGS.has(arg)) {
      const name = arg.startsWith('--')
        ? (arg.split('=')[0] ?? '--')
        : 'an argument that is not a flag';
      throw new LoadArgsError(`unknown argument: ${name}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.trim() === '' || value.startsWith('--')) {
      throw new LoadArgsError(`${arg} needs a value`);
    }
    i += 1;
    if (arg === '--note') {
      if (value.length > NOTE_MAX) {
        throw new LoadArgsError(`--note is longer than ${String(NOTE_MAX)} characters`);
      }
      notes.push(value);
      continue;
    }
    if (values.has(arg)) {
      throw new LoadArgsError(`${arg} is given twice`);
    }
    values.set(arg, value);
  }

  const whole = (flag: string, fallback: number, min: number, max: number): number => {
    const text = values.get(flag);
    if (text === undefined) {
      return fallback;
    }
    const value = /^[0-9]{1,6}$/.test(text) ? Number(text) : Number.NaN;
    if (!(value >= min && value <= max)) {
      throw new LoadArgsError(
        `${flag} must be a whole number from ${String(min)} to ${String(max)}`,
      );
    }
    return value;
  };

  const baseUrl = values.get('--base-url');
  const out = values.get('--out');
  const needsOut = mode === 'run' || mode === 'check-points';
  if (baseUrl === undefined) {
    throw new LoadArgsError(
      needsOut && out === undefined
        ? '--base-url and --out are required'
        : '--base-url is required',
    );
  }
  try {
    environmentOf(baseUrl);
  } catch {
    throw new LoadArgsError('--base-url must be localhost, 127.0.0.1 or an https: URL');
  }
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new LoadArgsError('--base-url must be an http: or https: URL');
  }
  if (needsOut && out === undefined) {
    throw new LoadArgsError('--out is required');
  }
  if (out !== undefined && !out.endsWith('.json')) {
    throw new LoadArgsError('--out must end in .json');
  }
  const budgetOut = values.get('--budget-out');
  if (budgetOut !== undefined && mode !== 'run') {
    throw new LoadArgsError('--budget-out is allowed only for a load run');
  }
  if (budgetOut !== undefined && !budgetOut.includes(BUDGET_TOKEN)) {
    throw new LoadArgsError(`--budget-out must hold ${BUDGET_TOKEN}`);
  }

  const users = whole('--users', LOAD_DEFAULTS.users, 2, LOAD_DEFAULTS.users);
  if (users % 2 !== 0) {
    throw new LoadArgsError('--users must be even: each account writes to a partner');
  }
  if (values.has('--first-account') && mode !== 'create-accounts') {
    throw new LoadArgsError('--first-account is allowed only with --create-accounts');
  }
  const mostSockets = users * SOCKETS_PER_ACCOUNT_MAX;
  const durationS = whole('--duration-s', LOAD_DEFAULTS.durationS, 30, 1_200);
  const restartCommand = values.get('--restart-command') ?? null;
  const restartAtS = whole('--restart-at-s', LOAD_DEFAULTS.restartAtS, 60, 1_199);
  if (
    (values.has('--restart-at-s') || restartCommand !== null) &&
    mode === 'run' &&
    restartAtS >= durationS
  ) {
    throw new LoadArgsError('--restart-at-s must be below --duration-s');
  }
  const readyCommand = values.get('--ready-command') ?? null;
  if (readyCommand !== null && restartCommand === null) {
    throw new LoadArgsError('--ready-command is allowed only with --restart-command');
  }
  return {
    mode,
    baseUrl: baseUrl.replace(/\/+$/, ''),
    out: out ?? null,
    budgetOut: budgetOut ?? null,
    users,
    firstAccount: whole('--first-account', LOAD_DEFAULTS.firstAccount, 1, users),
    durationS,
    sockets: whole('--sockets', Math.min(LOAD_DEFAULTS.sockets, mostSockets), 1, mostSockets),
    sendsPerSecond: whole('--sends-per-second', LOAD_DEFAULTS.sendsPerSecond, 1, 40),
    restartAtS,
    restartCommand,
    readyCommand,
    sampleCommand: values.get('--sample-command') ?? null,
    sampleEveryS: whole('--sample-every-s', LOAD_DEFAULTS.sampleEveryS, 5, 60),
    maxExtendS: whole('--max-extend-s', LOAD_DEFAULTS.maxExtendS, 0, 600),
    notes,
  };
}

/** 1 gives 'load_01', the local part of the account's address. */
function accountName(index: number): string {
  return `load_${String(index).padStart(2, '0')}`;
}

/** The allow-listed address of load account `index` (TC-32); never printed or written into a record. */
export function loadEmail(index: number): string {
  return `${accountName(index)}@example.test`;
}

/** A handle that differs between runs: a deleted account's handle stays held (L-handle-rules). */
export function loadHandle(index: number, runTag: string): string {
  return `${accountName(index)}_${runTag}`;
}

/** The account that `index` writes to: 1 and 2, 3 and 4, and so on. */
export function partnerOf(index: number): number {
  return index % 2 === 0 ? index - 1 : index + 1;
}

/** The documentation address a local run gives each account (TEST-load). */
export function forwardedAddress(index: number): string {
  return `192.0.2.${String(index)}`;
}

/** Runs at most `limit` tasks at once; each promise settles with its own task's outcome. */
export function createPool(limit: number): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (task) => {
    if (running >= limit) {
      // The finished task hands its place over, so `running` does not change here.
      await new Promise<void>((resolve) => {
        waiting.push(resolve);
      });
    } else {
      running += 1;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next === undefined) {
        running -= 1;
      } else {
        next();
      }
    }
  };
}

/** The send lane's rate: what the users' own sends of the last 10 seconds leave of the target. */
export function laneRate(sendsPerSecond: number, loopSendsInLast10s: number): number {
  return Math.max(0, sendsPerSecond - loopSendsInLast10s / (LANE_WINDOW_MS / SECOND_MS));
}

/** From the restart command's start to RESTART_SETTLE_MS after readiness; no end while not ready. */
export type RestartWindow = { readonly startMs: number; readonly readyMs: number | null };

/** True when any part of `fromMs` to `toMs` lies in the restart window, both ends included. */
export function inRestartWindow(
  fromMs: number,
  toMs: number,
  window: RestartWindow | null,
): boolean {
  if (window === null || toMs < window.startMs) {
    return false;
  }
  return window.readyMs === null || fromMs <= window.readyMs + RESTART_SETTLE_MS;
}

export type EndpointId =
  | 'feed.build'
  | 'feed.page'
  | 'office'
  | 'search'
  | 'list'
  | 'tile'
  | 'lookup'
  | 'lookup.check'
  | 'send'
  | 'money'
  | 'record';

const ENDPOINTS: readonly EndpointId[] = [
  'feed.build',
  'feed.page',
  'office',
  'search',
  'list',
  'tile',
  'lookup',
  'lookup.check',
  'send',
  'money',
  'record',
];

export type Sample = {
  readonly endpoint: EndpointId;
  readonly atMs: number;
  readonly serverMs: number | null;
  readonly status: number | 'network';
  readonly code: string | null;
  readonly inRestartWindow: boolean;
  readonly group: string | null;
};

export type RunFacts = {
  readonly config: LoadArgs;
  readonly actualDurationS: number;
  readonly samples: readonly Sample[];
  readonly frames: readonly { readonly atMs: number; readonly ms: number }[];
  readonly framesMissed: number;
  readonly excludedFromFrame: number;
  readonly sends: { readonly loop: number; readonly lane: number };
  readonly socketSamples: readonly { readonly atS: number; readonly open: number }[];
  readonly socketCloses: Readonly<Record<string, number>>;
  readonly reconnects: number;
  readonly restart: {
    readonly startedAtS: number;
    readonly readyAtS: number | null;
    readonly windowEndAtS: number | null;
    readonly notObserved: boolean;
    readonly failed: boolean;
  } | null;
  readonly connectionSamples:
    | readonly {
        readonly atS: number;
        readonly count: number | null;
        readonly reason: 'command_failed' | 'not_a_number' | null;
      }[]
    | null;
  readonly lookup: readonly {
    readonly id: string;
    readonly expect: LookupExpect;
    readonly got: string | null;
    readonly attempted: boolean;
  }[];
  readonly tilesExhausted: boolean;
  readonly tileVersion: string;
};

type Verdict = {
  readonly standard: boolean;
  readonly valid: boolean;
  readonly pass: boolean;
  readonly reasons: readonly string[];
};

const OUTSIDE_CODE = 'outside_us';
const MISSING_CODE = 'not_found';

/** The answer a request must get. An offshore point's refusal and a person without a page count. */
function isExpected(
  endpoint: EndpointId,
  status: number | 'network',
  code: string | null,
): boolean {
  switch (endpoint) {
    case 'send':
      return status === 201;
    case 'tile':
      return status === 200 || status === 204;
    case 'lookup':
      return status === 200 || (status === 422 && code === OUTSIDE_CODE);
    case 'money':
    case 'record':
      return status === 200 || (status === 404 && code === MISSING_CODE);
    case 'feed.build':
    case 'feed.page':
    case 'office':
    case 'search':
    case 'list':
    case 'lookup.check':
      return status === 200;
  }
}

/** True for the answers of a stopping or starting API, which fail nothing inside the window. */
function isRefusal(status: number | 'network', code: string | null): boolean {
  return status === 'network' || (status === 503 && code === 'unavailable');
}

/** The server times of an endpoint's measured answers, in the order the requests started. */
function timesOf(facts: RunFacts, endpoint: EndpointId, group: string | null = null): number[] {
  return facts.samples.flatMap((sample) => {
    const measured =
      sample.endpoint === endpoint &&
      (group === null || sample.group === group) &&
      isExpected(endpoint, sample.status, sample.code) &&
      // A person's missing page is a cheap answer, not a measurement of the page.
      !(sample.status === 404);
    return measured && sample.serverMs !== null ? [sample.serverMs] : [];
  });
}

export type BudgetPart = PartStat & {
  readonly target?: { readonly lte: number; readonly unit: 'ms' };
  readonly pass?: boolean;
};

type BudgetResult = {
  id: LoadBudgetId;
  samples: number[];
  valueMs: number | null;
  target: number;
  pass: boolean;
  parts: Record<string, BudgetPart> | null;
};

function groupLabel(group: PerfGroup): string {
  return `${group.layer}:${String(group.band)}`;
}

function partOf(samples: number[]): PartStat {
  return { sampleSize: samples.length, samples, p95Ms: nearestRankP95(samples) };
}

function plainBudget(id: LoadBudgetId, samples: number[]): BudgetResult {
  const target = LOAD_TARGETS[id];
  const valueMs = samples.length === 0 ? null : nearestRankP95(samples);
  return { id, samples, valueMs, target, pass: valueMs !== null && valueMs < target, parts: null };
}

/** A budget judged by its worst part; a part with no sample leaves it unmeasured, which is a miss. */
function worstPartBudget(
  id: LoadBudgetId,
  parts: readonly (readonly [string, number[]])[],
): BudgetResult {
  const target = LOAD_TARGETS[id];
  const stats = parts.flatMap(([name, samples]): [string, PartStat][] =>
    samples.length === 0 ? [] : [[name, partOf(samples)]],
  );
  const complete = stats.length > 0 && stats.length === parts.length;
  const valueMs = complete ? Math.max(...stats.map(([, stat]) => stat.p95Ms)) : null;
  return {
    id,
    samples: stats.flatMap(([, stat]) => stat.samples),
    valueMs,
    target,
    pass: valueMs !== null && valueMs < target,
    parts: Object.fromEntries(stats),
  };
}

const PEOPLE_ENDPOINTS = [
  { endpoint: 'money', element: 'E-FND-01' },
  { endpoint: 'record', element: 'E-REC-01' },
] as const;

function budgetsOf(facts: RunFacts): BudgetResult[] {
  const frames = facts.frames.map((frame) => frame.ms);
  const frameP95 = frames.length === 0 ? null : nearestRankP95(frames);
  const sends = plainBudget('BUD-load-messages', timesOf(facts, 'send'));
  sends.parts = {
    ...(sends.samples.length === 0 ? {} : { send: partOf(sends.samples) }),
    ...(frameP95 === null
      ? {}
      : {
          commitToFrame: {
            ...partOf(frames),
            target: { lte: LOAD_TARGETS.commitToFrameMs, unit: 'ms' },
            pass: frameP95 <= LOAD_TARGETS.commitToFrameMs,
          },
        }),
  };
  const people = PEOPLE_ENDPOINTS.map(
    ({ endpoint }) => [endpoint, timesOf(facts, endpoint)] as const,
  ).filter(([, samples]) => samples.length > 0);
  return [
    plainBudget('BUD-api-feed', timesOf(facts, 'feed.build')),
    plainBudget('BUD-api-office', timesOf(facts, 'office')),
    worstPartBudget('BUD-api-explore', [
      ['search', timesOf(facts, 'search')],
      ['list', timesOf(facts, 'list')],
    ]),
    plainBudget('BUD-api-lookup', timesOf(facts, 'lookup')),
    worstPartBudget(
      'BUD-tile-uncached',
      TILE_PERF_GROUPS.map((group) => {
        const label = groupLabel(group);
        return [label, timesOf(facts, 'tile', label)] as const;
      }),
    ),
    sends,
    // A stack with no money or record rows has nothing to measure here; the notes then say so.
    ...(people.length === 0 ? [] : [worstPartBudget('PC12C-39', people)]),
  ];
}

/** One note for each person route that never answered with a page. */
function unmeasuredNotes(facts: RunFacts): string[] {
  return PEOPLE_ENDPOINTS.filter(({ endpoint }) => timesOf(facts, endpoint).length === 0).map(
    ({ element }) => `${element} not measured: no person's page answered 200`,
  );
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const low = sorted[Math.floor((sorted.length - 1) / 2)] ?? 0;
  const high = sorted[Math.ceil((sorted.length - 1) / 2)] ?? 0;
  return (low + high) / 2;
}

function maxConnections(facts: RunFacts): number | null {
  const counts = (facts.connectionSamples ?? []).flatMap((sample) =>
    sample.count === null ? [] : [sample.count],
  );
  return counts.length === 0 ? null : Math.max(...counts);
}

/** True when the sampling stopped before OPS-load-test's three minutes after the restart. */
function samplingCutShort(facts: RunFacts): boolean {
  const readyAtS = facts.restart?.readyAtS ?? null;
  const last = facts.connectionSamples?.at(-1);
  if (readyAtS === null || last === undefined) {
    return false;
  }
  return last.atS < readyAtS + SAMPLE_AFTER_MS / SECOND_MS - 2 * facts.config.sampleEveryS;
}

function pointAsExpected(point: { expect: LookupExpect; got: string | null }): boolean {
  return point.got === (point.expect === 'outside' ? OUTSIDE_CODE : point.expect);
}

function sendsPerSecondOf(facts: RunFacts): number {
  return facts.actualDurationS === 0
    ? 0
    : (facts.sends.loop + facts.sends.lane) / facts.actualDurationS;
}

function isStandard(config: LoadArgs): boolean {
  return (
    config.users === LOAD_DEFAULTS.users &&
    config.durationS === LOAD_DEFAULTS.durationS &&
    config.sockets === LOAD_DEFAULTS.sockets &&
    config.sendsPerSecond === LOAD_DEFAULTS.sendsPerSecond &&
    config.restartAtS === LOAD_DEFAULTS.restartAtS &&
    config.sampleEveryS === LOAD_DEFAULTS.sampleEveryS &&
    config.restartCommand !== null &&
    config.sampleCommand !== null
  );
}

/** Reasons that the load was not applied, so its figures decide nothing. */
function invalidReasons(facts: RunFacts): string[] {
  const { config } = facts;
  const answers = new Set<string>();
  for (const { endpoint, status, code, inRestartWindow: inside } of facts.samples) {
    if (status === 429) {
      answers.add(`rate_limited:${endpoint}`);
    } else if (
      !inside &&
      status !== 'network' &&
      status < 500 &&
      !isExpected(endpoint, status, code)
    ) {
      answers.add(`unexpected:${endpoint}:${String(status)}:${code ?? 'none'}`);
    }
  }
  const reasons = [...answers];
  if (sendsPerSecondOf(facts) < APPLIED_SHARE * config.sendsPerSecond) {
    reasons.push('send_rate');
  }
  if (median(facts.socketSamples.map(({ open }) => open)) < APPLIED_SHARE * config.sockets) {
    reasons.push('sockets_open');
  }
  if ((facts.socketCloses[String(WS_CLOSE.replaced)] ?? 0) > 0) {
    reasons.push(`socket_${String(WS_CLOSE.replaced)}`);
  }
  if (config.restartCommand !== null) {
    const { restart } = facts;
    if (restart === null || restart.failed || restart.notObserved || restart.readyAtS === null) {
      reasons.push('restart_not_observed');
    }
  }
  if (config.sampleCommand !== null) {
    const samples = facts.connectionSamples ?? [];
    if (
      samples.length === 0 ||
      samples.some(({ count }) => count === null) ||
      samplingCutShort(facts)
    ) {
      reasons.push('sample_missing');
    }
  }
  if (facts.tilesExhausted) {
    reasons.push('tiles_exhausted');
  }
  for (const point of facts.lookup) {
    if (!point.attempted) {
      reasons.push(`point_not_attempted:${point.id}`);
    }
  }
  return reasons;
}

/** TEST-load's pass rule, TEST-message-load's included. */
function missReasons(facts: RunFacts): string[] {
  const reasons = budgetsOf(facts)
    .filter(({ pass }) => !pass)
    .map(({ id, valueMs }) => `${id}:${valueMs === null ? 'none' : String(valueMs)}`);
  const frames = facts.frames.map(({ ms }) => ms);
  const frameP95 = frames.length === 0 ? null : nearestRankP95(frames);
  if (frameP95 === null || frameP95 > LOAD_TARGETS.commitToFrameMs) {
    reasons.push(`commit-to-frame:${frameP95 === null ? 'none' : String(frameP95)}`);
  }
  for (const endpoint of ENDPOINTS) {
    const failures = facts.samples.filter(
      ({ endpoint: id, status, code, inRestartWindow: inside }) =>
        id === endpoint &&
        (status === 'network' || status >= 500) &&
        !(inside && isRefusal(status, code)),
    );
    const network = failures.filter(({ status }) => status === 'network').length;
    if (failures.length > network) {
      reasons.push(`5xx:${endpoint}:${String(failures.length - network)}`);
    }
    if (network > 0) {
      reasons.push(`network:${endpoint}:${String(network)}`);
    }
  }
  const connections = maxConnections(facts);
  if (connections !== null && connections >= LOAD_TARGETS.connections) {
    reasons.push(`connections:${String(connections)}`);
  }
  for (const point of facts.lookup) {
    if (point.attempted && !pointAsExpected(point)) {
      reasons.push(`point:${point.id}`);
    }
  }
  return reasons;
}

/** Whether the run was the standard one, whether its load was applied, and whether it passed. */
export function evaluateRun(facts: RunFacts): Verdict {
  const standard = isStandard(facts.config);
  const invalid = invalidReasons(facts);
  const misses = missReasons(facts);
  return {
    standard,
    valid: invalid.length === 0,
    pass: misses.length === 0,
    reasons: [...(standard ? [] : ['not_standard']), ...invalid, ...misses],
  };
}

export type EndpointStat = {
  requests: number;
  status: { '2xx': number; '4xx': number; '5xx': number; network: number };
  codes: Record<string, number>;
  p95Ms: number | null;
  maxMs: number | null;
  excludedInWindow: number;
};

export type LoadRunRecord = {
  test: 'TEST-load';
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: DeviceInfo;
  standard: boolean;
  valid: boolean;
  pass: boolean;
  reasons: readonly string[];
  config: {
    users: number;
    durationS: number;
    actualDurationS: number;
    sockets: number;
    sendsPerSecond: number;
    thinkMs: number;
    restartAtS: number;
    sampleEveryS: number;
  };
  tileVersion: string;
  endpoints: Record<EndpointId, EndpointStat>;
  budgets: {
    id: LoadBudgetId;
    sampleSize: number;
    p95Ms: number | null;
    target: { lt: number; unit: 'ms' };
    pass: boolean;
  }[];
  tiles: {
    groups: {
      layer: string;
      band: string;
      zooms: readonly number[];
      samples: number;
      p95Ms: number | null;
      pass: boolean;
    }[];
    exhausted: boolean;
  };
  messages: {
    sends: number;
    loopSends: number;
    laneSends: number;
    sendsPerSecondMean: number;
    sendP95Ms: number | null;
    frameSamples: number;
    frameP95Ms: number | null;
    framesMissed: number;
    excludedFromFrame: number;
  };
  sockets: {
    target: number;
    perAccount: number;
    samples: RunFacts['socketSamples'];
    medianOpen: number;
    closes: Readonly<Record<string, number>>;
    reconnects: number;
  };
  lookup: {
    points: number;
    asExpected: number;
    results: { id: string; expect: LookupExpect; got: string | null }[];
  };
  restart: RunFacts['restart'];
  connections: {
    samples: NonNullable<RunFacts['connectionSamples']>;
    max: number | null;
    pass: boolean;
  } | null;
  notes: readonly string[];
};

function endpointStat(facts: RunFacts, endpoint: EndpointId): EndpointStat {
  const samples = facts.samples.filter((sample) => sample.endpoint === endpoint);
  const between = (low: number): number =>
    samples.filter(({ status }) => status !== 'network' && status >= low && status < low + 100)
      .length;
  const codes: Record<string, number> = {};
  for (const { code } of samples) {
    if (code !== null) {
      codes[code] = (codes[code] ?? 0) + 1;
    }
  }
  const times = timesOf(facts, endpoint);
  return {
    requests: samples.length,
    status: {
      '2xx': between(200),
      '4xx': between(400),
      '5xx': between(500),
      network: samples.filter(({ status }) => status === 'network').length,
    },
    codes,
    p95Ms: times.length === 0 ? null : nearestRankP95(times),
    maxMs: times.length === 0 ? null : times.reduce((a, b) => Math.max(a, b)),
    excludedInWindow: samples.filter(
      ({ status, code, inRestartWindow: inside }) => inside && isRefusal(status, code),
    ).length,
  };
}

/** The record of a run (`--out`): durations, counts, labels and point ids only (INV-36). */
export function buildRunRecord(facts: RunFacts, meta: RunMeta): LoadRunRecord {
  const { config } = facts;
  const verdict = evaluateRun(facts);
  const budgets = budgetsOf(facts);
  const frames = facts.frames.map(({ ms }) => ms);
  const sendTimes = timesOf(facts, 'send');
  const max = maxConnections(facts);
  return {
    test: 'TEST-load',
    date: meta.date,
    gitSha: meta.gitSha,
    environment: meta.environment,
    device: meta.device,
    standard: verdict.standard,
    valid: verdict.valid,
    pass: verdict.pass,
    reasons: verdict.reasons,
    config: {
      users: config.users,
      durationS: config.durationS,
      actualDurationS: facts.actualDurationS,
      sockets: config.sockets,
      sendsPerSecond: config.sendsPerSecond,
      thinkMs: THINK_MS,
      restartAtS: config.restartAtS,
      sampleEveryS: config.sampleEveryS,
    },
    tileVersion: facts.tileVersion,
    endpoints: {
      'feed.build': endpointStat(facts, 'feed.build'),
      'feed.page': endpointStat(facts, 'feed.page'),
      office: endpointStat(facts, 'office'),
      search: endpointStat(facts, 'search'),
      list: endpointStat(facts, 'list'),
      tile: endpointStat(facts, 'tile'),
      lookup: endpointStat(facts, 'lookup'),
      'lookup.check': endpointStat(facts, 'lookup.check'),
      send: endpointStat(facts, 'send'),
      money: endpointStat(facts, 'money'),
      record: endpointStat(facts, 'record'),
    },
    budgets: budgets.map(({ id, samples, valueMs, target, pass }) => ({
      id,
      sampleSize: samples.length,
      p95Ms: valueMs,
      target: { lt: target, unit: 'ms' },
      pass,
    })),
    tiles: {
      groups: TILE_PERF_GROUPS.map((group) => {
        const times = timesOf(facts, 'tile', groupLabel(group));
        const p95Ms = times.length === 0 ? null : nearestRankP95(times);
        return {
          layer: group.layer,
          band: String(group.band),
          zooms: group.zooms,
          samples: times.length,
          p95Ms,
          pass: p95Ms !== null && p95Ms < LOAD_TARGETS['BUD-tile-uncached'],
        };
      }),
      exhausted: facts.tilesExhausted,
    },
    messages: {
      sends: facts.sends.loop + facts.sends.lane,
      loopSends: facts.sends.loop,
      laneSends: facts.sends.lane,
      sendsPerSecondMean: Math.round(sendsPerSecondOf(facts) * 100) / 100,
      sendP95Ms: sendTimes.length === 0 ? null : nearestRankP95(sendTimes),
      frameSamples: frames.length,
      frameP95Ms: frames.length === 0 ? null : nearestRankP95(frames),
      framesMissed: facts.framesMissed,
      excludedFromFrame: facts.excludedFromFrame,
    },
    sockets: {
      target: config.sockets,
      perAccount: config.sockets / config.users,
      samples: facts.socketSamples,
      medianOpen: median(facts.socketSamples.map(({ open }) => open)),
      closes: facts.socketCloses,
      reconnects: facts.reconnects,
    },
    lookup: {
      points: facts.lookup.length,
      asExpected: facts.lookup.filter(pointAsExpected).length,
      results: facts.lookup.map(({ id, expect, got }) => ({ id, expect, got })),
    },
    restart: facts.restart,
    connections:
      facts.connectionSamples === null
        ? null
        : {
            samples: facts.connectionSamples,
            max,
            pass: max !== null && max < LOAD_TARGETS.connections,
          },
    notes: [...meta.notes, ...unmeasuredNotes(facts)],
  };
}

export type BudgetRecord = {
  budget: LoadBudgetId;
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: DeviceInfo;
  method: string;
  sampleSize: number;
  samples: readonly number[];
  /** `valueMs` is null when the run took no sample, which is a miss. */
  statistic: { kind: 'nearest-rank p95'; valueMs: number | null };
  target: { lt: number; unit: 'ms' };
  pass: boolean;
  parts: Readonly<Record<string, BudgetPart>> | null;
  notes: readonly string[];
};

const METHOD: Readonly<Record<LoadBudgetId, string>> = {
  'BUD-api-feed': 'GET /v1/feed?refresh=1, one build per account every 31 seconds or more',
  'BUD-api-office': 'GET /v1/offices/:idOrSlug over 100 offices of the nation by opportunity',
  'BUD-api-explore':
    'GET /v1/search over the first 40 fixture questions and GET /v1/offices over the 10 combinations of sort and scope; the statistic is the larger part',
  'BUD-api-lookup':
    'PUT /v1/me/location with coordinates at the per-state lookup points, each checked',
  'BUD-tile-uncached':
    'tiles of zooms 9 to 14 requested once each for the current version; the statistic is the largest group',
  'BUD-load-messages':
    'POST /v1/conversations/:id/messages, every send of the run; commitToFrame is the time from the start of the request to the first message frame on a socket of the recipient',
  'PC12C-39':
    'GET /v1/people/:id/money and GET /v1/people/:id/record for holders of the offices read, signed in; the statistic is the larger part',
};

/** One record per budget the run measured (`--budget-out`). */
export function buildBudgetRecords(facts: RunFacts, meta: RunMeta): readonly BudgetRecord[] {
  const place = meta.environment === 'local' ? 'the local stand-in' : 'staging';
  return budgetsOf(facts).map(({ id, samples, valueMs, target, pass, parts }) => ({
    budget: id,
    date: meta.date,
    gitSha: meta.gitSha,
    environment: meta.environment,
    device: meta.device,
    method: `TEST-load on ${place} with ${String(facts.config.users)} users: ${METHOD[id]}; server time from Server-Timing`,
    sampleSize: samples.length,
    samples,
    statistic: { kind: 'nearest-rank p95', valueMs },
    target: { lt: target, unit: 'ms' },
    pass,
    parts,
    notes: meta.notes,
  }));
}

export type SocketLike = {
  readonly isOpen: () => boolean;
  close(code: number): void;
  onOpen(cb: () => void): void;
  onText(cb: (text: string) => void): void;
  onClose(cb: (code: number) => void): void;
};

export type LoadDeps = {
  fetch: typeof fetch;
  openSocket: (url: string, headers: Readonly<Record<string, string>>) => SocketLike;
  nowMs: () => number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  newId: () => string;
  exec: (
    command: string,
    env: Readonly<Record<string, string>>,
  ) => Promise<{ code: number; stdout: string }>;
  env: Readonly<Record<string, string | undefined>>;
  writeFile: (path: string, text: string) => Promise<void>;
  print: (line: string) => void;
  gitSha: () => string;
  device: (environment: 'local' | 'staging') => DeviceInfo;
};

/** The run stopped; its message is printed as it is and names a route pattern or an account's index. */
class StopError extends Error {}

/** A new account met the sign-up limit of its client address (E-AUTH-02). */
class SignupLimitError extends Error {
  readonly index: number;
  constructor(index: number) {
    super('the sign-up limit is reached');
    this.index = index;
  }
}

function field(value: unknown, key: string): unknown {
  // Any object can be read by key; the caller narrows what it finds.
  return typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined;
}

function textField(value: unknown, key: string): string | null {
  const found = field(value, key);
  return typeof found === 'string' && found !== '' ? found : null;
}

function itemsOf(value: unknown): readonly unknown[] {
  const items = field(value, 'items');
  return Array.isArray(items) ? items : [];
}

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
type Account = { readonly index: number; readonly token: string };
type Call = {
  method: Method;
  path: string;
  /** The account whose address the request carries; null for a request of no account. */
  index: number | null;
  token?: string | null;
  body?: unknown;
  /** The X-OS-Client value of a /v1 request; PERF_CLIENT when absent. */
  client?: string;
  headers?: Readonly<Record<string, string>>;
  timeoutMs?: number;
};
type Answer = {
  status: number | 'network';
  code: string | null;
  body: unknown;
  timing: string | null;
  retryAfterS: number | null;
};

const NO_ANSWER: Answer = {
  status: 'network',
  code: null,
  body: null,
  timing: null,
  retryAfterS: null,
};

/** What every mode shares: the arguments, the pooled client and the stop flag. */
class LoadClient {
  readonly args: LoadArgs;
  readonly deps: LoadDeps;
  readonly local: boolean;
  readonly pool = createPool(POOL_LIMIT);
  stopped = false;

  constructor(args: LoadArgs, deps: LoadDeps) {
    this.args = args;
    this.deps = deps;
    this.local = environmentOf(args.baseUrl) === 'local';
  }

  /** The headers of an account's requests and sockets; staging's edge sets the address itself. */
  addressHeaders(index: number | null): Record<string, string> {
    return this.local && index !== null ? { 'X-Real-IP': forwardedAddress(index) } : {};
  }

  /** Sleeps in slices, so a run that stopped leaves no long timer behind. */
  async pause(ms: number): Promise<void> {
    const until = this.deps.nowMs() + ms;
    for (;;) {
      const left = until - this.deps.nowMs();
      if (left <= 0) {
        return;
      }
      if (this.stopped) {
        throw new StopError('stopped');
      }
      await this.deps.sleep(Math.min(left, PAUSE_SLICE_MS));
    }
  }

  /** One request outside the pool; a refused, cut or timed-out one answers 'network'. */
  async raw(call: Call): Promise<Answer> {
    const headers: Record<string, string> = {
      ...(call.path.startsWith('/v1/') ? { 'X-OS-Client': call.client ?? PERF_CLIENT } : {}),
      ...this.addressHeaders(call.index),
      ...call.headers,
    };
    if (call.token !== undefined && call.token !== null) {
      headers.Authorization = `Bearer ${call.token}`;
    }
    if (call.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    try {
      const response = await this.deps.fetch(`${this.args.baseUrl}${call.path}`, {
        method: call.method,
        headers,
        ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
        redirect: 'manual',
        signal: AbortSignal.timeout(call.timeoutMs ?? REQUEST_TIMEOUT_MS),
      });
      const isJson = (response.headers.get('Content-Type') ?? '').includes('json');
      const raw = await response.arrayBuffer();
      let body: unknown = null;
      if (isJson && raw.byteLength > 0) {
        try {
          body = JSON.parse(new TextDecoder().decode(raw));
        } catch {
          body = null;
        }
      }
      const code = field(field(body, 'error'), 'code');
      const retryAfter = response.headers.get('Retry-After');
      return {
        status: response.status,
        code: response.ok
          ? null
          : typeof code === 'string' && /^[a-z0-9_]{1,64}$/.test(code)
            ? code
            : 'no_error_code',
        body,
        timing: response.headers.get('Server-Timing'),
        retryAfterS:
          retryAfter !== null && /^[0-9]{1,6}$/.test(retryAfter) ? Number(retryAfter) : null,
      };
    } catch {
      return NO_ANSWER;
    }
  }

  /** A pooled request of the setup or of another mode; a stopped run makes no more of them. */
  send(call: Call): Promise<Answer> {
    return this.pool(() => {
      if (this.stopped) {
        throw new StopError('stopped');
      }
      return this.raw(call);
    });
  }

  /** A setup request that must answer one of `expected`; `route` is the pattern a failure names. */
  async expect(expected: readonly number[], route: string, call: Call): Promise<Answer> {
    const answer = await this.send(call);
    if (answer.status === 'network' || !expected.includes(answer.status)) {
      const who = call.index === null ? '' : `account ${String(call.index)} `;
      throw new StopError(
        `setup failed: ${who}${call.method} ${route} answered ${describeAnswer(answer)}`,
      );
    }
    return answer;
  }
}

function describeAnswer(answer: Answer): string {
  return answer.status === 'network'
    ? 'nothing'
    : `${String(answer.status)} ${answer.code ?? 'without the expected body'}`;
}

/** Runs `task` over the items, `limit` at a time; the first failure stops the run and is thrown. */
async function forEachAtOnce<T>(
  client: LoadClient,
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length && !client.stopped) {
      const item = items.slice(next, next + 1);
      next += 1;
      for (const one of item) {
        try {
          await task(one);
        } catch (error) {
          client.stopped = true;
          throw error;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

function accountIndexes(first: number, last: number): number[] {
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}

type SignInResult = { kind: 'signed_in'; token: string; created: boolean } | { kind: 'absent' };

/**
 * E-AUTH-01, then E-AUTH-02 with the review code, as `signIn` of perf-account.ts does, waiting out
 * `rate_limited`. With `mayCreate` a new account's first sign-in creates it, else it is 'absent'.
 */
async function signInAccount(
  client: LoadClient,
  index: number,
  reviewCode: string,
  mayCreate: boolean,
): Promise<SignInResult> {
  const { deps } = client;
  const call = async (path: string, body: unknown): Promise<Answer> => {
    for (;;) {
      const answer = await client.send({ method: 'POST', path, index, body });
      if (answer.status !== 429 || answer.code !== 'rate_limited') {
        return answer;
      }
      const seconds = (answer.retryAfterS ?? DEFAULT_RETRY_AFTER_S) + 1;
      deps.print(`setup: waiting ${String(seconds)} s for the sign-in limit`);
      await client.pause(seconds * SECOND_MS);
    }
  };
  const failed = (answer: Answer): StopError =>
    new StopError(
      `setup failed: account ${String(index)} sign-in answered ${describeAnswer(answer)}`,
    );
  const details = {
    age: { method: 'none', sourceTier: null },
    agreements: {
      termsVersion: LEGAL_VERSIONS.terms,
      contentPolicyVersion: LEGAL_VERSIONS.content_policy,
      privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
    },
  };
  for (;;) {
    const start = await call('/v1/auth/email/start', { email: loadEmail(index) });
    const pendingToken = textField(start.body, 'pendingToken');
    if (start.status !== 200 || pendingToken === null) {
      throw failed(start);
    }
    const startedAt = deps.nowMs();
    const verify = (signup?: Record<string, unknown>): Promise<Answer> =>
      call('/v1/auth/email/verify', {
        pendingToken,
        code: reviewCode,
        ...(signup === undefined ? {} : { signup }),
      });
    let answer = await verify();
    let created = false;
    if (answer.status === 422 && answer.code === 'signup_details_required') {
      if (!mayCreate) {
        return { kind: 'absent' };
      }
      created = true;
      answer = await verify(details);
      const stateField = field(field(field(answer.body, 'error'), 'fields'), 'signup.state');
      if (answer.status === 400 && stateField === 'required') {
        answer = await verify({ ...details, state: homePointFor(index).expect });
      }
    }
    if (answer.code === 'signup_limit_reached') {
      throw new SignupLimitError(index);
    }
    if (answer.code === 'code_expired' && deps.nowMs() - startedAt >= CODE_LIFE_MS) {
      continue; // The code ran out while the verify limit was waited on.
    }
    const token = textField(answer.body, 'token');
    if (answer.status !== 200 || token === null) {
      throw failed(answer);
    }
    return { kind: 'signed_in', token, created };
  }
}

function makeRunTag(random: () => number): string {
  return Math.floor(random() * 0x10000)
    .toString(16)
    .padStart(4, '0')
    .slice(-4);
}

/** Brings the account to the end of onboarding at its home point (L-onboarding); returns its id. */
async function onboard(client: LoadClient, account: Account, runTag: string): Promise<string> {
  const { index, token } = account;
  const seen = new Set<string>();
  for (;;) {
    const me = await client.expect([200], '/v1/me', {
      method: 'GET',
      path: '/v1/me',
      index,
      token,
    });
    const step = textField(me.body, 'onboardingStep');
    const id = textField(me.body, 'id');
    if (step === 'done' && id !== null) {
      return id;
    }
    if (step === null || id === null || seen.has(step)) {
      throw new StopError(
        `setup failed: account ${String(index)} onboarding stuck at ${step ?? 'no step'}`,
      );
    }
    seen.add(step);
    switch (step) {
      case 'photo': {
        const path = '/v1/me/onboarding/skip';
        await client.expect([200], path, { method: 'POST', path, index, token, body: { step } });
        break;
      }
      case 'handle':
        await setHandle(client, account, runTag);
        break;
      case 'issues':
        await setIssues(client, account);
        break;
      case 'location': {
        const { lat, lng } = homePointFor(index);
        const path = '/v1/me/location';
        const body = { lat, lng, precision: 'exact' };
        await client.expect([200], path, { method: 'PUT', path, index, token, body });
        break;
      }
      default:
        throw new StopError(
          `setup failed: account ${String(index)} onboarding has an unknown step`,
        );
    }
  }
}

async function setHandle(client: LoadClient, account: Account, runTag: string): Promise<void> {
  const { index, token } = account;
  const path = '/v1/me/handle';
  let tag = runTag;
  for (let attempt = 0; ; attempt += 1) {
    const answer = await client.send({
      method: 'PUT',
      path,
      index,
      token,
      body: { handle: loadHandle(index, tag) },
    });
    if (answer.status === 200) {
      return;
    }
    if (answer.status !== 409 || answer.code !== 'handle_taken' || attempt >= HANDLE_RETRIES) {
      throw new StopError(
        `setup failed: account ${String(index)} PUT ${path} answered ${describeAnswer(answer)}`,
      );
    }
    tag = makeRunTag(client.deps.random);
  }
}

/** The first five issues of the reference list by `sort`, the first two starred (E-ME-09). */
async function setIssues(client: LoadClient, { index, token }: Account): Promise<void> {
  const list = await client.expect([200], '/v1/issues', {
    method: 'GET',
    path: '/v1/issues',
    index,
    token,
  });
  const ids = itemsOf(list.body)
    .map((item) => ({ id: textField(item, 'id'), sort: Number(field(item, 'sort')) }))
    .sort((a, b) => a.sort - b.sort)
    .flatMap(({ id }) => (id === null ? [] : [id]))
    .slice(0, ISSUES_PICKED);
  if (ids.length < ISSUES_PICKED) {
    throw new StopError('setup failed: GET /v1/issues answered fewer than five issues');
  }
  const path = '/v1/me/issues';
  await client.expect([200], path, {
    method: 'PUT',
    path,
    index,
    token,
    body: { issues: ids.map((issueId, i) => ({ issueId, starred: i < ISSUES_STARRED })) },
  });
}

/** Readiness, the tile version and the covered areas. */
async function prepare(client: LoadClient): Promise<{ tileVersion: string; areas: MapArea[] }> {
  await client.expect([200], '/readyz', { method: 'GET', path: '/readyz', index: null });
  const meta = await client.expect([200], '/v1/map/meta', {
    method: 'GET',
    path: '/v1/map/meta',
    index: null,
    client: 'web',
  });
  const coverage = await client.expect([200], '/v1/coverage', {
    method: 'GET',
    path: '/v1/coverage',
    index: null,
  });
  const areas = z.array(z.enum(COVERAGE_AREAS)).safeParse(field(coverage.body, 'areas'));
  return {
    tileVersion: textField(meta.body, 'tileVersion') ?? 'none',
    areas: areas.success ? areas.data : [],
  };
}

/** Signs in and onboards every account, five at a time; the result is in account order. */
async function prepareAccounts(
  client: LoadClient,
  reviewCode: string,
): Promise<{ accounts: Account[]; ids: string[] }> {
  const { args, deps } = client;
  const runTag = makeRunTag(deps.random);
  const ready = new Map<number, { account: Account; id: string }>();
  const indexes = accountIndexes(1, args.users);
  try {
    await forEachAtOnce(client, indexes, SETUP_POOL, async (index) => {
      const result = await signInAccount(client, index, reviewCode, true);
      if (result.kind === 'absent') {
        throw new StopError(`setup failed: account ${String(index)} does not exist`);
      }
      const account = { index, token: result.token };
      ready.set(index, { account, id: await onboard(client, account, runTag) });
      if (!client.stopped) {
        deps.print(`setup: ${String(ready.size)} of ${String(args.users)} accounts ready`);
      }
    });
  } catch (error) {
    if (error instanceof SignupLimitError) {
      throw new StopError(
        `setup failed: account ${String(error.index)} is new and the sign-up limit is reached; create the accounts first with --create-accounts`,
      );
    }
    throw error;
  }
  const ordered = indexes.flatMap((index) => ready.get(index) ?? []);
  return { accounts: ordered.map(({ account }) => account), ids: ordered.map(({ id }) => id) };
}

/** One active conversation per pair of accounts (E-MSG-02); the ids by pair, in pair order. */
async function prepareConversations(
  client: LoadClient,
  accounts: readonly Account[],
  ids: readonly string[],
): Promise<string[]> {
  const conversations: string[] = [];
  const pairs = accountIndexes(1, accounts.length / 2);
  await forEachAtOnce(client, pairs, SETUP_POOL, async (pair) => {
    const odd = accounts[pair * 2 - 2];
    const even = accounts[pair * 2 - 1];
    const oddId = ids[pair * 2 - 2];
    const evenId = ids[pair * 2 - 1];
    if (odd === undefined || even === undefined || oddId === undefined || evenId === undefined) {
      throw new StopError('setup failed: an account has no partner');
    }
    await client.expect([200], '/v1/users/:id/follow', {
      method: 'POST',
      path: `/v1/users/${encodeURIComponent(oddId)}/follow`,
      ...even,
    });
    const started = await client.expect([200, 201], '/v1/conversations', {
      method: 'POST',
      path: '/v1/conversations',
      ...odd,
      body: {
        userId: evenId,
        message: { id: client.deps.newId(), body: 'Load test conversation' },
      },
    });
    const conversation = field(started.body, 'conversation');
    const id = textField(conversation, 'id');
    let state = textField(conversation, 'state');
    if (id !== null && state === 'request_outgoing') {
      const accepted = await client.expect([200], '/v1/conversations/:id/accept', {
        method: 'POST',
        path: `/v1/conversations/${encodeURIComponent(id)}/accept`,
        ...even,
      });
      state = textField(accepted.body, 'state');
    }
    if (id === null || state !== 'active') {
      throw new StopError(
        `setup failed: the conversation of accounts ${String(odd.index)} and ${String(even.index)} is not active`,
      );
    }
    conversations[pair - 1] = id;
  });
  return conversations;
}

/** The slugs of the first 100 offices of the nation by opportunity (E-EXP-01). */
async function readSlugs(client: LoadClient, account: Account): Promise<string[]> {
  const slugs: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Answer = await client.expect([200], '/v1/offices', {
      method: 'GET',
      path: `/v1/offices?scope=nation&sort=opportunity&limit=${String(LIST_LIMIT)}${cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`}`,
      ...account,
    });
    slugs.push(...itemsOf(page.body).flatMap((item) => textField(item, 'slug') ?? []));
    cursor = textField(page.body, 'nextCursor');
  } while (cursor !== null && slugs.length < OFFICE_SLUGS);
  if (slugs.length < OFFICE_SLUGS) {
    throw new StopError(`setup failed: GET /v1/offices holds fewer than ${String(OFFICE_SLUGS)}`);
  }
  return slugs.slice(0, OFFICE_SLUGS);
}

export type PlannedTile = { readonly path: string; readonly group: string };

/** TILE_PLAN_TOTAL distinct tiles, the groups of BUD-tile-uncached taking turns. */
export function planTiles(version: string, areas: readonly MapArea[]): PlannedTile[] {
  const points = LOOKUP_POINTS.filter(({ expect }) => expect !== 'outside').map(
    ({ lng, lat }): LngLat => [lng, lat],
  );
  const perRun = TILE_PERF_GROUPS.reduce((sum, { size }) => sum + size, 0);
  const groups = TILE_PERF_GROUPS.map((group) =>
    selectTiles({ ...group, size: (group.size * TILE_PLAN_TOTAL) / perRun }, points, areas).map(
      (tile) => ({ path: tilePath(version, group.layer, tile), group: groupLabel(group) }),
    ),
  );
  const longest = Math.max(...groups.map((tiles) => tiles.length));
  return Array.from({ length: longest }, (_, i) =>
    groups.flatMap((tiles) => tiles.slice(i, i + 1)),
  ).flat();
}

type RunPlan = {
  accounts: readonly Account[];
  conversations: readonly string[];
  slugs: readonly string[];
  tiles: readonly PlannedTile[];
  tileVersion: string;
};

type Slot = { readonly account: Account; socket: SocketLike | null; attempt: number };

type RawSample = {
  endpoint: EndpointId;
  group: string | null;
  startMs: number;
  endMs: number;
  serverMs: number | null;
  status: number | 'network';
  code: string | null;
};

type TrackedSend = {
  readonly recipient: number;
  readonly startMs: number;
  readonly recipientOpen: boolean;
  endMs: number | null;
  sent: boolean | null;
  frameAt: number | null;
};

type RestartState = {
  startMs: number;
  readyMs: number | null;
  notObserved: boolean;
  failed: boolean;
};

const SERVER_TIMING_MISSING = 'responses carry no Server-Timing';

/** The timed part of a load run: the sockets, the lanes and what they saw. */
class TimedRun {
  private readonly client: LoadClient;
  private readonly plan: RunPlan;
  private readonly slots: Slot[] = [];
  private readonly samples: RawSample[] = [];
  private readonly inFlight = new Set<RawSample>();
  private readonly sends = new Map<string, TrackedSend>();
  private readonly loopSendTimes: number[] = [];
  private readonly socketSamples: { atS: number; open: number }[] = [];
  private readonly closes: Record<string, number> = {};
  private readonly connectionSamples: {
    atS: number;
    count: number | null;
    reason: 'command_failed' | 'not_a_number' | null;
  }[] = [];
  private readonly points: { point: LookupPoint; got: string | null; attempted: boolean }[];
  private readonly people = new Set<string>();
  private reconnects = 0;
  private loopSends = 0;
  private laneSends = 0;
  private messageNumber = 0;
  private nextTile = 0;
  private tilesExhausted = false;
  private startMs = 0;
  private restart: RestartState | null = null;
  private samplingDone = false;
  private ended = false;
  private failure: Error | null = null;

  constructor(client: LoadClient, plan: RunPlan) {
    this.client = client;
    this.plan = plan;
    this.points = LOOKUP_POINTS.map((point) => ({ point, got: null, attempted: false }));
  }

  private now(): number {
    return this.client.deps.nowMs();
  }

  private atS(ms: number): number {
    return Math.round(ms - this.startMs) / SECOND_MS;
  }

  /** True once no request may start: the time is up and the connection sampling has ended. */
  private isOver(): boolean {
    const { durationS, maxExtendS } = this.client.args;
    const past = this.now() - this.startMs - durationS * SECOND_MS;
    return (
      this.ended ||
      this.failure !== null ||
      (past >= 0 && (this.samplingDone || past >= maxExtendS * SECOND_MS))
    );
  }

  private async pauseUntil(ms: number): Promise<void> {
    while (!this.isOver()) {
      const left = ms - this.now();
      if (left <= 0) {
        return;
      }
      await this.client.deps.sleep(Math.min(left, PAUSE_SLICE_MS));
    }
  }

  // Sockets

  private openCount(): number {
    return this.slots.filter(({ socket }) => socket?.isOpen() === true).length;
  }

  private connect(slot: Slot): void {
    const { args, deps } = this.client;
    const { index, token } = slot.account;
    const url = `${args.baseUrl.replace(/^http/i, 'ws')}${WS_PATH}?client=${encodeURIComponent(PERF_CLIENT)}`;
    const socket = deps.openSocket(url, {
      Authorization: `Bearer ${token}`,
      'X-OS-Client': PERF_CLIENT,
      ...this.client.addressHeaders(index),
    });
    slot.socket = socket;
    socket.onOpen(() => {
      slot.attempt = 0;
    });
    socket.onText((text) => {
      this.onFrame(index, text);
    });
    socket.onClose((code) => {
      if (slot.socket !== socket) {
        return;
      }
      slot.socket = null;
      if (this.ended) {
        return;
      }
      this.closes[String(code)] = (this.closes[String(code)] ?? 0) + 1;
      if (
        code === WS_CLOSE.normal ||
        code === WS_CLOSE.sessionEnded ||
        code === WS_CLOSE.replaced
      ) {
        return;
      }
      const most =
        code === WS_CLOSE.goingAway
          ? RECONNECT_DEPLOY_SPREAD_MS
          : Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** slot.attempt);
      slot.attempt += code === WS_CLOSE.goingAway ? 0 : 1;
      void deps.sleep(deps.random() * most).then(() => {
        if (!this.ended) {
          this.reconnects += 1;
          this.connect(slot);
        }
      });
    });
  }

  private onFrame(index: number, text: string): void {
    let frame: unknown;
    try {
      frame = JSON.parse(text);
    } catch {
      return;
    }
    if (field(frame, 'type') !== 'message') {
      return;
    }
    const send = this.sends.get(textField(frame, 'messageId') ?? '');
    if (send !== undefined && send.recipient === index && send.frameAt === null) {
      send.frameAt = this.now();
    }
  }

  /** Opens the sockets, each account in turn; false when too few are open after a minute. */
  async openSockets(): Promise<boolean> {
    const { args, deps } = this.client;
    for (let i = 0; i < args.sockets; i += 1) {
      const account = this.plan.accounts[i % args.users];
      if (account !== undefined) {
        const slot: Slot = { account, socket: null, attempt: 0 };
        this.slots.push(slot);
        this.connect(slot);
        await deps.sleep(SOCKET_OPEN_GAP_MS);
      }
    }
    const until = this.now() + SOCKET_OPEN_WAIT_MS;
    while (this.openCount() < APPLIED_SHARE * args.sockets) {
      if (this.now() >= until) {
        return false;
      }
      await deps.sleep(READY_POLL_MS);
    }
    return true;
  }

  close(): void {
    this.ended = true;
    for (const { socket } of this.slots) {
      socket?.close(WS_CLOSE.normal);
    }
  }

  // Requests

  /** One measured request; null when the run ended before it could start or before it answered. */
  private async measured(
    endpoint: EndpointId,
    group: string | null,
    call: Call,
    onStart?: (startMs: number) => void,
  ): Promise<{ answer: Answer; startMs: number; endMs: number } | null> {
    return this.client.pool(async () => {
      if (this.isOver()) {
        return null;
      }
      const startMs = this.now();
      onStart?.(startMs);
      const sample: RawSample = {
        endpoint,
        group,
        startMs,
        endMs: startMs,
        serverMs: null,
        status: 'network',
        code: null,
      };
      this.inFlight.add(sample);
      this.samples.push(sample);
      const answer = await this.client.raw(call);
      if (!this.inFlight.delete(sample)) {
        return null;
      }
      const endMs = this.now();
      sample.endMs = endMs;
      sample.status = answer.status;
      sample.code = answer.code;
      try {
        sample.serverMs = serverTimingMs(answer.timing);
      } catch {
        // A proxy's own error page has no time; the API's expected answers always have one.
        if (isExpected(endpoint, answer.status, answer.code)) {
          this.failure ??= new StopError(SERVER_TIMING_MISSING);
        }
      }
      return { answer, startMs, endMs };
    });
  }

  private async sendMessage(account: Account, from: 'loop' | 'lane'): Promise<void> {
    const conversation = this.plan.conversations[Math.ceil(account.index / 2) - 1] ?? '';
    const recipient = partnerOf(account.index);
    const id = this.client.deps.newId();
    this.messageNumber += 1;
    const result = await this.measured(
      'send',
      null,
      {
        method: 'POST',
        path: `/v1/conversations/${encodeURIComponent(conversation)}/messages`,
        ...account,
        body: { id, body: `Load test message ${String(this.messageNumber)}` },
      },
      (startMs) => {
        this.sends.set(id, {
          recipient,
          startMs,
          recipientOpen: this.slots.some(
            (slot) => slot.account.index === recipient && slot.socket?.isOpen() === true,
          ),
          endMs: null,
          sent: null,
          frameAt: null,
        });
        if (from === 'loop') {
          this.loopSends += 1;
          this.loopSendTimes.push(startMs);
        } else {
          this.laneSends += 1;
        }
      },
    );
    const entry = this.sends.get(id);
    if (result !== null && entry !== undefined) {
      entry.endMs = result.endMs;
      entry.sent = result.answer.status === 201;
    }
  }

  // Lanes

  /** One user's loop: a feed page, an office, a search, a list, a tile and, every third time, a send. */
  private async userLane(account: Account): Promise<void> {
    const { deps } = this.client;
    const offset = account.index - 1;
    let lastBuild: number | null = null;
    let cursor: string | null = null;
    let stateTurn = offset;
    const feed = async (): Promise<void> => {
      const build: boolean = lastBuild === null || this.now() - lastBuild >= FEED_BUILD_GAP_MS;
      const query: string = build
        ? '?refresh=1'
        : cursor === null
          ? ''
          : `?cursor=${encodeURIComponent(cursor)}`;
      const result = await this.measured(build ? 'feed.build' : 'feed.page', null, {
        method: 'GET',
        path: `/v1/feed${query}`,
        ...account,
      });
      cursor = null;
      if (result?.answer.status === 200) {
        if (build) {
          lastBuild = result.endMs;
        }
        // A short page is the snapshot's last: its cursor asks for a build inside the 30 seconds.
        if (itemsOf(result.answer.body).length >= FEED_PAGE) {
          cursor = textField(result.answer.body, 'nextCursor');
        }
      }
    };
    const office = async (loop: number): Promise<void> => {
      const slug = this.plan.slugs[(offset * 2 + loop) % this.plan.slugs.length] ?? '';
      const result = await this.measured('office', null, {
        method: 'GET',
        path: `/v1/offices/${encodeURIComponent(slug)}`,
        ...account,
      });
      const holders = field(result?.answer.body, 'officeholders');
      for (const holder of Array.isArray(holders) ? holders : []) {
        const person = textField(field(holder, 'person'), 'id');
        if (person !== null) {
          this.people.add(person);
        }
      }
    };
    const search = async (loop: number): Promise<void> => {
      const question = PERF_SEARCH_QUESTIONS[(offset + loop) % PERF_SEARCH_QUESTIONS.length] ?? '';
      await this.measured('search', null, {
        method: 'GET',
        path: `/v1/search?q=${encodeURIComponent(question)}`,
        ...account,
      });
    };
    const list = async (loop: number): Promise<void> => {
      const turn = (offset + loop) % (LIST_SORTS.length * LIST_SCOPES.length);
      const scope = LIST_SCOPES[turn % LIST_SCOPES.length] ?? LIST_SCOPES[0];
      const sort = LIST_SORTS[Math.floor(turn / LIST_SCOPES.length)] ?? LIST_SORTS[0];
      let state = '';
      if (scope === 'state') {
        state = `&state=${PERF_STATES[stateTurn % PERF_STATES.length] ?? ''}`;
        stateTurn += 1;
      }
      await this.measured('list', null, {
        method: 'GET',
        path: `/v1/offices?scope=${scope}&sort=${sort}${state}`,
        ...account,
      });
    };
    const tile = async (): Promise<void> => {
      const planned = this.plan.tiles[this.nextTile];
      if (planned === undefined) {
        this.tilesExhausted = true;
        return;
      }
      this.nextTile += 1;
      await this.measured('tile', planned.group, {
        method: 'GET',
        path: planned.path,
        index: account.index,
        headers: { 'Accept-Encoding': 'gzip' },
      });
    };
    await this.pauseUntil(this.startMs + deps.random() * SECOND_MS);
    for (let loop = 0; ; loop += 1) {
      const steps = [
        feed,
        () => office(loop),
        () => search(loop),
        () => list(loop),
        tile,
        ...(loop % 3 === 2 ? [() => this.sendMessage(account, 'loop')] : []),
      ];
      for (const step of steps) {
        if (this.isOver()) {
          return;
        }
        await step();
        await this.pauseUntil(this.now() + THINK_MS);
      }
    }
  }

  /** Tops the users' sends up to the target rate, evenly spaced over the accounts in turn. */
  private async sendLane(): Promise<void> {
    const { accounts } = this.plan;
    let nextAt = this.startMs;
    let recountAt = this.startMs;
    let rate = 0;
    for (let turn = 0; !this.isOver();) {
      const now = this.now();
      if (now >= recountAt) {
        const recent = this.loopSendTimes.filter((at) => at > now - LANE_WINDOW_MS).length;
        rate = laneRate(this.client.args.sendsPerSecond, recent);
        recountAt += LANE_WINDOW_MS;
        continue;
      }
      if (rate <= 0) {
        await this.pauseUntil(recountAt);
        nextAt = Math.max(nextAt, this.now());
        continue;
      }
      if (now < nextAt) {
        await this.pauseUntil(Math.min(nextAt, recountAt));
        continue;
      }
      // A late timer is caught up; a stall of over a second is not turned into a burst.
      nextAt = Math.max(nextAt, now - SECOND_MS) + SECOND_MS / rate;
      const account = accounts[turn % accounts.length];
      turn += 1;
      if (account !== undefined) {
        this.background(this.sendMessage(account, 'lane'));
      }
    }
  }

  /** Each lookup point once (D-210), from the accounts in turn. */
  private async lookupLane(): Promise<void> {
    for (const [k, entry] of this.points.entries()) {
      await this.pauseUntil(this.startMs + LOOKUP_START_MS + k * POINT_GAP_MS);
      if (this.isOver()) {
        return;
      }
      const account = this.plan.accounts[k % this.plan.accounts.length];
      if (account !== undefined) {
        this.background(this.lookUp(entry, account));
      }
    }
  }

  private async lookUp(entry: (typeof this.points)[number], account: Account): Promise<void> {
    const seen = { refused: false };
    const request = (endpoint: 'lookup' | 'lookup.check', call: Call): Promise<Answer | null> =>
      this.measured(endpoint, null, call).then((result) => {
        if (result === null) {
          return null;
        }
        entry.attempted = true;
        const { answer, startMs, endMs } = result;
        seen.refused ||=
          isRefusal(answer.status, answer.code) && inRestartWindow(startMs, endMs, this.restart);
        return answer;
      });
    entry.got = await resolvePoint(entry.point, account, request);
    if (!seen.refused) {
      return;
    }
    // The restart cut this point off: ask once more, 10 seconds after the window's end.
    while (!this.isOver() && this.restart?.readyMs === null) {
      await this.pauseUntil(this.now() + SECOND_MS);
    }
    const readyMs = this.restart?.readyMs ?? this.now();
    await this.pauseUntil(readyMs + RESTART_SETTLE_MS + LOOKUP_RETRY_MS);
    if (!this.isOver()) {
      entry.got = await resolvePoint(entry.point, account, request);
    }
  }

  /** The money and record pages of the holders the office pages named (D-949). */
  private async peopleLane(): Promise<void> {
    const { accounts } = this.plan;
    for (let turn = 0; !this.isOver(); turn += 1) {
      await this.pauseUntil(this.startMs + (turn + 1) * PEOPLE_GAP_MS);
      const people = [...this.people];
      const person = people[Math.floor(turn / 2) % Math.max(people.length, 1)];
      const account = accounts[turn % accounts.length];
      if (person !== undefined && account !== undefined && !this.isOver()) {
        const page = turn % 2 === 0 ? 'money' : 'record';
        this.background(
          this.measured(page, null, {
            method: 'GET',
            path: `/v1/people/${encodeURIComponent(person)}/${page}`,
            ...account,
          }),
        );
      }
    }
  }

  private async socketSampler(): Promise<void> {
    for (let at = this.startMs; ; at += SOCKET_SAMPLE_MS) {
      await this.pauseUntil(at);
      if (this.isOver()) {
        return;
      }
      this.socketSamples.push({ atS: this.atS(this.now()), open: this.openCount() });
    }
  }

  // The restart and the database connections (OPS-load-test)

  private exec(
    command: string,
    env: Readonly<Record<string, string>>,
  ): Promise<{ code: number; stdout: string }> {
    return this.client.deps.exec(command, env).catch(() => ({ code: 1, stdout: '' }));
  }

  private async restartLane(command: string): Promise<void> {
    const { args } = this.client;
    await this.pauseUntil(this.startMs + args.restartAtS * SECOND_MS);
    if (this.isOver()) {
      return;
    }
    const state: RestartState = {
      startMs: this.now(),
      readyMs: null,
      notObserved: false,
      failed: false,
    };
    this.restart = state;
    this.client.deps.print('load: restart started');
    const env = { LOAD_RESTART_AT: new Date(state.startMs).toISOString() };
    let returnedAt: number | null = null;
    const finished = this.exec(command, env).then(({ code }) => {
      returnedAt = this.now();
      state.failed = code !== 0;
    });
    const readyMs =
      args.readyCommand === null
        ? await this.pollReadiness(state, () => returnedAt)
        : await finished.then(() => this.askReadiness(state, args.readyCommand ?? '', env));
    await finished;
    if (!state.failed) {
      state.readyMs = readyMs;
    }
    this.client.deps.print(
      state.readyMs === null ? 'load: the api did not report ready' : 'load: the api is ready',
    );
  }

  /** The first good /readyz after a failed one; with no failed one, a minute after the command. */
  private async pollReadiness(
    state: RestartState,
    returnedAt: () => number | null,
  ): Promise<number | null> {
    let sawFailure = false;
    while (!this.isOver() && !state.failed && this.now() - state.startMs < READY_LIMIT_MS) {
      const answer = await this.client.raw({
        method: 'GET',
        path: '/readyz',
        index: null,
        timeoutMs: READY_POLL_TIMEOUT_MS,
      });
      if (answer.status !== 200) {
        sawFailure = true;
      } else if (sawFailure) {
        return this.now();
      }
      const returned = returnedAt();
      if (!sawFailure && returned !== null && this.now() - returned >= NOT_OBSERVED_MS) {
        state.notObserved = true;
        return returned + NOT_OBSERVED_MS;
      }
      await this.pauseUntil(this.now() + READY_POLL_MS);
    }
    return null;
  }

  private async askReadiness(
    state: RestartState,
    command: string,
    env: Readonly<Record<string, string>>,
  ): Promise<number | null> {
    while (!this.isOver() && !state.failed && this.now() - state.startMs < READY_LIMIT_MS) {
      const { code } = await this.exec(command, env);
      if (code === 0) {
        return this.now();
      }
      await this.pauseUntil(this.now() + READY_COMMAND_EVERY_MS);
    }
    return null;
  }

  private async connectionSampler(command: string): Promise<void> {
    const { restartCommand, restartAtS, sampleEveryS } = this.client.args;
    const every = sampleEveryS * SECOND_MS;
    const first =
      this.startMs + (restartCommand === null ? 0 : restartAtS * SECOND_MS - SAMPLE_BEFORE_MS);
    for (let at = first; ; at += every) {
      while (at + every <= this.now()) {
        at += every; // A slow command skips the turns it ran through.
      }
      await this.pauseUntil(at);
      if (this.isOver()) {
        break;
      }
      const startedAt = this.now();
      const { code, stdout } = await this.exec(command, {});
      const text = stdout.trim();
      const isNumber = /^[0-9]{1,6}$/.test(text);
      if (!this.ended) {
        this.connectionSamples.push({
          atS: this.atS(startedAt),
          count: code === 0 && isNumber ? Number(text) : null,
          reason: code !== 0 ? 'command_failed' : isNumber ? null : 'not_a_number',
        });
      }
      const from = this.restart?.failed === true ? this.restart.startMs : this.restart?.readyMs;
      if (from !== undefined && from !== null && startedAt >= from + SAMPLE_AFTER_MS) {
        break;
      }
    }
    this.samplingDone = true;
  }

  // The run

  /** Work nobody awaits: a defect in it ends the run instead of being lost. */
  private background(work: Promise<unknown>): void {
    void work.catch((error: unknown) => {
      this.failure ??= error instanceof Error ? error : new Error('a lane failed');
    });
  }

  private pendingFrames(): boolean {
    const now = this.now();
    return [...this.sends.values()].some(
      (send) =>
        send.frameAt === null &&
        send.recipientOpen &&
        send.sent !== false &&
        now - send.startMs < FRAME_WAIT_MS,
    );
  }

  async run(): Promise<RunFacts> {
    const { args, deps } = this.client;
    const { restartCommand, sampleCommand } = args;
    this.startMs = this.now();
    // Sampling keeps the run going past its time only when a restart sets its end.
    this.samplingDone = sampleCommand === null || restartCommand === null;
    for (const account of this.plan.accounts) {
      this.background(this.userLane(account));
    }
    this.background(this.sendLane());
    this.background(this.lookupLane());
    this.background(this.peopleLane());
    this.background(this.socketSampler());
    if (restartCommand !== null) {
      this.background(this.restartLane(restartCommand));
    }
    if (sampleCommand !== null) {
      this.background(this.connectionSampler(sampleCommand));
    }
    while (!this.isOver()) {
      const left = this.startMs + args.durationS * SECOND_MS - this.now();
      await deps.sleep(left > 0 ? Math.min(left, SECOND_MS) : READY_POLL_MS);
    }
    const endedAt = this.now();
    const drainUntil = endedAt + DRAIN_MS;
    while (this.failure === null && this.inFlight.size > 0 && this.now() < drainUntil) {
      await deps.sleep(READY_POLL_MS);
    }
    for (const sample of this.inFlight) {
      sample.endMs = this.now(); // Given up on: it stays a network error.
    }
    this.inFlight.clear();
    while (this.failure === null && this.pendingFrames()) {
      await deps.sleep(READY_POLL_MS);
    }
    this.close();
    if (this.failure !== null) {
      throw this.failure;
    }
    return this.facts(endedAt);
  }

  private facts(endedAt: number): RunFacts {
    const { args } = this.client;
    const { restart } = this;
    const frames: { atMs: number; ms: number }[] = [];
    let framesMissed = 0;
    let excludedFromFrame = 0;
    for (const { startMs, endMs, recipientOpen, sent, frameAt } of this.sends.values()) {
      if (!recipientOpen || sent !== true || inRestartWindow(startMs, endMs ?? startMs, restart)) {
        excludedFromFrame += 1;
        continue;
      }
      const ms = frameAt === null ? FRAME_WAIT_MS : Math.min(frameAt - startMs, FRAME_WAIT_MS);
      framesMissed += ms >= FRAME_WAIT_MS ? 1 : 0;
      frames.push({ atMs: Math.round(startMs - this.startMs), ms: Math.round(ms * 10) / 10 });
    }
    return {
      config: args,
      actualDurationS: this.atS(endedAt),
      samples: this.samples.map(({ endpoint, group, startMs, endMs, serverMs, status, code }) => ({
        endpoint,
        atMs: Math.round(startMs - this.startMs),
        serverMs,
        status,
        code,
        inRestartWindow: inRestartWindow(startMs, endMs, restart),
        group,
      })),
      frames,
      framesMissed,
      excludedFromFrame,
      sends: { loop: this.loopSends, lane: this.laneSends },
      socketSamples: this.socketSamples,
      socketCloses: this.closes,
      reconnects: this.reconnects,
      restart:
        restart === null
          ? null
          : {
              startedAtS: this.atS(restart.startMs),
              readyAtS: restart.readyMs === null ? null : this.atS(restart.readyMs),
              windowEndAtS:
                restart.readyMs === null ? null : this.atS(restart.readyMs + RESTART_SETTLE_MS),
              notObserved: restart.notObserved,
              failed: restart.failed,
            },
      connectionSamples: args.sampleCommand === null ? null : this.connectionSamples,
      lookup: this.points.map(({ point, got, attempted }) => ({
        id: point.id,
        expect: point.expect,
        got,
        attempted,
      })),
      tilesExhausted: this.tilesExhausted,
      tileVersion: this.plan.tileVersion,
    };
  }
}

/** Sets the location to the point and reads where it resolved: the states seen, or an error code. */
async function resolvePoint(
  point: LookupPoint,
  account: Account,
  request: (endpoint: 'lookup' | 'lookup.check', call: Call) => Promise<Answer | null>,
): Promise<string | null> {
  const located = await request('lookup', {
    method: 'PUT',
    path: '/v1/me/location',
    ...account,
    body: { lat: point.lat, lng: point.lng, precision: 'exact' },
  });
  if (located === null) {
    return null;
  }
  if (located.status !== 200) {
    return located.code ?? 'network';
  }
  const outcome = textField(located.body, 'outcome');
  if (outcome !== 'matched') {
    return outcome !== null && /^[a-z_]{1,40}$/.test(outcome) ? outcome : 'no_outcome';
  }
  const mine = await request('lookup.check', {
    method: 'GET',
    path: `/v1/offices?scope=mine&limit=${String(LIST_LIMIT)}`,
    ...account,
  });
  if (mine === null) {
    return null;
  }
  if (mine.status !== 200) {
    return mine.code ?? 'network';
  }
  const states = itemsOf(mine.body).map((item) => ({
    state: textField(item, 'state') ?? 'none',
    level: textField(item, 'level') ?? 'none',
  }));
  if (mineStateCheck(states, point.expect)) {
    return point.expect;
  }
  const seen = [...new Set(states.map(({ state }) => state))].sort();
  return seen.length === 0 ? 'no_offices' : seen.join('+');
}

function metaFor(client: LoadClient): RunMeta {
  const environment = client.local ? 'local' : 'staging';
  return {
    date: new Date(client.deps.nowMs()).toISOString(),
    gitSha: client.deps.gitSha(),
    environment,
    device: client.deps.device(environment),
    notes: client.args.notes,
  };
}

function writeJson(client: LoadClient, path: string, value: unknown): Promise<void> {
  return client.deps.writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function summaryLines(record: LoadRunRecord): string[] {
  const { budgets, messages, connections, valid, pass, reasons } = record;
  const verdict = !valid ? 'invalid' : pass && reasons.length === 0 ? 'pass' : 'miss';
  const ms = (value: number | null): string => (value === null ? 'none' : `${String(value)} ms`);
  const framesPass =
    messages.frameP95Ms !== null && messages.frameP95Ms <= LOAD_TARGETS.commitToFrameMs;
  return [
    ...budgets.map(
      ({ id, p95Ms, target, pass: met }) =>
        `${id} p95 ${ms(p95Ms)} (target under ${String(target.lt)} ms): ${met ? 'pass' : 'miss'}`,
    ),
    `commit-to-frame p95 ${ms(messages.frameP95Ms)} (target at most ${String(LOAD_TARGETS.commitToFrameMs)} ms): ${framesPass ? 'pass' : 'miss'}`,
    connections === null
      ? 'connections: not sampled'
      : `connections max ${connections.max === null ? 'none' : String(connections.max)} (target under ${String(LOAD_TARGETS.connections)}): ${connections.pass ? 'pass' : 'miss'}`,
    ...record.notes.filter((note) => note.includes('not measured')),
    `TEST-load: ${verdict}${reasons.length === 0 ? '' : ` (${reasons.join(', ')})`}`,
  ];
}

async function runLoad(client: LoadClient, reviewCode: string): Promise<number> {
  const { args, deps } = client;
  const { tileVersion, areas } = await prepare(client);
  if (!TILE_VERSION_PATTERN.test(tileVersion) || areas.length === 0) {
    throw new StopError('setup failed: there is no current tile version or no covered area');
  }
  const { accounts, ids } = await prepareAccounts(client, reviewCode);
  const conversations = await prepareConversations(client, accounts, ids);
  const [first] = accounts;
  if (first === undefined) {
    throw new StopError('setup failed: there is no account');
  }
  const slugs = await readSlugs(client, first);
  const timed = new TimedRun(client, {
    accounts,
    conversations,
    slugs,
    tiles: planTiles(tileVersion, areas),
    tileVersion,
  });
  let facts: RunFacts;
  const meta = metaFor(client);
  try {
    if (!(await timed.openSockets())) {
      deps.print('TEST-load: invalid (sockets not open)');
      return EXIT_NOT_APPLIED;
    }
    deps.print(`load: running for ${String(args.durationS)} s`);
    facts = await timed.run();
  } finally {
    timed.close();
  }
  const record = buildRunRecord(facts, meta);
  if (args.out !== null) {
    await writeJson(client, args.out, record);
  }
  if (args.budgetOut !== null) {
    for (const budget of buildBudgetRecords(facts, meta)) {
      await writeJson(client, args.budgetOut.replaceAll(BUDGET_TOKEN, budget.budget), budget);
    }
  }
  for (const line of summaryLines(record)) {
    deps.print(line);
  }
  if (!record.valid) {
    return EXIT_NOT_APPLIED;
  }
  return record.pass && record.standard ? EXIT_PASS : EXIT_MISS;
}

async function checkPoints(client: LoadClient, reviewCode: string): Promise<number> {
  const { args, deps } = client;
  await prepare(client);
  const { accounts } = await prepareAccounts(client, reviewCode);
  const lastCall = new Map<number, number>();
  const results: { id: string; expect: LookupExpect; got: string | null }[] = [];
  for (const [k, point] of LOOKUP_POINTS.entries()) {
    const account = accounts[k % accounts.length];
    if (account === undefined) {
      continue;
    }
    const earliest = (lastCall.get(account.index) ?? -CHECK_POINT_GAP_MS) + CHECK_POINT_GAP_MS;
    await client.pause(earliest - deps.nowMs());
    lastCall.set(account.index, deps.nowMs());
    const got = await resolvePoint(point, account, (_endpoint, call) => client.send(call));
    results.push({ id: point.id, expect: point.expect, got });
  }
  const wrong = results.filter((result) => !pointAsExpected(result));
  const { date, gitSha, environment } = metaFor(client);
  if (args.out !== null) {
    await writeJson(client, args.out, {
      test: 'TEST-load lookup check',
      date,
      gitSha,
      environment,
      asExpected: results.length - wrong.length,
      results,
    });
  }
  for (const { id, expect, got } of wrong) {
    deps.print(`point ${id}: expected ${expect}, got ${got ?? 'nothing'}`);
  }
  deps.print(
    `lookup points as expected: ${String(results.length - wrong.length)} of ${String(results.length)}`,
  );
  return wrong.length === 0 ? EXIT_PASS : EXIT_MISS;
}

async function createAccounts(client: LoadClient, reviewCode: string): Promise<number> {
  const { args, deps } = client;
  await prepare(client);
  const runTag = makeRunTag(deps.random);
  let created = 0;
  let existing = 0;
  for (const index of accountIndexes(args.firstAccount, args.users)) {
    let result: SignInResult;
    try {
      result = await signInAccount(client, index, reviewCode, true);
    } catch (error) {
      if (!(error instanceof SignupLimitError)) {
        throw error;
      }
      deps.print(
        `created ${String(created)}, existing ${String(existing)}; sign-up limit reached at account ${String(index)}: run again after 00:00 UTC with --first-account ${String(index)}`,
      );
      return EXIT_PASS;
    }
    if (result.kind === 'signed_in') {
      await onboard(client, { index, token: result.token }, runTag);
      created += result.created ? 1 : 0;
      existing += result.created ? 0 : 1;
    }
  }
  deps.print(
    `created ${String(created)}, existing ${String(existing)}; accounts ${String(args.firstAccount)} to ${String(args.users)} exist`,
  );
  return EXIT_PASS;
}

async function deleteAccounts(client: LoadClient, reviewCode: string): Promise<number> {
  const { args, deps } = client;
  let deleted = 0;
  let absent = 0;
  // One account's refusal does not keep the others: what is left is named and the exit code is 4.
  await forEachAtOnce(client, accountIndexes(1, args.users), SETUP_POOL, async (index) => {
    try {
      const result = await signInAccount(client, index, reviewCode, false);
      if (result.kind === 'absent') {
        absent += 1;
        return;
      }
      const path = '/v1/me';
      await client.expect([202], path, { method: 'DELETE', path, index, token: result.token });
      deleted += 1;
    } catch (error) {
      if (!(error instanceof StopError)) {
        throw error;
      }
      deps.print(error.message.replace('setup failed', 'not deleted'));
    }
  });
  deps.print(`deleted ${String(deleted)}, absent ${String(absent)} of ${String(args.users)}`);
  return deleted + absent === args.users ? EXIT_PASS : EXIT_SETUP;
}

const MODES: Readonly<
  Record<LoadMode, (client: LoadClient, reviewCode: string) => Promise<number>>
> = {
  run: runLoad,
  'check-points': checkPoints,
  'create-accounts': createAccounts,
  'delete-accounts': deleteAccounts,
};

/**
 * 0 pass; 1 a pass rule missed or the run was not standard; 2 bad arguments; 3 the load was not
 * achieved (records still written); 4 setup failed. With --check-points-only: 0 every point as
 * expected, 1 a mismatch. With --create-accounts: 0 also when the sign-up limit ended the day's
 * creation. With --delete-accounts: 4 when an account is left.
 */
export async function main(argv: readonly string[], deps: LoadDeps): Promise<number> {
  let args: LoadArgs;
  try {
    args = parseLoadArgs(argv);
  } catch (error) {
    if (error instanceof LoadArgsError) {
      deps.print(`load: ${error.message}`);
      deps.print(USAGE);
      return EXIT_ARGS;
    }
    throw error;
  }
  const reviewCode = deps.env.PERF_REVIEW_CODE;
  if (reviewCode === undefined || !/^[0-9]{6}$/.test(reviewCode)) {
    deps.print('PERF_REVIEW_CODE is not set');
    return EXIT_SETUP;
  }
  const client = new LoadClient(args, deps);
  try {
    return await MODES[args.mode](client, reviewCode);
  } catch (error) {
    if (error instanceof StopError) {
      deps.print(error.message);
      return EXIT_SETUP;
    }
    throw error;
  } finally {
    client.stopped = true;
  }
}

/** Node's own WebSocket (undici), which sends the handshake headers a browser's cannot. */
function openNodeSocket(url: string, headers: Readonly<Record<string, string>>): SocketLike {
  const socket = new WebSocket(url, { headers: { ...headers } });
  return {
    isOpen: () => socket.readyState === WebSocket.OPEN,
    close: (code) => {
      socket.close(code);
    },
    onOpen: (cb) => {
      socket.addEventListener('open', cb);
    },
    onText: (cb) => {
      socket.addEventListener('message', (event) => {
        const data: unknown = event.data;
        if (typeof data === 'string') {
          cb(data);
        }
      });
    },
    onClose: (cb) => {
      socket.addEventListener('close', (event) => {
        cb(event.code);
      });
    },
  };
}

/** Runs operator text through the shell; its stderr is dropped and its output never printed. */
function execShell(
  command: string,
  env: Readonly<Record<string, string>>,
): Promise<{ code: number; stdout: string }> {
  // The command needs no review code, so it does not inherit it.
  const inherited = { ...process.env, ...env };
  delete inherited.PERF_REVIEW_CODE;
  return new Promise((resolve) => {
    execFile(
      '/bin/sh',
      ['-c', command],
      { env: inherited, timeout: EXEC_LIMIT_MS },
      (error, stdout) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
        resolve({ code, stdout });
      },
    );
  });
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2), {
    fetch: globalThis.fetch,
    openSocket: openNodeSocket,
    nowMs: () => performance.timeOrigin + performance.now(),
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    random: Math.random,
    newId,
    exec: execShell,
    env: process.env,
    writeFile: writeRecordFile,
    print: (line) => {
      console.log(line);
    },
    gitSha: () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    device: deviceFor,
  });
}
