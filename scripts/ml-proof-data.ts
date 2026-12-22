// The feed ranker's gate-scale proof, against the seeded end-to-end stack only (TC-24):
//   tsx scripts/ml-proof-data.ts --feed-scale [--impressions <n>] [--part first|second]
//   tsx scripts/ml-proof-data.ts --export
//   tsx scripts/ml-proof-data.ts --parity --versions <v>[,<v>...] [--names <a,b,c>]
//   tsx scripts/ml-proof-data.ts --feed-phase <phase> --v1 <v> --v2 <v> --sessions <dir>
//   tsx scripts/ml-proof-data.ts --clear-models [--names <a,b,c>]
//   tsx scripts/ml-proof-data.ts --ease --state <path>
//   tsx scripts/ml-proof-data.ts --ease-files --version <v> --out <ml/out/...>
//   tsx scripts/ml-proof-data.ts --ease-compare --weights <path>
//   tsx scripts/ml-proof-data.ts --ease-check --phase before|active --state <path>
// Every mode takes --base-url (http://localhost:8080 or http://127.0.0.1:8080). The database, the
// data bucket and the base URL are checked before anything is opened: only citizenrun_e2e on this
// machine, the e2e-data bucket of the local store and the local API pass.
// --feed-scale writes synthetic proof users (handles test_mlproof_*) and synthetic feature-logged
// impressions drawn from a fixed seed; nothing of it is real activity. --feed-phase checks the arm
// of new snapshots after a model change; the change itself is made by the admin proof script (D-801),
// and this file makes no admin call. --ease writes synthetic past general elections, certified
// results, won candidacies and score snapshots (keys proof:ease:*, names "Fixture Ease ...") drawn
// from a fixed seed; they describe no real election. Output is one `ml-proof.<event>` line per step, with counts,
// model names, versions and phase names only (INV-08). Importing this file starts nothing.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { createEnqueue, createPool } from '@citizenrun/db';
import {
  EASE_INPUT_KEYS,
  EASE_WEIGHTS,
  EASE_WEIGHT_KEYS,
  EaseInputsSchema,
  EaseWeightsSchema,
  FEATURE_CODES,
  FEED_GATE_IMPRESSIONS,
  FEED_GATE_WEEKLY_USERS,
  FEED_RANKER_MODELS,
  GbdtModelFileSchema,
  LinearModelFileSchema,
  MODEL_MAX_BYTES,
  ParityFileSchema,
  compileGbdt,
  easeFeatureValues,
  expectedModel,
  featureVector,
  isHoldout,
  linearPredict,
  linearRaw,
  newId,
  predict,
  predictRaw,
  recomputeEase,
  validateModel,
} from '@citizenrun/shared';
import type {
  EaseInputKey,
  EaseInputRow,
  EaseWeightKey,
  EaseWeights,
  ExpectedModel,
  GbdtNode,
  ModelRejection,
  TurnoutClass,
} from '@citizenrun/shared';
import { createS3Client } from '@citizenrun/shared/storage';
import { PgBoss } from 'pg-boss';
import { repoRoot } from './lib/repo-root.ts';
import { chunk, feedRowsOf } from './ml-proof-events.ts';

export const E2E_DATABASE = 'citizenrun_e2e';
export const E2E_DATA_BUCKET = 'e2e-data';
export const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1'];
export const DEFAULT_BASE_URL = 'http://localhost:8080';
const LOCAL_BASE_URLS: readonly string[] = ['http://localhost:8080', 'http://127.0.0.1:8080'];

export type ProofEnv = {
  databaseUrl: string;
  baseUrl: string;
  data: {
    bucket: string;
    endpoint: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    forcePathStyle: boolean;
  };
};

/** A target that is not the local seeded stack: exit 2. The message names the variable, never its value. */
export class ProofGuardError extends Error {
  override name = 'ProofGuardError';
}

/** A command-line mistake: exit 2. The message names the flag. */
export class ProofDataUsageError extends Error {
  override name = 'ProofDataUsageError';
}

/** A failed step: its fields are printed as one `ml-proof.failed` line, then the process exits with `code`. */
class ProofFailure extends Error {
  override name = 'ProofFailure';
  readonly fields: Readonly<Record<string, string | number | boolean | null>>;
  readonly code: 1 | 2;

  constructor(fields: Readonly<Record<string, string | number | boolean | null>>, code: 1 | 2 = 1) {
    super('proof step failed');
    this.fields = fields;
    this.code = code;
  }
}

/** The seeded stack's public values (the train-seed job's env), used for an unset or empty variable. */
const SEEDED_STACK_DEFAULTS = {
  DATABASE_URL: 'postgresql://citizenrun:citizenrun@localhost:5432/citizenrun_e2e',
  DATA_BUCKET: 'e2e-data',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'osdev',
  DATA_SECRET_ACCESS_KEY: 'osdev-secret-key',
  S3_FORCE_PATH_STYLE: 'true',
} as const;

type Env = Readonly<Record<string, string | undefined>>;

function envValue(env: Env, name: keyof typeof SEEDED_STACK_DEFAULTS): string {
  const value = env[name];
  return value === undefined || value === '' ? SEEDED_STACK_DEFAULTS[name] : value;
}

/** The values from the environment, each defaulting to the seeded stack's public value when unset. */
export function proofEnv(env: Env, baseUrl: string): ProofEnv {
  return {
    databaseUrl: envValue(env, 'DATABASE_URL'),
    baseUrl,
    data: {
      bucket: envValue(env, 'DATA_BUCKET'),
      endpoint: envValue(env, 'DATA_ENDPOINT'),
      region: envValue(env, 'DATA_REGION'),
      accessKeyId: envValue(env, 'DATA_ACCESS_KEY_ID'),
      secretAccessKey: envValue(env, 'DATA_SECRET_ACCESS_KEY'),
      forcePathStyle: envValue(env, 'S3_FORCE_PATH_STYLE') === 'true',
    },
  };
}

function localUrl(value: string): URL | null {
  if (!URL.canParse(value)) {
    return null;
  }
  const url = new URL(value);
  return LOCAL_HOSTS.includes(url.hostname) ? url : null;
}

/** Throws ProofGuardError unless every target is the local seeded stack. */
export function assertLocalProofTarget(p: ProofEnv): void {
  const database = localUrl(p.databaseUrl);
  if (database === null || database.pathname !== `/${E2E_DATABASE}`) {
    throw new ProofGuardError(`DATABASE_URL must name ${E2E_DATABASE} on localhost`);
  }
  if (p.data.bucket !== E2E_DATA_BUCKET) {
    throw new ProofGuardError(`DATA_BUCKET must be ${E2E_DATA_BUCKET}`);
  }
  if (localUrl(p.data.endpoint) === null) {
    throw new ProofGuardError('DATA_ENDPOINT must be the local object store');
  }
  if (!LOCAL_BASE_URLS.includes(p.baseUrl)) {
    throw new ProofGuardError('--base-url must be the local stack');
  }
}

// ---------------------------------------------------------------------------------------------
// Arguments.

export type FeedScalePart = 'first' | 'second' | 'both';
export type FeedPhase = 'baseline' | 'activate_v1' | 'activate_v2' | 'rollback' | 'deactivate';
export const FEED_PHASES: readonly FeedPhase[] = [
  'baseline',
  'activate_v1',
  'activate_v2',
  'rollback',
  'deactivate',
];
export type ProofDataArgs =
  | { mode: 'feed-scale'; impressions: number; part: FeedScalePart; baseUrl: string }
  | { mode: 'export'; baseUrl: string }
  | { mode: 'parity'; versions: string[]; names: string[]; baseUrl: string }
  | {
      mode: 'feed-phase';
      phase: FeedPhase;
      v1: string;
      v2: string;
      sessionsDir: string;
      baseUrl: string;
    }
  | { mode: 'clear-models'; names: string[]; baseUrl: string }
  | { mode: 'ease'; statePath: string; baseUrl: string }
  | { mode: 'ease-files'; version: string; outDir: string; baseUrl: string }
  | { mode: 'ease-compare'; weightsPath: string; baseUrl: string }
  | { mode: 'ease-check'; phase: EaseCheckPhase; statePath: string; baseUrl: string };

export type EaseCheckPhase = 'before' | 'active';

type Mode = ProofDataArgs['mode'];

const MODE_FLAGS: Readonly<Record<string, Mode>> = {
  '--feed-scale': 'feed-scale',
  '--export': 'export',
  '--parity': 'parity',
  '--feed-phase': 'feed-phase',
  '--clear-models': 'clear-models',
  '--ease': 'ease',
  '--ease-files': 'ease-files',
  '--ease-compare': 'ease-compare',
  '--ease-check': 'ease-check',
};
/** The options each mode takes, besides --base-url. */
const MODE_OPTIONS: Readonly<Record<Mode, readonly string[]>> = {
  'feed-scale': ['--impressions', '--part'],
  export: [],
  parity: ['--versions', '--names'],
  'feed-phase': ['--v1', '--v2', '--sessions'],
  'clear-models': ['--names'],
  ease: ['--state'],
  'ease-files': ['--version', '--out'],
  'ease-compare': ['--weights'],
  'ease-check': ['--phase', '--state'],
};
const VALUE_FLAGS: ReadonlySet<string> = new Set([
  '--base-url',
  '--impressions',
  '--part',
  '--versions',
  '--v1',
  '--v2',
  '--sessions',
  '--names',
  '--state',
  '--version',
  '--out',
  '--weights',
  '--phase',
]);
// L-gbdt-format: YYYYMMDD and seven hex of the commit.
const VERSION_PATTERN = /^[0-9]{8}-[0-9a-f]{7}$/;
// J-models.poll's model name.
const MODEL_NAME_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
const MAX_PARITY_VERSIONS = 4;
const EASE_CALIBRATION = 'ease_calibration'; // L-ease-calibration
/** The names --parity --names takes: one group, whole or in part (votes names per L-votes-model). */
export const PARITY_NAME_GROUPS: readonly (readonly string[])[] = [
  FEED_RANKER_MODELS,
  ['votes_share', 'votes_share_q10', 'votes_share_q90'],
  [EASE_CALIBRATION],
];

function parityNames(raw: string | undefined): string[] {
  if (raw === undefined) {
    return [...FEED_RANKER_MODELS];
  }
  const names = raw.split(',');
  const group = PARITY_NAME_GROUPS.find((g) => g.includes(names[0] ?? ''));
  if (
    group === undefined ||
    names.length > group.length ||
    new Set(names).size !== names.length ||
    names.some((name) => !group.includes(name))
  ) {
    throw new ProofDataUsageError(
      '--names must be feed models, votes models, or ease_calibration, each once and of one group',
    );
  }
  return names;
}

/** `--out` resolved; it must lie inside <repository root>/ml/out, which git ignores. */
function easeOutDir(value: string): string {
  const out = resolve(value);
  const root = join(repoRoot(), 'ml', 'out');
  if (isOutsideRoot(root, out) || realPathOf(root) === realPathOf(out)) {
    throw new ProofDataUsageError('--out must be under ml/out');
  }
  return out;
}

function isFeedPhase(value: string): value is FeedPhase {
  return (FEED_PHASES as readonly string[]).includes(value);
}

function requireValue(values: ReadonlyMap<string, string>, flag: string): string {
  const value = values.get(flag);
  if (value === undefined) {
    throw new ProofDataUsageError(`${flag} is required`);
  }
  return value;
}

function versionValue(value: string, flag: string): string {
  if (!VERSION_PATTERN.test(value)) {
    throw new ProofDataUsageError(`${flag} must be versions like YYYYMMDD-abcdef0`);
  }
  return value;
}

export function parseProofDataArgs(argv: readonly string[]): ProofDataArgs {
  const modes: { flag: string; mode: Mode }[] = [];
  const values = new Map<string, string>();
  let phaseValue: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? '';
    const mode = Object.hasOwn(MODE_FLAGS, arg) ? MODE_FLAGS[arg] : undefined;
    if (mode !== undefined) {
      modes.push({ flag: arg, mode });
      if (mode === 'feed-phase') {
        const value = argv[index + 1];
        if (value === undefined || value.startsWith('--')) {
          throw new ProofDataUsageError('--feed-phase needs a phase');
        }
        phaseValue = value;
        index += 1;
      }
    } else if (VALUE_FLAGS.has(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new ProofDataUsageError(`${arg} needs a value`);
      }
      if (values.has(arg)) {
        throw new ProofDataUsageError(`${arg} is given twice`);
      }
      values.set(arg, value);
      index += 1;
    } else {
      throw new ProofDataUsageError(
        `${arg === '' ? 'an empty argument' : arg} is not a flag of this script`,
      );
    }
  }
  const [first, second] = modes;
  if (first === undefined) {
    throw new ProofDataUsageError(
      'one of --feed-scale, --export, --parity, --feed-phase, --clear-models, --ease, --ease-files, --ease-compare or --ease-check is required',
    );
  }
  if (second !== undefined) {
    throw new ProofDataUsageError(`${first.flag} and ${second.flag} cannot be given together`);
  }
  const mode = first.mode;
  for (const flag of values.keys()) {
    if (flag !== '--base-url' && !MODE_OPTIONS[mode].includes(flag)) {
      throw new ProofDataUsageError(`${flag} is not an option of ${first.flag}`);
    }
  }
  const baseUrl = values.get('--base-url') ?? DEFAULT_BASE_URL;

  switch (mode) {
    case 'feed-scale': {
      const raw = values.get('--impressions');
      let impressions: number = FEED_SCALE.defaultImpressions;
      if (raw !== undefined) {
        impressions = /^[0-9]{1,7}$/.test(raw) ? Number(raw) : Number.NaN;
        if (!(impressions >= 1 && impressions <= FEED_SCALE.maxImpressions)) {
          throw new ProofDataUsageError(
            `--impressions must be an integer from 1 to ${String(FEED_SCALE.maxImpressions)}`,
          );
        }
      }
      const part = values.get('--part') ?? 'both';
      if (part !== 'first' && part !== 'second' && part !== 'both') {
        throw new ProofDataUsageError('--part must be first or second');
      }
      return { mode, impressions, part, baseUrl };
    }
    case 'export':
      return { mode, baseUrl };
    case 'parity': {
      const list = requireValue(values, '--versions').split(',');
      if (list.length > MAX_PARITY_VERSIONS) {
        throw new ProofDataUsageError(
          `--versions takes one to ${String(MAX_PARITY_VERSIONS)} versions`,
        );
      }
      return {
        mode,
        versions: list.map((v) => versionValue(v, '--versions')),
        names: parityNames(values.get('--names')),
        baseUrl,
      };
    }
    case 'feed-phase': {
      if (phaseValue === null || !isFeedPhase(phaseValue)) {
        throw new ProofDataUsageError(`--feed-phase must be one of ${FEED_PHASES.join(', ')}`);
      }
      const v1 = versionValue(requireValue(values, '--v1'), '--v1');
      const v2 = versionValue(requireValue(values, '--v2'), '--v2');
      if (v1 === v2) {
        throw new ProofDataUsageError('--v2 must differ from --v1');
      }
      const sessionsDir = resolve(requireValue(values, '--sessions'));
      if (!isOutsideRoot(repoRoot(), sessionsDir)) {
        throw new ProofDataUsageError('--sessions must be a folder outside the repository');
      }
      return { mode, phase: phaseValue, v1, v2, sessionsDir, baseUrl };
    }
    case 'clear-models': {
      const raw = values.get('--names');
      const names = raw === undefined ? [...FEED_RANKER_MODELS] : raw.split(',');
      if (names.some((name) => !MODEL_NAME_PATTERN.test(name))) {
        throw new ProofDataUsageError('--names must be model names like feed_engage');
      }
      return { mode, names, baseUrl };
    }
    case 'ease':
      return { mode, statePath: resolve(requireValue(values, '--state')), baseUrl };
    case 'ease-files':
      return {
        mode,
        version: versionValue(requireValue(values, '--version'), '--version'),
        outDir: easeOutDir(requireValue(values, '--out')),
        baseUrl,
      };
    case 'ease-compare':
      return { mode, weightsPath: resolve(requireValue(values, '--weights')), baseUrl };
    case 'ease-check': {
      const phase = requireValue(values, '--phase');
      if (phase !== 'before' && phase !== 'active') {
        throw new ProofDataUsageError('--phase must be before or active');
      }
      return { mode, phase, statePath: resolve(requireValue(values, '--state')), baseUrl };
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The generator: pure, every value a function of its index and `now`.

export const FEED_SCALE = {
  users: 1050,
  weeklyUsers: 1000,
  itemsPerSnapshot: 30,
  oldEvery: 21,
  defaultImpressions: 210000,
  maxImpressions: 1000000,
  seed: 20261115,
  batchRows: 5000,
} as const;

export type ProofCardType =
  'post' | 'run_against' | 'sleeper_win' | 'deadline' | 'new_filing' | 'results';
export type ProofSnapshot = {
  snapshotIndex: number;
  userOrdinal: number;
  createdAt: Date;
  snapshotId: string;
  sessionId: string;
  platform: 'ios' | 'android' | 'web';
};
export type ProofImpression = {
  index: number;
  position: number;
  snapshot: ProofSnapshot;
  itemKey: string;
  cardType: ProofCardType;
  explore: boolean;
  impressionAt: Date;
  features: Record<string, number>;
  labels: { open: Date | null; follow: Date | null; hide: Date | null };
};

const SECOND_MS = 1000;
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const PLATFORMS = ['ios', 'android', 'web'] as const;
const RNG_MULTIPLIERS = { snapshot: 0x9e3779b1, row: 0x85ebca6b, user: 0xc2b2ae35 } as const;
// E-FEED-02's item-key pattern: the prefix of each card type.
const ITEM_KEY_PREFIX: Readonly<Record<ProofCardType, string>> = {
  post: 'post:',
  run_against: 'office:',
  sleeper_win: 'office:',
  deadline: 'deadline:',
  new_filing: 'candidacy:',
  results: 'result:',
};
const TERM_R = [1.0, 0.7, 0.4, 0.2] as const;
const TERM_D = [0, 0.5, 1, 1.5, 2] as const;
const ISSUE_COUNT = 19;
const EXPLORE_REASON = 'explore';

/** TEST-harness-clock's seededRandom formula, copied: the testing entry cannot load outside Vitest. */
export function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rngFor(kind: keyof typeof RNG_MULTIPLIERS, index: number): () => number {
  return mulberry32((FEED_SCALE.seed ^ Math.imul(index + 1, RNG_MULTIPLIERS[kind])) >>> 0);
}

function pick<T>(list: readonly T[], u: number): T {
  const value = list[Math.floor(u * list.length)];
  if (value === undefined) {
    throw new RangeError('draw outside the list');
  }
  return value;
}

function round(x: number, digits: number): number {
  const scale = 10 ** digits;
  return Math.round(x * scale) / scale;
}

function codeOf(codes: readonly string[], value: string): number {
  const code = codes.indexOf(value);
  if (code < 0) {
    throw new RangeError('value without a feature code');
  }
  return code;
}

function hex(value: number, width: number): string {
  return value.toString(16).padStart(width, '0');
}

/** A version 7 uuid whose time field is `at`; it consumes exactly three draws of `rng`. */
export function proofUuid(at: Date, rng: () => number): string {
  const time = hex(at.getTime(), 12);
  const randA = Math.floor(rng() * 4096);
  const high = Math.floor(rng() * 2 ** 30);
  const low = Math.floor(rng() * 2 ** 32);
  return [
    time.slice(0, 8),
    time.slice(8, 12),
    hex(0x7000 | randA, 4),
    hex(0x8000 | (high >>> 16), 4),
    hex(high & 0xffff, 4) + hex(low, 8),
  ].join('-');
}

/** The user of a snapshot: one in 21 belongs to an older user (1,001 to 1,050), the rest to weekly users 1 to 1,000. */
export function snapshotUserOrdinal(snapshotIndex: number): number {
  const s = snapshotIndex;
  if (s % FEED_SCALE.oldEvery === FEED_SCALE.oldEvery - 1) {
    return (
      FEED_SCALE.weeklyUsers +
      1 +
      (Math.floor(s / FEED_SCALE.oldEvery) % (FEED_SCALE.users - FEED_SCALE.weeklyUsers))
    );
  }
  return 1 + ((s - Math.floor((s + 1) / FEED_SCALE.oldEvery)) % FEED_SCALE.weeklyUsers);
}

export function proofSnapshot(snapshotIndex: number, now: Date): ProofSnapshot {
  const r = rngFor('snapshot', snapshotIndex);
  const userOrdinal = snapshotUserOrdinal(snapshotIndex);
  const u = r();
  const back =
    userOrdinal > FEED_SCALE.weeklyUsers
      ? 8 * DAY_MS + u * 19 * DAY_MS
      : HOUR_MS + u * (6 * DAY_MS - HOUR_MS);
  const createdAt = new Date(Math.trunc(now.getTime() - back));
  const platform = pick(PLATFORMS, r());
  const snapshotId = proofUuid(createdAt, r);
  const sessionId = proofUuid(createdAt, r);
  return { snapshotIndex, userOrdinal, createdAt, snapshotId, sessionId, platform };
}

function cardTypeOf(u: number): ProofCardType {
  if (u < 0.4) return 'post';
  if (u < 0.65) return 'run_against';
  if (u < 0.75) return 'sleeper_win';
  if (u < 0.85) return 'deadline';
  if (u < 0.93) return 'new_filing';
  return 'results';
}

function shifted(at: Date, ms: number): Date {
  return new Date(at.getTime() + ms);
}

/** One synthetic feature-logged impression with its labels: a pure function of index and now. */
export function feedScaleRow(index: number, now: Date): ProofImpression {
  const snapshot = proofSnapshot(Math.floor(index / FEED_SCALE.itemsPerSnapshot), now);
  const position = index % FEED_SCALE.itemsPerSnapshot;
  const ordinal = snapshot.userOrdinal;
  const r = rngFor('row', index);

  const cardType = cardTypeOf(r());
  const itemKey = ITEM_KEY_PREFIX[cardType] + proofUuid(snapshot.createdAt, r);
  const explore = r() < 0.1;
  const post = cardType === 'post';
  const deadline = cardType === 'deadline';

  // L-feed-feature-vector: keys in FEED_FEATURE_NAMES order, an unknown value omitted.
  const f: Record<string, number> = {};
  const termR = pick(TERM_R, r());
  f.term_r = termR;
  const termI = round(r(), 2);
  f.term_i = termI;
  const termO = post ? 0 : round(r(), 2);
  f.term_o = termO;
  let termU: number | null = null;
  if (deadline) {
    termU = round(r(), 2);
    f.term_u = termU;
  }
  const termF = round(0.05 + 0.95 * r(), 2);
  f.term_f = termF;
  const termE = post ? round(0.8 * r(), 2) : 0;
  f.term_e = termE;
  f.term_d = pick(TERM_D, r());
  f.base_score = round(3 * termR + 2 * termI + termO + (termU ?? 0) + termF + termE, 4);
  const affinityIssue = round(r() - 0.5, 3);
  f.affinity_issue = affinityIssue;
  f.affinity_office_type = round(r() - 0.5, 3);
  const affinityCardType = round(r() - 0.5, 3);
  f.affinity_card_type = affinityCardType;
  f.greedy_rank = position + Math.floor(r() * 20);
  f.position = position;
  f.explore = explore ? 1 : 0;
  f.card_type = codeOf(FEATURE_CODES.card_type, cardType);
  f.reason = explore ? codeOf(FEATURE_CODES.reason, EXPLORE_REASON) : Math.floor(r() * 6);
  if (!post) {
    f.office_level = Math.floor(r() * 5);
  }
  const issueDraw = r();
  let issueStarred: number | null = null;
  if (issueDraw < 0.8) {
    f.item_issue = Math.floor((issueDraw / 0.8) * ISSUE_COUNT);
    issueStarred = r() < 0.25 ? 1 : 0;
    f.issue_starred = issueStarred;
  }
  if (!post) {
    f.opportunity = Math.floor(r() * 101);
    f.impact = Math.floor(r() * 101);
    f.ease = Math.floor(r() * 101);
  }
  if (deadline) {
    f.days_to_deadline = Math.floor(r() * 121);
  }
  if (post) {
    f.age_hours = round(r() * 336, 1);
  } else {
    f.days_since_change = Math.floor(r() * 30);
  }
  if (post) {
    f.ranked_likes = Math.floor(r() * 50);
    f.ranked_comments = Math.floor(r() * 12);
    f.ranked_reposts = Math.floor(r() * 6);
    f.media_count = 1 + Math.floor(r() * 4);
    f.is_video = r() < 0.1 ? 1 : 0;
    f.author_followed = r() < 0.3 ? 1 : 0;
  }
  f.user_issue_count = 3 + (ordinal % 8);
  f.user_starred_count = ordinal % 4;
  f.user_has_districts = ordinal % 5 === 0 ? 0 : 1;
  f.platform = codeOf(FEATURE_CODES.platform, snapshot.platform);

  // L-feed-labels: the labels depend on the features, so a trained model has something to learn.
  const u1 = r();
  const u2 = r();
  const u3 = r();
  const opens =
    u1 < 0.08 + 0.25 * termI + 0.1 * (issueStarred ?? 0) + 0.1 * (affinityCardType + 0.5);
  const follows =
    u2 <
    0.02 + 0.06 * (cardType === 'run_against' || cardType === 'deadline' ? 1 : 0) + 0.04 * termO;
  const hides = u3 < 0.06 - 0.04 * termI + (affinityIssue < -0.2 ? 0.03 : 0);

  const impressionAt = shifted(snapshot.createdAt, SECOND_MS + 2 * SECOND_MS * position);
  const openAt = shifted(impressionAt, 5_000 + Math.floor(r() * 295_000));
  const followAt = shifted(impressionAt, 10_000 + Math.floor(r() * 590_000));
  const hideAt = shifted(impressionAt, 15_000 + Math.floor(r() * 885_000));

  return {
    index,
    position,
    snapshot,
    itemKey,
    cardType,
    explore,
    impressionAt,
    features: f,
    labels: {
      open: opens ? openAt : null,
      follow: follows ? followAt : null,
      hide: hides ? hideAt : null,
    },
  };
}

/** The gate figures `impressions` rows give: every row is logged, and weekly users are the distinct users of the last six days. */
export function expectedGateCounts(
  impressions: number,
  now: Date,
): { impressions: number; weeklyUsers: number } {
  const since = now.getTime() - 6 * DAY_MS;
  const weekly = new Set<number>();
  const last = Math.floor((impressions - 1) / FEED_SCALE.itemsPerSnapshot);
  for (let s = 0; s <= last && weekly.size < FEED_SCALE.weeklyUsers; s += 1) {
    const snapshot = proofSnapshot(s, now);
    if (snapshot.createdAt.getTime() >= since) {
      weekly.add(snapshot.userOrdinal);
    }
  }
  return { impressions, weeklyUsers: weekly.size };
}

const PROOF_USER_AGE_DAYS = 40;

/** The clock of the run that wrote the proof users: every user was created 40 days before it. */
export function proofNow(firstProofUserCreatedAt: Date): Date {
  return new Date(firstProofUserCreatedAt.getTime() + PROOF_USER_AGE_DAYS * DAY_MS);
}

export function proofHandle(ordinal: number): string {
  return `test_mlproof_${String(ordinal).padStart(4, '0')}`;
}

export type ProofUserRow = {
  ordinal: number;
  id: string;
  handle: string;
  name: string;
  email: string;
  createdAt: Date;
};

/** Ordinals 1 to 1,050, a pure function of now; each id is a version 7 uuid with the user's creation time. */
export function proofUserRows(now: Date): ProofUserRow[] {
  const createdAt = new Date(now.getTime() - PROOF_USER_AGE_DAYS * DAY_MS);
  return Array.from({ length: FEED_SCALE.users }, (_, index) => {
    const ordinal = index + 1;
    const handle = proofHandle(ordinal);
    return {
      ordinal,
      id: proofUuid(createdAt, rngFor('user', ordinal)),
      handle,
      name: `Test ML Proof ${String(ordinal).padStart(4, '0')}`,
      email: `${handle}@example.test`,
      createdAt,
    };
  });
}

function monthKey(year: number, month: number): string {
  return `${String(year).padStart(4, '0')}${String(month + 1).padStart(2, '0')}`;
}

/** Every UTC month from `from`'s to `to`'s, as YYYYMM, oldest first. */
export function monthsTouched(from: Date, to: Date): string[] {
  const months: string[] = [];
  let year = from.getUTCFullYear();
  let month = from.getUTCMonth();
  while (
    year < to.getUTCFullYear() ||
    (year === to.getUTCFullYear() && month <= to.getUTCMonth())
  ) {
    months.push(monthKey(year, month));
    month += 1;
    if (month === 12) {
      month = 0;
      year += 1;
    }
  }
  return months;
}

// ---------------------------------------------------------------------------------------------
// Probes, phases and parity.

export type ProbeCandidate = {
  id: string;
  handle: string;
  personalize: boolean;
  hasLocation: boolean;
  status: string;
};
export type Probes = {
  model: ProbeCandidate;
  holdout: ProbeCandidate;
  holdoutSource: 'seed' | 'proof';
  personalizeOff: ProbeCandidate;
};

export function chooseProbes(
  seedUsers: readonly ProbeCandidate[],
  proofUsers: readonly ProbeCandidate[],
): Probes {
  const model = seedUsers.find(
    (u) => u.status === 'active' && u.personalize && u.hasLocation && !isHoldout(u.id),
  );
  if (model === undefined) {
    throw new ProofDataUsageError('no model probe');
  }
  const seedHoldout = seedUsers.find(
    (u) => u.status === 'active' && u.personalize && isHoldout(u.id),
  );
  const proofHoldout = proofUsers.find((u) => isHoldout(u.id));
  const holdout = seedHoldout ?? proofHoldout;
  if (holdout === undefined) {
    throw new ProofDataUsageError('no holdout probe');
  }
  const personalizeOff = seedUsers.find((u) => u.status === 'active' && !u.personalize);
  if (personalizeOff === undefined) {
    throw new ProofDataUsageError('no personalize-off probe');
  }
  return {
    model,
    holdout,
    holdoutSource: seedHoldout === undefined ? 'proof' : 'seed',
    personalizeOff,
  };
}

/** The version each feed model must have active in a phase, or null for none. */
export function expectedActive(phase: FeedPhase, v1: string, v2: string): string | null {
  switch (phase) {
    case 'baseline':
    case 'deactivate':
      return null;
    case 'activate_v1':
    case 'rollback':
      return v1;
    case 'activate_v2':
      return v2;
  }
}

export type ModelRowTimes = { status: string; activatedAt: Date | null; retiredAt: Date | null };

function newest(times: readonly (Date | null)[]): Date | null {
  let best: Date | null = null;
  for (const time of times) {
    if (time !== null && (best === null || time.getTime() > best.getTime())) {
      best = time;
    }
  }
  return best;
}

/** null for baseline; the newest retiredAt for deactivate; otherwise the newest activatedAt of the active rows. */
export function changeTime(phase: FeedPhase, rows: readonly ModelRowTimes[]): Date | null {
  if (phase === 'baseline') {
    return null;
  }
  if (phase === 'deactivate') {
    return newest(rows.map((row) => row.retiredAt));
  }
  return newest(rows.filter((row) => row.status === 'active').map((row) => row.activatedAt));
}

/** The real path of `path`: the realpath of its nearest existing folder, with the rest appended. */
function realPathOf(path: string): string {
  let existing = resolve(path);
  const rest: string[] = [];
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) {
      break;
    }
    rest.unshift(existing.slice(parent.length).replace(/^[\\/]+/, ''));
    existing = parent;
  }
  return join(realpathSync(existing), ...rest);
}

/** True when `path` lies outside `root`, both compared by their real paths. */
export function isOutsideRoot(root: string, path: string): boolean {
  const rel = relative(realPathOf(root), realPathOf(path));
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel);
}

export type ParityReport = {
  rows: number;
  maxRawDiff: number;
  maxPredictionDiff: number;
  trees: number;
  minLeaves: number;
  maxLeaves: number;
  maxDepth: number;
  bytes: number;
  validate: ModelRejection | null;
};

function treeShape(node: GbdtNode, depth: number): { leaves: number; depth: number } {
  if (!('split_feature' in node)) {
    return { leaves: 1, depth };
  }
  const left = treeShape(node.left_child, depth + 1);
  const right = treeShape(node.right_child, depth + 1);
  return { leaves: left.leaves + right.leaves, depth: Math.max(left.depth, right.depth) };
}

function parseJsonOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** L-model-validate's answer, and the trained file's shape and its parity against its own rows. */
export function parityReport(
  modelJson: string,
  metricsJson: string,
  parityJson: string,
  expected: ExpectedModel,
): ParityReport {
  const validate = validateModel(modelJson, metricsJson, parityJson, expected);
  const empty: ParityReport = {
    rows: 0,
    maxRawDiff: 0,
    maxPredictionDiff: 0,
    trees: 0,
    minLeaves: 0,
    maxLeaves: 0,
    maxDepth: 0,
    bytes: 0,
    validate,
  };
  const model = GbdtModelFileSchema.safeParse(parseJsonOrUndefined(modelJson));
  if (!model.success) {
    return empty;
  }
  let compiled;
  try {
    compiled = compileGbdt(model.data);
  } catch {
    return empty;
  }
  let minLeaves = Number.POSITIVE_INFINITY;
  let maxLeaves = 0;
  let maxDepth = 0;
  for (const tree of model.data.trees) {
    const shape = treeShape(tree, 0);
    minLeaves = Math.min(minLeaves, shape.leaves);
    maxLeaves = Math.max(maxLeaves, shape.leaves);
    maxDepth = Math.max(maxDepth, shape.depth);
  }
  let rows = 0;
  let maxRawDiff = 0;
  let maxPredictionDiff = 0;
  const parity = ParityFileSchema.safeParse(parseJsonOrUndefined(parityJson));
  if (parity.success) {
    for (const row of parity.data.rows) {
      const x = featureVector(compiled, row.features);
      maxRawDiff = Math.max(maxRawDiff, Math.abs(predictRaw(compiled, x) - row.raw));
      maxPredictionDiff = Math.max(
        maxPredictionDiff,
        Math.abs(predict(compiled, x) - row.prediction),
      );
      rows += 1;
    }
  }
  return {
    rows,
    maxRawDiff,
    maxPredictionDiff,
    trees: model.data.trees.length,
    minLeaves: Number.isFinite(minLeaves) ? minLeaves : 0,
    maxLeaves,
    maxDepth,
    bytes: Buffer.byteLength(modelJson, 'utf8'),
    validate,
  };
}

/** The model version a model-arm snapshot records (L-feed-arm). */
export function rankerVersionString(version: string): string {
  return `${version}+${version}+${version}`;
}

export type ArmState = { arm: 'rules' | 'model'; modelVersion: string | null };

export function armMatches(
  expected: ArmState,
  observed: { arm: string; modelVersion: string | null },
): boolean {
  return expected.arm === observed.arm && expected.modelVersion === observed.modelVersion;
}

const UUID_START = /^[0-9a-f]{8}-[0-9a-f]{4}-/i;

/** One output line; throws RangeError for a string value that could carry a private value (INV-08). */
export function proofLine(
  event: string,
  fields: Readonly<Record<string, string | number | boolean | null>>,
): string {
  const parts = [`ml-proof.${event}`];
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === 'string') {
      if (/[\s=@]/.test(value) || (key !== 'export_id' && UUID_START.test(value))) {
        throw new RangeError(`the value of ${key} cannot be printed`);
      }
      parts.push(`${key}=${value}`);
    } else {
      parts.push(`${key}=${value === null ? 'null' : String(value)}`);
    }
  }
  return parts.join(' ');
}

// ---------------------------------------------------------------------------------------------
// The Ease calibration proof: pure parts. Every value is a function of the seed and the offices.

export const EASE_PROOF_SEED = 20270401;
/** 60 offices, three decided elections each. */
export const EASE_PROOF_OFFICES = 60;
export const EASE_PROOF_ELECTIONS = [
  { date: '2020-11-03', turnoutClass: 'presidential_general' },
  { date: '2022-11-08', turnoutClass: 'midterm_general' },
  { date: '2024-11-05', turnoutClass: 'presidential_general' },
] as const satisfies readonly { date: string; turnoutClass: TurnoutClass }[];
/** taken_on = filing_deadline = election day - 70. */
export const EASE_PROOF_DEADLINE_DAYS = 70;
/** filing_opens = election day - 100. */
export const EASE_PROOF_OPENS_DAYS = 100;
export const EASE_PROOF_HOLDER_SINCE = '2015-01-01';
/** The holder held the office on every taken_on. */
export const EASE_PROOF_HOLDER_UNTIL = '2025-01-31';
/** The generator's own effects; open_seat is against its fixed sign. An input it never draws has none. */
export const EASE_PROOF_TRUE_EFFECTS: {
  readonly intercept: number;
  readonly weights: Readonly<Partial<Record<EaseWeightKey, number>>>;
} = {
  intercept: 0.2,
  weights: {
    votes_to_win: -0.9,
    uncontested: 1.0,
    open_seat: -1.2,
    margin: 0.8,
    incumbent_cash: -0.6,
    ballot_cost: -0.7,
    deadline_pressure: -0.5,
  },
};
/** The weights version whose hand-worked fixture values EASE_PROOF_FIXTURES records (D-949). */
export const EASE_LAUNCH_VERSION = 'launch-2';

export type EaseProofOffice = { id: string; slug: string };
export type EaseProofPerson = {
  id: string;
  role: 'holder' | 'newcomer';
  ordinal: number;
  officeId: string;
};
export type EaseProofElection = {
  officeId: string;
  electionId: string;
  sourceKey: string;
  date: string;
  turnoutClass: TurnoutClass;
  filingOpens: string;
  filingDeadline: string;
  inputs: EaseInputRow[];
  ease: number;
  votesToWin: number | null;
  newcomer: boolean;
  winnerPersonId: string;
  totalVotes: number;
  winnerVotes: number;
  marginVotes: number;
};
export type EaseProofPlan = { people: EaseProofPerson[]; elections: EaseProofElection[] };

type DrawnKey = Exclude<EaseInputKey, 'cash_advantage' | 'lean' | 'turnout'>;
const LEVELS = [0, 0.5, 1] as const;
/** When each drawn input is known, and its value from a second draw. */
const EASE_PROOF_DRAWS: Readonly<
  Record<DrawnKey, { known: number; value: (u: number) => number; weight: EaseWeightKey }>
> = {
  votes_to_win: {
    known: 0.9,
    value: (u) => Math.round(10 ** (2 + 3 * u)),
    weight: 'votes_to_win',
  },
  uncontested: { known: 0.8, value: (u) => pick(LEVELS, u), weight: 'uncontested' },
  open_seat: { known: 0.9, value: (u) => (u < 0.3 ? 1 : 0), weight: 'open_seat' },
  margin_pct: { known: 0.7, value: (u) => Math.round(600 * u) / 10, weight: 'margin' },
  incumbent_cash: {
    known: 0.5,
    value: (u) => Math.floor(10 ** (3 + 6 * u)),
    weight: 'incumbent_cash',
  },
  ballot_cost: { known: 0.8, value: (u) => Math.round(10000 * u) / 10000, weight: 'ballot_cost' },
  deadline_pressure: { known: 0.95, value: (u) => pick(LEVELS, u), weight: 'deadline_pressure' },
};

function isDrawnKey(key: EaseInputKey): key is DrawnKey {
  return Object.hasOwn(EASE_PROOF_DRAWS, key);
}

function inputRow(key: EaseInputKey, value: number | null): EaseInputRow {
  return {
    key,
    value,
    known: value !== null,
    source_url: null,
    checked_at: null,
    contribution: 0,
  };
}

/**
 * The stored Ease input rows of one synthetic election, in EASE_INPUT_KEYS order. The seven drawn
 * inputs are known by a first draw and valued by a second; cash_advantage, lean and turnout are never
 * known and draw nothing. A known row's contribution is what the published weights give it.
 */
export function easeProofInputs(rnd: () => number): EaseInputRow[] {
  const rows = EASE_INPUT_KEYS.map((key) => {
    if (!isDrawnKey(key)) {
      return inputRow(key, null);
    }
    const draw = EASE_PROOF_DRAWS[key];
    const k = rnd();
    return inputRow(key, k < draw.known ? draw.value(rnd()) : null);
  });
  const x = easeFeatureValues(rows, EASE_WEIGHTS);
  return rows.map((row) =>
    row.known && isDrawnKey(row.key)
      ? {
          ...row,
          contribution:
            EASE_WEIGHTS.weights[EASE_PROOF_DRAWS[row.key].weight] *
              x[EASE_PROOF_DRAWS[row.key].weight] +
            0,
        }
      : row,
  );
}

/** Three decided general elections for each office, in office then date order; the draws follow a fixed order. */
export function planEaseProof(
  offices: readonly EaseProofOffice[],
  rnd: () => number,
  newId: () => string,
): EaseProofPlan {
  const people: EaseProofPerson[] = [];
  const elections: EaseProofElection[] = [];
  let newcomers = 0;
  offices.forEach((office, index) => {
    const holder: EaseProofPerson = {
      id: newId(),
      role: 'holder',
      ordinal: index + 1,
      officeId: office.id,
    };
    people.push(holder);
    for (const e of EASE_PROOF_ELECTIONS) {
      const electionId = newId();
      const inputs = easeProofInputs(rnd);
      const x = easeFeatureValues(inputs, EASE_WEIGHTS);
      let zTrue = EASE_PROOF_TRUE_EFFECTS.intercept;
      for (const key of EASE_WEIGHT_KEYS) {
        zTrue += (EASE_PROOF_TRUE_EFFECTS.weights[key] ?? 0) * x[key];
      }
      const u = rnd();
      const newcomer = u < 1 / (1 + Math.exp(-zTrue));
      let winner = holder;
      if (newcomer) {
        newcomers += 1;
        winner = { id: newId(), role: 'newcomer', ordinal: newcomers, officeId: office.id };
        people.push(winner);
      }
      const votesRow = inputs.find((row) => row.key === 'votes_to_win');
      const votesToWin = votesRow?.known === true ? votesRow.value : null;
      const totalVotes = 2 * (votesToWin ?? 1000);
      const winnerVotes = Math.floor((totalVotes * 3) / 5);
      elections.push({
        officeId: office.id,
        electionId,
        sourceKey: `proof:ease:${office.id}:${e.date}`,
        date: e.date,
        turnoutClass: e.turnoutClass,
        filingOpens: addDays(e.date, -EASE_PROOF_OPENS_DAYS),
        filingDeadline: addDays(e.date, -EASE_PROOF_DEADLINE_DAYS),
        inputs,
        ease: recomputeEase(inputs, EASE_WEIGHTS).ease,
        votesToWin,
        newcomer,
        winnerPersonId: winner.id,
        totalVotes,
        winnerVotes,
        marginVotes: 2 * winnerVotes - totalVotes,
      });
    }
  });
  return { people, elections };
}

export function easeOfficeCount(
  available: number,
): { count: number } | { error: 'too_few_offices'; needed: number } {
  return available >= EASE_PROOF_OFFICES
    ? { count: EASE_PROOF_OFFICES }
    : { error: 'too_few_offices', needed: EASE_PROOF_OFFICES };
}

const DATE_PATTERN = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;

/** YYYY-MM-DD plus whole days, in UTC calendar days. */
export function addDays(date: string, days: number): string {
  const match = DATE_PATTERN.exec(date);
  if (match === null) {
    throw new RangeError('a date must be YYYY-MM-DD');
  }
  const at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days);
  return new Date(at).toISOString().slice(0, 10);
}

/** An office with no date in this window keeps its Ease inputs across two runs minutes apart (deadline pressure turns at 14 and 30 days). */
export function easeStableWindow(today: string): { from: string; to: string } {
  return { from: addDays(today, -1), to: addDays(today, 32) };
}

function fixtureRows(values: Readonly<Partial<Record<EaseInputKey, number>>>): EaseInputRow[] {
  return EASE_INPUT_KEYS.map((key) => inputRow(key, values[key] ?? null));
}

/** The hand-worked Ease fixtures E3, E4 and E6 as stored rows, with their values under the launch weights. */
export const EASE_PROOF_FIXTURES: readonly {
  name: 'E3' | 'E4' | 'E6';
  inputs: readonly EaseInputRow[];
  launchZ: number;
  launchEase: number;
}[] = [
  {
    name: 'E3',
    inputs: fixtureRows({
      votes_to_win: 4523,
      uncontested: 0,
      open_seat: 0,
      margin_pct: 8,
      incumbent_cash: 12_500_000,
      ballot_cost: 0.75,
      deadline_pressure: 0.5,
    }),
    launchZ: -0.16909681234384455,
    launchEase: 46,
  },
  {
    name: 'E4',
    inputs: fixtureRows({
      votes_to_win: 212,
      uncontested: 0.5,
      open_seat: 1,
      margin_pct: 40,
      incumbent_cash: 0,
      ballot_cost: 0.0125,
      deadline_pressure: 1,
    }),
    launchZ: 2.4347805529783737,
    launchEase: 92,
  },
  {
    name: 'E6',
    inputs: fixtureRows({
      votes_to_win: 1_185_800,
      uncontested: 0,
      open_seat: 0,
      margin_pct: 2.5,
      incumbent_cash: 800_000_000,
      ballot_cost: 1,
      deadline_pressure: 0,
    }),
    launchZ: -2.6230792572765065,
    launchEase: 7,
  },
];

export type EaseFixtureLine = {
  name: string;
  beforeZ: number;
  beforeEase: number;
  afterZ: number;
  afterEase: number;
};

export function easeFixtureComparison(before: EaseWeights, after: EaseWeights): EaseFixtureLine[] {
  return EASE_PROOF_FIXTURES.map((fixture) => {
    const b = recomputeEase(fixture.inputs, before);
    const a = recomputeEase(fixture.inputs, after);
    return { name: fixture.name, beforeZ: b.z, beforeEase: b.ease, afterZ: a.z, afterEase: a.ease };
  });
}

export type EaseProofState = {
  format: 'ease-proof-state-v1';
  createdAt: string;
  offices: number;
  elections: number;
  newcomerWins: number;
  stable: { officeId: string; slug: string; ease: number | null; easeInputs: unknown }[] | null;
};

export type LinearParityReport = {
  rows: number;
  maxRawDiff: number;
  maxPredictionDiff: number;
  features: number;
  bytes: number;
  validate: ModelRejection | null;
};

/** L-model-validate's answer, and a linear-v1 file's parity against its own rows (L-linear-eval). */
export function linearParityReport(
  modelJson: string,
  metricsJson: string,
  parityJson: string,
  expected: ExpectedModel,
): LinearParityReport {
  const validate = validateModel(modelJson, metricsJson, parityJson, expected);
  const model = LinearModelFileSchema.safeParse(parseJsonOrUndefined(modelJson));
  if (!model.success) {
    return { rows: 0, maxRawDiff: 0, maxPredictionDiff: 0, features: 0, bytes: 0, validate };
  }
  let rows = 0;
  let maxRawDiff = 0;
  let maxPredictionDiff = 0;
  const parity = ParityFileSchema.safeParse(parseJsonOrUndefined(parityJson));
  if (parity.success) {
    for (const row of parity.data.rows) {
      const values: Record<string, number | null> = {};
      for (const [key, value] of Object.entries(row.features)) {
        values[key] = typeof value === 'number' ? value : null;
      }
      maxRawDiff = Math.max(maxRawDiff, Math.abs(linearRaw(model.data, values) - row.raw));
      maxPredictionDiff = Math.max(
        maxPredictionDiff,
        Math.abs(linearPredict(model.data, values) - row.prediction),
      );
      rows += 1;
    }
  }
  return {
    rows,
    maxRawDiff,
    maxPredictionDiff,
    features: model.data.features.length,
    bytes: Buffer.byteLength(modelJson, 'utf8'),
    validate,
  };
}

// ---------------------------------------------------------------------------------------------
// The side effects: the database, the bucket, the queue and the API.

let currentStep = 'args';

function emit(
  event: string,
  fields: Readonly<Record<string, string | number | boolean | null>>,
): void {
  console.log(proofLine(event, fields));
}

const delay = (ms: number): Promise<void> =>
  new Promise((done) => {
    setTimeout(done, ms);
  });

type Pool = ReturnType<typeof createPool>;
const connectClient = (pool: Pool) => pool.connect();
type Client = Awaited<ReturnType<typeof connectClient>>;

function openPool(p: ProofEnv): Pool {
  return createPool(p.databaseUrl, { max: 2, applicationName: 'ml-proof-data' });
}

async function inTransaction<T>(pool: Pool, body: (client: Client) => Promise<T>): Promise<T> {
  const client = await connectClient(pool);
  try {
    await client.query('begin');
    const result = await body(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const PROOF_HANDLE_LIKE = 'test\\_mlproof\\_%';

/** Fewer rows than `needed` is a failed step with `reason`. */
function countOf(rows: readonly Record<string, unknown>[], column: string): number {
  const value = rows[0]?.[column];
  const count = typeof value === 'string' ? Number(value) : value;
  if (typeof count !== 'number' || !Number.isInteger(count)) {
    throw new ProofFailure({ step: currentStep, reason: 'bad_count' });
  }
  return count;
}

async function assertFreshStack(pool: Pool): Promise<void> {
  for (const table of ['feed_features', 'feed_events'] as const) {
    const result = await pool.query(
      `select count(*)::int as n from ${table}
       where user_id not in (select id from users where handle like $1 escape '\\')`,
      [PROOF_HANDLE_LIKE],
    );
    if (countOf(result.rows, 'n') !== 0) {
      throw new ProofFailure({ step: 'feed-scale', reason: 'stack_not_fresh' });
    }
  }
}

async function deleteEarlierProofData(pool: Pool): Promise<void> {
  await inTransaction(pool, async (client) => {
    const found = await client.query<{ id: string }>(
      `select id from users where handle like $1 escape '\\'`,
      [PROOF_HANDLE_LIKE],
    );
    const ids = found.rows.map((row) => row.id);
    await client.query('delete from feed_events where user_id = any($1::uuid[])', [ids]);
    await client.query('delete from feed_features where user_id = any($1::uuid[])', [ids]);
    await client.query('delete from users where id = any($1::uuid[])', [ids]);
  });
}

const PARTITION_NAME = /^feed_(events|features)_[0-9]{6}$/;

function monthStart(month: string): string {
  return `${month.slice(0, 4)}-${month.slice(4, 6)}-01 00:00:00+00`;
}

function nextMonth(month: string): string {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(4, 6)) - 1;
  return index === 11 ? monthKey(year + 1, 0) : monthKey(year, index + 1);
}

/** D-237: the current month and the next two, then every earlier month the rows reach. */
async function ensurePartitions(pool: Pool, now: Date): Promise<void> {
  await pool.query(`select os_ensure_month_partitions('feed_events', 2)`);
  await pool.query(`select os_ensure_month_partitions('feed_features', 2)`);
  const current = monthKey(now.getUTCFullYear(), now.getUTCMonth());
  for (const month of monthsTouched(new Date(now.getTime() - 28 * DAY_MS), now)) {
    if (month >= current) {
      continue;
    }
    for (const table of ['feed_events', 'feed_features'] as const) {
      const name = `${table}_${month}`;
      if (!PARTITION_NAME.test(name) || !/^[0-9]{6}$/.test(month)) {
        throw new ProofFailure({ step: 'partitions', reason: 'bad_name' });
      }
      await pool.query(
        `create table if not exists ${name} partition of ${table} for values from ('${monthStart(month)}') to ('${monthStart(nextMonth(month))}')`,
      );
    }
  }
}

const INSERT_USERS = `insert into users (id, handle, name, email, status, role,
                   age_method, age_result, age_source_tier, age_checked_at,
                   onboarding_step, onboarded_at, personalize, created_at)
select x.id, x.handle, x.name, x.email, 'active', 'user',
       'none', null, null, x.created_at,
       'done', x.created_at + interval '50 seconds', true, x.created_at
from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::timestamptz[])
  as x(id, handle, name, email, created_at)`;

const INSERT_IDENTITIES = `insert into auth_identities (user_id, provider, subject, email, email_verified, created_at)
select x.id, 'email', lower(x.email), x.email, true, x.created_at
from unnest($1::uuid[], $2::text[], $3::timestamptz[]) as x(id, email, created_at)`;

const READ_BACK_USERS = `select count(*)::int as matched
from users u
join auth_identities a on a.user_id = u.id and a.provider = 'email'
where u.id = any($1::uuid[])
  and u.status = 'active' and u.role = 'user' and u.personalize
  and u.age_method = 'none' and u.age_result is null and u.age_source_tier is null
  and u.age_checked_at = u.created_at
  and u.onboarding_step = 'done' and u.onboarded_at = u.created_at + interval '50 seconds'
  and a.subject = lower(u.email) and a.email = u.email and a.email_verified and a.created_at = u.created_at`;

/** TEST-harness-factories row 1's columns and values, written by SQL: the factory cannot run outside Vitest. */
async function insertProofUsers(pool: Pool, users: readonly ProofUserRow[]): Promise<void> {
  const ids = users.map((u) => u.id);
  const emails = users.map((u) => u.email);
  const created = users.map((u) => u.createdAt.toISOString());
  const matched = await inTransaction(pool, async (client) => {
    await client.query(INSERT_USERS, [
      ids,
      users.map((u) => u.handle),
      users.map((u) => u.name),
      emails,
      created,
    ]);
    await client.query(INSERT_IDENTITIES, [ids, emails, created]);
    const result = await client.query(READ_BACK_USERS, [ids]);
    const count = countOf(result.rows, 'matched');
    if (count !== users.length) {
      throw new ProofFailure({ step: 'users', reason: 'mismatch', matched: count });
    }
    return count;
  });
  emit('users', { inserted: matched });
}

const INSERT_FEATURES = `insert into feed_features (snapshot_id, item_key, user_id, arm, model_version, features, created_at)
select x.snapshot_id, x.item_key, x.user_id, 'rules', null, x.features::jsonb, x.created_at
from unnest($1::uuid[], $2::text[], $3::uuid[], $4::text[], $5::timestamptz[])
  as x(snapshot_id, item_key, user_id, features, created_at)`;

const INSERT_EVENTS = `insert into feed_events (user_id, snapshot_id, session_id, item_key, card_type, position, event, value,
                         explore, arm, model_version, platform, created_at)
select x.user_id, x.snapshot_id, x.session_id, x.item_key, x.card_type, x.position, x.event, null,
       x.explore, 'rules', null, x.platform, x.created_at
from unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::text[], $5::text[], $6::int[], $7::text[],
            $8::boolean[], $9::text[], $10::timestamptz[])
  as x(user_id, snapshot_id, session_id, item_key, card_type, position, event, explore, platform, created_at)`;

/** Rows `from` to `to - 1`, in batches of FEED_SCALE.batchRows, each batch one transaction. */
async function insertRows(
  pool: Pool,
  from: number,
  to: number,
  now: Date,
  idOf: ReadonlyMap<number, string>,
): Promise<void> {
  for (let start = from; start < to; start += FEED_SCALE.batchRows) {
    const end = Math.min(to, start + FEED_SCALE.batchRows);
    const features: [string[], string[], string[], string[], string[]] = [[], [], [], [], []];
    const events: [
      string[],
      string[],
      string[],
      string[],
      string[],
      number[],
      string[],
      boolean[],
      string[],
      string[],
    ] = [[], [], [], [], [], [], [], [], [], []];
    for (let index = start; index < end; index += 1) {
      const row = feedScaleRow(index, now);
      const userId = idOf.get(row.snapshot.userOrdinal);
      if (userId === undefined) {
        throw new ProofFailure({ step: 'feed-scale', reason: 'users_missing' });
      }
      features[0].push(row.snapshot.snapshotId);
      features[1].push(row.itemKey);
      features[2].push(userId);
      features[3].push(JSON.stringify(row.features));
      features[4].push(row.snapshot.createdAt.toISOString());
      const add = (event: string, at: Date): void => {
        events[0].push(userId);
        events[1].push(row.snapshot.snapshotId);
        events[2].push(row.snapshot.sessionId);
        events[3].push(row.itemKey);
        events[4].push(row.cardType);
        events[5].push(row.position);
        events[6].push(event);
        events[7].push(row.explore);
        events[8].push(row.snapshot.platform);
        events[9].push(at.toISOString());
      };
      add('impression', row.impressionAt);
      if (row.labels.open !== null) add('open', row.labels.open);
      if (row.labels.follow !== null) add('follow', row.labels.follow);
      if (row.labels.hide !== null) add('hide', row.labels.hide);
    }
    await inTransaction(pool, async (client) => {
      await client.query(INSERT_FEATURES, features);
      await client.query(INSERT_EVENTS, events);
    });
  }
}

function expectLine(impressions: number, now: Date): void {
  const { weeklyUsers } = expectedGateCounts(impressions, now);
  const passes = impressions >= FEED_GATE_IMPRESSIONS && weeklyUsers >= FEED_GATE_WEEKLY_USERS;
  emit('expect', {
    key: 'gate_feed_ranker_data',
    row: 'feed_ranker',
    impressions,
    weekly_users: weeklyUsers,
    passes: passes ? 1 : 0,
  });
}

async function runFeedScale(
  args: Extract<ProofDataArgs, { mode: 'feed-scale' }>,
  p: ProofEnv,
): Promise<void> {
  const n = args.impressions;
  const firstEnd = Math.min(n, FEED_GATE_IMPRESSIONS - 1);
  const pool = openPool(p);
  try {
    let now: Date;
    let idOf: Map<number, string>;
    if (args.part !== 'second') {
      currentStep = 'feed-scale';
      now = new Date();
      await assertFreshStack(pool);
      await deleteEarlierProofData(pool);
      currentStep = 'partitions';
      await ensurePartitions(pool, now);
      currentStep = 'users';
      const users = proofUserRows(now);
      await insertProofUsers(pool, users);
      idOf = new Map(users.map((u) => [u.ordinal, u.id]));
      currentStep = 'rows';
      await insertRows(pool, 0, firstEnd, now, idOf);
      if (args.part === 'first') {
        expectLine(n >= FEED_GATE_IMPRESSIONS ? FEED_GATE_IMPRESSIONS - 1 : n, now);
        return;
      }
    } else {
      currentStep = 'feed-scale';
      const found = await pool.query<{ id: string; handle: string; created_at: Date }>(
        `select id, handle, created_at from users where handle like $1 escape '\\' order by handle`,
        [PROOF_HANDLE_LIKE],
      );
      const first = found.rows[0];
      if (found.rows.length !== FEED_SCALE.users || first === undefined) {
        throw new ProofFailure({ step: 'feed-scale', reason: 'users_missing' });
      }
      now = proofNow(first.created_at);
      const expected = proofUserRows(now);
      if (expected.some((u, index) => found.rows[index]?.id !== u.id)) {
        throw new ProofFailure({ step: 'feed-scale', reason: 'users_mismatch' });
      }
      idOf = new Map(expected.map((u) => [u.ordinal, u.id]));
      const written = await pool.query(
        'select count(*)::int as n from feed_features where user_id = any($1::uuid[])',
        [expected.map((u) => u.id)],
      );
      if (countOf(written.rows, 'n') !== firstEnd) {
        throw new ProofFailure({ step: 'feed-scale', reason: 'part_one_missing' });
      }
    }
    currentStep = 'rows';
    await insertRows(pool, firstEnd, n, now, idOf);
    expectLine(n, now);
  } finally {
    await pool.end();
  }
}

// The bucket.

type Store = { client: S3Client; bucket: string };

function dataStore(p: ProofEnv): Store {
  return {
    client: createS3Client({
      endpoint: p.data.endpoint,
      region: p.data.region,
      accessKeyId: p.data.accessKeyId,
      secretAccessKey: p.data.secretAccessKey,
      forcePathStyle: p.data.forcePathStyle,
    }),
    bucket: p.data.bucket,
  };
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** An object of the bucket as UTF-8 text; null when the key does not exist. */
async function readText(store: Store, key: string): Promise<string | null> {
  try {
    const answer = await store.client.send(
      new GetObjectCommand({ Bucket: store.bucket, Key: key }),
    );
    return (await answer.Body?.transformToString('utf8')) ?? null;
  } catch (error) {
    const name = recordOf(error)?.name;
    if (name === 'NoSuchKey' || name === 'NotFound') {
      return null;
    }
    throw error;
  }
}

const LATEST_KEY = 'ml/latest.json';
const EXPORT_POLL_MS = 5_000;
const EXPORT_WAIT_MS = 30 * 60_000;

async function readPointer(store: Store): Promise<unknown> {
  const text = await readText(store, LATEST_KEY);
  return text === null ? null : parseJsonOrUndefined(text);
}

function exportIdOf(pointer: unknown): string | null {
  const id = recordOf(pointer)?.export_id;
  return typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) ? id : null;
}

async function runExport(p: ProofEnv): Promise<void> {
  currentStep = 'export';
  const store = dataStore(p);
  const before = exportIdOf(await readPointer(store));
  const boss = new PgBoss({
    connectionString: p.databaseUrl,
    supervise: false,
    schedule: false,
    migrate: false,
    max: 2,
    application_name: 'ml-proof-data',
  });
  boss.on('error', () => undefined);
  await boss.start();
  try {
    // A null answer means a run is already queued, which counts as sent.
    await createEnqueue(boss)('ml.export', {});
  } finally {
    await boss.stop({ graceful: true, timeout: 5_000 });
  }
  const started = Date.now();
  for (;;) {
    const pointer = await readPointer(store);
    const exportId = exportIdOf(pointer);
    if (exportId !== null && exportId !== before) {
      if (feedRowsOf(pointer) === null) {
        throw new ProofFailure({ step: 'export', reason: 'bad_pointer' });
      }
      emit('export', { export_id: exportId, seconds: Math.round((Date.now() - started) / 1000) });
      const files = recordOf(pointer)?.files;
      for (const file of Array.isArray(files) ? files : []) {
        const entry = recordOf(file);
        const name = entry?.name;
        const rows = entry?.rows;
        const bytes = entry?.bytes;
        if (typeof name === 'string' && typeof rows === 'number' && typeof bytes === 'number') {
          emit('export_file', { name, rows, bytes });
        }
      }
      return;
    }
    if (Date.now() - started >= EXPORT_WAIT_MS) {
      throw new ProofFailure({ step: 'export', reason: 'timeout' });
    }
    await delay(EXPORT_POLL_MS);
  }
}

const PARITY_TOLERANCE = 1e-9; // L-model-parity
const PARITY_ROWS = 200; // L-model-parity: the rows a parity file holds

function numberAt(value: unknown, path: readonly string[]): number | null {
  let node: unknown = value;
  for (const key of path) {
    node = recordOf(node)?.[key];
  }
  return typeof node === 'number' && Number.isFinite(node) ? node : null;
}

async function runParity(
  args: Extract<ProofDataArgs, { mode: 'parity' }>,
  p: ProofEnv,
): Promise<void> {
  currentStep = 'parity';
  const store = dataStore(p);
  let failed = false;
  for (const version of args.versions) {
    for (const name of args.names) {
      const prefix = `models/${name}/${version}/`;
      const [model, metrics, parity] = await Promise.all([
        readText(store, `${prefix}model.json`),
        readText(store, `${prefix}metrics.json`),
        readText(store, `${prefix}parity.json`),
      ]);
      const expected = expectedModel(name);
      if (model === null || metrics === null || parity === null || expected === null) {
        throw new ProofFailure({ step: 'parity', reason: 'missing', name, version });
      }
      if (expected.format === 'linear-v1') {
        if (!linearParityPasses(name, version, model, metrics, parity, expected)) {
          failed = true;
        }
        continue;
      }
      const report = parityReport(model, metrics, parity, expected);
      const m = parseJsonOrUndefined(metrics);
      const dataGate = recordOf(recordOf(m)?.gate)?.data_gate;
      const rounds = numberAt(m, ['params', 'num_boost_round']);
      const leaves = numberAt(m, ['params', 'num_leaves']);
      emit('parity', {
        name,
        version,
        bytes: report.bytes,
        trees: report.trees,
        min_leaves: report.minLeaves,
        max_leaves: report.maxLeaves,
        max_depth: report.maxDepth,
        rows: report.rows,
        max_raw_diff: report.maxRawDiff,
        max_prediction_diff: report.maxPredictionDiff,
        validate: report.validate ?? 'ok',
        rows_train: numberAt(m, ['rows', 'train']),
        rows_valid: numberAt(m, ['rows', 'valid']),
        valid_auc: numberAt(m, ['eval', 'valid_auc']),
        impressions: numberAt(m, ['gate', 'impressions']),
        weekly_users: numberAt(m, ['gate', 'weekly_users']),
        data_gate: dataGate === true,
      });
      if (
        report.validate !== null ||
        report.maxRawDiff > PARITY_TOLERANCE ||
        report.maxPredictionDiff > PARITY_TOLERANCE ||
        report.trees !== rounds ||
        leaves === null ||
        report.maxLeaves > leaves ||
        !(report.bytes < MODEL_MAX_BYTES)
      ) {
        failed = true;
      }
    }
  }
  if (failed) {
    throw new ProofFailure({ step: 'parity', reason: 'check_failed' });
  }
}

/** Prints the linear-v1 parity line (L-model-parity) and answers whether every check holds. */
function linearParityPasses(
  name: string,
  version: string,
  model: string,
  metrics: string,
  parity: string,
  expected: ExpectedModel,
): boolean {
  const report = linearParityReport(model, metrics, parity, expected);
  const m = parseJsonOrUndefined(metrics);
  const clampedValue = recordOf(recordOf(m)?.gate)?.clamped;
  const clamped = Array.isArray(clampedValue)
    ? clampedValue.filter((v): v is string => typeof v === 'string' && MODEL_NAME_PATTERN.test(v))
    : [];
  emit('parity', {
    name,
    version,
    format: 'linear-v1',
    bytes: report.bytes,
    features: report.features,
    rows: report.rows,
    max_raw_diff: report.maxRawDiff,
    max_prediction_diff: report.maxPredictionDiff,
    validate: report.validate ?? 'ok',
    rows_train: numberAt(m, ['rows', 'train']),
    rows_valid: numberAt(m, ['rows', 'valid']),
    logloss: numberAt(m, ['eval', 'logloss']),
    launch_logloss: numberAt(m, ['eval', 'launch_logloss']),
    clamped: clamped.length === 0 ? 'none' : clamped.join(','),
  });
  return (
    report.validate === null &&
    report.maxRawDiff <= PARITY_TOLERANCE &&
    report.maxPredictionDiff <= PARITY_TOLERANCE &&
    report.rows === PARITY_ROWS &&
    report.bytes < MODEL_MAX_BYTES &&
    (name !== EASE_CALIBRATION || report.features === EASE_WEIGHT_KEYS.length)
  );
}

const DELETE_BATCH = 1000; // DeleteObjects takes at most 1,000 keys

async function runClearModels(
  args: Extract<ProofDataArgs, { mode: 'clear-models' }>,
  p: ProofEnv,
): Promise<void> {
  currentStep = 'clear-models';
  const store = dataStore(p);
  for (const name of args.names) {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await store.client.send(
        new ListObjectsV2Command({
          Bucket: store.bucket,
          Prefix: `models/${name}/`,
          ContinuationToken: token,
        }),
      );
      for (const object of page.Contents ?? []) {
        if (object.Key !== undefined) {
          keys.push(object.Key);
        }
      }
      token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
    } while (token !== undefined);
    for (const batch of chunk(keys, DELETE_BATCH)) {
      const answer = await store.client.send(
        new DeleteObjectsCommand({
          Bucket: store.bucket,
          Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
        }),
      );
      if ((answer.Errors?.length ?? 0) > 0) {
        throw new ProofFailure({ step: 'clear-models', reason: 'delete_failed', name });
      }
    }
    emit('clear_models', { name, deleted: keys.length });
  }
}

// The phases.

type Role = 'model' | 'holdout' | 'personalize-off';
const PROBE_ADDRESS: Readonly<Record<Role, string>> = {
  model: '198.51.100.201',
  holdout: '198.51.100.202',
  'personalize-off': '198.51.100.203',
};
const CLIENT = 'ios/1.0.0';
/** E-FEED-01 builds at most once per 30 seconds for a user. */
const REBUILD_GAP_MS = 31_000;
const SWITCH_WAIT_SECONDS = 61;
const PHASE_EVENTS = 5;

type Answer = { status: number; body: unknown };

async function call(
  baseUrl: string,
  role: Role,
  method: 'GET' | 'POST',
  path: string,
  token: string | null,
  body?: unknown,
): Promise<Answer> {
  const headers: Record<string, string> = {
    'X-OS-Client': CLIENT,
    'x-real-ip': PROBE_ADDRESS[role],
  };
  if (token !== null) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    redirect: 'manual',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return { status: response.status, body: text === '' ? null : parseJsonOrUndefined(text) };
}

function stringOf(value: unknown, key: string, step: string): string {
  const field = recordOf(value)?.[key];
  if (typeof field !== 'string' || field === '') {
    throw new ProofFailure({ step, reason: `no_${key}` });
  }
  return field;
}

function expectStatus(answer: Answer, status: number, step: string): void {
  if (answer.status === 429) {
    throw new ProofFailure({ step, reason: 'rate_limited' });
  }
  if (answer.status !== status) {
    throw new ProofFailure({ step, reason: 'http', status: answer.status });
  }
}

/** E-AUTH-01, the development mailbox (E-AUTH-11) and E-AUTH-02. Sends no signup details. */
async function signInByMailbox(baseUrl: string, role: Role, email: string): Promise<string> {
  const step = 'sign-in';
  const start = await call(baseUrl, role, 'POST', '/v1/auth/email/start', null, { email });
  expectStatus(start, 200, step);
  const pendingToken = stringOf(start.body, 'pendingToken', step);
  const mailbox = await call(baseUrl, role, 'POST', '/v1/dev/mailbox', null, { to: email });
  expectStatus(mailbox, 200, step);
  const code = stringOf(mailbox.body, 'code', step);
  const verified = await call(baseUrl, role, 'POST', '/v1/auth/email/verify', null, {
    pendingToken,
    code,
  });
  if (verified.status === 422) {
    // No such account behind this API: it is not the guarded database (signup_details_required).
    throw new ProofFailure({ step: 'guard', reason: 'api_database_mismatch' }, 2);
  }
  expectStatus(verified, 200, step);
  return stringOf(verified.body, 'token', step);
}

/** The probe's stored session when the API still knows it, else a new sign-in kept with mode 0600. */
async function probeSession(
  baseUrl: string,
  dir: string,
  role: Role,
  probe: ProbeCandidate,
): Promise<string> {
  const file = join(dir, `${role}.token`);
  if (existsSync(file)) {
    const token = readFileSync(file, 'utf8').trim();
    const me = await call(baseUrl, role, 'GET', '/v1/me', token);
    if (me.status === 200) {
      if (recordOf(me.body)?.id !== probe.id) {
        throw new ProofFailure({ step: 'guard', reason: 'api_database_mismatch' }, 2);
      }
      return token;
    }
    if (me.status === 429) {
      throw new ProofFailure({ step: 'sign-in', reason: 'rate_limited' });
    }
  }
  const token = await signInByMailbox(baseUrl, role, `${probe.handle}@example.test`);
  writeFileSync(file, token, { mode: 0o600 });
  chmodSync(file, 0o600);
  return token;
}

type ModelRow = {
  name: string;
  version: string;
  status: string;
  activated_at: Date | null;
  retired_at: Date | null;
};

type ProbeRow = {
  id: string;
  handle: string;
  personalize: boolean;
  status: string;
  has_location: boolean;
};

function candidates(rows: readonly ProbeRow[]): ProbeCandidate[] {
  return rows.map((row) => ({
    id: row.id,
    handle: row.handle,
    personalize: row.personalize,
    hasLocation: row.has_location,
    status: row.status,
  }));
}

type Built = {
  snapshotId: string;
  items: { position: number; key: string }[];
  arm: string;
  modelVersion: string | null;
  logFeatures: boolean;
  createdAt: Date;
};

/** A new snapshot of the probe (E-FEED-01 with refresh) and its stored row. */
async function buildSnapshot(
  pool: Pool,
  baseUrl: string,
  dir: string,
  role: Role,
  token: string,
  phase: FeedPhase,
): Promise<Built> {
  const builtFile = join(dir, `${role}.built`);
  if (existsSync(builtFile)) {
    const last = Number(readFileSync(builtFile, 'utf8').trim());
    const wait = Number.isFinite(last) ? last + REBUILD_GAP_MS - Date.now() : 0;
    if (wait > 0) {
      await delay(wait);
    }
  }
  const page = await call(baseUrl, role, 'GET', '/v1/feed?refresh=1', token);
  expectStatus(page, 200, phase);
  writeFileSync(builtFile, String(Date.now()), { mode: 0o600 });
  const snapshotId = stringOf(page.body, 'snapshotId', phase);
  const rawItems = recordOf(page.body)?.items;
  const items: { position: number; key: string }[] = [];
  for (const item of Array.isArray(rawItems) ? rawItems : []) {
    const entry = recordOf(item);
    if (typeof entry?.position === 'number' && typeof entry.key === 'string') {
      items.push({ position: entry.position, key: entry.key });
    }
  }
  const stored = await pool.query<{
    arm: string;
    model_version: string | null;
    log_features: boolean;
    created_at: Date;
  }>('select arm, model_version, log_features, created_at from feed_snapshots where id = $1', [
    snapshotId,
  ]);
  const row = stored.rows[0];
  if (row === undefined) {
    throw new ProofFailure({ step: phase, reason: 'snapshot_missing' });
  }
  return {
    snapshotId,
    items,
    arm: row.arm,
    modelVersion: row.model_version,
    logFeatures: row.log_features,
    createdAt: row.created_at,
  };
}

async function sendPhaseEvents(
  pool: Pool,
  baseUrl: string,
  token: string,
  built: Built,
  expected: ArmState,
  phase: FeedPhase,
): Promise<{ events: number; featuresLogged: boolean }> {
  const shown = [...built.items].sort((a, b) => a.position - b.position).slice(0, PHASE_EVENTS);
  const first = shown[0];
  if (first === undefined) {
    throw new ProofFailure({ step: phase, reason: 'no_items' });
  }
  const events = [
    ...shown.map((item) => ({
      snapshotId: built.snapshotId,
      position: item.position,
      itemKey: item.key,
      event: 'impression',
      value: null,
    })),
    {
      snapshotId: built.snapshotId,
      position: first.position,
      itemKey: first.key,
      event: 'open',
      value: null,
    },
  ];
  const answer = await call(baseUrl, 'model', 'POST', '/v1/feed/events', token, {
    sessionId: newId(),
    events,
  });
  expectStatus(answer, 200, phase);
  if (recordOf(answer.body)?.dropped !== 0) {
    throw new ProofFailure({ step: phase, reason: 'events_dropped' });
  }
  const stored = await pool.query<{ arm: string | null; model_version: string | null; n: number }>(
    `select arm, model_version, count(*)::int as n from feed_events where snapshot_id = $1 group by 1, 2`,
    [built.snapshotId],
  );
  const only = stored.rows[0];
  if (
    stored.rows.length !== 1 ||
    only === undefined ||
    !armMatches(expected, { arm: only.arm ?? '', modelVersion: only.model_version }) ||
    only.n !== events.length
  ) {
    throw new ProofFailure({ step: phase, reason: 'events_arm_mismatch' });
  }
  if (built.logFeatures) {
    const logged = await pool.query<{ arm: string; model_version: string | null }>(
      'select distinct arm, model_version from feed_features where snapshot_id = $1',
      [built.snapshotId],
    );
    const pair = logged.rows[0];
    if (
      logged.rows.length !== 1 ||
      pair === undefined ||
      !armMatches(expected, { arm: pair.arm, modelVersion: pair.model_version })
    ) {
      throw new ProofFailure({ step: phase, reason: 'features_arm_mismatch' });
    }
  }
  return { events: events.length, featuresLogged: built.logFeatures };
}

async function runFeedPhase(
  args: Extract<ProofDataArgs, { mode: 'feed-phase' }>,
  p: ProofEnv,
): Promise<void> {
  const { phase, v1, v2, sessionsDir } = args;
  currentStep = phase;
  if (!existsSync(sessionsDir)) {
    mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });
  }
  const pool = openPool(p);
  try {
    const six = await pool.query<{ has_model: boolean }>(
      `select id, name, version, status, (model is not null) as has_model from model_versions
       where name = any($1::text[]) and version = any($2::text[])`,
      [[...FEED_RANKER_MODELS], [v1, v2]],
    );
    if (
      six.rows.length !== FEED_RANKER_MODELS.length * 2 ||
      six.rows.some((row) => !row.has_model)
    ) {
      throw new ProofFailure({ step: 'feed-phase', reason: 'missing_versions' });
    }

    const state = await pool.query<ModelRow>(
      `select name, version, status, activated_at, retired_at from model_versions
       where name = any($1::text[])`,
      [[...FEED_RANKER_MODELS]],
    );
    const want = expectedActive(phase, v1, v2);
    for (const name of FEED_RANKER_MODELS) {
      const active = state.rows.find((row) => row.name === name && row.status === 'active');
      if ((active?.version ?? null) !== want) {
        throw new ProofFailure({
          step: phase,
          reason: 'active_mismatch',
          name,
          active: active?.version ?? 'none',
        });
      }
    }
    const times: ModelRowTimes[] = state.rows.map((row) => ({
      status: row.status,
      activatedAt: row.activated_at,
      retiredAt: row.retired_at,
    }));
    let tChange = changeTime(phase, times);
    if (phase === 'baseline') {
      const recent = await pool.query<{ at: Date | null }>(
        `select max(retired_at) as at from model_versions
         where name = any($1::text[]) and retired_at > now() - interval '61 seconds'`,
        [[...FEED_RANKER_MODELS]],
      );
      tChange = recent.rows[0]?.at ?? null;
    }

    currentStep = 'probes';
    const probeColumns = `select u.id, u.handle, u.personalize, u.status,
        exists (select 1 from user_districts d where d.user_id = u.id) as has_location from users u`;
    const seed = await pool.query<ProbeRow>(
      `${probeColumns} where u.handle ~ '^seed_user_[0-9]{2}$' order by u.handle`,
    );
    const proof = await pool.query<ProbeRow>(
      `${probeColumns} where u.handle like $1 escape '\\' order by u.handle`,
      [PROOF_HANDLE_LIKE],
    );
    const probes = chooseProbes(candidates(seed.rows), candidates(proof.rows));
    const modelToken = await probeSession(p.baseUrl, sessionsDir, 'model', probes.model);
    // The other half of the guard: the API on the base URL serves the guarded database.
    const me = await call(p.baseUrl, 'model', 'GET', '/v1/me', modelToken);
    if (me.status !== 200 || recordOf(me.body)?.id !== probes.model.id) {
      throw new ProofFailure({ step: 'guard', reason: 'api_database_mismatch' }, 2);
    }
    const others = phase === 'baseline' || phase === 'activate_v1' || phase === 'activate_v2';
    const holdoutToken = others
      ? await probeSession(p.baseUrl, sessionsDir, 'holdout', probes.holdout)
      : null;
    const offToken = others
      ? await probeSession(p.baseUrl, sessionsDir, 'personalize-off', probes.personalizeOff)
      : null;
    emit('probes', { holdout_source: probes.holdoutSource });

    currentStep = phase;
    if (tChange !== null) {
      // The database's clock on both sides; one millisecond more covers the microseconds a Date drops.
      const until = new Date(tChange.getTime() + 1);
      for (;;) {
        const ready = await pool.query<{ ready: boolean }>(
          `select now() >= $1::timestamptz + interval '${String(SWITCH_WAIT_SECONDS)} seconds' as ready`,
          [until.toISOString()],
        );
        if (ready.rows[0]?.ready === true) {
          break;
        }
        await delay(1000);
      }
    }

    const expected: ArmState =
      want === null
        ? { arm: 'rules', modelVersion: null }
        : { arm: 'model', modelVersion: rankerVersionString(want) };
    const rules: ArmState = { arm: 'rules', modelVersion: null };
    const built = await buildSnapshot(pool, p.baseUrl, sessionsDir, 'model', modelToken, phase);
    if (!armMatches(expected, built)) {
      throw new ProofFailure({
        step: phase,
        reason: 'arm_mismatch',
        probe: 'model',
        arm: built.arm,
      });
    }
    let events = 0;
    let featuresLogged = built.logFeatures;
    if (phase === 'activate_v1' || phase === 'activate_v2') {
      const sent = await sendPhaseEvents(pool, p.baseUrl, modelToken, built, expected, phase);
      events = sent.events;
      featuresLogged = sent.featuresLogged;
    }
    let holdout = 'skipped';
    let personalizeOff = 'skipped';
    if (holdoutToken !== null && offToken !== null) {
      const h = await buildSnapshot(pool, p.baseUrl, sessionsDir, 'holdout', holdoutToken, phase);
      if (!armMatches(rules, h)) {
        throw new ProofFailure({
          step: phase,
          reason: 'arm_mismatch',
          probe: 'holdout',
          arm: h.arm,
        });
      }
      holdout = h.arm;
      const o = await buildSnapshot(
        pool,
        p.baseUrl,
        sessionsDir,
        'personalize-off',
        offToken,
        phase,
      );
      if (!armMatches(rules, o)) {
        throw new ProofFailure({
          step: phase,
          reason: 'arm_mismatch',
          probe: 'personalize-off',
          arm: o.arm,
        });
      }
      personalizeOff = o.arm;
    }
    const switchSeconds =
      phase === 'baseline' || tChange === null
        ? null
        : Math.round((built.createdAt.getTime() - tChange.getTime()) / 100) / 10;
    emit('phase', {
      name: phase,
      expect: expected.arm,
      version: want,
      switch_seconds: switchSeconds,
      holdout,
      personalize_off: personalizeOff,
      events,
      features_logged: featuresLogged,
    });
    if (phase === 'deactivate') {
      emit('done', { phases: FEED_PHASES.length });
    }
  } finally {
    await pool.end();
  }
}

// ---------------------------------------------------------------------------------------------
// The Ease calibration proof: the modes.

const SCORE_POLL_MS = 5_000;
const SCORE_SEND_TRIES = 60;
const SCORE_TIMEOUT_MS = 600_000;
const MANUAL_SCORE = { scope: 'all', reason: 'manual' } as const;

function openBoss(p: ProofEnv): PgBoss {
  const boss = new PgBoss({
    connectionString: p.databaseUrl,
    supervise: false,
    schedule: false,
    migrate: false,
    max: 2,
    application_name: 'ml-proof-data',
  });
  boss.on('error', () => undefined);
  return boss;
}

type ScoreJob = { id: string; state: string; startedOn: Date; completedOn: Date | null };

async function finishedScoreJob(
  boss: PgBoss,
  id: string,
  started: number,
  timeoutMs: number,
): Promise<ScoreJob> {
  for (;;) {
    // pg-boss 12 marks getJobById deprecated in favour of findJobs with an id.
    const [job] = await boss.findJobs('score.offices', { id });
    if (job?.state === 'completed') {
      return job;
    }
    if (job === undefined || job.state === 'failed' || job.state === 'cancelled') {
      throw new ProofFailure({ step: 'score', reason: 'score_failed' });
    }
    if (Date.now() - started >= timeoutMs) {
      throw new ProofFailure({ step: 'score', reason: 'score_timeout' });
    }
    await delay(SCORE_POLL_MS);
  }
}

/**
 * Runs J-score.offices over every office once and waits for it. A send the stately queue drops is
 * sent again; a job that found the civic lock held re-sends itself and scores nothing, so the later
 * job is waited for too and counted as a deferral.
 */
export async function runScoreOffices(
  boss: PgBoss,
  timeoutMs: number,
): Promise<{ durationMs: number; deferrals: number }> {
  const started = Date.now();
  const enqueue = createEnqueue(boss);
  let sent: string | null = null;
  for (let attempt = 0; sent === null; attempt += 1) {
    sent = await enqueue('score.offices', MANUAL_SCORE, { singletonKey: 'score-all' });
    if (sent === null) {
      if (attempt + 1 >= SCORE_SEND_TRIES || Date.now() - started >= timeoutMs) {
        throw new ProofFailure({ step: 'score', reason: 'score_timeout' });
      }
      await delay(SCORE_POLL_MS);
    }
  }
  let id: string = sent;
  let deferrals = 0;
  for (;;) {
    const current = id;
    const job: ScoreJob = await finishedScoreJob(boss, current, started, timeoutMs);
    const jobs = await boss.findJobs('score.offices', { data: MANUAL_SCORE });
    const later = jobs
      .filter((j) => j.id !== current && j.createdOn.getTime() >= job.startedOn.getTime())
      .sort((a, b) => a.createdOn.getTime() - b.createdOn.getTime());
    const next = later[0];
    if (next === undefined) {
      const durationMs = (job.completedOn ?? new Date()).getTime() - job.startedOn.getTime();
      emit('score_run', { duration_ms: durationMs, deferrals });
      return { durationMs, deferrals };
    }
    deferrals += 1;
    id = next.id;
  }
}

async function withBoss<T>(p: ProofEnv, body: (boss: PgBoss) => Promise<T>): Promise<T> {
  const boss = openBoss(p);
  await boss.start();
  try {
    return await body(boss);
  } finally {
    await boss.stop({ graceful: true, timeout: 5_000 });
  }
}

const ROWS_PER_INSERT = 1000;

function fourDigits(n: number): string {
  return String(n).padStart(4, '0');
}

function personNames(person: EaseProofPerson): { sourceKey: string; slug: string; name: string } {
  const n = fourDigits(person.ordinal);
  const title = person.role === 'holder' ? 'Holder' : 'Newcomer';
  return {
    sourceKey: `proof:ease:${person.role}:${n}`,
    slug: `fixture-ease-${person.role}-${n}`,
    name: `Fixture Ease ${title} ${n}`,
  };
}

/** One `insert ... select ... from unnest(...)` per chunk of at most 1,000 rows. */
async function insertUnnest(
  client: Client,
  head: string,
  types: readonly string[],
  rows: readonly (readonly unknown[])[],
): Promise<void> {
  for (const part of chunk([...rows], ROWS_PER_INSERT)) {
    const columns = types.map((_, c) => part.map((row) => row[c]));
    const params = types.map((type, c) => `$${String(c + 1)}::${type}[]`).join(', ');
    await client.query(`${head} select * from unnest(${params})`, columns);
  }
}

async function insertEasePlan(pool: Pool, plan: EaseProofPlan): Promise<void> {
  const byId = new Map(plan.people.map((person) => [person.id, person]));
  await inTransaction(pool, async (client) => {
    await insertUnnest(
      client,
      'insert into people (id, source_key, slug, name)',
      ['uuid', 'text', 'text', 'text'],
      plan.people.map((person) => {
        const names = personNames(person);
        return [person.id, names.sourceKey, names.slug, names.name];
      }),
    );
    await insertUnnest(
      client,
      'insert into officeholders (id, source_key, office_id, person_id, since, until)',
      ['uuid', 'text', 'uuid', 'uuid', 'date', 'date'],
      plan.people
        .filter((person) => person.role === 'holder')
        .map((person) => [
          newId(),
          `proof:ease:holder:${person.officeId}`,
          person.officeId,
          person.id,
          EASE_PROOF_HOLDER_SINCE,
          EASE_PROOF_HOLDER_UNTIL,
        ]),
    );
    await insertUnnest(
      client,
      `insert into elections (id, source_key, office_id, election_date, kind, filing_opens,
         filing_deadline, turnout_class)`,
      ['uuid', 'text', 'uuid', 'date', 'text', 'date', 'date', 'text'],
      plan.elections.map((e) => [
        e.electionId,
        e.sourceKey,
        e.officeId,
        e.date,
        'general',
        e.filingOpens,
        e.filingDeadline,
        e.turnoutClass,
      ]),
    );
    await insertUnnest(
      client,
      `insert into results (id, source_key, office_id, election_id, election_date, kind,
         turnout_class, total_votes, winner_votes, margin_votes, contested, certified)`,
      ['uuid', 'text', 'uuid', 'uuid', 'date', 'text', 'text', 'int', 'int', 'int', 'bool', 'bool'],
      plan.elections.map((e) => [
        newId(),
        e.sourceKey,
        e.officeId,
        e.electionId,
        e.date,
        'general',
        e.turnoutClass,
        e.totalVotes,
        e.winnerVotes,
        e.marginVotes,
        true,
        true,
      ]),
    );
    await insertUnnest(
      client,
      `insert into candidacies (id, filing_key, source, person_id, election_id, status,
         status_history, raw_name)`,
      ['uuid', 'text', 'text', 'uuid', 'uuid', 'text', 'jsonb', 'text'],
      plan.elections.map((e) => {
        const winner = byId.get(e.winnerPersonId);
        if (winner === undefined) {
          throw new ProofFailure({ step: 'ease', reason: 'bad_plan' });
        }
        return [
          newId(),
          e.sourceKey,
          'proof',
          e.winnerPersonId,
          e.electionId,
          'won',
          '[]',
          personNames(winner).name,
        ];
      }),
    );
    await insertUnnest(
      client,
      `insert into office_score_snapshots (office_id, election_id, taken_on, ease, ease_inputs,
         votes_to_win)`,
      ['uuid', 'uuid', 'date', 'numeric', 'jsonb', 'int'],
      plan.elections.map((e) => [
        e.officeId,
        e.electionId,
        e.filingDeadline,
        e.ease,
        JSON.stringify(e.inputs),
        e.votesToWin,
      ]),
    );
  });
}

function writeState(path: string, state: EaseProofState): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}

function readState(path: string): EaseProofState {
  const value = recordOf(
    existsSync(path) ? parseJsonOrUndefined(readFileSync(path, 'utf8')) : null,
  );
  const stable = value?.stable;
  if (
    value?.format !== 'ease-proof-state-v1' ||
    !(stable === null || Array.isArray(stable)) ||
    typeof value.offices !== 'number'
  ) {
    throw new ProofFailure({ step: currentStep, reason: 'state_invalid' });
  }
  return value as EaseProofState;
}

async function runEase(args: Extract<ProofDataArgs, { mode: 'ease' }>, p: ProofEnv): Promise<void> {
  currentStep = 'ease';
  const pool = openPool(p);
  let plan: EaseProofPlan;
  try {
    const seeded = await pool.query(
      `select count(*)::int as n from results where source_key like 'proof:ease:%'`,
    );
    if (countOf(seeded.rows, 'n') > 0) {
      throw new ProofFailure({ step: 'ease', reason: 'already_seeded' });
    }
    // index: offices_pkey; results_contest_key and elections_contest_key by their office_id prefix
    const found = await pool.query<{ id: string; slug: string }>(
      `select o.id, o.slug from offices o
       where o.retired_at is null and o.placeholder = false
         and not exists (select 1 from results r where r.office_id = o.id)
         and not exists (select 1 from elections e where e.office_id = o.id
                           and e.election_date = any($1::date[]))
       order by o.id`,
      [EASE_PROOF_ELECTIONS.map((e) => e.date)],
    );
    const count = easeOfficeCount(found.rows.length);
    if ('error' in count) {
      throw new ProofFailure({
        step: 'ease',
        reason: count.error,
        needed: count.needed,
        available: found.rows.length,
      });
    }
    plan = planEaseProof(found.rows.slice(0, count.count), mulberry32(EASE_PROOF_SEED), newId);
    for (const e of plan.elections) {
      EaseInputsSchema.parse(e.inputs);
    }
    await insertEasePlan(pool, plan);
  } finally {
    await pool.end();
  }
  const newcomerWins = plan.elections.filter((e) => e.newcomer).length;
  emit('ease_data', {
    offices: EASE_PROOF_OFFICES,
    elections: plan.elections.length,
    newcomer_wins: newcomerWins,
    holder_wins: plan.elections.length - newcomerWins,
  });
  writeState(args.statePath, {
    format: 'ease-proof-state-v1',
    createdAt: new Date().toISOString(),
    offices: EASE_PROOF_OFFICES,
    elections: plan.elections.length,
    newcomerWins,
    stable: null,
  });
  await runExport(p);
  currentStep = 'ease';
  const files = recordOf(await readPointer(dataStore(p)))?.files;
  const entry = (Array.isArray(files) ? files : [])
    .map(recordOf)
    .find((file) => file?.name === 'ease.ndjson.gz');
  const rows = typeof entry?.rows === 'number' ? entry.rows : 0;
  const needed = EASE_PROOF_OFFICES * EASE_PROOF_ELECTIONS.length;
  emit('ease_export', { ease_rows: rows, needed });
  if (rows < needed) {
    throw new ProofFailure({ step: 'ease', reason: 'export_short' });
  }
}

/** An object of the bucket as bytes; null when the key does not exist. */
async function readBytes(store: Store, key: string): Promise<Uint8Array | null> {
  try {
    const answer = await store.client.send(
      new GetObjectCommand({ Bucket: store.bucket, Key: key }),
    );
    return (await answer.Body?.transformToByteArray()) ?? null;
  } catch (error) {
    const name = recordOf(error)?.name;
    if (name === 'NoSuchKey' || name === 'NotFound') {
      return null;
    }
    throw error;
  }
}

async function runEaseFiles(
  args: Extract<ProofDataArgs, { mode: 'ease-files' }>,
  p: ProofEnv,
): Promise<void> {
  currentStep = 'ease_files';
  const store = dataStore(p);
  const prefix = `models/${EASE_CALIBRATION}/${args.version}/`;
  const [model, metrics] = await Promise.all([
    readBytes(store, `${prefix}model.json`),
    readBytes(store, `${prefix}metrics.json`),
  ]);
  if (model === null || metrics === null) {
    throw new ProofFailure({ step: 'ease_files', reason: 'missing' });
  }
  mkdirSync(args.outDir, { recursive: true });
  writeFileSync(join(args.outDir, 'model.json'), model);
  writeFileSync(join(args.outDir, 'metrics.json'), metrics);
  emit('ease_files', {
    version: args.version,
    model_bytes: model.byteLength,
    metrics_bytes: metrics.byteLength,
  });
}

const FIXTURE_TOLERANCE = 1e-9;

function runEaseCompare(args: Extract<ProofDataArgs, { mode: 'ease-compare' }>): void {
  currentStep = 'compare';
  const before = EASE_WEIGHTS;
  let after: EaseWeights;
  try {
    after = EaseWeightsSchema.parse(JSON.parse(readFileSync(args.weightsPath, 'utf8')));
  } catch {
    throw new ProofFailure({ step: 'compare', reason: 'weights_invalid' });
  }
  const lines = easeFixtureComparison(before, after);
  if (before.version === EASE_LAUNCH_VERSION) {
    for (const [index, line] of lines.entries()) {
      const fixture = EASE_PROOF_FIXTURES[index];
      if (
        fixture === undefined ||
        Math.abs(line.beforeZ - fixture.launchZ) > FIXTURE_TOLERANCE ||
        line.beforeEase !== fixture.launchEase
      ) {
        throw new ProofFailure({ step: 'compare', reason: 'fixture_mismatch', name: line.name });
      }
    }
  }
  for (const line of lines) {
    emit('ease_fixture', {
      name: line.name,
      before_version: before.version,
      before_z: line.beforeZ,
      before_ease: line.beforeEase,
      after_version: after.version,
      after_z: line.afterZ,
      after_ease: line.afterEase,
    });
  }
}

async function activeEaseRows(pool: Pool): Promise<number> {
  const result = await pool.query(
    `select count(*)::int as n from model_versions where name = $1 and status = 'active'`,
    [EASE_CALIBRATION],
  );
  return countOf(result.rows, 'n');
}

type StableRow = { id: string; slug: string; ease: string | null; ease_inputs: unknown };

function easeNumber(value: string | number | null): number | null {
  return value === null ? null : Number(value);
}

async function runEaseCheck(
  args: Extract<ProofDataArgs, { mode: 'ease-check' }>,
  p: ProofEnv,
): Promise<void> {
  currentStep = 'ease_check';
  const state = readState(args.statePath);
  const pool = openPool(p);
  try {
    const active = await activeEaseRows(pool);
    if (args.phase === 'before') {
      if (active > 0) {
        throw new ProofFailure({ step: 'ease_check', reason: 'ease_model_active' });
      }
      await withBoss(p, (boss) => runScoreOffices(boss, SCORE_TIMEOUT_MS));
      currentStep = 'ease_check';
      const { from, to } = easeStableWindow(new Date().toISOString().slice(0, 10));
      // index: offices_pkey; elections_contest_key by office_id; filing_tracks_track_key by election_id
      const found = await pool.query<StableRow>(
        `select o.id, o.slug, o.ease, o.ease_inputs from offices o
         where o.retired_at is null and o.placeholder = false and o.ease is not null
           and not exists (
             select 1 from elections e
             where e.office_id = o.id and e.retired_at is null
               and (e.election_date between $1::date and $2::date
                 or e.filing_deadline between $1::date and $2::date
                 or e.filing_opens between $1::date and $2::date
                 or exists (select 1 from filing_tracks t where t.election_id = e.id
                              and (t.opens_on between $1::date and $2::date
                                or t.closes_on between $1::date and $2::date))))
         order by o.id
         limit 200`,
        [from, to],
      );
      if (found.rows.length === 0) {
        throw new ProofFailure({ step: 'ease_check', reason: 'no_stable_office' });
      }
      writeState(args.statePath, {
        ...state,
        stable: found.rows.map((row) => ({
          officeId: row.id,
          slug: row.slug,
          ease: easeNumber(row.ease),
          easeInputs: row.ease_inputs,
        })),
      });
      emit('ease_before', { offices: found.rows.length });
      return;
    }
    const stable = state.stable;
    if (stable === null) {
      throw new ProofFailure({ step: 'ease_check', reason: 'no_before' });
    }
    if (active !== 1) {
      throw new ProofFailure({ step: 'ease_check', reason: 'ease_model_not_active' });
    }
    await withBoss(p, (boss) => runScoreOffices(boss, SCORE_TIMEOUT_MS));
    currentStep = 'ease_check';
    const found = await pool.query<StableRow>(
      `select o.id, o.slug, o.ease, o.ease_inputs from offices o where o.id = any($1::uuid[])`,
      [stable.map((row) => row.officeId)],
    );
    const now = new Map(found.rows.map((row) => [row.id, row]));
    let changed = 0;
    for (const before of stable) {
      const after = now.get(before.officeId);
      const fields: string[] = [];
      if (after === undefined || easeNumber(after.ease) !== before.ease) {
        fields.push('ease');
      }
      if (after === undefined || !isDeepStrictEqual(after.ease_inputs, before.easeInputs)) {
        fields.push('ease_inputs');
      }
      if (fields.length > 0) {
        changed += 1;
        emit('ease_changed', { office: before.slug, fields: fields.join(',') });
      }
    }
    if (changed > 0) {
      throw new ProofFailure({ step: 'ease_check', reason: 'ease_changed' });
    }
    emit('ease_inert', { offices: stable.length, changed: 0 });
  } finally {
    await pool.end();
  }
}

// ---------------------------------------------------------------------------------------------

export async function main(argv: readonly string[], env: Env = process.env): Promise<number> {
  try {
    const args = parseProofDataArgs(argv);
    const p = proofEnv(env, args.baseUrl);
    assertLocalProofTarget(p);
    currentStep = args.mode;
    switch (args.mode) {
      case 'feed-scale':
        await runFeedScale(args, p);
        break;
      case 'export':
        await runExport(p);
        break;
      case 'parity':
        await runParity(args, p);
        break;
      case 'feed-phase':
        await runFeedPhase(args, p);
        break;
      case 'clear-models':
        await runClearModels(args, p);
        break;
      case 'ease':
        await runEase(args, p);
        break;
      case 'ease-files':
        await runEaseFiles(args, p);
        break;
      case 'ease-compare':
        runEaseCompare(args);
        break;
      case 'ease-check':
        await runEaseCheck(args, p);
        break;
    }
    return 0;
  } catch (error) {
    if (error instanceof ProofGuardError || error instanceof ProofDataUsageError) {
      // Our own text, naming a flag or a variable and never a value.
      console.error(String(error));
      return 2;
    }
    if (error instanceof ProofFailure) {
      console.log(proofLine('failed', error.fields));
      return error.code;
    }
    // Only the class: a message could carry a value from the stack.
    const name =
      error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,59}$/.test(error.name)
        ? error.name
        : 'Error';
    console.log(proofLine('failed', { step: currentStep, reason: name }));
    return 1;
  }
}

const entry = process.argv[1];
if (entry !== undefined && realpathSync(entry) === fileURLToPath(import.meta.url)) {
  process.exit(await main(process.argv.slice(2)));
}
