// The public half of the model close check (D-801): it places trained models, registers them and
// checks, after each admin act, that the act took effect and that the rule it replaces is back.
//   tsx scripts/ml-close-check.ts sources
//   tsx scripts/ml-close-check.ts standin --phase prepare --account <email> --state <dir>
//   tsx scripts/ml-close-check.ts standin --phase feed --step activate_a|activate_b|rollback|deactivate --state <dir>
//   tsx scripts/ml-close-check.ts standin --phase search --step rules_before|model|rules_after --state <dir>
//   tsx scripts/ml-close-check.ts standin --phase ease --step before|after --state <dir>
//   tsx scripts/ml-close-check.ts standin --phase window --group votes|matcher --step open|close --state <dir>
//   tsx scripts/ml-close-check.ts standin --phase teardown --state <dir> [--out <path>]
//   tsx scripts/ml-close-check.ts e2e-models --version <YYYYMMDD-sha7> [--remove]
// sources prints the newest trained versions of the e2e-data bucket. standin runs one phase against
// citizenrun_standin on this machine; the state folder lies outside the repository and keeps the
// probe account's session and the list of copied objects between phases. e2e-models registers three
// synthetic feed models on the seeded stack for a test of the Models screen, or removes them.
// It makes no admin request: activating, rolling back and deactivating are the admin repository's.
// Exit codes: 0 every check passed; 1 a check failed; 2 usage, guard, state or preflight refusal;
// 3 a missing precondition; 4 a busy queue when a window opens; 5 the probe account cannot be used.
// Output is one `close.<event>` line per step with counts, model names, versions, arms and hashes
// only: never an address, a token, a code, an id, a coordinate or a query (INV-08).
// Importing this file starts nothing.
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { createEnqueue, createPool } from '@citizenrun/db';
import type { Enqueue } from '@citizenrun/db';
import { ISSUE_IDS, LEGAL_VERSIONS, isHoldout } from '@citizenrun/shared';
import { createS3Client } from '@citizenrun/shared/storage';
import { TRAINED_SIZE, makeSyntheticFeedRanker } from '@citizenrun/shared/testing/synthetic-gbdt';
import { PgBoss } from 'pg-boss';
import { z } from 'zod';
import { run } from './lib/exec.ts';
import { repoRoot } from './lib/repo-root.ts';

export type GroupId = 'feed' | 'votes' | 'ease' | 'matcher' | 'search';
type ModelGroup = { id: GroupId; names: readonly string[]; versions: 1 | 2 };

const FEED_GROUP: ModelGroup = {
  id: 'feed',
  names: ['feed_engage', 'feed_deep', 'feed_hide'], // L-feed-arm
  versions: 2,
};
const VOTES_GROUP: ModelGroup = {
  id: 'votes',
  names: ['votes_share', 'votes_share_q10', 'votes_share_q90'], // L-votes-model
  versions: 1,
};
const EASE_GROUP: ModelGroup = { id: 'ease', names: ['ease_calibration'], versions: 1 }; // L-ease-calibration
const MATCHER_GROUP: ModelGroup = { id: 'matcher', names: ['filing_matcher'], versions: 1 }; // L-matcher-model
const SEARCH_GROUP: ModelGroup = { id: 'search', names: ['search_rerank'], versions: 1 }; // L-search-rerank

export const MODEL_GROUPS: readonly ModelGroup[] = [
  FEED_GROUP,
  VOTES_GROUP,
  EASE_GROUP,
  MATCHER_GROUP,
  SEARCH_GROUP,
];
/** Every model name, in group order. */
export const MODEL_NAMES: readonly string[] = MODEL_GROUPS.flatMap((group) => group.names);

export const E2E_DATABASE = 'citizenrun_e2e';
export const STANDIN_DATABASE = 'citizenrun_standin';
/** The seeded stack's bucket, where the proofs train. */
export const E2E_DATA_BUCKET = 'e2e-data';
/** The stand-in worker's bucket, the pipeline's home (D-589). */
export const STANDIN_DATA_BUCKET = 'data';
/** `postgres` inside the e2e container. */
export const LOCAL_DB_HOSTS: readonly string[] = ['localhost', '127.0.0.1', 'postgres'];
export const LOCAL_STORE_HOSTS: readonly string[] = ['localhost', '127.0.0.1', 'seaweedfs'];
export const STANDIN_BASE_URL = 'http://localhost:8080';
/** The local admin address (ADMIN_EMAILS of the local stacks). */
export const ADMIN_EMAIL = 'admin@example.test';
/** L-model-cache polls every 60 seconds. */
export const MODEL_CACHE_WAIT_MS = 61_000;
/** L-gbdt-format. */
export const VERSION_PATTERN = /^[0-9]{8}-[0-9a-f]{7}$/;
/** The stand-in review accounts this check uses. */
export const PROBE_ACCOUNT_PATTERN = /^load_(4[1-6])@example\.test$/;
/** A public building in a pilot state, as the measurement points use. */
export const PROBE_POINT = { lat: 35.7804, lng: -78.6391 } as const;
/** Fixture values. */
export const JOURNEY_EVAL = {
  valid_logloss: 0.6931,
  valid_auc: 0.5,
  train_positive_rate: 0.1,
} as const;
export const SEARCH_PROBES: readonly string[] = [
  'who sets my electric rates',
  'school board',
  'city council',
  'county commission',
  'sheriff',
  'district attorney',
  'mayor',
  'state senate',
  'state house',
  'judge',
  'clerk of court',
  'register of deeds',
  'soil and water',
  'board of education',
  'attorney general',
  'secretary of state',
  'state treasurer',
  'auditor',
  'governor',
  'lieutenant governor',
];
export const MIN_PROBES_WITH_OFFICES = 10;

export type FeedStep = 'activate_a' | 'activate_b' | 'rollback' | 'deactivate';
export type SearchStep = 'rules_before' | 'model' | 'rules_after';
export type EaseStep = 'before' | 'after';
export type WindowGroup = 'votes' | 'matcher';
export type WindowStep = 'open' | 'close';
export type CloseArgs =
  | { mode: 'sources' }
  | { mode: 'standin'; phase: 'prepare'; account: string; state: string }
  | { mode: 'standin'; phase: 'feed'; step: FeedStep; state: string }
  | { mode: 'standin'; phase: 'search'; step: SearchStep; state: string }
  | { mode: 'standin'; phase: 'ease'; step: EaseStep; state: string }
  | { mode: 'standin'; phase: 'window'; group: WindowGroup; step: WindowStep; state: string }
  | { mode: 'standin'; phase: 'teardown'; state: string; out: string | null }
  | { mode: 'e2e-models'; version: string; remove: boolean };
type StandInArgs = Extract<CloseArgs, { mode: 'standin' }>;

/** A command-line mistake; the message names the flag, never its value. */
export class CloseUsageError extends Error {
  override name = 'CloseUsageError';
  readonly reason: string;

  constructor(flag: string, reason: string) {
    super(`${flag}: ${reason}`);
    this.reason = reason;
  }
}

/** A target that is not this machine's; the message names the setting, never its value. */
export class CloseGuardError extends Error {
  override name = 'CloseGuardError';
}

/** The probe account cannot show a model arm: try the next one. */
export class CloseStop extends Error {
  override name = 'CloseStop';
  readonly reason: 'holdout_account' | 'personalize_off';

  constructor(reason: 'holdout_account' | 'personalize_off') {
    super(reason);
    this.reason = reason;
  }
}

const EXIT = {
  passed: 0,
  failed: 1,
  refused: 2,
  precondition: 3,
  busy: 4,
  stop: 5,
} as const;

// ---------------------------------------------------------------------------------------------
// Arguments.

const FEED_STEPS: readonly FeedStep[] = ['activate_a', 'activate_b', 'rollback', 'deactivate'];
const SEARCH_STEPS: readonly SearchStep[] = ['rules_before', 'model', 'rules_after'];
const EASE_STEPS: readonly EaseStep[] = ['before', 'after'];
const WINDOW_STEPS: readonly WindowStep[] = ['open', 'close'];
const WINDOW_GROUPS: readonly WindowGroup[] = ['votes', 'matcher'];
const PHASES: readonly StandInArgs['phase'][] = [
  'prepare',
  'feed',
  'search',
  'ease',
  'window',
  'teardown',
];
/** The flags of each phase beside --phase and --state. */
const PHASE_FLAGS: Readonly<Record<StandInArgs['phase'], readonly string[]>> = {
  prepare: ['--account'],
  feed: ['--step'],
  search: ['--step'],
  ease: ['--step'],
  window: ['--group', '--step'],
  teardown: ['--out'],
};
const VALUE_FLAGS: readonly string[] = [
  '--phase',
  '--state',
  '--account',
  '--step',
  '--group',
  '--out',
  '--version',
];
const SWITCH_FLAG = '--remove';

/** `path` with the symlinks of its nearest existing folder resolved. */
function resolveThroughExisting(path: string): string {
  let existing = path;
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) {
      return path;
    }
    rest.unshift(basename(existing));
    existing = parent;
  }
  return join(realpathSync(existing), ...rest);
}

function isInside(folder: string, path: string): boolean {
  const rel = relative(resolveThroughExisting(folder), resolveThroughExisting(path));
  return !(rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel));
}

function readFlags(argv: readonly string[], allowed: readonly string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    const flag = arg.startsWith('--') ? (arg.split('=')[0] ?? '--') : 'argument';
    if (!VALUE_FLAGS.includes(arg) && arg !== SWITCH_FLAG) {
      throw new CloseUsageError(flag, 'unknown_flag');
    }
    if (!allowed.includes(arg)) {
      throw new CloseUsageError(flag, 'flag_not_allowed');
    }
    if (values.has(arg)) {
      throw new CloseUsageError(flag, 'duplicate_flag');
    }
    if (arg === SWITCH_FLAG) {
      values.set(arg, '');
      continue;
    }
    const value = argv[index + 1];
    if (value === undefined || value === '' || value.startsWith('--')) {
      throw new CloseUsageError(flag, 'needs_value');
    }
    values.set(arg, value);
    index += 1;
  }
  return values;
}

function required(values: ReadonlyMap<string, string>, flag: string): string {
  const value = values.get(flag);
  if (value === undefined) {
    throw new CloseUsageError(flag, 'missing_flag');
  }
  return value;
}

function choice<T extends string>(
  values: ReadonlyMap<string, string>,
  flag: string,
  choices: readonly T[],
): T {
  const value = required(values, flag);
  const found = choices.find((entry) => entry === value);
  if (found === undefined) {
    throw new CloseUsageError(flag, 'bad_value');
  }
  return found;
}

function parseStandIn(argv: readonly string[], root: string): StandInArgs {
  const at = argv.indexOf('--phase');
  const phase = choice(
    new Map(at === -1 ? [] : [['--phase', argv[at + 1] ?? '']]),
    '--phase',
    PHASES,
  );
  const values = readFlags(argv, ['--phase', '--state', ...PHASE_FLAGS[phase]]);
  const state = resolve(required(values, '--state'));
  if (isInside(root, state)) {
    // The folder holds a session, so it can never be committed.
    throw new CloseUsageError('--state', 'inside_repository');
  }
  switch (phase) {
    case 'prepare': {
      const account = required(values, '--account');
      if (!PROBE_ACCOUNT_PATTERN.test(account)) {
        throw new CloseUsageError('--account', 'bad_account');
      }
      return { mode: 'standin', phase, account, state };
    }
    case 'feed':
      return { mode: 'standin', phase, step: choice(values, '--step', FEED_STEPS), state };
    case 'search':
      return { mode: 'standin', phase, step: choice(values, '--step', SEARCH_STEPS), state };
    case 'ease':
      return { mode: 'standin', phase, step: choice(values, '--step', EASE_STEPS), state };
    case 'window':
      return {
        mode: 'standin',
        phase,
        group: choice(values, '--group', WINDOW_GROUPS),
        step: choice(values, '--step', WINDOW_STEPS),
        state,
      };
    case 'teardown': {
      const value = values.get('--out');
      const out = value === undefined ? null : resolve(value);
      if (out !== null && isInside(root, out) && !isInside(join(root, '.review-evidence'), out)) {
        throw new CloseUsageError('--out', 'inside_repository');
      }
      return { mode: 'standin', phase, state, out };
    }
  }
}

export function parseCloseArgs(argv: readonly string[], root: string = repoRoot()): CloseArgs {
  const [mode, ...rest] = argv;
  switch (mode) {
    case undefined:
      throw new CloseUsageError('mode', 'missing_mode');
    case 'sources':
      readFlags(rest, []);
      return { mode };
    case 'standin':
      return parseStandIn(rest, root);
    case 'e2e-models': {
      const values = readFlags(rest, ['--version', SWITCH_FLAG]);
      const version = required(values, '--version');
      if (!VERSION_PATTERN.test(version)) {
        throw new CloseUsageError('--version', 'bad_version');
      }
      return { mode, version, remove: values.has(SWITCH_FLAG) };
    }
    default:
      throw new CloseUsageError('mode', 'unknown_mode');
  }
}

// ---------------------------------------------------------------------------------------------
// Targets and guards.

type Env = Readonly<Record<string, string | undefined>>;
export type StoreTarget = {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
};
export type StandInTarget = { databaseUrl: string; baseUrl: string; store: StoreTarget };
export type E2eTarget = { databaseUrl: string; store: StoreTarget };

/** The compose store's public development values. */
const STORE_DEFAULTS: StoreTarget = {
  endpoint: 'http://localhost:8333',
  region: 'us-east-1',
  accessKeyId: 'osdev',
  secretAccessKey: 'osdev-secret-key',
};
const HOST_ONLY: readonly string[] = ['localhost', '127.0.0.1'];

function setting(env: Env, name: string, fallback: string): string {
  const value = env[name];
  return value === undefined || value === '' ? fallback : value;
}

export function standInTarget(env: Env): StandInTarget {
  return {
    databaseUrl: setting(
      env,
      'STANDIN_DATABASE_URL',
      `postgresql://citizenrun:citizenrun@localhost:5432/${STANDIN_DATABASE}`,
    ),
    baseUrl: STANDIN_BASE_URL,
    store: {
      endpoint: setting(env, 'DATA_ENDPOINT', STORE_DEFAULTS.endpoint),
      region: setting(env, 'DATA_REGION', STORE_DEFAULTS.region),
      accessKeyId: setting(env, 'DATA_ACCESS_KEY_ID', STORE_DEFAULTS.accessKeyId),
      secretAccessKey: setting(env, 'DATA_SECRET_ACCESS_KEY', STORE_DEFAULTS.secretAccessKey),
    },
  };
}

/** The seeded stack's own database and store, as scripts/e2e-stack.ts derives them. */
export function e2eTarget(env: Env): E2eTarget {
  const server = setting(
    env,
    'TEST_DATABASE_URL',
    'postgres://citizenrun:citizenrun@localhost:5432/postgres',
  );
  let databaseUrl = server;
  if (URL.canParse(server)) {
    const url = new URL(server);
    url.pathname = `/${E2E_DATABASE}`;
    url.search = '';
    url.hash = '';
    databaseUrl = url.href;
  }
  return {
    databaseUrl,
    store: {
      ...STORE_DEFAULTS,
      endpoint: setting(env, 'TEST_S3_ENDPOINT', STORE_DEFAULTS.endpoint),
    },
  };
}

function assertDatabase(
  url: string,
  name: string,
  hosts: readonly string[],
  settingName: string,
): void {
  const parsed = URL.canParse(url) ? new URL(url) : null;
  if (
    parsed === null ||
    (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') ||
    !hosts.includes(parsed.hostname) ||
    parsed.pathname !== `/${name}` ||
    // A query parameter such as `host` would send the connection elsewhere.
    parsed.search !== ''
  ) {
    throw new CloseGuardError(`${settingName} must name ${name} on this machine`);
  }
}

function assertStore(endpoint: string, hosts: readonly string[], settingName: string): void {
  const parsed = URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (
    parsed === null ||
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    !hosts.includes(parsed.hostname)
  ) {
    throw new CloseGuardError(`${settingName} must be the local object store`);
  }
}

export function assertStandInTarget(target: StandInTarget): void {
  assertDatabase(target.databaseUrl, STANDIN_DATABASE, HOST_ONLY, 'STANDIN_DATABASE_URL');
  assertStore(target.store.endpoint, HOST_ONLY, 'DATA_ENDPOINT');
}

export function assertE2eTarget(target: E2eTarget): void {
  assertDatabase(target.databaseUrl, E2E_DATABASE, LOCAL_DB_HOSTS, 'TEST_DATABASE_URL');
  assertStore(target.store.endpoint, LOCAL_STORE_HOSTS, 'TEST_S3_ENDPOINT');
}

// ---------------------------------------------------------------------------------------------
// Pure parts.

export type ReadyVersion = { name: string; version: string };

const REJECTED_FILE = 'rejected.json';
const MODEL_FILES = ['model.json', 'metrics.json', 'parity.json'] as const;

/** The three files of one version, model first. */
export function modelKeys(name: string, version: string): string[] {
  return MODEL_FILES.map((file) => `models/${name}/${version}/${file}`);
}

function metricsKey(name: string, version: string): string {
  return `models/${name}/${version}/metrics.json`;
}

function rejectedKey(name: string, version: string): string {
  return `models/${name}/${version}/${REJECTED_FILE}`;
}

/** The versions J-models.poll would register: all three files and no rejected.json. */
export function readyVersions(keys: readonly string[]): ReadyVersion[] {
  const present = new Set(keys);
  const ready: ReadyVersion[] = [];
  for (const key of keys) {
    const [folder, name, version, file, ...more] = key.split('/');
    if (
      folder === 'models' &&
      name !== undefined &&
      version !== undefined &&
      file === MODEL_FILES[0] &&
      more.length === 0 &&
      MODEL_NAMES.includes(name) &&
      VERSION_PATTERN.test(version) &&
      modelKeys(name, version).every((entry) => present.has(entry)) &&
      !present.has(rejectedKey(name, version))
    ) {
      ready.push({ name, version });
    }
  }
  return ready;
}

/** The newest versions each group's check needs, oldest first; fixtures never count. */
export function chooseSources(
  ready: readonly (ReadyVersion & { fixture: boolean })[],
): Record<GroupId, string[]> {
  const chosen: Record<GroupId, string[]> = {
    feed: [],
    votes: [],
    ease: [],
    matcher: [],
    search: [],
  };
  for (const group of MODEL_GROUPS) {
    const trained = ready.filter((entry) => !entry.fixture && group.names.includes(entry.name));
    const complete = [...new Set(trained.map((entry) => entry.version))]
      .filter((version) =>
        group.names.every((name) =>
          trained.some((entry) => entry.name === name && entry.version === version),
        ),
      )
      .sort();
    if (complete.length < group.versions) {
      throw new Error(`too_few:${group.id}`);
    }
    chosen[group.id] = complete.slice(-group.versions);
  }
  return chosen;
}

/** UTF-8 bytes order as code points do. */
function byCodePoint(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** JSON text with every object's keys sorted by code point, recursively, arrays in order, as JSON.stringify writes it. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  }
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => byCodePoint(a, b))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`);
    return `{${entries.join(',')}}`;
  }
  return value === undefined ? 'null' : JSON.stringify(value);
}

export function sameJson(a: unknown, b: unknown): boolean {
  return canonicalJson(a) === canonicalJson(b);
}

/** sha256 hex of canonicalJson(value); the admin proof script computes the same for the stored metrics. */
export function metricsHash(value: unknown): string {
  return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
}

/** A synthetic model's metrics with fixture figures under `eval`: the Models screen draws one column per key. */
export function journeyMetrics(metricsJson: string): string {
  const parsed = recordOf(JSON.parse(metricsJson));
  if (parsed === null) {
    throw new Error('the metrics are not an object');
  }
  return JSON.stringify({ ...parsed, eval: JOURNEY_EVAL });
}

/** The model version a snapshot of the model arm records (L-feed-arm). */
export function rankerVersionString(version: string): string {
  return `${version}+${version}+${version}`;
}

export type FeedExpectation = {
  active: string | null;
  retired: readonly string[];
  retiredAtCleared: readonly string[];
  arm: 'model' | 'rules';
  modelVersion: string | null;
};

/** What each feed name's rows and a new snapshot show after an act (D-425). */
export function feedExpectation(step: FeedStep, fa: string, fb: string): FeedExpectation {
  const model = (
    active: string,
    retired: readonly string[],
    retiredAtCleared: readonly string[],
  ): FeedExpectation => ({
    active,
    retired,
    retiredAtCleared,
    arm: 'model',
    modelVersion: rankerVersionString(active),
  });
  switch (step) {
    case 'activate_a':
      return model(fa, [], []);
    case 'activate_b':
      return model(fb, [fa], []);
    case 'rollback':
      return model(fa, [fb], [fa]);
    case 'deactivate':
      return {
        active: null,
        retired: [fa],
        retiredAtCleared: [],
        arm: 'rules',
        modelVersion: null,
      };
  }
}

/** A holdout account, or one with personalisation off, stays on the rules arm for good. */
export function checkProbeAccount(me: { id: string; personalize: boolean }): void {
  if (isHoldout(me.id)) {
    throw new CloseStop('holdout_account');
  }
  if (!me.personalize) {
    throw new CloseStop('personalize_off');
  }
}

const HANDLE_TRIES = 6;

/** Gives the probe account a handle: its local part, or that with a number when it is held or taken. */
export async function setProbeHandle(
  account: string,
  put: (handle: string) => Promise<{ status: number; code: string }>,
): Promise<void> {
  const local = account.slice(0, account.indexOf('@'));
  let code = '';
  // A deleted account's handle stays held after the account is gone (E-ME-08).
  for (let attempt = 1; attempt <= HANDLE_TRIES; attempt += 1) {
    const answer = await put(attempt === 1 ? local : `${local}_${String(attempt)}`);
    if (answer.status !== 409) {
      return;
    }
    ({ code } = answer);
    if (code !== 'handle_reserved' && code !== 'handle_taken') {
      break;
    }
  }
  throw new CloseFailure('onboarding', 'no_handle', EXIT.failed, { code });
}

export type ProbeResult = { probe: string; officeHits: number; searchId: string | null };

/** The failures of one round of search probes (L-search-log-rules, L-search-rerank). */
export function judgeSearchProbes(
  results: readonly ProbeResult[],
  newLogRows: number,
  phase: 'rules' | 'model',
): string[] {
  const failures: string[] = [];
  const withOffices = results.filter((result) => result.officeHits > 0);
  if (withOffices.length < MIN_PROBES_WITH_OFFICES) {
    failures.push('too_few_probes');
  }
  if (newLogRows !== results.filter((result) => result.searchId !== null).length) {
    failures.push('log_count');
  }
  const unlogged = withOffices.filter((result) => result.searchId === null);
  if (phase === 'rules') {
    failures.push(...unlogged.map(() => 'unlogged_rules_search'));
  } else if (unlogged.length === 0) {
    // One search in five keeps the rules order and is logged; every other one is not.
    failures.push('no_model_share');
  }
  return failures;
}

type LineValue = string | number | boolean | null;
type Fields = Readonly<Record<string, LineValue>>;

const LINE_KEY = /^[a-z_0-9]+$/;
const UNSAFE_VALUE = /[\s=@]/;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/** One output line; an address, an id or free text throws before it can be printed. */
export function closeLine(event: string, fields: Fields): string {
  const parts = Object.entries(fields).map(([key, value]) => {
    const text = String(value);
    if (!LINE_KEY.test(key) || UNSAFE_VALUE.test(text) || UUID.test(text)) {
      throw new Error('an output value is not printable');
    }
    return `${key}=${text}`;
  });
  return [`close.${event}`, ...parts].join(' ');
}

// ---------------------------------------------------------------------------------------------
// The state folder.

export type CheckResult = {
  name: string;
  ok: boolean;
  facts: Record<string, unknown>;
  failures: readonly string[];
};
export type CloseState = {
  startedAt: string;
  gitSha: string;
  sources: Record<GroupId, string[]> | null;
  copiedKeys: string[];
  checks: CheckResult[];
  windowStart: Partial<Record<WindowGroup, string>>;
  easeOfficeId: string | null;
  easeBefore: { at: string; fields: Record<string, unknown> } | null;
};
export type CloseReport = {
  tool: 'ml-close-check';
  mode: 'standin';
  startedAt: string;
  gitSha: string;
  environment: 'local';
  sources: Record<GroupId, string[]>;
  checks: readonly CheckResult[];
};

const Versions = z.array(z.string().regex(VERSION_PATTERN));
const CloseStateSchema = z.object({
  startedAt: z.string(),
  gitSha: z.string(),
  sources: z
    .object({
      feed: Versions,
      votes: Versions,
      ease: Versions,
      matcher: Versions,
      search: Versions,
    })
    .nullable(),
  // teardown deletes these, so nothing outside models/ may ever be listed.
  copiedKeys: z.array(z.string().startsWith('models/')),
  checks: z.array(
    z.object({
      name: z.string(),
      ok: z.boolean(),
      facts: z.record(z.string(), z.unknown()),
      failures: z.array(z.string()),
    }),
  ),
  windowStart: z.object({ votes: z.string().optional(), matcher: z.string().optional() }),
  easeOfficeId: z.string().nullable(),
  easeBefore: z.object({ at: z.string(), fields: z.record(z.string(), z.unknown()) }).nullable(),
});
const SessionSchema = z.object({
  account: z.string().regex(PROBE_ACCOUNT_PATTERN),
  token: z.string().min(1),
});
type Session = z.infer<typeof SessionSchema>;

const STATE_FILE = 'state.json';
const SESSION_FILE = 'probe-session';

function writePrivate(dir: string, file: string, text: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, file);
  writeFileSync(path, text, { mode: 0o600 });
  // The mode of writeFileSync applies to a new file only.
  chmodSync(path, 0o600);
}

export function emptyState(now: Date, gitSha: string): CloseState {
  return {
    startedAt: now.toISOString(),
    gitSha,
    sources: null,
    copiedKeys: [],
    checks: [],
    windowStart: {},
    easeOfficeId: null,
    easeBefore: null,
  };
}

/** `<dir>/state.json`; null when absent. */
export function readState(dir: string): CloseState | null {
  const path = join(dir, STATE_FILE);
  if (!existsSync(path)) {
    return null;
  }
  const { windowStart, ...state } = CloseStateSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  return {
    ...state,
    windowStart: {
      ...(windowStart.votes === undefined ? {} : { votes: windowStart.votes }),
      ...(windowStart.matcher === undefined ? {} : { matcher: windowStart.matcher }),
    },
  };
}

/** `<dir>/state.json`, readable by its owner only. */
export function writeState(dir: string, state: CloseState): void {
  writePrivate(dir, STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

// ---------------------------------------------------------------------------------------------
// The side effects: output, the database, the store, the queue and the public API.

/** A step that cannot go on: its line's fields and the exit code. */
class CloseFailure extends Error {
  override name = 'CloseFailure';
  readonly fields: Fields & { step: string; reason: string };
  readonly exitCode: number;

  constructor(step: string, reason: string, exitCode: number = EXIT.failed, fields: Fields = {}) {
    super(`${step} failed: ${reason}`);
    this.fields = { step, reason, ...fields };
    this.exitCode = exitCode;
  }
}

function print(event: string, fields: Fields = {}): void {
  console.log(closeLine(event, fields));
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** `value` when it is a short lower-case code word, else `unknown`. */
function codeWord(value: unknown): string {
  return typeof value === 'string' && /^[a-z][a-z0-9_]{0,59}$/.test(value) ? value : 'unknown';
}

const delay = (ms: number): Promise<void> =>
  new Promise((resolveDelay) => {
    setTimeout(resolveDelay, ms);
  });

type Row = Record<string, unknown>;
type Database = {
  /** One statement inside a read-only transaction. */
  rows: (text: string, params?: readonly unknown[]) => Promise<Row[]>;
  close: () => Promise<void>;
};

function openDatabase(url: string): Database {
  const pool = createPool(url, { max: 2, applicationName: 'ml-close-check' });
  return {
    rows: async (text, params = []) => {
      const connection = await pool.connect();
      try {
        await connection.query('begin transaction read only');
        const result = await connection.query<Row>(text, [...params]);
        await connection.query('commit');
        return result.rows;
      } catch (error) {
        await connection.query('rollback').catch(() => undefined);
        throw error;
      } finally {
        connection.release();
      }
    },
    close: () => pool.end(),
  };
}

async function countOf(
  db: Database,
  text: string,
  params: readonly unknown[] = [],
): Promise<number> {
  const [row] = await db.rows(text, params);
  return Number(row?.n);
}

/** The database's clock in milliseconds since the epoch. */
async function databaseNow(db: Database): Promise<number> {
  const [row] = await db.rows(
    'select (extract(epoch from clock_timestamp()) * 1000)::float8 as ms',
  );
  return Number(row?.ms);
}

const PENDING_STATES = "state in ('created', 'retry', 'active')";

function pendingJobs(db: Database, names: readonly string[]): Promise<number> {
  return countOf(
    db,
    `select count(*) as n from pgboss.job where name = any($1) and ${PENDING_STATES}`,
    [names],
  );
}

function jobsStartedSince(db: Database, name: string, since: string): Promise<number> {
  return countOf(
    db,
    'select count(*) as n from pgboss.job where name = $1 and started_on >= $2::timestamptz',
    [name, since],
  );
}

type Store = {
  get: (bucket: string, key: string) => Promise<Uint8Array | null>;
  put: (bucket: string, key: string, body: Uint8Array) => Promise<void>;
  remove: (bucket: string, keys: readonly string[]) => Promise<void>;
  list: (bucket: string, prefix: string) => Promise<string[]>;
};

/** DeleteObjects takes at most 1,000 keys. */
const DELETE_BATCH = 1000;

function openStore(target: StoreTarget): Store {
  const client = createS3Client({ ...target, forcePathStyle: true });
  return {
    get: async (bucket, key) => {
      try {
        const answer = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return (await answer.Body?.transformToByteArray()) ?? null;
      } catch (error) {
        const name = recordOf(error)?.name;
        if (name === 'NoSuchKey' || name === 'NotFound') {
          return null;
        }
        throw error;
      }
    },
    put: async (bucket, key, body) => {
      await client.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: 'application/json',
        }),
      );
    },
    remove: async (bucket, keys) => {
      for (let start = 0; start < keys.length; start += DELETE_BATCH) {
        const Objects = keys.slice(start, start + DELETE_BATCH).map((Key) => ({ Key }));
        const answer = await client.send(
          new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects, Quiet: true } }),
        );
        if ((answer.Errors ?? []).length > 0) {
          throw new CloseFailure('store', 'delete_failed');
        }
      }
    },
    list: async (bucket, prefix) => {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }),
        );
        for (const object of page.Contents ?? []) {
          if (object.Key !== undefined) {
            keys.push(object.Key);
          }
        }
        token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
      } while (token !== undefined);
      return keys;
    },
  };
}

function parseJson(bytes: Uint8Array): unknown {
  return JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return Buffer.compare(a, b) === 0;
}

const QUEUE_STOP_TIMEOUT_MS = 5000;

/** Sends through a send-only pg-boss, as the API builds its own (supervise and schedule off). */
async function withQueue(
  databaseUrl: string,
  send: (enqueue: Enqueue) => Promise<unknown>,
): Promise<void> {
  const boss = new PgBoss({
    connectionString: databaseUrl,
    supervise: false,
    schedule: false,
    migrate: false,
    max: 2,
    application_name: 'ml-close-check',
  });
  boss.on('error', () => undefined);
  await boss.start();
  try {
    // A null answer means a run is already queued, which counts as sent.
    await send(createEnqueue(boss));
  } finally {
    await boss.stop({ graceful: true, timeout: QUEUE_STOP_TIMEOUT_MS });
  }
}

type Method = 'GET' | 'POST' | 'PUT';
type Answer = { status: number; code: string; body: unknown; retryAfterSeconds: number };
type RequestOptions = { token?: string; body?: unknown; allow?: readonly number[] };
type Request = (method: Method, path: string, options?: RequestOptions) => Promise<Answer>;

/** TEST-NET-2, one address for the account made here and one for the probe account. */
const ADMIN_ADDRESS = '198.51.100.240';
const PROBE_ADDRESS = '198.51.100.241';
/** A phone client receives its token in the body (E-AUTH-02). */
const CLIENT = 'ios/1.0.0';

/** Requests to the public API; a status other than 200, 204 or an allowed one fails with the route only. */
function createRequest(baseUrl: string, address: string): Request {
  return async (method, path, options = {}) => {
    const route = (path.split('?')[0] ?? '').replace(new RegExp(UUID.source, 'gi'), '{id}');
    const headers: Record<string, string> = { 'X-OS-Client': CLIENT, 'x-real-ip': address };
    if (options.token !== undefined) {
      headers.Authorization = `Bearer ${options.token}`;
    }
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    let text: string;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        redirect: 'manual',
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
      text = await response.text();
    } catch {
      throw new CloseFailure('request', 'no_answer', EXIT.failed, { method, route });
    }
    let body: unknown = null;
    try {
      body = text === '' ? null : (JSON.parse(text) as unknown);
    } catch {
      body = null;
    }
    const { status } = response;
    const code = codeWord(recordOf(recordOf(body)?.error)?.code);
    if (![200, 204, ...(options.allow ?? [])].includes(status)) {
      throw new CloseFailure('request', 'status', EXIT.failed, { method, route, status, code });
    }
    const retryAfter = Number(response.headers.get('Retry-After') ?? '1');
    return {
      status,
      code,
      body,
      retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 1,
    };
  };
}

function textField(value: unknown, key: string): string {
  const field = recordOf(value)?.[key];
  if (typeof field !== 'string' || field === '') {
    throw new CloseFailure('request', 'missing_field', EXIT.failed, { field: key.toLowerCase() });
  }
  return field;
}

/** E-AUTH-01 and E-AUTH-02; `codeFor` finds the code. An account that does not exist yet is created. */
async function signIn(
  request: Request,
  email: string,
  codeFor: () => Promise<string>,
): Promise<string> {
  const start = await request('POST', '/v1/auth/email/start', { body: { email } });
  const pendingToken = textField(start.body, 'pendingToken');
  const code = await codeFor();
  let answer = await request('POST', '/v1/auth/email/verify', {
    body: { pendingToken, code },
    allow: [422],
  });
  if (answer.status === 422 && answer.code === 'signup_details_required') {
    answer = await request('POST', '/v1/auth/email/verify', {
      body: {
        pendingToken,
        code,
        signup: {
          age: { method: 'none', sourceTier: null },
          agreements: {
            termsVersion: LEGAL_VERSIONS.terms,
            contentPolicyVersion: LEGAL_VERSIONS.content_policy,
            privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
          },
          state: null,
        },
      },
    });
  }
  if (answer.status !== 200) {
    throw new CloseFailure('sign_in', 'refused', EXIT.failed, { code: answer.code });
  }
  return textField(answer.body, 'token');
}

// ---------------------------------------------------------------------------------------------
// Sources.

/** The chosen versions of the e2e-data bucket. */
async function findSources(store: Store, step: string): Promise<Record<GroupId, string[]>> {
  const ready: (ReadyVersion & { fixture: boolean })[] = [];
  for (const entry of readyVersions(await store.list(E2E_DATA_BUCKET, 'models/'))) {
    const bytes = await store.get(E2E_DATA_BUCKET, metricsKey(entry.name, entry.version));
    const metrics = bytes === null ? null : recordOf(parseJson(bytes));
    ready.push({ ...entry, fixture: metrics === null || Object.hasOwn(metrics, 'fixture') });
  }
  try {
    return chooseSources(ready);
  } catch (error) {
    const group = error instanceof Error ? /^too_few:([a-z]+)$/.exec(error.message)?.[1] : null;
    if (group === undefined || group === null) {
      throw error;
    }
    throw new CloseFailure(step, 'too_few', EXIT.failed, { group });
  }
}

function printSources(sources: Record<GroupId, string[]>): void {
  for (const group of MODEL_GROUPS) {
    print('sources', { group: group.id, versions: sources[group.id].join(',') });
  }
}

async function runSources(env: Env): Promise<number> {
  const { store } = e2eTarget(env);
  assertStore(store.endpoint, LOCAL_STORE_HOSTS, 'TEST_S3_ENDPOINT');
  printSources(await findSources(openStore(store), 'sources'));
  return EXIT.passed;
}

// ---------------------------------------------------------------------------------------------
// The stand-in check.

type Context = {
  env: Env;
  target: StandInTarget;
  dir: string;
  state: CloseState;
  db: Database;
  store: Store;
};

const REGISTER_POLL_MS = 5000;
const REGISTER_WAIT_MS = 5 * 60_000;
const PROBE_GAP_MS = 2000;
const QUEUE_POLL_MS = 30_000;
const QUEUE_WAIT_MS = 30 * 60_000;
/** J-score.offices' own timeout. */
const SCORING_WAIT_MS = 7_200_000;
const READY_STATES = 51;
const LOAD_JOBS = [
  'bundle.load',
  'score.issues',
  'score.offices',
  'tiles.prewarm',
  'filings.match',
] as const;

/** Adds a check to the state, writes it and answers the phase's exit code. */
function record(ctx: Context, check: Omit<CheckResult, 'ok'>): number {
  const ok = check.failures.length === 0;
  ctx.state.checks.push({ ...check, ok });
  writeState(ctx.dir, ctx.state);
  for (const reason of check.failures) {
    print('failed', { step: check.name, reason });
  }
  return ok ? EXIT.passed : EXIT.failed;
}

function sourcesOf(ctx: Context): Record<GroupId, string[]> {
  if (ctx.state.sources === null) {
    throw new CloseFailure('state', 'no_sources', EXIT.refused);
  }
  return ctx.state.sources;
}

function oneVersion(ctx: Context, group: GroupId): string {
  const version = sourcesOf(ctx)[group][0];
  if (version === undefined) {
    throw new CloseFailure('state', 'no_sources', EXIT.refused);
  }
  return version;
}

type ModelRow = {
  name: string;
  version: string;
  status: string;
  activatedMs: number | null;
  retiredMs: number | null;
};

async function modelRows(db: Database, names: readonly string[]): Promise<ModelRow[]> {
  const rows = await db.rows(
    `select name, version, status,
            (extract(epoch from activated_at) * 1000)::float8 as activated_ms,
            (extract(epoch from retired_at) * 1000)::float8 as retired_ms
     from model_versions where name = any($1)`,
    [names],
  );
  return rows.map((row) => ({
    name: String(row.name),
    version: String(row.version),
    status: String(row.status),
    activatedMs: row.activated_ms === null ? null : Number(row.activated_ms),
    retiredMs: row.retired_ms === null ? null : Number(row.retired_ms),
  }));
}

/** `not_active` or `still_active` per name whose active rows are not exactly the one expected. */
function activeFailures(
  rows: readonly ModelRow[],
  names: readonly string[],
  version: string | null,
): string[] {
  return names.flatMap((name) => {
    const active = rows.filter((row) => row.name === name && row.status === 'active');
    if (version === null) {
      return active.length === 0 ? [] : [`still_active:${name}`];
    }
    return active.length === 1 && active[0]?.version === version ? [] : [`not_active:${name}`];
  });
}

/** Waits until every model cache has polled since the newest change of `rows`; answers that change's time. */
async function waitForCaches(db: Database, rows: readonly ModelRow[]): Promise<number> {
  const changed = Math.max(...rows.flatMap((row) => [row.activatedMs ?? 0, row.retiredMs ?? 0]), 0);
  if (changed === 0) {
    throw new CloseFailure('wait', 'no_change_found');
  }
  for (;;) {
    const left = changed + MODEL_CACHE_WAIT_MS - (await databaseNow(db));
    if (left <= 0) {
      return changed;
    }
    await delay(left);
  }
}

async function readiness(db: Database): Promise<void> {
  const refuse = (query: string, result: string): never => {
    throw new CloseFailure('readiness', 'not_ready', EXIT.precondition, { query, result });
  };
  const states = await countOf(
    db,
    `select count(distinct o.state) as n from offices o
     where o.retired_at is null and not o.placeholder
       and o.state <> all (array['PR', 'VI', 'GU', 'AS', 'MP'])`,
  );
  if (states !== READY_STATES) {
    refuse('states', String(states));
  }
  const [bundle] = await db.rows(
    "select status from data_bundles where kind = 'full' order by version desc limit 1",
  );
  if (bundle?.status !== 'loaded') {
    refuse('bundle', codeWord(bundle?.status));
  }
  const tiles = await countOf(
    db,
    `select count(*) as n from tile_versions tv
     where tv.status = 'current'
       and tv.bundle_id = (select id from data_bundles where kind = 'full' and status = 'loaded'
                           order by loaded_at desc limit 1)`,
  );
  if (tiles !== 1) {
    refuse('tiles', String(tiles));
  }
  const jobs = await pendingJobs(db, LOAD_JOBS);
  if (jobs !== 0) {
    refuse('jobs', String(jobs));
  }
}

async function activeNames(db: Database): Promise<string[]> {
  const rows = await db.rows(
    "select name from model_versions where status = 'active' and name = any($1) order by name",
    [MODEL_NAMES],
  );
  return rows.map((row) => String(row.name));
}

async function isAdmin(db: Database): Promise<boolean> {
  const [row] = await db.rows('select role from users where email = $1', [ADMIN_EMAIL]);
  return row?.role === 'admin';
}

/** The admin server signs in only an account that exists: a public sign-in makes it, and an admin of it. */
async function ensureAdminAccount(ctx: Context): Promise<void> {
  if (await isAdmin(ctx.db)) {
    return;
  }
  const request = createRequest(ctx.target.baseUrl, ADMIN_ADDRESS);
  // The token is dropped: nothing here acts as the admin (D-801).
  await signIn(request, ADMIN_EMAIL, async () => {
    const mail = await request('POST', '/v1/dev/mailbox', { body: { to: ADMIN_EMAIL } });
    return textField(mail.body, 'code');
  });
  if (!(await isAdmin(ctx.db))) {
    throw new CloseFailure('sign_in', 'not_admin', EXIT.refused);
  }
}

function writeSession(dir: string, session: Session): void {
  writePrivate(dir, SESSION_FILE, `${JSON.stringify(session)}\n`);
}

function readSession(dir: string): Session {
  const path = join(dir, SESSION_FILE);
  if (!existsSync(path)) {
    throw new CloseFailure('state', 'no_session', EXIT.refused);
  }
  return SessionSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

async function signInProbe(ctx: Context, request: Request, account: string): Promise<Session> {
  const code = ctx.env.PERF_REVIEW_CODE;
  if (code === undefined || code === '') {
    throw new CloseFailure('sign_in', 'no_review_code', EXIT.precondition);
  }
  const session = { account, token: await signIn(request, account, () => Promise.resolve(code)) };
  writeSession(ctx.dir, session);
  return session;
}

type Me = { id: string; personalize: boolean; onboardingStep: string };

function meOf(body: unknown): Me {
  return {
    id: textField(body, 'id'),
    personalize: recordOf(body)?.personalize === true,
    onboardingStep: textField(body, 'onboardingStep'),
  };
}

/** The seeded stack and the stand-in share a port: the API must serve the guarded database. */
async function assertSameDatabase(ctx: Context, account: string, me: Me): Promise<void> {
  const [row] = await ctx.db.rows('select id from users where email = $1', [account]);
  if (row?.id !== me.id) {
    throw new CloseFailure('guard', 'api_database_mismatch', EXIT.refused);
  }
}

type Probe = (method: Method, path: string, options?: RequestOptions) => Promise<Answer>;

/** The probe account's requests, from the session `prepare` left, checked against the database. */
async function openProbe(ctx: Context): Promise<Probe> {
  const request = createRequest(ctx.target.baseUrl, PROBE_ADDRESS);
  let session = readSession(ctx.dir);
  let me = await request('GET', '/v1/me', { token: session.token, allow: [401] });
  if (me.status === 401) {
    session = await signInProbe(ctx, request, session.account);
    me = await request('GET', '/v1/me', { token: session.token });
  }
  await assertSameDatabase(ctx, session.account, meOf(me.body));
  const { token } = session;
  return (method, path, options) => request(method, path, { ...options, token });
}

/** One onboarding step's request (L-onboarding). */
async function onboardingAct(probe: Probe, step: string, account: string): Promise<void> {
  switch (step) {
    case 'photo':
      await probe('POST', '/v1/me/onboarding/skip', { body: { step: 'photo' } });
      return;
    case 'handle':
      await setProbeHandle(account, (handle) =>
        probe('PUT', '/v1/me/handle', { body: { handle }, allow: [409] }),
      );
      return;
    case 'issues':
      await probe('PUT', '/v1/me/issues', {
        body: {
          issues: ISSUE_IDS.slice(0, 3).map((issueId, index) => ({
            issueId,
            starred: index === 0,
          })),
        },
      });
      return;
    case 'location': {
      const answer = await probe('PUT', '/v1/me/location', {
        body: { lat: PROBE_POINT.lat, lng: PROBE_POINT.lng, precision: 'exact' },
      });
      if (recordOf(answer.body)?.outcome !== 'matched') {
        throw new CloseFailure('onboarding', 'location_not_matched');
      }
      return;
    }
    default:
      throw new CloseFailure('onboarding', 'unknown_step');
  }
}

async function prepareProbe(ctx: Context, account: string): Promise<void> {
  const request = createRequest(ctx.target.baseUrl, PROBE_ADDRESS);
  const { token } = await signInProbe(ctx, request, account);
  const probe: Probe = (method, path, options) => request(method, path, { ...options, token });
  let me = meOf((await probe('GET', '/v1/me')).body);
  await assertSameDatabase(ctx, account, me);
  while (me.onboardingStep !== 'done') {
    const step = me.onboardingStep;
    await onboardingAct(probe, step, account);
    me = meOf((await probe('GET', '/v1/me')).body);
    if (me.onboardingStep === step) {
      throw new CloseFailure('onboarding', 'stuck', EXIT.failed, { at: codeWord(step) });
    }
  }
  checkProbeAccount(me);
}

type Pair = ReadyVersion & { hadRow: boolean };

/** Copies each chosen version without a row from e2e-data into data; every key is noted before it is put. */
async function copyVersions(ctx: Context): Promise<Pair[]> {
  const sources = sourcesOf(ctx);
  const pairs: Pair[] = [];
  for (const group of MODEL_GROUPS) {
    for (const name of group.names) {
      for (const version of sources[group.id]) {
        const [row] = await ctx.db.rows(
          'select model is not null as has_model from model_versions where name = $1 and version = $2',
          [name, version],
        );
        if (row !== undefined) {
          if (row.has_model !== true) {
            throw new CloseFailure('copy', 'model_missing', EXIT.failed, { name });
          }
          pairs.push({ name, version, hadRow: true });
          continue;
        }
        for (const key of modelKeys(name, version)) {
          const bytes = await ctx.store.get(E2E_DATA_BUCKET, key);
          if (bytes === null) {
            throw new CloseFailure('copy', 'source_missing', EXIT.failed, { name });
          }
          const target = await ctx.store.get(STANDIN_DATA_BUCKET, key);
          if (target !== null && !sameBytes(target, bytes)) {
            throw new CloseFailure('copy', 'target_differs', EXIT.failed, { name });
          }
          // Noted first: teardown must know the key even when this process dies during the put.
          ctx.state.copiedKeys.push(key);
          writeState(ctx.dir, ctx.state);
          if (target === null) {
            await ctx.store.put(STANDIN_DATA_BUCKET, key, bytes);
          }
        }
        pairs.push({ name, version, hadRow: false });
      }
    }
  }
  return pairs;
}

/** The pairs of `wanted` with no model_versions row yet. */
async function unregistered(
  db: Database,
  wanted: readonly ReadyVersion[],
): Promise<ReadyVersion[]> {
  const rows = await db.rows(
    `select name, version from model_versions
     where (name, version) in (select * from unnest($1::text[], $2::text[]))`,
    [wanted.map((pair) => pair.name), wanted.map((pair) => pair.version)],
  );
  const found = new Set(rows.map((row) => `${String(row.name)}@${String(row.version)}`));
  return wanted.filter((pair) => !found.has(`${pair.name}@${pair.version}`));
}

/** Fails when J-models.poll refused one of `pairs`; `onRejected` hears its key first. */
async function assertNotRejected(
  store: Store,
  bucket: string,
  pairs: readonly ReadyVersion[],
  step: string,
  onRejected: (key: string) => void = () => undefined,
): Promise<void> {
  for (const { name, version } of pairs) {
    const key = rejectedKey(name, version);
    const bytes = await store.get(bucket, key);
    if (bytes !== null) {
      onRejected(key);
      throw new CloseFailure(step, 'rejected', EXIT.failed, {
        name,
        code: codeWord(recordOf(parseJson(bytes))?.reason),
      });
    }
  }
}

async function registerVersions(ctx: Context, pairs: readonly Pair[]): Promise<void> {
  const copied = pairs.filter((pair) => !pair.hadRow);
  if (copied.length === 0) {
    return;
  }
  await withQueue(ctx.target.databaseUrl, (enqueue) => enqueue('models.poll', {}));
  const deadline = Date.now() + REGISTER_WAIT_MS;
  for (;;) {
    const missing = await unregistered(ctx.db, pairs);
    if (missing.length === 0) {
      return;
    }
    await assertNotRejected(ctx.store, STANDIN_DATA_BUCKET, missing, 'register', (key) => {
      ctx.state.copiedKeys.push(key);
      writeState(ctx.dir, ctx.state);
    });
    if (Date.now() >= deadline) {
      throw new CloseFailure('register', 'timeout', EXIT.failed, { missing: missing.length });
    }
    await delay(REGISTER_POLL_MS);
  }
}

/** Every chosen version is stored with its model and the metrics of its own file. */
async function checkStoredMetrics(ctx: Context, pairs: readonly Pair[]): Promise<number> {
  const failures: string[] = [];
  let withMetrics = 0;
  for (const { name, version, hadRow } of pairs) {
    const bytes = await ctx.store.get(E2E_DATA_BUCKET, metricsKey(name, version));
    if (bytes === null) {
      throw new CloseFailure('metrics', 'source_missing', EXIT.failed, { name });
    }
    const metrics = parseJson(bytes);
    const [row] = await ctx.db.rows(
      `select status, model is not null as has_model, metrics
       from model_versions where name = $1 and version = $2`,
      [name, version],
    );
    const allowed = hadRow ? ['candidate', 'retired'] : ['candidate'];
    if (!allowed.includes(String(row?.status))) {
      failures.push(`status:${name}`);
    }
    if (row?.has_model !== true) {
      failures.push(`no_model:${name}`);
    }
    if (recordOf(row?.metrics) !== null && sameJson(row?.metrics, metrics)) {
      withMetrics += 1;
    } else {
      failures.push(`metrics_differ:${name}`);
    }
    print('metrics', { name, version, sha256: metricsHash(metrics) });
  }
  const code = record(ctx, {
    name: 'candidates',
    facts: { stored: pairs.length, with_metrics: withMetrics },
    failures,
  });
  print('candidates', { stored: pairs.length, with_metrics: withMetrics });
  return code;
}

async function runPrepare(ctx: Context, account: string): Promise<number> {
  await readiness(ctx.db);
  if ((await activeNames(ctx.db)).length > 0) {
    // This run would roll back a set it did not activate.
    throw new CloseFailure('preflight', 'models_active', EXIT.refused);
  }
  ctx.state.sources = await findSources(ctx.store, 'sources');
  writeState(ctx.dir, ctx.state);
  printSources(ctx.state.sources);
  await ensureAdminAccount(ctx);
  await prepareProbe(ctx, account);
  const pairs = await copyVersions(ctx);
  await registerVersions(ctx, pairs);
  return checkStoredMetrics(ctx, pairs);
}

async function runFeed(ctx: Context, step: FeedStep): Promise<number> {
  const [fa, fb] = sourcesOf(ctx).feed;
  if (fa === undefined || fb === undefined) {
    throw new CloseFailure('state', 'no_sources', EXIT.refused);
  }
  const expected = feedExpectation(step, fa, fb);
  const rows = await modelRows(ctx.db, FEED_GROUP.names);
  const failures = activeFailures(rows, FEED_GROUP.names, expected.active);
  for (const name of FEED_GROUP.names) {
    const rowOf = (version: string): ModelRow | undefined =>
      rows.find((row) => row.name === name && row.version === version);
    for (const version of expected.retired) {
      const row = rowOf(version);
      if (row?.status !== 'retired' || row.retiredMs === null) {
        failures.push(`not_retired:${name}`);
      }
    }
    for (const version of expected.retiredAtCleared) {
      if (rowOf(version)?.retiredMs !== null) {
        failures.push(`retired_at_kept:${name}`);
      }
    }
  }
  const probe = await openProbe(ctx);
  const changed = await waitForCaches(ctx.db, rows);
  const page = await probe('GET', '/v1/feed?refresh=1');
  const seconds = Math.round(((await databaseNow(ctx.db)) - changed) / 100) / 10;
  const [snapshot] = await ctx.db.rows(
    'select arm, model_version from feed_snapshots where id = $1::uuid',
    [textField(page.body, 'snapshotId')],
  );
  if (snapshot === undefined) {
    throw new CloseFailure('feed', 'api_database_mismatch');
  }
  const arm = String(snapshot.arm);
  const version = typeof snapshot.model_version === 'string' ? snapshot.model_version : null;
  if (arm !== expected.arm) {
    failures.push('arm');
  }
  if (version !== expected.modelVersion) {
    failures.push('model_version');
  }
  print('feed', { phase: step, arm, version: version ?? 'none', seconds });
  return record(ctx, {
    name: `feed_${step}`,
    facts: { arm, model_version: version, seconds },
    failures,
  });
}

type SearchAnswer = ProbeResult & { firstOfficeId: string | null };

async function sendProbe(probe: Probe, text: string): Promise<SearchAnswer> {
  const path = `/v1/search?${new URLSearchParams({ q: text, type: 'office' }).toString()}`;
  let answer = await probe('GET', path, { allow: [429] });
  if (answer.status === 429) {
    await delay((answer.retryAfterSeconds + 1) * 1000);
    answer = await probe('GET', path);
  }
  const body = recordOf(answer.body);
  const items = body?.items;
  const searchId = body?.searchId;
  if (!Array.isArray(items) || (searchId !== null && typeof searchId !== 'string')) {
    throw new CloseFailure('search', 'bad_answer');
  }
  const offices = items
    .map((item) => recordOf(item))
    .filter((item) => item?.kind === 'office')
    .map((item) => recordOf(item?.office)?.id);
  const [first] = offices;
  return {
    probe: text,
    officeHits: offices.length,
    searchId,
    firstOfficeId: typeof first === 'string' ? first : null,
  };
}

async function runSearch(ctx: Context, step: SearchStep): Promise<number> {
  const failures: string[] = [];
  const probe = await openProbe(ctx);
  const rows = await modelRows(ctx.db, SEARCH_GROUP.names);
  const expected = step === 'model' ? oneVersion(ctx, 'search') : null;
  failures.push(...activeFailures(rows, SEARCH_GROUP.names, expected));
  if (step !== 'rules_before') {
    await waitForCaches(ctx.db, rows);
  }
  const before = await countOf(ctx.db, 'select coalesce(max(id), 0) as n from search_log');
  const results: SearchAnswer[] = [];
  for (const text of SEARCH_PROBES) {
    if (results.length > 0) {
      await delay(PROBE_GAP_MS);
    }
    results.push(await sendProbe(probe, text));
  }
  const newRows = await countOf(
    ctx.db,
    'select count(*) as n from search_log where id > $1::bigint',
    [before],
  );
  failures.push(...judgeSearchProbes(results, newRows, step === 'model' ? 'model' : 'rules'));
  const facts = {
    with_offices: results.filter((result) => result.officeHits > 0).length,
    logged: results.filter((result) => result.searchId !== null).length,
    new_rows: newRows,
  };
  if (step === 'rules_after') {
    ctx.state.easeOfficeId = results[0]?.firstOfficeId ?? null;
  }
  print('search', { phase: step, ...facts });
  return record(ctx, { name: `search_${step}`, facts, failures });
}

const EASE_FIELDS = ['ease', 'easeConfidence', 'easeInputs'] as const;

async function readEase(probe: Probe, officeId: string): Promise<Record<string, unknown>> {
  const body = recordOf((await probe('GET', `/v1/offices/${officeId}`)).body);
  if (body === null || !EASE_FIELDS.every((field) => Object.hasOwn(body, field))) {
    throw new CloseFailure('ease', 'bad_answer');
  }
  return Object.fromEntries(EASE_FIELDS.map((field) => [field, body[field]]));
}

async function waitForScoring(db: Database): Promise<void> {
  const deadline = Date.now() + SCORING_WAIT_MS;
  while (
    (await countOf(
      db,
      "select count(*) as n from pgboss.job where name = 'score.offices' and state = 'active'",
    )) > 0
  ) {
    if (Date.now() >= deadline) {
      throw new CloseFailure('ease', 'scoring_timeout');
    }
    await delay(QUEUE_POLL_MS);
  }
}

async function runEase(ctx: Context, step: EaseStep): Promise<number> {
  const officeId = ctx.state.easeOfficeId;
  if (officeId === null) {
    throw new CloseFailure(`ease_${step}`, 'no_office');
  }
  const probe = await openProbe(ctx);
  const rows = await modelRows(ctx.db, EASE_GROUP.names);
  if (step === 'before') {
    const at = new Date(await databaseNow(ctx.db)).toISOString();
    ctx.state.easeBefore = { at, fields: await readEase(probe, officeId) };
    return record(ctx, {
      name: 'ease_before',
      facts: {},
      failures: activeFailures(rows, EASE_GROUP.names, null),
    });
  }
  const { easeBefore } = ctx.state;
  if (easeBefore === null) {
    throw new CloseFailure('ease_after', 'no_before');
  }
  const failures = activeFailures(rows, EASE_GROUP.names, oneVersion(ctx, 'ease'));
  await waitForCaches(ctx.db, rows);
  let earlier = easeBefore.fields;
  let later = await readEase(probe, officeId);
  const rescored = (await jobsStartedSince(ctx.db, 'score.offices', easeBefore.at)) > 0;
  if (rescored) {
    // A scoring run may move Ease on its own inputs: judge two reads made after it.
    await waitForScoring(ctx.db);
    earlier = await readEase(probe, officeId);
    later = await readEase(probe, officeId);
  }
  const unchanged = sameJson(earlier, later);
  if (!unchanged) {
    failures.push('ease_changed');
  }
  print('ease', { unchanged });
  return record(ctx, { name: 'ease_after', facts: { unchanged, rescored }, failures });
}

const WINDOW_JOBS: Readonly<Record<WindowGroup, 'score.offices' | 'filings.match'>> = {
  votes: 'score.offices',
  matcher: 'filings.match',
};

async function openWindow(ctx: Context, group: WindowGroup): Promise<number> {
  const deadline = Date.now() + QUEUE_WAIT_MS;
  while ((await pendingJobs(ctx.db, [WINDOW_JOBS[group]])) > 0) {
    if (Date.now() >= deadline) {
      record(ctx, { name: `${group}_window`, facts: {}, failures: ['busy_queue'] });
      print(group, { busy_queue: true });
      return EXIT.busy;
    }
    await delay(QUEUE_POLL_MS);
  }
  ctx.state.windowStart[group] = new Date(await databaseNow(ctx.db)).toISOString();
  writeState(ctx.dir, ctx.state);
  print('window', { group, open: true });
  return EXIT.passed;
}

async function closeWindow(ctx: Context, group: WindowGroup): Promise<number> {
  const opened = ctx.state.windowStart[group];
  if (opened === undefined) {
    throw new CloseFailure(`${group}_window`, 'not_open');
  }
  const { names } = group === 'votes' ? VOTES_GROUP : MATCHER_GROUP;
  const version = oneVersion(ctx, group);
  const since = Date.parse(opened);
  const rows = await modelRows(ctx.db, names);
  const chosen = rows.filter((row) => row.version === version);
  const activated = chosen.filter((row) => (row.activatedMs ?? 0) >= since).length;
  const deactivated = chosen.filter(
    (row) => row.status === 'retired' && (row.retiredMs ?? 0) >= since,
  ).length;
  const failures = activeFailures(rows, names, null);
  if (activated !== names.length) {
    failures.push('not_activated');
  }
  if (deactivated !== names.length) {
    failures.push('not_deactivated');
  }
  const jobs = await jobsStartedSince(ctx.db, WINDOW_JOBS[group], opened);
  if (jobs > 0 && group === 'matcher') {
    // A filings load decided while the matcher was active.
    failures.push('matcher_window_job');
  }
  if (jobs > 0 && group === 'votes') {
    // A scoring run may have read the models: score again, so the table's figures come back.
    await withQueue(ctx.target.databaseUrl, (enqueue) =>
      enqueue('score.offices', { scope: 'all', reason: 'manual' }, { singletonKey: 'score-all' }),
    );
  }
  const facts = { activated, deactivated, jobs_in_window: jobs };
  print(group, facts);
  return record(ctx, {
    name: `${group}_window`,
    facts: { ...facts, rescored: group === 'votes' && jobs > 0 },
    failures,
  });
}

async function runTeardown(ctx: Context, out: string | null): Promise<number> {
  // A second try answers for the first.
  ctx.state.checks = ctx.state.checks.filter((check) => check.name !== 'teardown');
  const active = await activeNames(ctx.db);
  if (active.length > 0) {
    // A model's files stay while it is in service: the caller deactivates it and comes again.
    return record(ctx, { name: 'teardown', facts: { active }, failures: ['models_active'] });
  }
  const removed = ctx.state.copiedKeys.length;
  if (removed > 0) {
    await ctx.store.remove(STANDIN_DATA_BUCKET, ctx.state.copiedKeys);
    ctx.state.copiedKeys = [];
    writeState(ctx.dir, ctx.state);
  }
  const left = (await ctx.store.list(STANDIN_DATA_BUCKET, 'models/')).length;
  print('teardown', { removed, data_model_keys: left });
  record(ctx, {
    name: 'teardown',
    facts: { removed, data_model_keys: left, active_models: 0 },
    failures: left > 0 ? ['data_models_left'] : [],
  });
  const { startedAt, gitSha, sources, checks } = ctx.state;
  if (out !== null) {
    const report: CloseReport = {
      tool: 'ml-close-check',
      mode: 'standin',
      startedAt,
      gitSha,
      environment: 'local',
      sources: sources ?? { feed: [], votes: [], ease: [], matcher: [], search: [] },
      checks,
    };
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
  }
  const failed = checks.filter((check) => !check.ok).length;
  print('done', { checks: checks.length, failed });
  return failed === 0 ? EXIT.passed : EXIT.failed;
}

/** The state the phase works on: a new one for `prepare`, else the one it left. */
async function openState(args: StandInArgs): Promise<CloseState> {
  let state: CloseState | null;
  try {
    state = readState(args.state);
  } catch {
    throw new CloseFailure('state', 'malformed', EXIT.refused);
  }
  if (args.phase !== 'prepare') {
    if (state === null) {
      throw new CloseFailure('state', 'missing', EXIT.refused);
    }
    return state;
  }
  if (state !== null && state.copiedKeys.length > 0) {
    // A new state would forget what the earlier run copied.
    throw new CloseFailure('state', 'copied_keys_left', EXIT.refused);
  }
  const head = await run('git', ['rev-parse', 'HEAD'], { cwd: repoRoot(), env: process.env });
  const sha = head.stdout.trim();
  if (head.code !== 0 || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new CloseFailure('state', 'no_commit', EXIT.refused);
  }
  const fresh = emptyState(new Date(), sha);
  writeState(args.state, fresh);
  return fresh;
}

function runPhase(ctx: Context, args: StandInArgs): Promise<number> {
  switch (args.phase) {
    case 'prepare':
      return runPrepare(ctx, args.account);
    case 'feed':
      return runFeed(ctx, args.step);
    case 'search':
      return runSearch(ctx, args.step);
    case 'ease':
      return runEase(ctx, args.step);
    case 'window':
      return args.step === 'open' ? openWindow(ctx, args.group) : closeWindow(ctx, args.group);
    case 'teardown':
      return runTeardown(ctx, args.out);
  }
}

/** The check a phase's own failure is recorded under. */
function checkName(args: StandInArgs): string {
  switch (args.phase) {
    case 'prepare':
    case 'teardown':
      return args.phase;
    case 'window':
      return `${args.group}_window`;
    case 'feed':
    case 'search':
    case 'ease':
      return `${args.phase}_${args.step}`;
  }
}

async function runStandIn(args: StandInArgs, env: Env): Promise<number> {
  const target = standInTarget(env);
  assertStandInTarget(target);
  const state = await openState(args);
  const db = openDatabase(target.databaseUrl);
  try {
    const ctx: Context = {
      env,
      target,
      dir: args.state,
      state,
      db,
      store: openStore(target.store),
    };
    try {
      return await runPhase(ctx, args);
    } catch (error) {
      const known = error instanceof CloseFailure || error instanceof CloseStop;
      if (!known || (error instanceof CloseFailure && error.exitCode === EXIT.failed)) {
        const reason = error instanceof CloseFailure ? error.fields.reason : 'unexpected';
        state.checks.push({ name: checkName(args), ok: false, facts: {}, failures: [reason] });
        writeState(args.state, state);
      }
      throw error;
    }
  } finally {
    await db.close();
  }
}

// ---------------------------------------------------------------------------------------------
// Synthetic feed models for a test of the Models screen on the seeded stack.

const JOURNEY_POLL_MS = 2000;
const JOURNEY_WAIT_MS = 300_000;

async function registerJourneyModels(target: E2eTarget, version: string): Promise<number> {
  const store = openStore(target.store);
  const models = makeSyntheticFeedRanker(
    { engage: version, deep: version, hide: version },
    undefined,
    TRAINED_SIZE,
  );
  const pairs = Object.keys(models).map((name) => ({ name, version }));
  for (const [name, model] of Object.entries(models)) {
    const texts = [model.modelJson, journeyMetrics(model.metricsJson), model.parityJson];
    for (const [index, key] of modelKeys(name, version).entries()) {
      const bytes = Buffer.from(texts[index] ?? '', 'utf8');
      const existing = await store.get(E2E_DATA_BUCKET, key);
      if (existing === null) {
        await store.put(E2E_DATA_BUCKET, key, bytes);
      } else if (!sameBytes(existing, bytes)) {
        throw new CloseFailure('e2e_models', 'target_differs', EXIT.failed, { name });
      }
    }
  }
  const db = openDatabase(target.databaseUrl);
  try {
    await withQueue(target.databaseUrl, (enqueue) => enqueue('models.poll', {}));
    const deadline = Date.now() + JOURNEY_WAIT_MS;
    for (;;) {
      const missing = await unregistered(db, pairs);
      // No poll left to run: every other ready version was registered too and none appears later.
      if (missing.length === 0 && (await pendingJobs(db, ['models.poll'])) === 0) {
        print('e2e_models', { registered: pairs.length, version });
        return EXIT.passed;
      }
      await assertNotRejected(store, E2E_DATA_BUCKET, missing, 'e2e_models');
      if (Date.now() >= deadline) {
        throw new CloseFailure('e2e_models', 'timeout');
      }
      await delay(JOURNEY_POLL_MS);
    }
  } finally {
    await db.close();
  }
}

async function removeJourneyModels(target: E2eTarget, version: string): Promise<number> {
  const store = openStore(target.store);
  const present = new Set(await store.list(E2E_DATA_BUCKET, 'models/'));
  let removed = 0;
  for (const name of FEED_GROUP.names) {
    const bytes = await store.get(E2E_DATA_BUCKET, metricsKey(name, version));
    // A version without the marker is a trained model and is never deleted.
    if (bytes === null || recordOf(parseJson(bytes))?.fixture !== 'synthetic') {
      continue;
    }
    const keys = [...modelKeys(name, version), rejectedKey(name, version)].filter((key) =>
      present.has(key),
    );
    await store.remove(E2E_DATA_BUCKET, keys);
    removed += keys.length;
  }
  print('e2e_models', { removed, version });
  return EXIT.passed;
}

function runE2eModels(args: Extract<CloseArgs, { mode: 'e2e-models' }>, env: Env): Promise<number> {
  const target = e2eTarget(env);
  assertE2eTarget(target);
  return args.remove
    ? removeJourneyModels(target, args.version)
    : registerJourneyModels(target, args.version);
}

// ---------------------------------------------------------------------------------------------

function report(error: unknown): number {
  if (error instanceof CloseUsageError) {
    print('failed', { step: 'args', reason: error.reason });
    console.error(error.message);
    return EXIT.refused;
  }
  if (error instanceof CloseGuardError) {
    print('failed', { step: 'guard', reason: 'not_local' });
    console.error(error.message);
    return EXIT.refused;
  }
  if (error instanceof CloseStop) {
    print('stop', { reason: error.reason });
    return EXIT.stop;
  }
  if (error instanceof CloseFailure) {
    print('failed', error.fields);
    return error.exitCode;
  }
  // Only the class: a message could carry a value from the stack.
  const name =
    error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(error.name)
      ? error.name
      : 'Error';
  print('failed', { step: 'unexpected', reason: name });
  return EXIT.failed;
}

export async function main(argv: readonly string[], env: Env = process.env): Promise<number> {
  try {
    const args = parseCloseArgs(argv);
    switch (args.mode) {
      case 'sources':
        return await runSources(env);
      case 'standin':
        return await runStandIn(args, env);
      case 'e2e-models':
        return await runE2eModels(args, env);
    }
  } catch (error) {
    return report(error);
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
