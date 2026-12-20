// The API budgets' measuring tool (TEST-perf-api):
//   tsx scripts/perf/api.ts --base-url <url> --out <file> [--address] [--budgets <ids>] [--note <text>]
//     [--email <address>]
//   tsx scripts/perf/api.ts --base-url <url> --out-dir <dir> [--prefix <text>] [--address]
//   tsx scripts/perf/api.ts --base-url <url> --funding --people-file <file> --out <file> [--note <text>]
//   tsx scripts/perf/api.ts --base-url <url> --records --people-file <file> --out <file> [--note <text>]
// The funding run (PC12C-39) reads E-FND-01 and the records run (PC12C-39) reads E-REC-01, each
// logged out, with no sign-in.
// It signs in an allow-listed measurement account through the review sign-in with PERF_REVIEW_CODE
// from the environment (TC-32), through the shared helper of perf-account.ts, takes each sample
// from the Server-Timing header (TC-31) and writes one record per budget. A record holds
// durations, counts, labels and notes only; it names no account. Importing this file runs nothing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PERF_ACCOUNT_PATTERN, PerfAccountError, ensureOnboarded, signIn } from './perf-account.ts';
import type { ApiCall } from './perf-account.ts';
import { CAPITOLS, PERF_POINTS, PERF_STATES } from './points.ts';

export { PERF_ACCOUNT_PATTERN } from './perf-account.ts';

export type ApiBudgetId =
  | 'BUD-api-feed'
  | 'BUD-api-office'
  | 'BUD-api-explore'
  | 'BUD-api-lookup'
  | 'BUD-api-address-lookup'
  | 'PC12C-39';

/** The most people a funding run reads, in the file's order. */
export const FUNDING_PEOPLE_MAX = 100;
/** Logged-out funding.read allows 240 a minute per address (12c section 1.6). */
export const FUNDING_REQUEST_SPACING_MS = 400;
/** PC12C-39: p95 under 250 ms. */
export const FUNDING_P95_TARGET_MS = 250;
/** Each person is read this many times, in passes over the list. */
const FUNDING_PASSES = 2;

/** The budgets of a coordinate run, in the order a run measures them. */
export const COORDINATE_BUDGETS: readonly ApiBudgetId[] = [
  'BUD-api-lookup',
  'BUD-api-office',
  'BUD-api-explore',
];
const DIRECTORY_BUDGETS: readonly ApiBudgetId[] = ['BUD-api-feed', ...COORDINATE_BUDGETS];

export type PerfApiArgs = {
  baseUrl: string;
  out: string | null;
  outDir: string | null;
  prefix: string;
  address: boolean;
  budgets: readonly ApiBudgetId[];
  notes: readonly string[];
  /** The allow-listed account the run signs in as; never printed or written into a record. */
  email: string;
  /** `--funding`: measure E-FND-01 only (PC12C-39). */
  funding: boolean;
  /** `--records`: measure E-REC-01 only (PC12C-39). */
  records: boolean;
  /** `--people-file <path>`: one person id (uuid) per line; set with `--funding` or `--records` only. */
  peopleFile: string | null;
};

/** A bad argument; its message names the flag and never repeats a value. */
export class PerfArgsError extends Error {}

const BUDGET_TOKEN = '{budget}';
const NOTE_MAX = 200;
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--base-url',
  '--out',
  '--out-dir',
  '--prefix',
  '--budgets',
  '--note',
  '--email',
  '--people-file',
]);

function flagName(arg: string): string {
  return arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag';
}

/** Parses the run's arguments; any broken rule throws PerfArgsError. */
export function parsePerfApiArgs(argv: readonly string[]): PerfApiArgs {
  let baseUrl: string | undefined;
  let out: string | undefined;
  let outDir: string | undefined;
  let prefix: string | undefined;
  let address = false;
  let budgetList: string | undefined;
  let email: string | undefined;
  let funding = false;
  let records = false;
  let peopleFile: string | undefined;
  const notes: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--address') {
      if (address) {
        throw new PerfArgsError('--address is given twice');
      }
      address = true;
      continue;
    }
    if (arg === '--funding') {
      if (funding) {
        throw new PerfArgsError('--funding is given twice');
      }
      funding = true;
      continue;
    }
    if (arg === '--records') {
      if (records) {
        throw new PerfArgsError('--records is given twice');
      }
      records = true;
      continue;
    }
    if (!VALUE_FLAGS.has(arg)) {
      throw new PerfArgsError(`unknown argument: ${flagName(arg)}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PerfArgsError(`${arg} needs a value`);
    }
    i += 1;
    if (arg === '--out-dir') {
      if (outDir !== undefined) throw new PerfArgsError('--out-dir is given twice');
      if (value.trim() === '') throw new PerfArgsError('--out-dir needs a directory');
      outDir = value;
      continue;
    }
    if (arg === '--prefix') {
      if (prefix !== undefined) throw new PerfArgsError('--prefix is given twice');
      if (value.includes('/') || value.includes('\\') || value.includes('\0')) {
        throw new PerfArgsError('--prefix must be a filename prefix');
      }
      prefix = value;
      continue;
    }
    if (arg === '--note') {
      if (value.length > NOTE_MAX) {
        throw new PerfArgsError(`--note is longer than ${String(NOTE_MAX)} characters`);
      }
      notes.push(value);
      continue;
    }
    if (arg === '--email') {
      if (email !== undefined) {
        throw new PerfArgsError('--email is given twice');
      }
      if (!PERF_ACCOUNT_PATTERN.test(value)) {
        throw new PerfArgsError(
          '--email must be perf_01@example.test or one of load_01@example.test to load_50@example.test',
        );
      }
      email = value;
      continue;
    }
    if (arg === '--people-file') {
      if (peopleFile !== undefined) {
        throw new PerfArgsError('--people-file is given twice');
      }
      peopleFile = value;
      continue;
    }
    const seen = arg === '--base-url' ? baseUrl : arg === '--out' ? out : budgetList;
    if (seen !== undefined) {
      throw new PerfArgsError(`${arg} is given twice`);
    }
    if (arg === '--base-url') {
      baseUrl = value;
    } else if (arg === '--out') {
      out = value;
    } else {
      budgetList = value;
    }
  }

  if (outDir !== undefined && (out !== undefined || funding || records)) {
    throw new PerfArgsError('--out-dir cannot be combined with --out, --funding or --records');
  }
  if (prefix !== undefined && outDir === undefined) {
    throw new PerfArgsError('--prefix requires --out-dir');
  }
  if (records) {
    if (address) {
      throw new PerfArgsError('--records and --address are not allowed together');
    }
    if (funding) {
      throw new PerfArgsError('--records and --funding are not allowed together');
    }
    if (budgetList !== undefined) {
      throw new PerfArgsError('--budgets is not allowed with --records');
    }
    if (peopleFile === undefined) {
      throw new PerfArgsError('--records needs --people-file');
    }
    if (out === undefined) {
      throw new PerfArgsError('--records needs --out');
    }
  }

  if (baseUrl === undefined) {
    throw new PerfArgsError('--base-url is required');
  }
  let protocol: string;
  try {
    protocol = new URL(baseUrl).protocol;
  } catch {
    throw new PerfArgsError('--base-url is not a URL');
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    throw new PerfArgsError('--base-url must be an http: or https: URL');
  }
  try {
    environmentOf(baseUrl);
  } catch {
    throw new PerfArgsError('--base-url must be localhost, 127.0.0.1 or an https: URL');
  }

  if (funding && address) {
    throw new PerfArgsError('--funding and --address are not allowed together');
  }
  if (funding && budgetList !== undefined) {
    throw new PerfArgsError('--budgets is not allowed with --funding');
  }
  if (funding && peopleFile === undefined) {
    throw new PerfArgsError('--funding needs --people-file');
  }
  if (!funding && !records && peopleFile !== undefined) {
    throw new PerfArgsError('--people-file is allowed only with --funding or --records');
  }
  if (address && budgetList !== undefined) {
    throw new PerfArgsError('--budgets is not allowed with --address');
  }
  const available = outDir === undefined ? COORDINATE_BUDGETS : DIRECTORY_BUDGETS;
  let budgets: readonly ApiBudgetId[];
  if (funding || records) {
    budgets = ['PC12C-39'];
  } else if (address) {
    budgets = ['BUD-api-address-lookup'];
  } else if (budgetList === undefined) {
    budgets = available;
  } else {
    const ids = budgetList.split(',');
    budgets = available.filter((id) => ids.includes(id));
    if (budgets.length !== ids.length) {
      throw new PerfArgsError(`--budgets takes distinct ids of ${available.join(', ')}`);
    }
  }

  if (out === undefined && outDir === undefined) {
    throw new PerfArgsError('one of --out and --out-dir is required');
  }
  if (out !== undefined && !out.endsWith('.json')) {
    throw new PerfArgsError('--out must end in .json');
  }
  if (out !== undefined && budgets.length > 1 && !out.includes(BUDGET_TOKEN)) {
    throw new PerfArgsError(`--out must hold ${BUDGET_TOKEN} when a run measures several budgets`);
  }

  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    out: out ?? null,
    outDir: outDir ?? null,
    prefix: prefix ?? '',
    address,
    budgets,
    notes,
    email: email ?? PERF_EMAIL,
    funding,
    records,
    peopleFile: peopleFile ?? null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The people file's ids: non-blank lines, each a uuid, at most the first FUNDING_PEOPLE_MAX in file order. */
export function readPeopleFile(text: string): string[] {
  const ids: string[] = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === '') {
      continue;
    }
    if (!UUID.test(line)) {
      throw new PerfArgsError(`--people-file line ${String(index + 1)} is not a uuid`);
    }
    ids.push(line);
  }
  if (ids.length === 0) {
    throw new PerfArgsError('--people-file holds no person id');
  }
  return ids.slice(0, FUNDING_PEOPLE_MAX);
}

/** Every id twice, in two passes over the list, each request FUNDING_REQUEST_SPACING_MS after the previous one. */
export function fundingSchedule(
  personIds: readonly string[],
): Array<{ atMs: number; personId: string }> {
  const out: Array<{ atMs: number; personId: string }> = [];
  for (let pass = 0; pass < FUNDING_PASSES; pass += 1) {
    for (const personId of personIds) {
      out.push({ atMs: out.length * FUNDING_REQUEST_SPACING_MS, personId });
    }
  }
  return out;
}

/** The client header of a records run: the web app's, as a logged-out browser sends it. */
export const RECORDS_CLIENT = 'web';

/** One scheduled request of a people run, with the headers it sends (never a cookie or a token). */
export type PerfRequest = {
  atMs: number;
  method: 'GET';
  path: string;
  headers: Readonly<Record<string, string>>;
};

/**
 * E-REC-01 for each id (at most the first FUNDING_PEOPLE_MAX, in file order), twice in two passes
 * as the funding run does, logged out with `X-OS-Client: web`, FUNDING_REQUEST_SPACING_MS apart
 * over the whole run (record.read allows 240 a minute per address, 12c section 1.6).
 */
export function recordsSchedule(ids: readonly string[]): PerfRequest[] {
  return fundingSchedule(ids.slice(0, FUNDING_PEOPLE_MAX)).map(({ atMs, personId }) => ({
    atMs,
    method: 'GET',
    path: `/v1/people/${encodeURIComponent(personId)}/record`,
    headers: { 'X-OS-Client': RECORDS_CLIENT },
  }));
}

/** A prefixed file in the output directory, or the supplied path with its budget token resolved. */
export function recordPathFor(args: PerfApiArgs, budget: ApiBudgetId): string {
  if (args.outDir !== null) {
    return join(args.outDir, `${args.prefix}${budget}.json`);
  }
  if (args.out === null) throw new PerfArgsError('one of --out and --out-dir is required');
  return args.out.replace(BUDGET_TOKEN, budget);
}

/** The `app` entry of a Server-Timing header, in milliseconds; throws when absent. */
export function serverTimingMs(header: string | null): number {
  if (header === null) {
    throw new Error('no Server-Timing header');
  }
  for (const entry of header.split(',')) {
    const [name, ...params] = entry.split(';').map((part) => part.trim());
    if (name !== 'app') {
      continue;
    }
    for (const param of params) {
      const match = /^dur=([0-9]+(?:\.[0-9]+)?)$/.exec(param);
      if (match?.[1] !== undefined) {
        const value = Number(match[1]);
        if (Number.isFinite(value) && value >= 0) {
          return value;
        }
      }
    }
    throw new Error('the Server-Timing app entry has no duration');
  }
  throw new Error('the Server-Timing header has no app entry');
}

/** The ceil(0.95 n)-th smallest sample (1-based); throws on an empty list. */
export function nearestRankP95(samplesMs: readonly number[]): number {
  if (samplesMs.length === 0) {
    throw new Error('no samples');
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const value = sorted[Math.ceil(0.95 * sorted.length) - 1];
  if (value === undefined) {
    throw new Error('no samples');
  }
  return value;
}

/** A record's environment label, from the base URL (a record is always labelled). */
export function environmentOf(baseUrl: string): 'local' | 'staging' {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new PerfArgsError('--base-url is not a URL');
  }
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') {
    return 'local';
  }
  if (url.protocol === 'https:') {
    return 'staging';
  }
  throw new PerfArgsError('--base-url must be localhost, 127.0.0.1 or an https: URL');
}

export type DeviceInfo = {
  kind: 'host' | 'railway';
  model: string | null;
  cpu: string | null;
  memoryGb: number | null;
};

export type RunMeta = {
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: DeviceInfo;
  notes: readonly string[];
  /** The route a PC12C-39 run measured, when it is E-REC-01 (the records run). */
  route?: 'E-REC-01';
};

export type PartStat = { sampleSize: number; samples: number[]; p95Ms: number };

export type PerfRecord = {
  budget: ApiBudgetId;
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: DeviceInfo;
  method: string;
  route?: 'E-REC-01';
  sampleSize: number;
  samples: number[];
  statistic: { kind: 'nearest-rank p95'; valueMs: number };
  target: { lt: number; unit: 'ms' };
  pass: boolean;
  parts: Readonly<Record<string, PartStat>> | null;
  notes: readonly string[];
};

export const TARGET_MS: Readonly<Record<ApiBudgetId, number>> = {
  'BUD-api-feed': 300,
  'BUD-api-office': 150,
  'BUD-api-explore': 250,
  'BUD-api-lookup': 100,
  'BUD-api-address-lookup': 2_000,
  'PC12C-39': FUNDING_P95_TARGET_MS,
};

const METHOD: Readonly<Record<ApiBudgetId, string>> = {
  'BUD-api-feed':
    'GET /v1/feed?refresh=1 at the first 10 points of points.ts, 6 builds each 31 s apart, server time from Server-Timing',
  'BUD-api-office':
    'GET /v1/offices/:idOrSlug for the 100 offices of the first two pages of GET /v1/offices?scope=nation&sort=opportunity&limit=50, each requested twice; server time from Server-Timing',
  'BUD-api-explore':
    'GET /v1/offices for each of the 10 combinations of the sorts opportunity, impact, ease, pay and deadline with the scopes state and nation, 20 times each (state scope cycling through the ten measurement states), and GET /v1/search for the first 40 fixture questions five times, with the account holding five issues, two starred; server time from Server-Timing; the statistic is the larger of the two parts',
  'BUD-api-lookup':
    'PUT /v1/me/location with coordinates at the 20 measurement points, each checked through GET /v1/offices?scope=mine; server time from Server-Timing',
  'BUD-api-address-lookup':
    'PUT /v1/me/location with the street addresses of the ten capitols, each checked through GET /v1/offices?scope=mine; server time from Server-Timing',
  'PC12C-39':
    'GET /v1/people/:id/money with no cookie for up to 100 people of the people file, each requested twice in two passes, 400 ms apart; server time from Server-Timing',
};

const RECORDS_METHOD =
  'E-REC-01: GET /v1/people/:id/record with no cookie and X-OS-Client: web for up to 100 people of the people file, each requested twice in two passes, 400 ms apart; server time from Server-Timing';

/** A budget's record; the explore record's value is the larger of its search and list p95. */
export function buildRecord(
  budget: ApiBudgetId,
  samplesMs: readonly number[],
  meta: RunMeta,
  parts?: Readonly<Record<string, PartStat>>,
): PerfRecord {
  let valueMs: number;
  if (budget === 'BUD-api-explore') {
    const search = parts?.search;
    const list = parts?.list;
    if (search === undefined || list === undefined) {
      throw new Error('the explore record needs its search and list parts');
    }
    valueMs = Math.max(search.p95Ms, list.p95Ms);
  } else {
    valueMs = nearestRankP95(samplesMs);
  }
  const target = TARGET_MS[budget];
  return {
    budget,
    date: meta.date,
    gitSha: meta.gitSha,
    environment: meta.environment,
    device: meta.device,
    method: meta.route === 'E-REC-01' ? RECORDS_METHOD : METHOD[budget],
    ...(meta.route === undefined ? {} : { route: meta.route }),
    sampleSize: samplesMs.length,
    samples: [...samplesMs],
    statistic: { kind: 'nearest-rank p95', valueMs },
    target: { lt: target, unit: 'ms' },
    pass: valueMs < target,
    parts: parts ?? null,
    notes: [...meta.notes],
  };
}

/** True when there is at least one item and every item's state is `expected`. */
export function mineStateCheck(items: readonly { state: string }[], expected: string): boolean {
  return items.length > 0 && items.every((item) => item.state === expected);
}

export const PERF_CLIENT = 'ios/1.4.0';
/** TC-32's measurement account, the default of `--email`. */
export const PERF_EMAIL = 'perf_01@example.test';

/** The first 40 queries of the search fixture, in order. */
export const PERF_SEARCH_QUESTIONS: readonly string[] = [
  'Who sets my electric rates?',
  'Who decides my electric rates?',
  'who controls how much electricity costs',
  'why is my light bill so expensive',
  'electrc rates',
  'who sets my electirc rates',
  'who decides my power bill',
  'who approves a data center',
  'who pays for grid upgrades for data centers',
  'who decides what gets built in my neighborhood',
  'who can stop rent increases',
  'who handles evictions',
  'who decides whether to prosecute',
  'who can fire the police chief',
  'who controls the cops',
  'who runs the county jail',
  'who sets bail',
  'who gives tax breaks to corporations',
  'who approves tax breaks that cut school funding',
  'who decides my property value',
  'how do I appeal my property assessment',
  'who sets the property tax rate',
  'who can raise the minimum wage in my city',
  'who enforces wage theft laws',
  'who negotiates pay for city workers',
  'who runs the public hospital',
  'who approves health insurance rate hikes',
  'who can pass medicare for all in my state',
  'who votes on military aid',
  'who hires the school superintendent',
  'who sets statewide school standards',
  'who decides water rates for big users',
  'who sets bus fares',
  'who funds bike lanes',
  'who runs elections in my county',
  'who enforces campaign finance law in my state',
  'who sets campaign contribution limits in my city',
  "who chooses the party's candidates",
  'who picks poll workers',
  "who invests the state's money",
];

/** BUD-api-explore's sorts. */
export const LIST_SORTS = ['opportunity', 'impact', 'ease', 'pay', 'deadline'] as const;
/** BUD-api-explore's scopes. */
export const LIST_SCOPES = ['state', 'nation'] as const;

/**
 * The pause from the start of one request of a kind to the start of the next, inside each policy
 * per UTC minute: me.location 10, search 60, explore_list 120 and civic_read 600.
 */
export const SPACING_MS = { location: 6_500, search: 1_050, list: 550, office: 110 } as const;

type PaceKind = keyof typeof SPACING_MS;

export type PerfDeps = {
  /** Reads the people file of a funding run; the file system when absent. */
  readText?: (path: string) => Promise<string>;
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  nowMs: () => number;
  env: Readonly<Record<string, string | undefined>>;
  writeFile: (path: string, text: string) => Promise<void>;
  print: (line: string) => void;
  gitSha: () => string;
  device: (environment: 'local' | 'staging') => DeviceInfo;
};

const EXIT_PASS = 0;
const EXIT_MISS = 1;
const EXIT_ARGS = 2;
const EXIT_SIGN_IN = 3;
const EXIT_MEASURE = 4;

const ISSUES_PICKED = 5;
const ISSUES_STARRED = 2;
const LOOKUP_ROUNDS = 20;
const FEED_POINTS = 10;
const BUILDS_PER_POINT = 6;
const FIRST_BUILD_DELAY_MS = 1_000;
// BUD-api-feed: one build per 30 seconds (snapshotMinIntervalSeconds) plus one second
const FEED_BUILD_INTERVAL_MS = 31_000;
const OFFICE_PAGE = 50;
const OFFICE_SLUGS = 100;
const OFFICE_PASSES = 2;
const SEARCH_PASSES = 5;
const MINE_LIMIT = 50;

export type ScheduledCall = { atMs: number; kind: 'location' | 'feed'; pointIndex: number };

/** Offsets from the first location update, including the gap between build groups. */
export function locationSchedule(pointCount: number): ScheduledCall[] {
  if (!Number.isInteger(pointCount) || pointCount < 0 || pointCount > LOOKUP_ROUNDS) {
    throw new RangeError('invalid location count');
  }
  const calls: ScheduledCall[] = [];
  let atMs = 0;
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex += 1) {
    calls.push({ atMs, kind: 'location', pointIndex });
    if (pointIndex >= FEED_POINTS) {
      atMs += SPACING_MS.location;
      continue;
    }
    for (let build = 0; build < BUILDS_PER_POINT; build += 1) {
      calls.push({ atMs: atMs + FIRST_BUILD_DELAY_MS, kind: 'feed', pointIndex });
      atMs += FEED_BUILD_INTERVAL_MS;
    }
  }
  return calls;
}

const RATE_LIMIT_HINT =
  'check SPACING_MS, or wait for the next UTC day for location calls (20 a day)';

/** A measurement that stopped; its message holds no value of a request. */
class MeasureError extends Error {}

type Answer = { status: number; body: unknown; timing: string | null };

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function errorCodeOf(body: unknown): string {
  const code = field(field(body, 'error'), 'code');
  return typeof code === 'string' ? code : 'no_error_code';
}

function itemsOf(body: unknown): unknown[] {
  const items = field(body, 'items');
  if (!Array.isArray(items)) {
    throw new MeasureError('a list answered without items');
  }
  return items;
}

function stringField(value: unknown, key: string): string {
  const text = field(value, key);
  if (typeof text !== 'string') {
    throw new MeasureError(`an answer lacks the string field ${key}`);
  }
  return text;
}

/** The API client of one run: one request at a time, paced per kind, never an Origin or a cookie. */
class Client {
  private token: string | null = null;
  private readonly lastStart = new Map<PaceKind, number>();

  private readonly baseUrl: string;
  private readonly deps: PerfDeps;

  constructor(baseUrl: string, deps: PerfDeps) {
    this.baseUrl = baseUrl;
    this.deps = deps;
  }

  signedIn(token: string): void {
    this.token = token;
  }

  private async pace(kind: PaceKind): Promise<void> {
    const last = this.lastStart.get(kind);
    if (last !== undefined) {
      // A timer may wake a little early, so wait again until the whole spacing has passed.
      for (let left = last + SPACING_MS[kind] - this.deps.nowMs(); left > 0;) {
        await this.deps.sleep(left);
        left = last + SPACING_MS[kind] - this.deps.nowMs();
      }
    }
    this.lastStart.set(kind, this.deps.nowMs());
  }

  /** Sends one request; `route` is the route pattern, the only part of a request ever printed. */
  async send(
    method: 'GET' | 'POST' | 'PUT',
    route: string,
    path: string,
    options: { body?: unknown; pace?: PaceKind; headers?: Readonly<Record<string, string>> } = {},
  ): Promise<Answer> {
    if (options.pace !== undefined) {
      await this.pace(options.pace);
    }
    const headers: Record<string, string> = { 'X-OS-Client': PERF_CLIENT, ...options.headers };
    if (this.token !== null) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    try {
      response = await this.deps.fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        redirect: 'manual',
      });
    } catch {
      throw new MeasureError(`${method} ${route} failed: no answer`);
    }
    const text = await response.text();
    let body: unknown = null;
    if (text !== '') {
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
    }
    return { status: response.status, body, timing: response.headers.get('Server-Timing') };
  }

  /** Sends one request that must answer `expected`; otherwise the run stops (exit 4). */
  async expect(
    expected: number,
    method: 'GET' | 'POST' | 'PUT',
    route: string,
    path: string,
    options: { body?: unknown; pace?: PaceKind } = {},
  ): Promise<Answer> {
    const answer = await this.send(method, route, path, options);
    if (answer.status !== expected) {
      const line = `${method} ${route} answered ${String(answer.status)} ${errorCodeOf(answer.body)}`;
      throw new MeasureError(answer.status === 429 ? `${line}; ${RATE_LIMIT_HINT}` : line);
    }
    return answer;
  }
}

function sampleOf(answer: Answer, method: string, route: string): number {
  try {
    return serverTimingMs(answer.timing);
  } catch {
    throw new MeasureError(`${method} ${route} answered without a Server-Timing app duration`);
  }
}

function partOf(samples: number[]): PartStat {
  return { sampleSize: samples.length, samples, p95Ms: nearestRankP95(samples) };
}

/** The shared sign-in's view of the client: the auth routes are fixed paths, so the path is the route. */
function apiCallOf(client: Client): ApiCall {
  return async (method, path, body) => {
    const answer = await client.send(method, path, path, body === undefined ? {} : { body });
    return { status: answer.status, body: answer.body };
  };
}

/** Sets the account's issues to the first five of the reference list, the first two starred (E-ME-09). */
async function setIssues(client: Client): Promise<void> {
  const answer = await client.expect(200, 'GET', '/v1/issues', '/v1/issues');
  const issues = itemsOf(answer.body)
    .map((item) => ({ id: stringField(item, 'id'), sort: Number(field(item, 'sort')) }))
    .sort((a, b) => a.sort - b.sort)
    .slice(0, ISSUES_PICKED);
  if (issues.length < ISSUES_PICKED) {
    throw new MeasureError('GET /v1/issues answered fewer than five issues');
  }
  await client.expect(200, 'PUT', '/v1/me/issues', '/v1/me/issues', {
    body: {
      issues: issues.map((issue, i) => ({ issueId: issue.id, starred: i < ISSUES_STARRED })),
    },
  });
}

/** The location update, its sample, and the check that the viewer's offices lie in `state`. */
async function locate(
  client: Client,
  body: Record<string, unknown>,
  index: number,
  state: string,
): Promise<number> {
  const answer = await client.expect(200, 'PUT', '/v1/me/location', '/v1/me/location', {
    body,
    pace: 'location',
  });
  if (field(answer.body, 'outcome') !== 'matched') {
    throw new MeasureError(`point ${String(index)} did not resolve to ${state}`);
  }
  const sample = sampleOf(answer, 'PUT', '/v1/me/location');
  const mine = await client.expect(
    200,
    'GET',
    '/v1/offices',
    `/v1/offices?scope=mine&limit=${String(MINE_LIMIT)}`,
    { pace: 'list' },
  );
  const items = itemsOf(mine.body).map((item) => ({ state: stringField(item, 'state') }));
  if (!mineStateCheck(items, state)) {
    throw new MeasureError(`point ${String(index)} did not resolve to ${state}`);
  }
  return sample;
}

async function measureCoordinates(
  client: Client,
  deps: PerfDeps,
  budgets: readonly ApiBudgetId[],
  save: (budget: ApiBudgetId, samples: number[]) => Promise<void>,
): Promise<void> {
  const lookup = budgets.includes('BUD-api-lookup');
  const feed = budgets.includes('BUD-api-feed');
  if (lookup) deps.print('perf:api: measuring BUD-api-lookup');
  if (feed) deps.print('perf:api: measuring BUD-api-feed');
  const locations: number[] = [];
  const builds: number[] = [];
  const snapshotIds = new Set<string>();
  let previousStart = deps.nowMs();
  let previousOffset = 0;
  for (const call of locationSchedule(lookup ? LOOKUP_ROUNDS : FEED_POINTS)) {
    if (feed) {
      // A slow response shifts later calls forward. Never catch up inside the reuse window.
      await sleepUntil(deps, previousStart + call.atMs - previousOffset);
      previousStart = deps.nowMs();
      previousOffset = call.atMs;
    } else if (call.kind === 'feed') {
      continue;
    }
    if (call.kind === 'location') {
      const point = PERF_POINTS[call.pointIndex];
      if (!point) throw new MeasureError('missing measurement point');
      const body = { lat: point.lat, lng: point.lng, precision: 'exact' };
      locations.push(await locate(client, body, point.index, point.state));
      continue;
    }
    const answer = await client.send('GET', '/v1/feed', '/v1/feed?refresh=1');
    const id = field(answer.body, 'snapshotId');
    if (
      answer.status !== 200 ||
      typeof id !== 'string' ||
      id.trim() === '' ||
      snapshotIds.has(id)
    ) {
      throw new MeasureError('feed build skipped: the snapshot did not change');
    }
    snapshotIds.add(id);
    builds.push(sampleOf(answer, 'GET', '/v1/feed'));
    if (builds.length === FEED_POINTS * BUILDS_PER_POINT) {
      await save('BUD-api-feed', builds);
    }
  }
  if (lookup) await save('BUD-api-lookup', locations);
}

async function measureAddress(client: Client): Promise<{ samples: number[] }> {
  const samples: number[] = [];
  for (const [index, capitol] of CAPITOLS.entries()) {
    samples.push(await locate(client, { address: capitol.address }, index, capitol.state));
  }
  return { samples };
}

async function measureOffice(client: Client): Promise<{ samples: number[] }> {
  const slugs: string[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < OFFICE_SLUGS / OFFICE_PAGE; page += 1) {
    const query: string =
      `scope=nation&sort=opportunity&limit=${String(OFFICE_PAGE)}` +
      (cursor === null ? '' : `&cursor=${encodeURIComponent(cursor)}`);
    const answer = await client.expect(200, 'GET', '/v1/offices', `/v1/offices?${query}`, {
      pace: 'list',
    });
    slugs.push(...itemsOf(answer.body).map((item) => stringField(item, 'slug')));
    const next = field(answer.body, 'nextCursor');
    cursor = typeof next === 'string' ? next : null;
    if (cursor === null) {
      break;
    }
  }
  if (slugs.length < OFFICE_SLUGS) {
    throw new MeasureError(
      `the first two pages of GET /v1/offices held ${String(slugs.length)} offices, fewer than ${String(OFFICE_SLUGS)}`,
    );
  }
  const chosen = slugs.slice(0, OFFICE_SLUGS);
  const samples: number[] = [];
  for (let pass = 0; pass < OFFICE_PASSES; pass += 1) {
    for (const slug of chosen) {
      const answer = await client.expect(
        200,
        'GET',
        '/v1/offices/:idOrSlug',
        `/v1/offices/${encodeURIComponent(slug)}`,
        { pace: 'office' },
      );
      samples.push(sampleOf(answer, 'GET', '/v1/offices/:idOrSlug'));
    }
  }
  return { samples };
}

const LIST_ROUNDS = 20;

async function measureExplore(
  client: Client,
): Promise<{ samples: number[]; parts: Record<string, PartStat> }> {
  const byCombination = new Map<string, number[]>();
  for (const sort of LIST_SORTS) {
    for (const scope of LIST_SCOPES) {
      byCombination.set(`list:${sort}/${scope}`, []);
    }
  }
  const listSamples: number[] = [];
  for (let round = 0; round < LIST_ROUNDS; round += 1) {
    const state = PERF_STATES[round % PERF_STATES.length] ?? '';
    for (const sort of LIST_SORTS) {
      for (const scope of LIST_SCOPES) {
        const query = `scope=${scope}&sort=${sort}` + (scope === 'state' ? `&state=${state}` : '');
        const answer = await client.expect(200, 'GET', '/v1/offices', `/v1/offices?${query}`, {
          pace: 'list',
        });
        const sample = sampleOf(answer, 'GET', '/v1/offices');
        listSamples.push(sample);
        byCombination.get(`list:${sort}/${scope}`)?.push(sample);
      }
    }
  }
  const searchSamples: number[] = [];
  for (let pass = 0; pass < SEARCH_PASSES; pass += 1) {
    for (const question of PERF_SEARCH_QUESTIONS) {
      const answer = await client.expect(
        200,
        'GET',
        '/v1/search',
        `/v1/search?q=${encodeURIComponent(question)}`,
        { pace: 'search' },
      );
      searchSamples.push(sampleOf(answer, 'GET', '/v1/search'));
    }
  }
  const parts: Record<string, PartStat> = {
    search: partOf(searchSamples),
    list: partOf(listSamples),
  };
  for (const [key, samples] of byCombination) {
    parts[key] = partOf(samples);
  }
  return { samples: [...searchSamples, ...listSamples], parts };
}

/** A people answer that is not 200: the run stops with exit 1, naming the request's index only. */
class PeopleAnswerError extends Error {}

/** Sleeps until `deps.nowMs()` reaches `at`; a timer may wake a little early, so it waits again. */
async function sleepUntil(deps: PerfDeps, at: number): Promise<void> {
  for (let left = at - deps.nowMs(); left > 0; left = at - deps.nowMs()) {
    await deps.sleep(left);
  }
}

/** What a people run reads: E-FND-01 (`--funding`) or E-REC-01 (`--records`). */
type PeopleRun = {
  route: string;
  schedule: (personIds: readonly string[]) => PerfRequest[];
  /** How a stopped request is named: never by its id. */
  requestLabel: (index: number) => string;
  meta: Pick<RunMeta, 'route'>;
};

const FUNDING_RUN: PeopleRun = {
  route: '/v1/people/:id/money',
  schedule: (personIds) =>
    fundingSchedule(personIds).map(({ atMs, personId }) => ({
      atMs,
      method: 'GET',
      path: `/v1/people/${encodeURIComponent(personId)}/money`,
      headers: {},
    })),
  requestLabel: (index) => `request ${String(index + 1)}`,
  meta: {},
};

const RECORDS_RUN: PeopleRun = {
  route: '/v1/people/:id/record',
  schedule: recordsSchedule,
  requestLabel: (index) => `request index ${String(index)}`,
  meta: { route: 'E-REC-01' },
};

/** Each scheduled request, logged out, never sooner than the schedule's spacing after the previous request. */
async function measurePeople(
  client: Client,
  deps: PerfDeps,
  run: PeopleRun,
  personIds: readonly string[],
): Promise<number[]> {
  const samples: number[] = [];
  const start = deps.nowMs();
  let last: number | null = null;
  for (const [index, request] of run.schedule(personIds).entries()) {
    await sleepUntil(
      deps,
      Math.max(start + request.atMs, last === null ? start : last + FUNDING_REQUEST_SPACING_MS),
    );
    last = deps.nowMs();
    const answer = await client.send(request.method, run.route, request.path, {
      headers: request.headers,
    });
    if (answer.status !== 200) {
      throw new PeopleAnswerError(
        `GET ${run.route} ${run.requestLabel(index)} answered ${String(answer.status)} ${errorCodeOf(answer.body)}`,
      );
    }
    samples.push(sampleOf(answer, 'GET', run.route));
  }
  return samples;
}

/** A people run (PC12C-39, funding or records): no sign-in; 0 pass, 1 a miss or an answer that is not 200, 2 a bad people file, 4 a measurement failed. */
async function runPeople(args: PerfApiArgs, deps: PerfDeps, run: PeopleRun): Promise<number> {
  let personIds: string[];
  try {
    const read = deps.readText ?? ((path: string) => readFile(path, 'utf8'));
    let text: string;
    try {
      text = await read(args.peopleFile ?? '');
    } catch {
      throw new PerfArgsError('--people-file cannot be read');
    }
    personIds = readPeopleFile(text);
  } catch (error) {
    if (error instanceof PerfArgsError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  const environment = environmentOf(args.baseUrl);
  const meta: RunMeta = {
    date: new Date().toISOString(),
    gitSha: deps.gitSha(),
    environment,
    device: deps.device(environment),
    notes: args.notes,
    ...run.meta,
  };
  const client = new Client(args.baseUrl, deps);
  const budget: ApiBudgetId = 'PC12C-39';
  deps.print(`perf:api: measuring ${budget} over ${String(personIds.length)} people`);
  let samples: number[];
  try {
    samples = await measurePeople(client, deps, run, personIds);
  } catch (error) {
    if (error instanceof PeopleAnswerError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_MISS;
    }
    if (error instanceof MeasureError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_MEASURE;
    }
    throw error;
  }
  const record = buildRecord(budget, samples, meta);
  await deps.writeFile(recordPathFor(args, budget), `${JSON.stringify(record, null, 2)}\n`);
  deps.print(
    `${budget} p95 ${String(record.statistic.valueMs)} ms (target under ${String(record.target.lt)} ms): ${record.pass ? 'pass' : 'miss'}`,
  );
  return record.pass ? EXIT_PASS : EXIT_MISS;
}

/** Runs the measurement and returns the exit code: 0 all pass, 1 a budget missed, 2 bad arguments, 3 sign-in failed, 4 a measurement failed. */
export async function main(argv: readonly string[], deps: PerfDeps): Promise<number> {
  let args: PerfApiArgs;
  try {
    args = parsePerfApiArgs(argv);
  } catch (error) {
    if (error instanceof PerfArgsError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_ARGS;
    }
    throw error;
  }
  if (args.funding) {
    return runPeople(args, deps, FUNDING_RUN);
  }
  if (args.records) {
    return runPeople(args, deps, RECORDS_RUN);
  }
  const code = deps.env.PERF_REVIEW_CODE;
  if (code === undefined || !/^[0-9]{6}$/.test(code)) {
    deps.print('perf:api: PERF_REVIEW_CODE is not set');
    return EXIT_SIGN_IN;
  }

  const environment = environmentOf(args.baseUrl);
  const meta: RunMeta = {
    date: new Date().toISOString(),
    gitSha: deps.gitSha(),
    environment,
    device: deps.device(environment),
    notes: args.notes,
  };
  const client = new Client(args.baseUrl, deps);

  try {
    const token = await signIn(apiCallOf(client), args.email, code, 'ios');
    if (token === null) {
      throw new PerfAccountError('sign-in failed: 200 no_token');
    }
    client.signedIn(token);
  } catch (error) {
    if (error instanceof PerfAccountError || error instanceof MeasureError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_SIGN_IN;
    }
    throw error;
  }
  deps.print('perf:api: signed in');

  const misses: ApiBudgetId[] = [];
  async function save(
    budget: ApiBudgetId,
    samples: number[],
    parts?: Readonly<Record<string, PartStat>>,
  ) {
    const record = buildRecord(budget, samples, meta, parts);
    await deps.writeFile(recordPathFor(args, budget), `${JSON.stringify(record, null, 2)}\n`);
    deps.print(
      `${budget} p95 ${String(record.statistic.valueMs)} ms (target under ${String(record.target.lt)} ms): ${record.pass ? 'pass' : 'miss'}`,
    );
    if (!record.pass) misses.push(budget);
  }
  try {
    // Feed reads require completed onboarding. Skipping location here saves all 20 updates.
    const onboarding = args.budgets.includes('BUD-api-feed')
      ? await ensureOnboarded(apiCallOf(client), { point: null })
      : null;
    if (!args.address && !onboarding?.stepsTaken.includes('set-issues')) {
      await setIssues(client);
    }
    if (args.budgets.includes('BUD-api-feed') || args.budgets.includes('BUD-api-lookup')) {
      await measureCoordinates(client, deps, args.budgets, save);
    }
    for (const budget of args.budgets) {
      if (budget === 'BUD-api-feed' || budget === 'BUD-api-lookup') continue;
      deps.print(`perf:api: measuring ${budget}`);
      if (budget === 'BUD-api-explore') {
        const { samples, parts } = await measureExplore(client);
        await save(budget, samples, parts);
      } else {
        const { samples } =
          budget === 'BUD-api-office' ? await measureOffice(client) : await measureAddress(client);
        await save(budget, samples);
      }
    }
  } catch (error) {
    if (error instanceof MeasureError || error instanceof PerfAccountError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_MEASURE;
    }
    throw error;
  }
  return misses.length > 0 ? EXIT_MISS : EXIT_PASS;
}

/** The measuring machine: the host's model, processor and memory locally, never its name (D-411). */
export function deviceFor(environment: 'local' | 'staging'): DeviceInfo {
  if (environment === 'staging') {
    return { kind: 'railway', model: null, cpu: null, memoryGb: null };
  }
  let model: string | null = null;
  if (process.platform === 'darwin') {
    try {
      model = execFileSync('sysctl', ['-n', 'hw.model'], { encoding: 'utf8' }).trim() || null;
    } catch {
      model = null;
    }
  }
  return {
    kind: 'host',
    model,
    cpu: cpus()[0]?.model ?? null,
    memoryGb: Math.round(totalmem() / 2 ** 30),
  };
}

/** Writes one record, creating its folder first: a fresh checkout has no perf-results/. */
export async function writeRecordFile(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  const deps: PerfDeps = {
    fetch: globalThis.fetch,
    sleep: (ms) =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
    nowMs: () => performance.now(),
    env: process.env,
    writeFile: writeRecordFile,
    print: (line) => {
      console.log(line);
    },
    gitSha: () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    device: deviceFor,
  };
  process.exitCode = await main(process.argv.slice(2), deps);
}
