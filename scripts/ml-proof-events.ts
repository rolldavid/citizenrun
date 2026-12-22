// The training proof's events and registration, against the seeded end-to-end stack:
//   tsx scripts/ml-proof-events.ts --export [--base-url <url>] [--database-url <url>]
//   tsx scripts/ml-proof-events.ts --register [--names <a,b,...>] [--version <YYYYMMDD-sha7>] [--base-url <url>] [--database-url <url>]
// --export signs seed users in, sends synthetic feed events and hides on snapshots that logged
// features, runs one ml.export and waits for the new ml/latest.json. --register runs models.poll
// and waits for a candidate row of each named model (by default the three feed models) with the
// run's version; a name is any model of packages/shared/src/model-specs.json.
// The base URL is the local stack only (TC-24). A usage error prints one
// `ml-proof.failed step=args reason=<reason>` line and exits 2, before any connection.
// Output is one `ml-proof.<event>` line per step, with counts, export ids, model names, versions and
// route patterns only. Importing this file starts nothing.
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { createEnqueue } from '@citizenrun/db';
import type { Enqueue } from '@citizenrun/db';
import { newId } from '@citizenrun/shared';
import { createS3Client } from '@citizenrun/shared/storage';
import { PgBoss } from 'pg-boss';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

export type ProofMode = 'export' | 'register';
export type ProofArgs = {
  mode: ProofMode;
  /** Default http://localhost:8080; only the local stack is accepted. */
  baseUrl: string;
  /** Default the seeded stack's database. */
  databaseUrl: string;
  /** --register only. */
  version: string | null;
  /** --register: --names, default FEED_MODEL_NAMES. */
  names: readonly string[];
};
export type ServedItem = { position: number; key: string };
export type PlannedEvent = {
  position: number;
  itemKey: string;
  event: 'impression' | 'dwell' | 'open' | 'follow' | 'like';
  value: number | null;
};
export type ProofPlan = { events: PlannedEvent[]; hide: ServedItem | null };

/** seed_user_01 to seed_user_43: seed_user_44 has personalisation off and 45 to 49 are new accounts. */
export const PROOF_USER_NUMBERS: readonly number[] = Array.from(
  { length: 43 },
  (_, index) => index + 1,
);
/** The fewest lines of feed.ndjson.gz the proof accepts. */
export const MIN_FEED_LINES = 50;
export const TARGET_LOGGED_IMPRESSIONS = 60;
export const MAX_ROUNDS = 6;

export const FEED_MODEL_NAMES = ['feed_engage', 'feed_deep', 'feed_hide'] as const;

const DEFAULT_BASE_URL = 'http://localhost:8080';
/** The seeded stack's database on the compose Postgres (scripts/e2e-stack.ts). */
const DEFAULT_DATABASE_URL = 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e';
const VERSION_PATTERN = /^[0-9]{8}-[0-9a-f]{7}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA_PATTERN = /^[0-9a-f]{7,40}$/;
const MODEL_NAME_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);
const LOCAL_PORT = '8080';
const MODEL_SPECS_PATH = ['packages', 'shared', 'src', 'model-specs.json'] as const;
const FEED_FILE = 'feed.ndjson.gz';
const LATEST_KEY = 'ml/latest.json';

const FEED_PAGE_LIMIT = 30;
const EVENTS_PER_BATCH = 100;
/** A build within 30 seconds of the last one returns the same snapshot (E-FEED-01 step 3). */
const REBUILD_GAP_MS = 31_000;
const POLL_MS = 5_000;
const EXPORT_WAIT_MS = 10 * 60_000;
const REGISTER_WAIT_MS = 5 * 60_000;
const DWELL_BASE_MS = 1000;
const DWELL_STEP_MS = 100;
const QUEUE_POOL_MAX = 3;
const QUEUE_STOP_TIMEOUT_MS = 5000;

const STORE_DEFAULTS = {
  DATA_BUCKET: 'e2e-data',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'osdev',
  DATA_SECRET_ACCESS_KEY: 'osdev-secret-key',
} as const;

/** A command-line mistake; `reason` is the word the failure line prints. */
export class ProofUsageError extends Error {
  override name = 'ProofUsageError';
  readonly reason: string;

  constructor(reason: string) {
    super(`usage: ${reason}`);
    this.reason = reason;
  }
}

/** A failed step: its name and the HTTP status or a reason word, never a value from the stack. */
class ProofError extends Error {
  override name = 'ProofError';
  readonly step: string;
  readonly status: string;

  constructor(step: string, status: string | number) {
    super(`${step} failed`);
    this.step = step;
    this.status = String(status);
  }
}

const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--base-url',
  '--database-url',
  '--version',
  '--names',
]);

/** True only for the local stack's origin, http://localhost:8080 or http://127.0.0.1:8080. */
export function isLocalBaseUrl(url: string): boolean {
  if (!URL.canParse(url)) {
    return false;
  }
  const parsed = new URL(url);
  return (
    parsed.protocol === 'http:' &&
    LOCAL_HOSTS.has(parsed.hostname) &&
    parsed.port === LOCAL_PORT &&
    parsed.username === '' &&
    parsed.password === '' &&
    parsed.pathname === '/' &&
    parsed.search === '' &&
    parsed.hash === ''
  );
}

/** The model names of packages/shared/src/model-specs.json under `repoRoot`, in file order. */
export function readKnownModelNames(root: string): string[] {
  const parsed = JSON.parse(readFileSync(join(root, ...MODEL_SPECS_PATH), 'utf8')) as unknown;
  const models = recordOf(recordOf(parsed)?.models);
  if (models === null) {
    throw new Error('model-specs.json has no models object');
  }
  return Object.keys(models);
}

function parseNames(list: string, knownNames: readonly string[]): string[] {
  if (list.trim() === '') {
    throw new ProofUsageError('empty_list');
  }
  const known = new Set(knownNames);
  const names: string[] = [];
  for (const name of list.split(',')) {
    if (!MODEL_NAME_PATTERN.test(name) || !known.has(name)) {
      throw new ProofUsageError('unknown_model');
    }
    if (names.includes(name)) {
      throw new ProofUsageError('duplicate_model');
    }
    names.push(name);
  }
  return names;
}

/**
 * --export or --register (exactly one), --base-url (default http://localhost:8080, and only the
 * local stack), --database-url (default the seeded stack's database), --version (register only;
 * ^[0-9]{8}-[0-9a-f]{7}$), --names (register only; a comma list of known model names, default the
 * three feed models). When `root` is given the known names are read from its model-specs.json.
 * Throws ProofUsageError with a reason word otherwise.
 */
export function parseProofArgs(
  argv: readonly string[],
  knownNames: readonly string[] = FEED_MODEL_NAMES,
  root?: string,
): ProofArgs {
  const modes: ProofMode[] = [];
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--export') {
      modes.push('export');
    } else if (arg === '--register') {
      modes.push('register');
    } else if (arg !== undefined && VALUE_FLAGS.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--') || values.has(arg)) {
        throw new ProofUsageError('needs_value');
      }
      values.set(arg, value);
      index += 1;
    } else {
      throw new ProofUsageError('unknown_flag');
    }
  }
  const [mode, ...more] = modes;
  if (mode === undefined || more.length > 0) {
    throw new ProofUsageError('one_mode');
  }
  const list = values.get('--names');
  if (list !== undefined && mode !== 'register') {
    throw new ProofUsageError('names_without_register');
  }
  const version = values.get('--version') ?? null;
  if (version !== null) {
    if (mode !== 'register') {
      throw new ProofUsageError('version_without_register');
    }
    if (!VERSION_PATTERN.test(version)) {
      throw new ProofUsageError('bad_version');
    }
  }
  const baseUrl = values.get('--base-url') ?? DEFAULT_BASE_URL;
  if (!isLocalBaseUrl(baseUrl)) {
    throw new ProofUsageError('not_local');
  }
  const databaseUrl = values.get('--database-url') ?? DEFAULT_DATABASE_URL;
  if (!URL.canParse(databaseUrl)) {
    throw new ProofUsageError('not_url');
  }
  const names =
    list === undefined
      ? [...FEED_MODEL_NAMES]
      : parseNames(list, root === undefined ? knownNames : readKnownModelNames(root));
  return { mode, baseUrl: new URL(baseUrl).origin, databaseUrl, version, names };
}

/**
 * The events of one logged snapshot, deterministic: an impression for every item first, then in
 * position order a dwell for even positions, an open for position % 3 = 0, a follow for
 * position % 5 = 1 and a like for position % 7 = 2. The hide is the greatest position with
 * position % 4 = 3 and no follow, or null.
 */
export function planProofEvents(items: readonly ServedItem[]): ProofPlan {
  const ordered = [...items].sort((a, b) => a.position - b.position);
  const events: PlannedEvent[] = ordered.map((item) => ({
    position: item.position,
    itemKey: item.key,
    event: 'impression',
    value: null,
  }));
  let hide: ServedItem | null = null;
  for (const item of ordered) {
    const { position, key } = item;
    if (position % 2 === 0) {
      events.push({
        position,
        itemKey: key,
        event: 'dwell',
        value: DWELL_BASE_MS + DWELL_STEP_MS * position,
      });
    }
    if (position % 3 === 0) {
      events.push({ position, itemKey: key, event: 'open', value: null });
    }
    const follows = position % 5 === 1;
    if (follows) {
      events.push({ position, itemKey: key, event: 'follow', value: null });
    }
    if (position % 7 === 2) {
      events.push({ position, itemKey: key, event: 'like', value: null });
    }
    if (position % 4 === 3 && !follows) {
      hide = { position, key };
    }
  }
  return { events, hide };
}

export function chunk<T>(list: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) {
    throw new RangeError('size must be a positive integer');
  }
  const out: T[][] = [];
  for (let start = 0; start < list.length; start += size) {
    out.push(list.slice(start, start + size));
  }
  return out;
}

/** YYYYMMDD (UTC) - first 7 characters of the commit, as ML-workflow-steps' Version step. */
export function proofVersion(now: Date, sha: string): string {
  const date = now.toISOString().slice(0, 10).replaceAll('-', '');
  return `${date}-${sha.slice(0, 7)}`;
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** The rows of feed.ndjson.gz in a parsed ml/latest.json, or null when it is absent or malformed. */
export function feedRowsOf(pointer: unknown): number | null {
  const files = recordOf(pointer)?.files;
  if (!Array.isArray(files)) {
    return null;
  }
  for (const file of files) {
    const entry = recordOf(file);
    if (entry?.name === FEED_FILE) {
      const rows = entry.rows;
      return typeof rows === 'number' && Number.isInteger(rows) && rows >= 0 ? rows : null;
    }
  }
  return null;
}

/** The export id of a parsed ml/latest.json, or null. */
function exportIdOf(pointer: unknown): string | null {
  const id = recordOf(pointer)?.export_id;
  return typeof id === 'string' && UUID_PATTERN.test(id) ? id : null;
}

// ---------------------------------------------------------------------------------------------
// The side effects: output, the store, the database, the queue and the API.

type Env = Readonly<Record<string, string | undefined>>;
type Fields = Readonly<Record<string, string | number>>;

function emit(event: string, fields: Fields = {}): void {
  const parts = Object.entries(fields).map(([key, value]) => `${key}=${String(value)}`);
  console.log([`ml-proof.${event}`, ...parts].join(' '));
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function envValue(env: Env, name: keyof typeof STORE_DEFAULTS): string {
  const value = env[name];
  return value === undefined || value === '' ? STORE_DEFAULTS[name] : value;
}

/** The data bucket of the train-seed job's env block, or the values the environment sets. */
function dataStore(env: Env): { client: S3Client; bucket: string } {
  const pathStyle = env.S3_FORCE_PATH_STYLE;
  return {
    client: createS3Client({
      endpoint: envValue(env, 'DATA_ENDPOINT'),
      region: envValue(env, 'DATA_REGION'),
      accessKeyId: envValue(env, 'DATA_ACCESS_KEY_ID'),
      secretAccessKey: envValue(env, 'DATA_SECRET_ACCESS_KEY'),
      forcePathStyle: pathStyle === undefined || pathStyle === '' ? true : pathStyle === 'true',
    }),
    bucket: envValue(env, 'DATA_BUCKET'),
  };
}

/** A JSON object of the bucket, parsed; null when the key does not exist. */
async function readJson(
  store: { client: S3Client; bucket: string },
  key: string,
  step: string,
): Promise<unknown> {
  let text: string | undefined;
  try {
    const answer = await store.client.send(
      new GetObjectCommand({ Bucket: store.bucket, Key: key }),
    );
    text = await answer.Body?.transformToString('utf8');
  } catch (error) {
    const name = recordOf(error)?.name;
    if (name === 'NoSuchKey' || name === 'NotFound') {
      return null;
    }
    throw new ProofError(step, 'store_error');
  }
  if (text === undefined) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ProofError(step, 'bad_json');
  }
}

/** Runs one statement with psql and resolves with its rows, each split on `|`. */
async function psqlRows(databaseUrl: string, statement: string, step: string): Promise<string[][]> {
  const result = await run(
    'psql',
    [databaseUrl, '-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', statement],
    { env: process.env },
  );
  if (result.code !== 0) {
    throw new ProofError(step, 'psql_failed');
  }
  return result.stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split('|'));
}

/** A send-only pg-boss, as the API builds its own (supervise and schedule off, no migration). */
async function withQueue<T>(
  databaseUrl: string,
  body: (enqueue: Enqueue) => Promise<T>,
): Promise<T> {
  const boss = new PgBoss({
    connectionString: databaseUrl,
    supervise: false,
    schedule: false,
    migrate: false,
    max: QUEUE_POOL_MAX,
    application_name: 'ml-proof',
  });
  boss.on('error', () => {
    emit('queue_error');
  });
  try {
    await boss.start();
  } catch {
    throw new ProofError('queue', 'start_failed');
  }
  try {
    return await body(createEnqueue(boss));
  } finally {
    await boss.stop({ graceful: true, timeout: QUEUE_STOP_TIMEOUT_MS });
  }
}

async function enqueueJob(databaseUrl: string, name: 'ml.export' | 'models.poll'): Promise<void> {
  await withQueue(databaseUrl, async (enqueue) => {
    try {
      // A null answer means a run is already queued, which counts as sent.
      await enqueue(name, {});
    } catch {
      throw new ProofError('enqueue', 'send_failed');
    }
  });
  emit('enqueued', { job: name });
}

type ProofUser = { number: number; email: string; client: string; address: string };

function proofUser(number: number): ProofUser {
  const nn = String(number).padStart(2, '0');
  return {
    number,
    email: `seed_user_${nn}@example.test`,
    client: number % 2 === 1 ? 'ios/1.0.0' : 'android/1.0.0',
    address: `198.51.100.${String(number)}`,
  };
}

type Api = (
  user: ProofUser,
  method: 'GET' | 'POST',
  path: string,
  opts: { step: string; route: string; token?: string; body?: unknown; expect: number },
) => Promise<unknown>;

function createApi(baseUrl: string): Api {
  return async (user, method, path, opts) => {
    const headers: Record<string, string> = {
      'X-OS-Client': user.client,
      'x-real-ip': user.address,
    };
    if (opts.token !== undefined) {
      headers.Authorization = `Bearer ${opts.token}`;
    }
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        redirect: 'manual',
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
      });
    } catch {
      throw new ProofError(opts.step, 'no_answer');
    }
    const text = await response.text();
    if (response.status !== opts.expect) {
      emit('http', { route: opts.route, status: response.status });
      throw new ProofError(opts.step, response.status);
    }
    if (text === '') {
      return null;
    }
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new ProofError(opts.step, 'bad_json');
    }
  };
}

function stringField(value: unknown, key: string, step: string): string {
  const field = recordOf(value)?.[key];
  if (typeof field !== 'string' || field === '') {
    throw new ProofError(step, `no_${key}`);
  }
  return field;
}

async function signIn(api: Api, user: ProofUser): Promise<string> {
  const start = await api(user, 'POST', '/v1/auth/email/start', {
    step: 'sign_in',
    route: 'POST /v1/auth/email/start',
    body: { email: user.email },
    expect: 200,
  });
  const pendingToken = stringField(start, 'pendingToken', 'sign_in');
  const mailbox = await api(user, 'POST', '/v1/dev/mailbox', {
    step: 'sign_in',
    route: 'POST /v1/dev/mailbox',
    body: { to: user.email },
    expect: 200,
  });
  const code = stringField(mailbox, 'code', 'sign_in');
  const verified = await api(user, 'POST', '/v1/auth/email/verify', {
    step: 'sign_in',
    route: 'POST /v1/auth/email/verify',
    body: { pendingToken, code },
    expect: 200,
  });
  return stringField(verified, 'token', 'sign_in');
}

type PageItems = { snapshotId: string; items: ServedItem[] };

function pageItems(page: unknown): PageItems {
  const record = recordOf(page);
  const snapshotId = record?.snapshotId;
  const items = record?.items;
  if (typeof snapshotId !== 'string' || !UUID_PATTERN.test(snapshotId) || !Array.isArray(items)) {
    throw new ProofError('feed', 'bad_page');
  }
  const served: ServedItem[] = [];
  for (const item of items) {
    const entry = recordOf(item);
    const position = entry?.position;
    const key = entry?.key;
    if (typeof position !== 'number' || typeof key !== 'string') {
      throw new ProofError('feed', 'bad_item');
    }
    served.push({ position, key });
  }
  return { snapshotId, items: served };
}

async function logsFeatures(databaseUrl: string, snapshotId: string): Promise<boolean> {
  if (!UUID_PATTERN.test(snapshotId)) {
    throw new ProofError('snapshot', 'bad_id');
  }
  const rows = await psqlRows(
    databaseUrl,
    `select log_features from feed_snapshots where id = '${snapshotId}'::uuid`,
    'snapshot',
  );
  const flag = rows[0]?.[0];
  if (flag !== 't' && flag !== 'f') {
    throw new ProofError('snapshot', 'not_found');
  }
  return flag === 't';
}

async function sendPlan(
  api: Api,
  user: ProofUser,
  token: string,
  snapshotId: string,
  plan: ProofPlan,
): Promise<void> {
  const events = plan.events.map((event) => ({ snapshotId, ...event }));
  for (const batch of chunk(events, EVENTS_PER_BATCH)) {
    const answer = await api(user, 'POST', '/v1/feed/events', {
      step: 'events',
      route: 'POST /v1/feed/events',
      token,
      body: { sessionId: newId(), events: batch },
      expect: 200,
    });
    const dropped = recordOf(answer)?.dropped;
    if (dropped !== 0) {
      throw new ProofError('events', typeof dropped === 'number' ? 'dropped' : 'bad_answer');
    }
  }
  if (plan.hide !== null) {
    await api(user, 'POST', '/v1/feed/hide', {
      step: 'hide',
      route: 'POST /v1/feed/hide',
      token,
      body: { snapshotId, position: plan.hide.position, itemKey: plan.hide.key },
      expect: 204,
    });
  }
}

type Signed = { user: ProofUser; token: string; lastBuildAt: number | null };

async function runExport(args: ProofArgs, env: Env): Promise<void> {
  const store = dataStore(env);
  const before = exportIdOf(await readJson(store, LATEST_KEY, 'pointer'));
  const api = createApi(args.baseUrl);

  const signed: Signed[] = [];
  for (const number of PROOF_USER_NUMBERS) {
    const user = proofUser(number);
    signed.push({ user, token: await signIn(api, user), lastBuildAt: null });
  }
  emit('signed_in', { users: signed.length });

  const seen = new Set<string>();
  let loggedImpressions = 0;
  let loggedSnapshots = 0;
  let hides = 0;
  for (
    let round = 0;
    round < MAX_ROUNDS && loggedImpressions < TARGET_LOGGED_IMPRESSIONS;
    round += 1
  ) {
    let built = 0;
    for (const entry of signed) {
      if (loggedImpressions >= TARGET_LOGGED_IMPRESSIONS) {
        break;
      }
      if (entry.lastBuildAt !== null) {
        const wait = entry.lastBuildAt + REBUILD_GAP_MS - Date.now();
        if (wait > 0) {
          await delay(wait);
        }
      }
      const query =
        round === 0
          ? `?limit=${String(FEED_PAGE_LIMIT)}`
          : `?limit=${String(FEED_PAGE_LIMIT)}&refresh=1`;
      const page = pageItems(
        await api(entry.user, 'GET', `/v1/feed${query}`, {
          step: 'feed',
          route: 'GET /v1/feed',
          token: entry.token,
          expect: 200,
        }),
      );
      entry.lastBuildAt = Date.now();
      built += 1;
      if (seen.has(page.snapshotId)) {
        continue;
      }
      seen.add(page.snapshotId);
      if (page.items.length === 0 || !(await logsFeatures(args.databaseUrl, page.snapshotId))) {
        continue;
      }
      const plan = planProofEvents(page.items);
      await sendPlan(api, entry.user, entry.token, page.snapshotId, plan);
      loggedSnapshots += 1;
      hides += plan.hide === null ? 0 : 1;
      loggedImpressions += plan.events.filter((event) => event.event === 'impression').length;
    }
    emit('round', {
      round,
      builds: built,
      logged_snapshots: loggedSnapshots,
      logged_impressions: loggedImpressions,
      hides,
    });
  }
  if (loggedImpressions < MIN_FEED_LINES) {
    throw new ProofError('rounds', 'too_few_impressions');
  }

  await enqueueJob(args.databaseUrl, 'ml.export');
  const deadline = Date.now() + EXPORT_WAIT_MS;
  for (;;) {
    const pointer = await readJson(store, LATEST_KEY, 'pointer');
    const exportId = exportIdOf(pointer);
    if (exportId !== null && exportId !== before) {
      const rows = feedRowsOf(pointer);
      if (rows === null) {
        throw new ProofError('export', 'bad_pointer');
      }
      if (rows < MIN_FEED_LINES) {
        emit('export', { export_id: exportId, feed_rows: rows });
        throw new ProofError('export', 'too_few_feed_rows');
      }
      emit('export', {
        export_id: exportId,
        feed_rows: rows,
        logged_impressions: loggedImpressions,
      });
      return;
    }
    if (Date.now() >= deadline) {
      throw new ProofError('export', 'timeout');
    }
    await delay(POLL_MS);
  }
}

async function headCommit(): Promise<string> {
  const result = await run('git', ['rev-parse', 'HEAD'], { env: process.env });
  const sha = result.stdout.trim();
  if (result.code !== 0 || !SHA_PATTERN.test(sha)) {
    throw new ProofError('version', 'no_commit');
  }
  return sha;
}

/** --version, else ML_VERSION, else the UTC date and seven hex of GITHUB_SHA or HEAD. */
async function runVersion(args: ProofArgs, env: Env): Promise<string> {
  let version = args.version;
  if (version === null && env.ML_VERSION !== undefined && env.ML_VERSION !== '') {
    version = env.ML_VERSION;
  }
  if (version === null) {
    const sha =
      env.GITHUB_SHA !== undefined && env.GITHUB_SHA !== '' ? env.GITHUB_SHA : await headCommit();
    version = proofVersion(new Date(), sha);
  }
  if (!VERSION_PATTERN.test(version)) {
    throw new ProofError('version', 'bad_version');
  }
  return version;
}

async function runRegister(args: ProofArgs, env: Env): Promise<void> {
  const version = await runVersion(args, env);
  const store = dataStore(env);
  await enqueueJob(args.databaseUrl, 'models.poll');
  // Every name matched MODEL_NAME_PATTERN in parseProofArgs, so it is safe inside quotes.
  const names = args.names.map((name) => `'${name}'`).join(', ');
  const statement = `select name, version, status from model_versions where name in (${names}) and version = '${version}'`;
  const deadline = Date.now() + REGISTER_WAIT_MS;
  for (;;) {
    const rows = await psqlRows(args.databaseUrl, statement, 'register');
    const statusOf = new Map(rows.map((row) => [row[0], row[2]]));
    for (const name of args.names) {
      if (statusOf.has(name)) {
        continue;
      }
      const marker = await readJson(store, `models/${name}/${version}/rejected.json`, 'rejected');
      if (marker !== null) {
        const reason = recordOf(marker)?.reason;
        const code =
          typeof reason === 'string' && /^[a-z_]{1,40}$/.test(reason) ? reason : 'unknown';
        emit('rejected', { name, reason: code });
        throw new ProofError('register', 'rejected');
      }
    }
    if (args.names.every((name) => statusOf.get(name) === 'candidate')) {
      for (const name of args.names) {
        emit('registered', { name, version });
      }
      return;
    }
    if (Date.now() >= deadline) {
      throw new ProofError('register', 'timeout');
    }
    await delay(POLL_MS);
  }
}

export async function main(argv: readonly string[], env: Env = process.env): Promise<number> {
  try {
    const args = parseProofArgs(argv, readKnownModelNames(repoRoot()));
    if (args.mode === 'export') {
      await runExport(args, env);
    } else {
      await runRegister(args, env);
    }
    return 0;
  } catch (error) {
    if (error instanceof ProofUsageError) {
      emit('failed', { step: 'args', reason: error.reason });
      return 2;
    }
    if (error instanceof ProofError) {
      emit('failed', { step: error.step, status: error.status });
    } else {
      // Only the class: a message could carry a value from the stack.
      const name =
        error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(error.name)
          ? error.name
          : 'Error';
      emit('failed', { step: 'unexpected', status: name });
    }
    return 1;
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
