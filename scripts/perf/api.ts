// The API budgets' measuring tool (TEST-perf-api):
//   tsx scripts/perf/api.ts --base-url <url> --out <file> [--address] [--budgets <ids>] [--note <text>]
// It signs in the measurement account through the review sign-in with PERF_REVIEW_CODE from the
// environment (TC-32), takes each sample from the Server-Timing header (TC-31) and writes one record
// per budget. A record holds durations, counts, labels and notes only. Importing this file runs nothing.
import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { cpus, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { LEGAL_VERSIONS } from '@citizenrun/shared';
import { CAPITOLS, PERF_POINTS, PERF_STATES } from './points.ts';

export type ApiBudgetId =
  'BUD-api-office' | 'BUD-api-explore' | 'BUD-api-lookup' | 'BUD-api-address-lookup';

/** The budgets of a coordinate run, in the order a run measures them. */
export const COORDINATE_BUDGETS: readonly ApiBudgetId[] = [
  'BUD-api-lookup',
  'BUD-api-office',
  'BUD-api-explore',
];

export type PerfApiArgs = {
  baseUrl: string;
  out: string;
  address: boolean;
  budgets: readonly ApiBudgetId[];
  notes: readonly string[];
};

/** A bad argument; its message names the flag and never repeats a value. */
export class PerfArgsError extends Error {}

const BUDGET_TOKEN = '{budget}';
const NOTE_MAX = 200;
const VALUE_FLAGS: ReadonlySet<string> = new Set(['--base-url', '--out', '--budgets', '--note']);

function isCoordinateBudget(value: string): value is ApiBudgetId {
  return (COORDINATE_BUDGETS as readonly string[]).includes(value);
}

function flagName(arg: string): string {
  return arg.startsWith('--') ? (arg.split('=')[0] ?? arg) : 'an argument that is not a flag';
}

/** Parses the run's arguments; any broken rule throws PerfArgsError. */
export function parsePerfApiArgs(argv: readonly string[]): PerfApiArgs {
  let baseUrl: string | undefined;
  let out: string | undefined;
  let address = false;
  let budgetList: string | undefined;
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
    if (!VALUE_FLAGS.has(arg)) {
      throw new PerfArgsError(`unknown argument: ${flagName(arg)}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('--')) {
      throw new PerfArgsError(`${arg} needs a value`);
    }
    i += 1;
    if (arg === '--note') {
      if (value.length > NOTE_MAX) {
        throw new PerfArgsError(`--note is longer than ${String(NOTE_MAX)} characters`);
      }
      notes.push(value);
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

  if (address && budgetList !== undefined) {
    throw new PerfArgsError('--budgets is not allowed with --address');
  }
  let budgets: readonly ApiBudgetId[];
  if (address) {
    budgets = ['BUD-api-address-lookup'];
  } else if (budgetList === undefined) {
    budgets = COORDINATE_BUDGETS;
  } else {
    const ids = budgetList.split(',');
    if (ids.some((id) => !isCoordinateBudget(id)) || new Set(ids).size !== ids.length) {
      throw new PerfArgsError(`--budgets takes distinct ids of ${COORDINATE_BUDGETS.join(', ')}`);
    }
    budgets = COORDINATE_BUDGETS.filter((id) => ids.includes(id));
  }

  if (out === undefined) {
    throw new PerfArgsError('--out is required');
  }
  if (!out.endsWith('.json')) {
    throw new PerfArgsError('--out must end in .json');
  }
  if (budgets.length > 1 && !out.includes(BUDGET_TOKEN)) {
    throw new PerfArgsError(`--out must hold ${BUDGET_TOKEN} when a run measures several budgets`);
  }

  return { baseUrl: baseUrl.replace(/\/+$/, ''), out, address, budgets, notes };
}

/** Where a budget's record is written: `--out` with `{budget}` replaced by the budget id. */
export function recordPathFor(args: PerfApiArgs, budget: ApiBudgetId): string {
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
};

export type PartStat = { sampleSize: number; samples: number[]; p95Ms: number };

export type PerfRecord = {
  budget: ApiBudgetId;
  date: string;
  gitSha: string;
  environment: 'local' | 'staging';
  device: DeviceInfo;
  method: string;
  sampleSize: number;
  samples: number[];
  statistic: { kind: 'nearest-rank p95'; valueMs: number };
  target: { lt: number; unit: 'ms' };
  pass: boolean;
  parts: Readonly<Record<string, PartStat>> | null;
  notes: readonly string[];
};

export const TARGET_MS: Readonly<Record<ApiBudgetId, number>> = {
  'BUD-api-office': 150,
  'BUD-api-explore': 250,
  'BUD-api-lookup': 100,
  'BUD-api-address-lookup': 2_000,
};

const METHOD: Readonly<Record<ApiBudgetId, string>> = {
  'BUD-api-office':
    'GET /v1/offices/:idOrSlug for the 100 offices of the first two pages of GET /v1/offices?scope=nation&sort=opportunity&limit=50, each requested twice; server time from Server-Timing',
  'BUD-api-explore':
    'GET /v1/offices for each of the 10 combinations of the sorts opportunity, impact, ease, pay and deadline with the scopes state and nation, 20 times each (state scope cycling through the ten measurement states), and GET /v1/search for the first 40 fixture questions five times, with the account holding five issues, two starred; server time from Server-Timing; the statistic is the larger of the two parts',
  'BUD-api-lookup':
    'PUT /v1/me/location with coordinates at the 20 measurement points, each checked through GET /v1/offices?scope=mine; server time from Server-Timing',
  'BUD-api-address-lookup':
    'PUT /v1/me/location with the street addresses of the ten capitols, each checked through GET /v1/offices?scope=mine; server time from Server-Timing',
};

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
    method: METHOD[budget],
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
/** TC-32's measurement account. */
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
const OFFICE_PAGE = 50;
const OFFICE_SLUGS = 100;
const OFFICE_PASSES = 2;
const SEARCH_PASSES = 5;
const MINE_LIMIT = 50;

const RATE_LIMIT_HINT =
  'check SPACING_MS, or wait for the next UTC day for location calls (20 a day)';

/** A measurement that stopped; its message holds no value of a request. */
class MeasureError extends Error {}

/** The sign-in failed; its message holds a status and an error code only. */
class SignInError extends Error {}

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
    options: { body?: unknown; pace?: PaceKind } = {},
  ): Promise<Answer> {
    if (options.pace !== undefined) {
      await this.pace(options.pace);
    }
    const headers: Record<string, string> = { 'X-OS-Client': PERF_CLIENT };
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

async function signIn(client: Client, code: string): Promise<string> {
  const start = await client.send('POST', '/v1/auth/email/start', '/v1/auth/email/start', {
    body: { email: PERF_EMAIL },
  });
  if (start.status !== 200) {
    throw new SignInError(`sign-in failed: ${String(start.status)} ${errorCodeOf(start.body)}`);
  }
  const pendingToken = field(start.body, 'pendingToken');
  if (typeof pendingToken !== 'string') {
    throw new SignInError('sign-in failed: 200 no_pending_token');
  }
  const signup = {
    age: { method: 'none', sourceTier: null },
    agreements: {
      termsVersion: LEGAL_VERSIONS.terms,
      contentPolicyVersion: LEGAL_VERSIONS.content_policy,
      privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
    },
  };
  const verify = (body: Record<string, unknown>): Promise<Answer> =>
    client.send('POST', '/v1/auth/email/verify', '/v1/auth/email/verify', { body });

  let answer = await verify({ pendingToken, code });
  if (answer.status === 422 && errorCodeOf(answer.body) === 'signup_details_required') {
    // The account does not exist yet: its first sign-in creates it.
    answer = await verify({ pendingToken, code, signup });
    const fields = field(field(answer.body, 'error'), 'fields');
    if (answer.status === 400 && field(fields, 'signup.state') === 'required') {
      answer = await verify({ pendingToken, code, signup: { ...signup, state: 'NC' } });
    }
  }
  const token = field(answer.body, 'token');
  if (answer.status !== 200 || typeof token !== 'string') {
    throw new SignInError(`sign-in failed: ${String(answer.status)} ${errorCodeOf(answer.body)}`);
  }
  return token;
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

async function measureLookup(client: Client): Promise<{ samples: number[] }> {
  const samples: number[] = [];
  for (const point of PERF_POINTS.slice(0, LOOKUP_ROUNDS)) {
    samples.push(
      await locate(
        client,
        { lat: point.lat, lng: point.lng, precision: 'exact' },
        point.index,
        point.state,
      ),
    );
  }
  return { samples };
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
    client.signedIn(await signIn(client, code));
  } catch (error) {
    if (error instanceof SignInError || error instanceof MeasureError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_SIGN_IN;
    }
    throw error;
  }
  deps.print('perf:api: signed in');

  let missed = false;
  try {
    if (!args.address) {
      await setIssues(client);
    }
    for (const budget of args.budgets) {
      deps.print(`perf:api: measuring ${budget}`);
      let record: PerfRecord;
      if (budget === 'BUD-api-explore') {
        const { samples, parts } = await measureExplore(client);
        record = buildRecord(budget, samples, meta, parts);
      } else {
        const { samples } =
          budget === 'BUD-api-lookup'
            ? await measureLookup(client)
            : budget === 'BUD-api-office'
              ? await measureOffice(client)
              : await measureAddress(client);
        record = buildRecord(budget, samples, meta);
      }
      await deps.writeFile(recordPathFor(args, budget), `${JSON.stringify(record, null, 2)}\n`);
      deps.print(
        `${budget} p95 ${String(record.statistic.valueMs)} ms (target under ${String(record.target.lt)} ms): ${record.pass ? 'pass' : 'miss'}`,
      );
      missed ||= !record.pass;
    }
  } catch (error) {
    if (error instanceof MeasureError) {
      deps.print(`perf:api: ${error.message}`);
      return EXIT_MEASURE;
    }
    throw error;
  }
  return missed ? EXIT_MISS : EXIT_PASS;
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
    writeFile: (path, text) => writeFile(path, text),
    print: (line) => {
      console.log(line);
    },
    gitSha: () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    device: deviceFor,
  };
  process.exitCode = await main(process.argv.slice(2), deps);
}
