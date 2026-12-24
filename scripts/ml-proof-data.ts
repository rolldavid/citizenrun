// The feed ranker's gate-scale proof, against the seeded end-to-end stack only (TC-24):
//   tsx scripts/ml-proof-data.ts --feed-scale [--impressions <n>] [--part first|second]
//   tsx scripts/ml-proof-data.ts --export
//   tsx scripts/ml-proof-data.ts --parity --versions <v>[,<v>...] [--names <a,b,c>]
//   tsx scripts/ml-proof-data.ts --feed-phase <phase> --v1 <v> --v2 <v> --sessions <dir>
//   tsx scripts/ml-proof-data.ts --clear-models [--names <a,b,c>]
//   tsx scripts/ml-proof-data.ts --votes --state <file>
//   tsx scripts/ml-proof-data.ts --votes-check --phase model|table --state <file>
//   tsx scripts/ml-proof-data.ts --score-timing --version <v>
//   tsx scripts/ml-proof-data.ts --ease --state <path>
//   tsx scripts/ml-proof-data.ts --ease-files --version <v> --out <ml/out/...>
//   tsx scripts/ml-proof-data.ts --ease-compare --weights <path>
//   tsx scripts/ml-proof-data.ts --ease-check --phase before|active --state <path>
//   tsx scripts/ml-proof-data.ts --matcher --part one|two [--decisions <n>]
//   tsx scripts/ml-proof-data.ts --matcher-replay --phase model|rules --state <path>
//   tsx scripts/ml-proof-data.ts --search
//   tsx scripts/ml-proof-data.ts --search-proof --phase baseline|active|deactivated --version <v> --state <path> --sessions <dir>
// Every mode takes --base-url (http://localhost:8080 or http://127.0.0.1:8080). The database, the
// data bucket and the base URL are checked before anything is opened: only citizenrun_e2e on this
// machine, the e2e-data bucket of the local store and the local API pass; --score-timing alone
// runs against citizenrun_standin on this machine instead, and writes no bucket.
// --feed-scale writes synthetic proof users (handles test_mlproof_*) and synthetic feature-logged
// impressions drawn from a fixed seed; nothing of it is real activity. --feed-phase checks the arm
// of new snapshots after a model change; the change itself is made by the admin proof script (D-801),
// and this file makes no admin call. --votes writes synthetic general results (source keys
// `proof:votes:*`) drawn from a fixed seed for offices that have none; they are not real turnout.
// --ease writes synthetic past general elections, certified results, won candidacies and score
// snapshots (keys proof:ease:*, names "Fixture Ease ...") drawn from a fixed seed; they describe no
// real election. --matcher writes synthetic decided filings (keys proof:matcher*) drawn from a
// fixed seed, and --matcher-replay writes the 24 name pairs of L-filing-match-decision as people,
// offices and one filings bundle of the state ZZ; the names are fixture names and no row describes
// a real filing or person. --search writes synthetic logged searches and clicks (queries
// "proof search topic <n>") drawn from a fixed seed; nobody typed them. --search-proof compares the
// searches of one seed user before, during and after a re-rank model is in service. Output is one
// `ml-proof.<event>` line per step, with counts, slugs, model names, versions, figures and phase
// names only, never a query (INV-08, CTL-33). Importing this file starts nothing.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import {
  createDb,
  createEnqueue,
  createPool,
  filingNameFromRaw,
  loadNicknamePairs,
  matchFilings,
  poolCandidates,
  readActiveMatcher,
  searchRerankFacts,
  toSearchRerankOffice,
} from '@citizenrun/db';
import type { Enqueue } from '@citizenrun/db';
import {
  AllowedFilingRowSchema,
  BFilingSchema,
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
  MATCHER_FEATURES,
  MATCHER_GATE_DECISIONS,
  MATCHER_MODEL_NAME,
  MODEL_MAX_BYTES,
  PARITY_ROWS,
  ParityFileSchema,
  SEARCH_RERANK_MODEL,
  SearchResultSchema,
  VOTES_MODEL_CODES,
  VOTES_MODEL_NAMES,
  civicId,
  compileGbdt,
  compileVotesModels,
  contestedLast,
  decideFilingMatch,
  easeFeatureValues,
  expectedModel,
  featureVector,
  filingKey,
  isHoldout,
  isRerankHoldout,
  linearPredict,
  linearRaw,
  matchFeatures,
  matcherProbability,
  middleConflict,
  nameKey,
  newId,
  nicknameHit,
  normaliseRawName,
  normalizeQuery,
  parseName,
  predict,
  predictRaw,
  recomputeEase,
  rerankBranch,
  searchLogRow,
  searchRerankFeatures,
  suffixConflict,
  targetElection,
  trigramSimilarity,
  validateModel,
  votesModelEstimate,
  votesModelFeatures,
} from '@citizenrun/shared';
import type {
  AllowedFilingRow,
  BFiling,
  CompiledVotesModels,
  EaseInputKey,
  EaseInputRow,
  EaseWeightKey,
  EaseWeights,
  ExpectedModel,
  GbdtNode,
  LinearModelFile,
  MatchCandidate,
  MatchDecision,
  MatchFeatures,
  ModelRejection,
  NicknamePairs,
  OfficeLevel,
  ScoringElection,
  Suffix,
  TurnoutClass,
  VotesModelEstimate,
} from '@citizenrun/shared';
import { createS3Client } from '@citizenrun/shared/storage';
import { PgBoss } from 'pg-boss';
import { z } from 'zod';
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

export const STANDIN_DATABASE = 'citizenrun_standin';

/** Throws ProofGuardError unless every target is the local seeded stack. */
export function assertLocalProofTarget(p: ProofEnv): void {
  assertLocalTarget(p, E2E_DATABASE);
}

/** Throws ProofGuardError unless DATABASE_URL names citizenrun_standin on a local host and the bucket settings are the seeded stack's. */
export function assertStandInTarget(p: ProofEnv): void {
  assertLocalTarget(p, STANDIN_DATABASE);
}

function assertLocalTarget(p: ProofEnv, databaseName: string): void {
  const database = localUrl(p.databaseUrl);
  // The driver lets a query name another host, so an address with one is refused.
  if (database === null || database.pathname !== `/${databaseName}` || database.search !== '') {
    throw new ProofGuardError(`DATABASE_URL must name ${databaseName} on localhost`);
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
  | { mode: 'votes'; statePath: string; baseUrl: string }
  | { mode: 'votes-check'; phase: VotesCheckPhase; statePath: string; baseUrl: string }
  | { mode: 'score-timing'; version: string; baseUrl: string }
  | { mode: 'ease'; statePath: string; baseUrl: string }
  | { mode: 'ease-files'; version: string; outDir: string; baseUrl: string }
  | { mode: 'ease-compare'; weightsPath: string; baseUrl: string }
  | { mode: 'ease-check'; phase: EaseCheckPhase; statePath: string; baseUrl: string }
  | { mode: 'matcher'; decisions: number; part: MatcherPart; baseUrl: string }
  | { mode: 'matcher-replay'; phase: ReplayPhase; statePath: string; baseUrl: string }
  | { mode: 'search'; baseUrl: string }
  | {
      mode: 'search-proof';
      phase: SearchPhase;
      version: string;
      statePath: string;
      sessionsDir: string;
      baseUrl: string;
    };

export type VotesCheckPhase = 'model' | 'table';
export type EaseCheckPhase = 'before' | 'active';
export type MatcherPart = 'one' | 'two';
export type ReplayPhase = 'model' | 'rules';
export type SearchPhase = 'baseline' | 'active' | 'deactivated';

type Mode = ProofDataArgs['mode'];

const MODE_FLAGS: Readonly<Record<string, Mode>> = {
  '--feed-scale': 'feed-scale',
  '--export': 'export',
  '--parity': 'parity',
  '--feed-phase': 'feed-phase',
  '--clear-models': 'clear-models',
  '--votes': 'votes',
  '--votes-check': 'votes-check',
  '--score-timing': 'score-timing',
  '--ease': 'ease',
  '--ease-files': 'ease-files',
  '--ease-compare': 'ease-compare',
  '--ease-check': 'ease-check',
  '--matcher': 'matcher',
  '--matcher-replay': 'matcher-replay',
  '--search': 'search',
  '--search-proof': 'search-proof',
};
/** The options each mode takes, besides --base-url. */
const MODE_OPTIONS: Readonly<Record<Mode, readonly string[]>> = {
  'feed-scale': ['--impressions', '--part'],
  export: [],
  parity: ['--versions', '--names'],
  'feed-phase': ['--v1', '--v2', '--sessions'],
  'clear-models': ['--names'],
  votes: ['--state'],
  'votes-check': ['--phase', '--state'],
  'score-timing': ['--version'],
  ease: ['--state'],
  'ease-files': ['--version', '--out'],
  'ease-compare': ['--weights'],
  'ease-check': ['--phase', '--state'],
  matcher: ['--decisions', '--part'],
  'matcher-replay': ['--phase', '--state'],
  search: [],
  'search-proof': ['--phase', '--version', '--state', '--sessions'],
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
  '--phase',
  '--version',
  '--out',
  '--weights',
  '--decisions',
]);
// L-gbdt-format: YYYYMMDD and seven hex of the commit.
const VERSION_PATTERN = /^[0-9]{8}-[0-9a-f]{7}$/;
// J-models.poll's model name.
const MODEL_NAME_PATTERN = /^[a-z][a-z0-9_]{0,39}$/;
const MAX_PARITY_VERSIONS = 4;
const VOTES_MODELS: readonly string[] = [
  VOTES_MODEL_NAMES.point,
  VOTES_MODEL_NAMES.q10,
  VOTES_MODEL_NAMES.q90,
];
const EASE_CALIBRATION = 'ease_calibration'; // L-ease-calibration
/** The names --parity --names takes: one group, whole or in part (votes names per L-votes-model). */
export const PARITY_NAME_GROUPS: readonly (readonly string[])[] = [
  FEED_RANKER_MODELS,
  VOTES_MODELS,
  [EASE_CALIBRATION],
  [MATCHER_MODEL_NAME],
  [SEARCH_RERANK_MODEL],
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
      '--names must be feed models, votes models, ease_calibration, filing_matcher or search_rerank, each once and of one group',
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
      'one of --feed-scale, --export, --parity, --feed-phase, --clear-models, --votes, --votes-check, --score-timing, --ease, --ease-files, --ease-compare, --ease-check, --matcher, --matcher-replay, --search or --search-proof is required',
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
    case 'votes':
      return { mode, statePath: requireValue(values, '--state'), baseUrl };
    case 'votes-check': {
      const phase = requireValue(values, '--phase');
      if (phase !== 'model' && phase !== 'table') {
        throw new ProofDataUsageError('--phase must be model or table');
      }
      return { mode, phase, statePath: requireValue(values, '--state'), baseUrl };
    }
    case 'score-timing': {
      const version = requireValue(values, '--version');
      if (!VERSION_PATTERN.test(version)) {
        throw new ProofDataUsageError('--version must be a version like YYYYMMDD-abcdef0');
      }
      return { mode, version, baseUrl };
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
    case 'matcher': {
      const part = requireValue(values, '--part');
      if (part !== 'one' && part !== 'two') {
        throw new ProofDataUsageError('--part must be one or two');
      }
      const raw = values.get('--decisions');
      let decisions: number = MATCHER_PROOF.defaultDecisions;
      if (raw !== undefined) {
        decisions = /^[0-9]{1,4}$/.test(raw) ? Number(raw) : Number.NaN;
        if (!(decisions >= 1 && decisions <= MATCHER_PROOF.maxDecisions)) {
          throw new ProofDataUsageError(
            `--decisions must be an integer from 1 to ${String(MATCHER_PROOF.maxDecisions)}`,
          );
        }
      }
      return { mode, decisions, part, baseUrl };
    }
    case 'matcher-replay': {
      const phase = requireValue(values, '--phase');
      if (phase !== 'model' && phase !== 'rules') {
        throw new ProofDataUsageError('--phase must be model or rules');
      }
      return { mode, phase, statePath: resolve(requireValue(values, '--state')), baseUrl };
    }
    case 'search':
      return { mode, baseUrl };
    case 'search-proof': {
      const phase = requireValue(values, '--phase');
      if (phase !== 'baseline' && phase !== 'active' && phase !== 'deactivated') {
        throw new ProofDataUsageError('--phase must be baseline, active or deactivated');
      }
      const version = versionValue(requireValue(values, '--version'), '--version');
      const statePath = resolve(requireValue(values, '--state'));
      if (!isOutsideRoot(repoRoot(), statePath)) {
        throw new ProofDataUsageError('--state must be a file outside the repository');
      }
      const sessionsDir = resolve(requireValue(values, '--sessions'));
      if (!isOutsideRoot(repoRoot(), sessionsDir)) {
        throw new ProofDataUsageError('--sessions must be a folder outside the repository');
      }
      return { mode, phase, version, statePath, sessionsDir, baseUrl };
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

// ---------------------------------------------------------------------------------------------
// The votes-to-win proof: pure parts.

export const VOTES_PROOF_SEED = 20270301;
/** At least 50 offices, so at least 150 lines. */
export const VOTES_PROOF_MIN_OFFICES = 50;
/** Offices kept without results, to show the model. */
export const VOTES_PROOF_TARGETS = 10;
export const VOTES_PROOF_ELECTIONS = [
  { date: '2020-11-03', turnoutClass: 'presidential_general', factor: 1.0 },
  { date: '2022-11-08', turnoutClass: 'midterm_general', factor: 0.8 },
  { date: '2024-11-05', turnoutClass: 'presidential_general', factor: 1.0 },
] as const satisfies readonly { date: string; turnoutClass: TurnoutClass; factor: number }[];
/** Offices of `withResults` in the state file. */
const VOTES_PROOF_WITH_RESULTS = 20;
/** No election date or filing deadline this near today, so the target holds between snapshot and check. */
const VOTES_PROOF_QUIET_DAYS = 3;

export type ProofOffice = {
  id: string;
  slug: string;
  officeTypeId: string;
  state: string;
  electorate: number | null;
  electorateKind: 'public' | 'members' | 'party';
  population18: number | null;
  geometryQuality: 'exact' | 'parent_fallback' | 'county_approx';
  decidedIn: 'primary' | 'general' | null;
  votesToWin: number | null;
  votesEstimated: boolean | null;
  /** The office's non-retired elections, as L-target-election reads them. */
  elections: ScoringElection[];
  /** The jurisdiction's timezone. */
  zone: string | null;
};

/** The trainer's estimate base: the electorate above 0, else the adults of a public electorate on exact geometry above 0. */
export function trainerBase(o: ProofOffice): number | null {
  if (o.electorate !== null && o.electorate > 0) {
    return o.electorate;
  }
  if (
    o.electorateKind === 'public' &&
    o.geometryQuality === 'exact' &&
    o.population18 !== null &&
    o.population18 > 0
  ) {
    return o.population18;
  }
  return null;
}

/** L-votes-to-win rule 5: the electorate when not null, else the adults of a public electorate on exact geometry. */
export function scoringBase(o: ProofOffice): number | null {
  if (o.electorate !== null) {
    return o.electorate;
  }
  if (o.electorateKind === 'public' && o.geometryQuality === 'exact') {
    return o.population18;
  }
  return null;
}

function clampTo(x: number, lo: number, hi: number): number {
  return Math.min(Math.max(x, lo), hi);
}

/**
 * The synthetic share: falls with the electorate and moves with the office type, so a model can
 * beat the turnout table. A number of this proof only, not a model of real turnout. One draw.
 */
export function proofShare(
  base: number,
  officeTypeIndex: number,
  factor: number,
  rnd: () => number,
): number {
  const s =
    0.62 - 0.09 * Math.log10(base) + 0.03 * ((officeTypeIndex % 3) - 1) + (rnd() - 0.5) * 0.04;
  return clampTo(s, 0.02, 0.9) * factor;
}

export type ProofResultRow = {
  id: string;
  sourceKey: string;
  officeId: string;
  electionDate: string;
  kind: 'general';
  party: null;
  turnoutClass: TurnoutClass;
  totalVotes: number;
  winnerVotes: number;
  marginVotes: number | null;
  contested: boolean;
  certified: true;
};

/** Three certified general results per office, offices in the given order; each row draws its share, then whether it was contested. */
export function planVotesResults(
  offices: readonly ProofOffice[],
  rnd: () => number,
  newRowId: () => string,
): ProofResultRow[] {
  const rows: ProofResultRow[] = [];
  for (const o of offices) {
    const base = trainerBase(o);
    if (base === null) {
      throw new RangeError('an office without an estimate base');
    }
    const officeTypeIndex = Math.max(0, VOTES_MODEL_CODES.office_type.indexOf(o.officeTypeId));
    for (const e of VOTES_PROOF_ELECTIONS) {
      const share = proofShare(base, officeTypeIndex, e.factor, rnd);
      const totalVotes = Math.max(1, Math.round(base * share));
      const contested = rnd() < 0.8;
      const winnerVotes = contested ? Math.ceil(totalVotes * 0.55) : totalVotes;
      rows.push({
        id: newRowId(),
        sourceKey: `proof:votes:${o.id}:${e.date}`,
        officeId: o.id,
        electionDate: e.date,
        kind: 'general',
        party: null,
        turnoutClass: e.turnoutClass,
        totalVotes,
        winnerVotes,
        marginVotes: contested ? 2 * winnerVotes - totalVotes : null,
        contested,
        certified: true,
      });
    }
  }
  return rows;
}

/** How many offices get synthetic results: enough that their lines outnumber the sample's usable lines. */
export function votesOfficeCount(
  sampleUsableLines: number,
  available: number,
): { count: number } | { error: 'too_few_offices'; needed: number } {
  const needed = Math.max(VOTES_PROOF_MIN_OFFICES, sampleUsableLines);
  return available < needed ? { error: 'too_few_offices', needed } : { count: needed };
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / DAY_MS;
}

/** Noon UTC of a calendar date. */
function noonOf(today: string): Date {
  return new Date(`${today}T12:00:00.000Z`);
}

/** The offices whose figure the model will replace: general-decided table estimates with a target and no date near today; at most VOTES_PROOF_TARGETS, in id order. */
export function pickVotesTargets(offices: readonly ProofOffice[], today: string): string[] {
  const now = noonOf(today);
  const near = (date: string | null): boolean =>
    date !== null && Math.abs(dayNumber(date) - dayNumber(today)) <= VOTES_PROOF_QUIET_DAYS;
  return offices
    .filter((o) => {
      const base = trainerBase(o);
      return (
        o.decidedIn === 'general' &&
        o.votesEstimated === true &&
        o.votesToWin !== null &&
        base !== null &&
        base > 0 &&
        scoringBase(o) === base &&
        targetElection(o.elections, 'general', null, o.zone, now).target !== null &&
        !o.elections.some((e) => near(e.electionDate) || near(e.filingDeadline))
      );
    })
    .map((o) => o.id)
    .sort()
    .slice(0, VOTES_PROOF_TARGETS);
}

/** The figures J-score.offices should store for an office without results while the models are active, rebuilt from the rows. */
export function expectedTargetVotes(
  models: CompiledVotesModels,
  o: ProofOffice,
  now: Date,
): VotesModelEstimate | null {
  const t = targetElection(o.elections, 'general', null, o.zone, now).target;
  if (t === null) {
    return null;
  }
  const base = scoringBase(o);
  if (base === null || base === 0) {
    return null;
  }
  return votesModelEstimate(
    models,
    base,
    votesModelFeatures({
      officeTypeId: o.officeTypeId,
      state: o.state,
      turnoutClass: t.turnoutClass,
      base,
      contestedLast: contestedLast([], t.electionDate),
    }),
  );
}

export type VotesSnapshot = {
  votesToWin: number | null;
  votesLow: number | null;
  votesHigh: number | null;
  votesEstimated: boolean | null;
};
export type VotesProofState = {
  format: 'votes-proof-state-v1';
  createdAt: string;
  targets: { officeId: string; slug: string; before: VotesSnapshot }[];
  withResults: { officeId: string; before: VotesSnapshot }[];
};

export function sameVotes(a: VotesSnapshot, b: VotesSnapshot): boolean {
  return (
    a.votesToWin === b.votesToWin &&
    a.votesLow === b.votesLow &&
    a.votesHigh === b.votesHigh &&
    a.votesEstimated === b.votesEstimated
  );
}

const VotesSnapshotSchema = z
  .object({
    votesToWin: z.number().int().nullable(),
    votesLow: z.number().int().nullable(),
    votesHigh: z.number().int().nullable(),
    votesEstimated: z.boolean().nullable(),
  })
  .strict();
const VotesProofStateSchema = z
  .object({
    format: z.literal('votes-proof-state-v1'),
    createdAt: z.string(),
    targets: z.array(
      z.object({ officeId: z.uuid(), slug: z.string(), before: VotesSnapshotSchema }).strict(),
    ),
    withResults: z.array(z.object({ officeId: z.uuid(), before: VotesSnapshotSchema }).strict()),
  })
  .strict();

/** The state file `--votes` wrote; null when it is not one. */
export function parseVotesProofState(text: string): VotesProofState | null {
  const parsed = VotesProofStateSchema.safeParse(parseJsonOrUndefined(text));
  return parsed.success ? parsed.data : null;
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
// The filing matcher proof: pure parts. Every decision row is a function of its index, and the
// replay world of its phase and election date.

export const MATCHER_PROOF = {
  seed: 20270401,
  defaultDecisions: 520,
  rejected: 80,
  firstReading: 499,
  maxDecisions: 5000,
} as const;

export type MatcherPattern =
  | 'exact'
  | 'middle_added'
  | 'middle_conflict'
  | 'suffix_jr'
  | 'suffix_numbered'
  | 'typo_first'
  | 'typo_last'
  | 'nickname'
  | 'same_initial_other_first'
  | 'other_first'
  | 'other_last'
  | 'unrelated';
/** `weight`: the share of decided rows; `matched`: the chance the synthetic admin matched. */
export const MATCHER_PATTERNS: readonly {
  readonly pattern: MatcherPattern;
  readonly weight: number;
  readonly matched: number;
}[] = [
  { pattern: 'exact', weight: 0.22, matched: 0.95 },
  { pattern: 'middle_added', weight: 0.08, matched: 0.9 },
  { pattern: 'middle_conflict', weight: 0.05, matched: 0.15 },
  { pattern: 'suffix_jr', weight: 0.04, matched: 0.6 },
  { pattern: 'suffix_numbered', weight: 0.04, matched: 0.2 },
  { pattern: 'typo_first', weight: 0.07, matched: 0.8 },
  { pattern: 'typo_last', weight: 0.07, matched: 0.75 },
  { pattern: 'nickname', weight: 0.08, matched: 0.85 },
  { pattern: 'same_initial_other_first', weight: 0.08, matched: 0.1 },
  { pattern: 'other_first', weight: 0.09, matched: 0.05 },
  { pattern: 'other_last', weight: 0.09, matched: 0.05 },
  { pattern: 'unrelated', weight: 0.09, matched: 0.02 },
];
// Fixture names; no row built from them describes a real filing or person.
export const PROOF_FIRST_NAMES: readonly string[] = [
  'John',
  'Mary',
  'James',
  'Ann',
  'Maria',
  'Christopher',
  'William',
  'Katherine',
  'Robert',
  'Michael',
  'Joseph',
  'Linda',
  'David',
  'Susan',
  'Thomas',
  'Karen',
];
export const PROOF_LAST_NAMES: readonly string[] = [
  'Smith',
  'Johnson',
  'Lee',
  'Garcia',
  'Miller',
  'Rodriguez',
  'Brown',
  'Davis',
  'Wilson',
  'Moore',
  'Taylor',
  'Anderson',
  'Thomas',
  'Jackson',
  'White',
  'Harris',
];
export const PROOF_NICKNAMES: Readonly<Record<string, string>> = {
  Christopher: 'Chris',
  William: 'Bill',
  Katherine: 'Kate',
  Robert: 'Bob',
};
/** The nickname pairs L-filing-match-decision's fixture is decided with. */
export const PROOF_NICKNAME_PAIRS: NicknamePairs = new Set([
  'christopher|chris',
  'william|bill',
  'katherine|kate',
  'robert|bob',
]);
const PROOF_NICKNAMED = Object.keys(PROOF_NICKNAMES);
const PROOF_INITIALS = Array.from('ABCDEFGHJKLMNPRSTW');
const PROOF_FILING_URL = 'https://example.test/proof-filing';

export type ProofNameParts = {
  first: string;
  middle: string | null;
  last: string;
  suffix: 'jr' | 'iii' | null;
};
export type ProofDecisionRow = {
  filingKey: string;
  pattern: MatcherPattern;
  resolution: 'matched' | 'created' | 'rejected';
  raw: AllowedFilingRow;
  features: MatchFeatures | null;
};

/** The candidate L-filing-match-pool would give for the two names, with L-trigram in TypeScript. */
export function proofCandidate(
  filing: ProofNameParts,
  person: ProofNameParts,
  flags: { sameOffice: boolean; aliasHit: boolean; partyMatch: boolean | null },
): MatchCandidate {
  const keys = (n: ProofNameParts) => ({
    full: nameKey(n.first, n.last) ?? '',
    last: nameKey(null, n.last) ?? '',
    first: nameKey(n.first, null) ?? '',
  });
  const f = keys(filing);
  const p = keys(person);
  return {
    personId: '00000000-0000-7000-8000-000000000000',
    sameOffice: flags.sameOffice,
    sameJurisdiction: true,
    nameSim: trigramSimilarity(f.full, p.full),
    lastSim: trigramSimilarity(f.last, p.last),
    firstSim: trigramSimilarity(f.first, p.first),
    sameLast: f.last === p.last,
    sameFirstInitial: f.first.charAt(0) === p.first.charAt(0),
    nicknameHit: nicknameHit(filing.first, person.first, null, null, PROOF_NICKNAME_PAIRS),
    suffixConflict: suffixConflict(filing.suffix, person.suffix),
    middleConflict: middleConflict(filing.middle, person.middle),
    aliasHit: flags.aliasHit,
    partyMatch: flags.partyMatch,
    notSamePerson: false,
  };
}

function matcherRng(kind: 'decided' | 'rejected', index: number): () => number {
  const multiplier = kind === 'decided' ? 0xc2b2ae35 : 0x27d4eb2f;
  return mulberry32((MATCHER_PROOF.seed ^ Math.imul(index + 1, multiplier)) >>> 0);
}

type MatcherDraws = {
  pattern: number;
  first: number;
  last: number;
  hasMiddle: number;
  initial: number;
  detail: number;
  label: number;
  sameOffice: number;
  aliasHit: number;
  partyKnown: number;
  partyMatch: number;
};

/** Always the same eleven draws in this order, so a row never depends on what another row used. */
function matcherDraws(rng: () => number): MatcherDraws {
  return {
    pattern: rng(),
    first: rng(),
    last: rng(),
    hasMiddle: rng(),
    initial: rng(),
    detail: rng(),
    label: rng(),
    sameOffice: rng(),
    aliasHit: rng(),
    partyKnown: rng(),
    partyMatch: rng(),
  };
}

function patternOf(u: number): (typeof MATCHER_PATTERNS)[number] {
  let cumulative = 0;
  for (const entry of MATCHER_PATTERNS) {
    cumulative += entry.weight;
    if (u < cumulative) {
      return entry;
    }
  }
  return patternNamed('unrelated');
}

function patternNamed(pattern: MatcherPattern): (typeof MATCHER_PATTERNS)[number] {
  const entry = MATCHER_PATTERNS.find((p) => p.pattern === pattern);
  if (entry === undefined) {
    throw new RangeError('unknown pattern');
  }
  return entry;
}

/** The name without one of its inner letters. */
function withoutLetter(name: string, u: number): string {
  const at = 1 + Math.floor(u * (name.length - 2));
  return name.slice(0, at) + name.slice(at + 1);
}

/** Another entry of the list than `value`, chosen by `u`. */
function otherOf(list: readonly string[], value: string, u: number): string {
  const step = 1 + Math.floor(u * (list.length - 1));
  return list[(list.indexOf(value) + step) % list.length] ?? value;
}

function sameInitialOther(first: string, u: number): string {
  const start = Math.floor(u * PROOF_FIRST_NAMES.length);
  const scan = [...PROOF_FIRST_NAMES.slice(start), ...PROOF_FIRST_NAMES.slice(0, start)];
  return (
    scan.find((name) => name !== first && name.charAt(0) === first.charAt(0)) ??
    otherOf(PROOF_FIRST_NAMES, first, u)
  );
}

/** The filing's name of a pattern, made from the person's. */
function filingParts(
  pattern: MatcherPattern,
  person: ProofNameParts,
  draws: MatcherDraws,
): ProofNameParts {
  const u = draws.detail;
  switch (pattern) {
    case 'exact':
      return { ...person };
    case 'middle_added':
      return { ...person, middle: pick(PROOF_INITIALS, draws.initial) };
    case 'middle_conflict': {
      const next = (Math.floor(draws.initial * PROOF_INITIALS.length) + 1) % PROOF_INITIALS.length;
      return { ...person, middle: PROOF_INITIALS[next] ?? null };
    }
    case 'suffix_jr':
      return { ...person, suffix: 'jr' };
    case 'suffix_numbered':
      return { ...person, suffix: 'iii' };
    case 'typo_first':
      return { ...person, first: withoutLetter(person.first, u) };
    case 'typo_last':
      return { ...person, last: withoutLetter(person.last, u) };
    case 'nickname':
      return { ...person, first: PROOF_NICKNAMES[person.first] ?? person.first };
    case 'same_initial_other_first':
      return { ...person, first: sameInitialOther(person.first, u) };
    case 'other_first':
      return { ...person, first: otherOf(PROOF_FIRST_NAMES, person.first, u) };
    case 'other_last':
      return { ...person, last: otherOf(PROOF_LAST_NAMES, person.last, u) };
    case 'unrelated':
      return {
        ...person,
        first: otherOf(PROOF_FIRST_NAMES, person.first, u),
        last: otherOf(PROOF_LAST_NAMES, person.last, u),
      };
  }
}

const SUFFIX_TEXT = { jr: 'Jr.', iii: 'III' } as const;

function proofRaw(filing: ProofNameParts): AllowedFilingRow {
  const suffix = filing.suffix === null ? null : SUFFIX_TEXT[filing.suffix];
  return AllowedFilingRowSchema.parse({
    name: [filing.first, filing.middle, filing.last, suffix].filter((v) => v !== null).join(' '),
    first_name: filing.first,
    middle_name: filing.middle,
    last_name: filing.last,
    suffix,
    office_text: 'Proof Office',
    district_text: null,
    jurisdiction_text: 'Proof County',
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2027-11-02',
    source_url: PROOF_FILING_URL,
  });
}

function proofNames(
  pattern: MatcherPattern,
  draws: MatcherDraws,
): { filing: ProofNameParts; person: ProofNameParts } {
  const initial = pick(PROOF_INITIALS, draws.initial);
  const middle =
    pattern === 'middle_added'
      ? null
      : pattern === 'middle_conflict' || draws.hasMiddle < 0.3
        ? initial
        : null;
  const person: ProofNameParts = {
    first: pick(pattern === 'nickname' ? PROOF_NICKNAMED : PROOF_FIRST_NAMES, draws.first),
    middle,
    last: pick(PROOF_LAST_NAMES, draws.last),
    suffix: null,
  };
  return { filing: filingParts(pattern, person, draws), person };
}

/** Decided row `index`: the same row whatever the number of rows of the run. */
export function proofDecisionRow(index: number): ProofDecisionRow {
  const draws = matcherDraws(matcherRng('decided', index));
  const { pattern, matched: chance } = patternOf(draws.pattern);
  const { filing, person } = proofNames(pattern, draws);
  const matched = draws.label < chance;
  const candidate = proofCandidate(filing, person, {
    // Set apart enough that the fitted matcher meets the replay floor (matcherFloorOf).
    sameOffice: draws.sameOffice < (matched ? 0.95 : 0.2),
    aliasHit: draws.aliasHit < (matched ? 0.12 : 0.01),
    partyMatch: draws.partyKnown < 0.3 ? null : draws.partyMatch < (matched ? 0.9 : 0.5),
  });
  return {
    filingKey: `proof:matcher:${fourDigits(index)}`,
    pattern,
    resolution: matched ? 'matched' : 'created',
    raw: proofRaw(filing),
    features: matchFeatures(candidate),
  };
}

/** Rejected row `index`: a rejection stores no features (E-ADM-56). */
export function proofRejectedRow(index: number): ProofDecisionRow {
  const { filing } = proofNames('unrelated', matcherDraws(matcherRng('rejected', index)));
  return {
    filingKey: `proof:matcher-rejected:${String(index).padStart(2, '0')}`,
    pattern: 'unrelated',
    resolution: 'rejected',
    raw: proofRaw(filing),
    features: null,
  };
}

/** What the gate report shows for that many admin decisions (TEST-ml-gates). */
export function expectedMatcherGate(decisions: number): { decisions: number; passes: 0 | 1 } {
  return { decisions, passes: decisions >= MATCHER_GATE_DECISIONS ? 1 : 0 };
}

export type ReplayPair = {
  row: number;
  filing: string;
  people: readonly string[];
  setup: 'same_office' | 'other_office' | 'split' | 'empty';
  expected: 'match' | 'queue' | 'new';
};
/** The 24 name pairs of L-filing-match-decision, with the decision the launch rules give. */
export const REPLAY_PAIRS: readonly ReplayPair[] = (
  [
    ['Smith, John', ['John Smith'], 'same_office', 'match'],
    ['John A. Smith', ['John Smith'], 'same_office', 'match'],
    ['John Smith Jr.', ['John Smith'], 'same_office', 'match'],
    ['John Smith III', ['John Smith'], 'same_office', 'queue'],
    ['Mary Jo Kopechne', ['Mary Kopechne'], 'same_office', 'match'],
    ['Anne Lee', ['Ann Lee'], 'same_office', 'queue'],
    ['Garcia Lopez, Maria', ['Maria Garcia'], 'same_office', 'queue'],
    ['Chris Rodriguez', ['Christopher Rodriguez'], 'same_office', 'queue'],
    ['John Allen Smith', ['John Smith'], 'same_office', 'match'],
    ['James Milner', ['James Miller'], 'same_office', 'queue'],
    ['Jon Smith', ['John Smith'], 'same_office', 'queue'],
    ['John Smyth', ['John Smith'], 'same_office', 'new'],
    ['Joan Smith', ['John Smith'], 'same_office', 'queue'],
    ['Michelle Johnson', ['Michael Johnson'], 'same_office', 'queue'],
    ['Michelle Johnson', ['Michael Johnson'], 'other_office', 'new'],
    ['Jose Hernandez', ['José Hernández'], 'same_office', 'match'],
    ['Bill Johnson', ['William Johnson'], 'same_office', 'queue'],
    ['Kate OBrien', ["Katherine O'Brien"], 'same_office', 'queue'],
    ['Bob Smith', ['Robert Smith'], 'same_office', 'queue'],
    ['John Smith', ['John Smith'], 'other_office', 'queue'],
    ['John Smith', ['John Smith'], 'split', 'new'],
    ['John Smith', ['John Smith', 'John Smith'], 'same_office', 'queue'],
    ['Smith, John Sr.', ['John Smith Jr.'], 'same_office', 'queue'],
    ['Pat Doe', [], 'empty', 'new'],
  ] as const
).map(([filing, people, setup, expected], index) => ({
  row: index + 1,
  filing,
  people,
  setup,
  expected,
}));
/** The pairs whose first names are a nickname pair: they never auto-match (D-635). */
const REPLAY_NICKNAME_ROWS: readonly number[] = [8, 17, 18, 19];
/** The pair an earlier split tells apart. */
const REPLAY_SPLIT_ROW = 21;

export type ReplayOutcome = {
  decision: 'match' | 'queue' | 'new';
  personId: string | null;
  confidence: number | null;
  suggested: readonly { personId: string; score: number; reasons: readonly string[] }[];
};

/** The first field the two outcomes differ in, or null; numbers are equal within `tolerance`. */
export function compareOutcome(
  expected: ReplayOutcome,
  actual: ReplayOutcome,
  tolerance: number,
): string | null {
  const close = (a: number | null, b: number | null): boolean =>
    a === null || b === null ? a === b : Math.abs(a - b) <= tolerance;
  if (expected.decision !== actual.decision) {
    return 'decision';
  }
  if (expected.personId !== actual.personId) {
    return 'personId';
  }
  if (!close(expected.confidence, actual.confidence)) {
    return 'confidence';
  }
  if (expected.suggested.length !== actual.suggested.length) {
    return 'suggested.length';
  }
  for (const [index, a] of expected.suggested.entries()) {
    const b = actual.suggested[index];
    if (a.personId !== b?.personId) {
      return 'personId';
    }
    if (!isDeepStrictEqual([...a.reasons], [...b.reasons])) {
      return 'reasons';
    }
    if (!close(a.score, b.score)) {
      return 'score';
    }
  }
  return null;
}

function outcomeOfDecision(d: MatchDecision): ReplayOutcome {
  switch (d.decision) {
    case 'match':
      return {
        decision: 'match',
        personId: d.personId,
        confidence: d.confidence,
        suggested: [],
      };
    case 'queue':
      return { decision: 'queue', personId: null, confidence: null, suggested: d.suggested };
    case 'new':
      return { decision: 'new', personId: null, confidence: null, suggested: [] };
  }
}

export type ReplayPerson = {
  id: string;
  sourceKey: string;
  slug: string;
  name: string;
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  suffix: Suffix | null;
};
export type ReplayOffice = { id: string; sourceKey: string; slug: string; title: string };
export type ReplayWorldRow = {
  row: number;
  jurisdiction: { id: string; sourceKey: string; name: string };
  district: { id: string; sourceKey: string; name: string };
  officeA: ReplayOffice;
  officeB: ReplayOffice | null;
  election: { id: string; sourceKey: string; electionDate: string };
  people: readonly ReplayPerson[];
  holders: readonly {
    id: string;
    sourceKey: string;
    officeId: string;
    personId: string;
    seatLabel: string | null;
  }[];
  split: {
    fromPersonId: string;
    toPersonId: string;
    moved: {
      candidacy_ids: string[];
      officeholder_ids: string[];
      aliases: string[];
      follower_ids: string[];
      tag_post_ids: string[];
      claim_id: null;
    };
  } | null;
};

/** One jurisdiction per name pair, so no pair's pool sees another's people; a phase has its own world. */
export function planReplayWorld(
  phase: ReplayPhase,
  electionDate: string,
): readonly ReplayWorldRow[] {
  const title = phase === 'model' ? 'Model' : 'Rules';
  return REPLAY_PAIRS.map((pair): ReplayWorldRow => {
    const k = String(pair.row);
    const key = `proof:matcher-replay:${phase}:${k}`;
    const slug = `proof-matcher-${phase}-${k}`;
    const office = (letter: 'a' | 'b'): ReplayOffice => ({
      id: civicId('offices', `${key}:office-${letter}`),
      sourceKey: `${key}:office-${letter}`,
      slug: `${slug}-${letter}`,
      title: `Proof Office ${title} ${k}${letter === 'b' ? ' B' : ''}`,
    });
    const officeA = office('a');
    const officeB = pair.setup === 'other_office' ? office('b') : null;
    const names = pair.setup === 'split' ? [...pair.people, ...pair.people] : pair.people;
    const people = names.map((name, index): ReplayPerson => {
      const n = String(index + 1);
      const parts = parseName(name, 'first_last');
      return {
        id: civicId('people', `${key}:person-${n}`),
        sourceKey: `${key}:person-${n}`,
        slug: `${slug}-person-${n}`,
        name,
        firstName: parts.first,
        middleName: parts.middle,
        lastName: parts.last,
        suffix: parts.suffix,
      };
    });
    const holding = pair.setup === 'split' ? people.slice(0, 1) : people;
    const [from, to] = people;
    return {
      row: pair.row,
      jurisdiction: {
        id: civicId('jurisdictions', `${key}:jurisdiction`),
        sourceKey: `${key}:jurisdiction`,
        name: `Proof Matcher ${title} ${k}`,
      },
      district: {
        id: civicId('districts', `${key}:district`),
        sourceKey: `${key}:district`,
        name: `Proof District ${title} ${k}`,
      },
      officeA,
      officeB,
      election: {
        id: civicId('elections', `${key}:election`),
        sourceKey: `${key}:election`,
        electionDate,
      },
      people,
      holders: holding.map((person, index) => {
        const n = String(index + 1);
        return {
          id: civicId('officeholders', `${key}:holder-${n}`),
          sourceKey: `${key}:holder-${n}`,
          officeId: (officeB ?? officeA).id,
          personId: person.id,
          seatLabel: holding.length > 1 ? n : null,
        };
      }),
      split:
        pair.setup === 'split' && from !== undefined && to !== undefined
          ? {
              fromPersonId: from.id,
              toPersonId: to.id,
              moved: {
                candidacy_ids: [],
                officeholder_ids: [],
                aliases: [normaliseRawName(pair.filing)],
                follower_ids: [],
                tag_post_ids: [],
                claim_id: null,
              },
            }
          : null,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// The search re-rank proof: pure parts. Every value is a function of the index, the pool and `now`.

export const SEARCH_PROOF = {
  queries: 60,
  rowsPerQuery: 25,
  candidates: 20,
  minResults: 12,
  holders: 8,
  minHolders: 6,
  minPowers: 3,
  minOthers: 40,
  noClickShare: 0.1,
  minClicked: 1200,
  seed: 20261116,
} as const;

export type SearchProofPool = {
  /** Power ids with at least minHolders holders, sorted. */
  powers: readonly string[];
  /** Power id to the office ids that hold it, sorted. */
  holders: ReadonlyMap<string, readonly string[]>;
  /** `${officeId}|${powerId}` to office_powers.relevance. */
  relevance: ReadonlyMap<string, number>;
  /** Office id to office_types.level. */
  levels: ReadonlyMap<string, OfficeLevel>;
  /** Office ids, sorted, at most 2,000. */
  others: readonly string[];
};
export type SearchProofRow = {
  index: number;
  query: string;
  powerScores: { power_id: string; score: number }[];
  resultOfficeIds: string[];
  clickedOfficeId: string | null;
  createdAt: Date;
};

const SEARCH_SCORE_DIGITS = 4; // L-search-log-rules
/** The click weights: what the office does for the query, its level, and its place. */
const CLICK_RELEVANCE = [0, 0.6, 1.2, 2.0] as const;
const CLICK_NEARBY = 0.5;
const CLICK_PLACE = 0.03;

/** A synthetic query in normalizeQuery's form; nobody types it. */
export function searchProofQuery(q: number): string {
  return `${q % 2 === 0 ? 'who ' : ''}proof search topic ${String(q + 1).padStart(2, '0')}`;
}

/** Whether the stack's offices are enough to draw the searches from. */
export function checkSearchPool(
  pool: SearchProofPool,
): 'ok' | 'too_few_powers' | 'too_few_offices' {
  if (pool.powers.length < SEARCH_PROOF.minPowers) {
    return 'too_few_powers';
  }
  return pool.others.length < SEARCH_PROOF.minOthers ? 'too_few_offices' : 'ok';
}

function searchRng(kind: 'query' | 'row', n: number): () => number {
  const multiplier = kind === 'query' ? 0x9e3779b1 : 0x85ebca6b;
  return mulberry32((SEARCH_PROOF.seed ^ Math.imul(n + 1, multiplier)) >>> 0);
}

/** `count` distinct entries of `list`, by a partial Fisher-Yates shuffle of a copy. */
function drawDistinct(list: readonly string[], count: number, r: () => number): string[] {
  const copy = [...list];
  const drawn: string[] = [];
  for (let i = 0; i < Math.min(count, list.length); i += 1) {
    const j = i + Math.floor(r() * (copy.length - i));
    const chosen = copy[j];
    const moved = copy[i];
    if (chosen === undefined || moved === undefined) {
      throw new RangeError('draw outside the list');
    }
    copy[j] = moved;
    copy[i] = chosen;
    drawn.push(chosen);
  }
  return drawn;
}

type SearchProofTopic = {
  powerScores: { power_id: string; score: number }[];
  candidates: { id: string; relevance: number }[];
};

/** What every row of one query shares: its powers and its 20 candidate offices. */
function searchProofTopic(q: number, pool: SearchProofPool): SearchProofTopic {
  const r = searchRng('query', q);
  const first = pool.powers[q % pool.powers.length];
  if (first === undefined) {
    throw new RangeError('the pool has no power');
  }
  const next = q % 3 === 0 ? pool.powers[(q + 1) % pool.powers.length] : undefined;
  const second = next === first ? undefined : next;
  const s1 = round(0.45 + 0.4 * r(), SEARCH_SCORE_DIGITS);
  const s2 = round(s1 - 0.05 - 0.1 * r(), SEARCH_SCORE_DIGITS);
  const chosen = new Set(drawDistinct(pool.holders.get(first) ?? [], SEARCH_PROOF.holders, r));
  while (chosen.size < SEARCH_PROOF.candidates) {
    chosen.add(pick(pool.others, r()));
  }
  const relevanceOf = (id: string, power: string | undefined): number =>
    power === undefined ? 0 : (pool.relevance.get(`${id}|${power}`) ?? 0);
  return {
    powerScores: [
      { power_id: first, score: s1 },
      ...(second === undefined ? [] : [{ power_id: second, score: s2 }]),
    ],
    candidates: [...chosen].map((id) => ({
      id,
      relevance: Math.max(relevanceOf(id, first), relevanceOf(id, second)),
    })),
  };
}

/**
 * One synthetic logged search. The shown order is a shuffle and the click follows relevance and
 * level, so a model that reads both beats the rules order on held-out queries.
 */
export function searchProofRow(index: number, pool: SearchProofPool, now: Date): SearchProofRow {
  const q = Math.floor(index / SEARCH_PROOF.rowsPerQuery);
  const topic = searchProofTopic(q, pool);
  const r = searchRng('row', index);
  const span = SEARCH_PROOF.candidates - SEARCH_PROOF.minResults + 1;
  const length = SEARCH_PROOF.minResults + Math.floor(r() * span);
  const relevance = new Map(topic.candidates.map((c) => [c.id, c.relevance]));
  const shown = drawDistinct(
    topic.candidates.map((c) => c.id),
    SEARCH_PROOF.candidates,
    r,
  ).slice(0, length);
  let clickedOfficeId: string | null = null;
  if (r() >= SEARCH_PROOF.noClickShare) {
    const weights = shown.map((id, k) => {
      const level = pool.levels.get(id);
      const nearby = level === 'local' || level === 'county' ? CLICK_NEARBY : 0;
      return Math.exp((CLICK_RELEVANCE[relevance.get(id) ?? 0] ?? 0) + nearby - CLICK_PLACE * k);
    });
    const target = r() * weights.reduce((sum, w) => sum + w, 0);
    let cumulative = 0;
    const at = weights.findIndex((w) => {
      cumulative += w;
      return cumulative > target;
    });
    clickedOfficeId = shown[at === -1 ? shown.length - 1 : at] ?? null;
  }
  return {
    index,
    query: searchProofQuery(q),
    powerScores: topic.powerScores,
    resultOfficeIds: shown,
    clickedOfficeId,
    createdAt: new Date(now.getTime() - ((1 + (index % 59)) * DAY_MS + (index % 600) * 60_000)),
  };
}

function searchProofRows(pool: SearchProofPool, now: Date): SearchProofRow[] {
  return Array.from({ length: SEARCH_PROOF.queries * SEARCH_PROOF.rowsPerQuery }, (_, index) =>
    searchProofRow(index, pool, now),
  );
}

/** The rows --search writes and how many of them hold a click. */
export function searchProofCounts(
  pool: SearchProofPool,
  now: Date,
): { rows: number; clicked: number } {
  const rows = searchProofRows(pool, now);
  return {
    rows: rows.length,
    clicked: rows.filter((row) => row.clickedOfficeId !== null).length,
  };
}

/** The power questions of L-search's fixtures, in order (TEST-search). */
export const SEARCH_PROOF_QUESTIONS: readonly string[] = [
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
  'who decides if pensions divest from weapons makers',
  'who approves oil pipelines',
  'who leases public land for drilling',
  'who adopts building energy codes',
  'who approves new power plants',
  'who runs soil conservation programs',
  "who can override my city's rent rules",
];

export type ProofSearchItem = {
  kind: 'office' | 'person' | 'user';
  id: string;
  /** null for a person or a user. */
  via: 'power' | 'name' | null;
};

/**
 * The page of a re-ranked search, from the rules order of the same search when that page held every
 * hit: each branch's offices in rerankBranch's order, in the places that branch held; people and
 * users stay in theirs (L-search step 4).
 */
export function expectedItems<T extends ProofSearchItem>(
  items: readonly T[],
  scores: ReadonlyMap<string, number>,
  districts: ReadonlySet<string>,
): T[] {
  const out = [...items];
  for (const via of ['power', 'name'] as const) {
    const places = items.flatMap((item, i) =>
      item.kind === 'office' && item.via === via ? [{ item, i }] : [],
    );
    const byId = new Map(places.map(({ item }) => [item.id, item]));
    const order = rerankBranch(
      places.map(({ item }) => item.id),
      scores,
      districts,
    );
    for (const [n, place] of places.entries()) {
      const item = byId.get(order[n] ?? '');
      if (item === undefined) {
        throw new RangeError('the re-ranked branch lost an office');
      }
      out[place.i] = item;
    }
  }
  return out;
}

const SearchProofStateSchema = z.strictObject({
  format: z.literal('search-proof-state-v1'),
  utcDate: z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/),
  version: z.string().regex(VERSION_PATTERN),
  probes: z
    .array(
      z.strictObject({
        question: z.string(),
        holdout: z.boolean(),
        items: z.array(
          z.strictObject({
            kind: z.enum(['office', 'person', 'user']),
            id: z.string(),
            via: z.enum(['power', 'name']).nullable(),
          }),
        ),
        row: z.strictObject({
          powerScores: z.array(z.strictObject({ power_id: z.string(), score: z.number() })),
          resultOfficeIds: z.array(z.string()),
          resultCount: z.number().int(),
        }),
      }),
    )
    .min(1),
});
export type SearchProofState = z.infer<typeof SearchProofStateSchema>;

/** The state a baseline wrote; null for any other text. */
export function parseSearchProofState(text: string): SearchProofState | null {
  const parsed = SearchProofStateSchema.safeParse(parseJsonOrUndefined(text));
  return parsed.success ? parsed.data : null;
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

function openPool(p: ProofEnv, max = 2): Pool {
  return createPool(p.databaseUrl, { max, applicationName: 'ml-proof-data' });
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

/** One J-ml.export run: sends it, waits for the new ml/latest.json and prints its files; returns the pointer. */
async function exportSteps(p: ProofEnv): Promise<unknown> {
  currentStep = 'export';
  const store = dataStore(p);
  const before = exportIdOf(await readPointer(store));
  const boss = openBoss(p);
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
      return pointer;
    }
    if (Date.now() - started >= EXPORT_WAIT_MS) {
      throw new ProofFailure({ step: 'export', reason: 'timeout' });
    }
    await delay(EXPORT_POLL_MS);
  }
}

async function runExport(p: ProofEnv): Promise<void> {
  await exportSteps(p);
}

const PARITY_TOLERANCE = 1e-9; // L-model-parity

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
      const rounds = numberAt(m, ['params', 'num_boost_round']);
      const leaves = numberAt(m, ['params', 'num_leaves']);
      const votes = VOTES_MODELS.includes(name);
      const search = name === SEARCH_RERANK_MODEL;
      const common = {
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
      };
      if (search) {
        const gate = recordOf(recordOf(m)?.gate);
        emit('parity', {
          ...common,
          valid_auc: numberAt(m, ['eval', 'valid_auc']),
          clicked_searches: numberAt(m, ['gate', 'clicked_searches']),
          model_mrr: numberAt(m, ['gate', 'model_mrr']),
          rules_mrr: numberAt(m, ['gate', 'rules_mrr']),
          beats_rules: typeof gate?.beats_rules === 'boolean' ? gate.beats_rules : null,
          data_gate: gate?.data_gate === true,
        });
      } else if (!votes) {
        const dataGate = recordOf(recordOf(m)?.gate)?.data_gate;
        emit('parity', {
          ...common,
          valid_auc: numberAt(m, ['eval', 'valid_auc']),
          impressions: numberAt(m, ['gate', 'impressions']),
          weekly_users: numberAt(m, ['gate', 'weekly_users']),
          data_gate: dataGate === true,
        });
      } else if (name === VOTES_MODEL_NAMES.point) {
        const beatsTable = recordOf(recordOf(m)?.gate)?.beats_table;
        emit('parity', {
          ...common,
          model_mae: numberAt(m, ['eval', 'model_mae']),
          table_mae: numberAt(m, ['eval', 'table_mae']),
          beats_table: typeof beatsTable === 'boolean' ? beatsTable : null,
        });
      } else {
        emit('parity', {
          ...common,
          pinball: numberAt(m, ['eval', 'pinball']),
          coverage: numberAt(m, ['eval', 'coverage']),
        });
      }
      if (
        report.validate !== null ||
        report.maxRawDiff > PARITY_TOLERANCE ||
        report.maxPredictionDiff > PARITY_TOLERANCE ||
        report.rows !== PARITY_ROWS ||
        // LightGBM stops adding trees when no split meets min_data_in_leaf, which a small votes or
        // search export can reach; only the feed models must train every round.
        (!votes && !search && report.trees !== rounds) ||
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

function linearChecksHold(report: LinearParityReport): boolean {
  return (
    report.validate === null &&
    report.maxRawDiff <= PARITY_TOLERANCE &&
    report.maxPredictionDiff <= PARITY_TOLERANCE &&
    report.rows === PARITY_ROWS &&
    report.bytes < MODEL_MAX_BYTES
  );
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
  if (name === MATCHER_MODEL_NAME) {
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
      valid_logloss: numberAt(m, ['eval', 'valid_logloss']),
      valid_auc: numberAt(m, ['eval', 'valid_auc']),
      decisions: numberAt(m, ['gate', 'decisions']),
      decisions_gate: recordOf(recordOf(m)?.gate)?.decisions_gate === true,
    });
    return linearChecksHold(report) && report.features === MATCHER_FEATURES.length;
  }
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
    linearChecksHold(report) &&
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

// The votes-to-win proof.

const SCORE_POLL_MS = 5_000;
const SCORE_SEND_ATTEMPTS = 60;
const SCORE_WAIT_MS = 600_000;
/** J-score.offices' timeout; the timing runs wait a little longer so a slow run is measured, not cut. */
const SCORE_TIMEOUT_MS = 7_200_000;
const SCORE_TIMING_WAIT_MS = 7_500_000;
const SCORE_PAYLOAD = { scope: 'all', reason: 'manual' } as const;
const VOTES_SOURCE_LIKE = 'proof:votes:%';
const INSERT_BATCH = 1000;

/** An error of runScoreOffices; main prints it as a failed `score` step. */
class ScoreRunError extends Error {
  override name = 'ScoreRunError';
  readonly reason: 'score_failed' | 'score_timeout';

  constructor(reason: 'score_failed' | 'score_timeout') {
    super(reason);
    this.reason = reason;
  }
}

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

type ScoreJob = Awaited<ReturnType<PgBoss['findJobs']>>[number];

async function scoreJob(boss: PgBoss, id: string): Promise<ScoreJob | null> {
  const [job] = await boss.findJobs('score.offices', { id });
  return job ?? null;
}

/** The busy path's re-send of `job` (a manual full run created while it ran), or null. */
async function resendOf(boss: PgBoss, job: ScoreJob): Promise<ScoreJob | null> {
  const from = job.startedOn.getTime();
  const until = (job.completedOn ?? new Date()).getTime();
  let after: string | undefined;
  for (;;) {
    const page = await boss.findJobs('score.offices', {
      data: SCORE_PAYLOAD,
      limit: 1000,
      ...(after === undefined ? {} : { after }),
    });
    for (const candidate of page) {
      const created = candidate.createdOn.getTime();
      if (candidate.id !== job.id && created >= from && created <= until) {
        return candidate;
      }
    }
    const last = page[page.length - 1];
    if (page.length < 1000 || last === undefined) {
      return null;
    }
    after = last.id;
  }
}

/** One full J-score.offices run, sent like the manual rescore and followed through any busy re-sends. */
async function runScoreOffices(
  boss: PgBoss,
  timeoutMs: number,
): Promise<{ durationMs: number; deferrals: number }> {
  const started = Date.now();
  const enqueue = createEnqueue(boss);
  let id: string | null = null;
  for (let attempt = 0; attempt < SCORE_SEND_ATTEMPTS && id === null; attempt += 1) {
    // A null id: a full run is already queued (the queue keeps one); send again once it starts.
    id = await enqueue('score.offices', { ...SCORE_PAYLOAD }, { singletonKey: 'score-all' });
    if (id === null) {
      await delay(SCORE_POLL_MS);
    }
  }
  if (id === null) {
    throw new ScoreRunError('score_timeout');
  }
  let deferrals = 0;
  for (;;) {
    const job = await scoreJob(boss, id);
    if (job === null || job.state === 'failed' || job.state === 'cancelled') {
      throw new ScoreRunError('score_failed');
    }
    if (job.state === 'completed') {
      const resend = await resendOf(boss, job);
      if (resend === null) {
        const durationMs = (job.completedOn ?? job.startedOn).getTime() - job.startedOn.getTime();
        emit('score_run', { duration_ms: durationMs, deferrals });
        return { durationMs, deferrals };
      }
      // The civic lock was held: that job scored nothing and the re-send does the work.
      deferrals += 1;
      id = resend.id;
      continue;
    }
    if (Date.now() - started >= timeoutMs) {
      throw new ScoreRunError('score_timeout');
    }
    await delay(SCORE_POLL_MS);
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

type OfficeRow = {
  id: string;
  slug: string;
  office_type_id: string;
  state: string;
  electorate: number | null;
  electorate_kind: ProofOffice['electorateKind'];
  population_18: number | null;
  geometry_quality: ProofOffice['geometryQuality'];
  decided_in: ProofOffice['decidedIn'];
  votes_to_win: number | null;
  votes_low: number | null;
  votes_high: number | null;
  votes_estimated: boolean | null;
  timezone: string | null;
};

type ElectionRow = {
  id: string;
  office_id: string;
  election_date: string;
  kind: ScoringElection['kind'];
  party: string | null;
  filing_opens: string | null;
  filing_deadline: string | null;
  filing_deadline_time: string | null;
  turnout_class: TurnoutClass;
};

type LoadedOffice = { office: ProofOffice; stored: VotesSnapshot };

const OFFICE_COLUMNS = `select o.id, o.slug, o.office_type_id, o.state::text as state, o.electorate,
         t.electorate as electorate_kind, d.population_18, d.geometry_quality, o.decided_in,
         o.votes_to_win, o.votes_low, o.votes_high, o.votes_estimated, j.timezone
  from offices o
  join districts d on d.id = o.district_id
  join jurisdictions j on j.id = o.jurisdiction_id
  join office_types t on t.id = o.office_type_id`;

/** Offices as ProofOffice with their stored figures, in id order: the given ids, or every live non-placeholder office without results. */
async function loadOffices(pool: Pool, ids: readonly string[] | null): Promise<LoadedOffice[]> {
  const offices =
    ids === null
      ? await pool.query<OfficeRow>(
          `${OFFICE_COLUMNS}
           where o.retired_at is null and o.placeholder = false
             and not exists (select 1 from results r where r.office_id = o.id)
           order by o.id`,
        )
      : await pool.query<OfficeRow>(
          `${OFFICE_COLUMNS} where o.id = any($1::uuid[]) order by o.id`,
          [[...ids]],
        );
  const officeIds = offices.rows.map((row) => row.id);
  const elections = await pool.query<ElectionRow>(
    `select e.id, e.office_id, to_char(e.election_date, 'YYYY-MM-DD') as election_date, e.kind,
            e.party, to_char(e.filing_opens, 'YYYY-MM-DD') as filing_opens,
            to_char(e.filing_deadline, 'YYYY-MM-DD') as filing_deadline,
            to_char(e.filing_deadline_time, 'HH24:MI') as filing_deadline_time, e.turnout_class
     from elections e
     where e.office_id = any($1::uuid[]) and e.retired_at is null
     order by e.office_id, e.election_date, e.id`,
    [officeIds],
  );
  const byOffice = new Map<string, ScoringElection[]>();
  for (const row of elections.rows) {
    const list = byOffice.get(row.office_id) ?? [];
    list.push({
      id: row.id,
      electionDate: row.election_date,
      kind: row.kind,
      party: row.party,
      filingOpens: row.filing_opens,
      filingDeadline: row.filing_deadline,
      filingDeadlineTime: row.filing_deadline_time,
      turnoutClass: row.turnout_class,
    });
    byOffice.set(row.office_id, list);
  }
  return offices.rows.map((row) => ({
    office: {
      id: row.id,
      slug: row.slug,
      officeTypeId: row.office_type_id,
      state: row.state,
      electorate: row.electorate,
      electorateKind: row.electorate_kind,
      population18: row.population_18,
      geometryQuality: row.geometry_quality,
      decidedIn: row.decided_in,
      votesToWin: row.votes_to_win,
      votesEstimated: row.votes_estimated,
      elections: byOffice.get(row.id) ?? [],
      zone: row.timezone,
    },
    stored: {
      votesToWin: row.votes_to_win,
      votesLow: row.votes_low,
      votesHigh: row.votes_high,
      votesEstimated: row.votes_estimated,
    },
  }));
}

type SampleRow = {
  total_votes: number | null;
  electorate: number | null;
  population_18: number | null;
  geometry_quality: ProofOffice['geometryQuality'];
  electorate_kind: ProofOffice['electorateKind'];
};

/** The trainer's usable lines among the stack's own results: votes above 0 and a share of at most 1 of the base. */
async function sampleUsableLines(pool: Pool): Promise<number> {
  const rows = await pool.query<SampleRow>(
    `select r.total_votes, o.electorate, d.population_18, d.geometry_quality,
            t.electorate as electorate_kind
     from results r
     join offices o on o.id = r.office_id
     join districts d on d.id = o.district_id
     join office_types t on t.id = o.office_type_id`,
  );
  let usable = 0;
  for (const row of rows.rows) {
    const base = trainerBase({
      id: '',
      slug: '',
      officeTypeId: '',
      state: '',
      electorate: row.electorate,
      electorateKind: row.electorate_kind,
      population18: row.population_18,
      geometryQuality: row.geometry_quality,
      decidedIn: null,
      votesToWin: null,
      votesEstimated: null,
      elections: [],
      zone: null,
    });
    if (row.total_votes !== null && row.total_votes > 0 && base !== null) {
      if (row.total_votes / base <= 1) {
        usable += 1;
      }
    }
  }
  return usable;
}

const INSERT_RESULTS = `insert into results (id, source_key, office_id, election_id, election_date, kind,
    party, turnout_class, total_votes, winner_votes, margin_votes, contested, candidates, certified,
    source_url, checked_at)
  select u.id, u.source_key, u.office_id, null, u.election_date, u.kind, null, u.turnout_class,
         u.total_votes, u.winner_votes, u.margin_votes, u.contested, null, u.certified, null, null
  from unnest($1::uuid[], $2::text[], $3::uuid[], $4::date[], $5::text[], $6::text[], $7::int[],
              $8::int[], $9::int[], $10::bool[], $11::bool[])
    as u(id, source_key, office_id, election_date, kind, turnout_class, total_votes, winner_votes,
         margin_votes, contested, certified)
  on conflict (source_key) do nothing`;

async function insertVotesResults(pool: Pool, rows: readonly ProofResultRow[]): Promise<void> {
  await inTransaction(pool, async (client) => {
    for (const batch of chunk(rows, INSERT_BATCH)) {
      await client.query(INSERT_RESULTS, [
        batch.map((r) => r.id),
        batch.map((r) => r.sourceKey),
        batch.map((r) => r.officeId),
        batch.map((r) => r.electionDate),
        batch.map((r) => r.kind),
        batch.map((r) => r.turnoutClass),
        batch.map((r) => r.totalVotes),
        batch.map((r) => r.winnerVotes),
        batch.map((r) => r.marginVotes),
        batch.map((r) => r.contested),
        batch.map((r) => r.certified),
      ]);
    }
  });
}

function todayUtc(now: Date): string {
  return now.toISOString().slice(0, 10);
}

function votesRowsOf(pointer: unknown): number | null {
  const files = recordOf(pointer)?.files;
  for (const file of Array.isArray(files) ? files : []) {
    const entry = recordOf(file);
    if (entry?.name === 'votes.ndjson.gz') {
      const rows = entry.rows;
      return typeof rows === 'number' && Number.isInteger(rows) ? rows : null;
    }
  }
  return null;
}

async function runVotes(
  args: Extract<ProofDataArgs, { mode: 'votes' }>,
  p: ProofEnv,
): Promise<void> {
  currentStep = 'votes';
  const pool = openPool(p);
  let count: number;
  try {
    const seeded = await pool.query(
      'select count(*)::int as n from results where source_key like $1',
      [VOTES_SOURCE_LIKE],
    );
    if (countOf(seeded.rows, 'n') !== 0) {
      throw new ProofFailure({ step: 'votes', reason: 'already_seeded' });
    }
    const sampleLines = await sampleUsableLines(pool);
    const now = new Date();
    const today = todayUtc(now);
    const candidates = (await loadOffices(pool, null)).map((entry) => entry.office);
    const targets = pickVotesTargets(candidates, today);
    if (targets.length === 0) {
      throw new ProofFailure({ step: 'votes', reason: 'no_target_office' });
    }
    const targetSet = new Set(targets);
    const eligible = candidates.filter((o) => trainerBase(o) !== null && !targetSet.has(o.id));
    const sized = votesOfficeCount(sampleLines, eligible.length);
    if ('error' in sized) {
      throw new ProofFailure({
        step: 'votes',
        reason: sized.error,
        needed: sized.needed,
        available: eligible.length,
      });
    }
    count = sized.count;
    const given = eligible.slice(0, count);
    const rows = planVotesResults(given, mulberry32(VOTES_PROOF_SEED), newId);
    await insertVotesResults(pool, rows);
    emit('votes_data', {
      offices: count,
      results: rows.length,
      sample_usable_lines: sampleLines,
      targets: targets.length,
    });

    currentStep = 'score';
    await withBoss(p, (boss) => runScoreOffices(boss, SCORE_WAIT_MS));

    currentStep = 'votes';
    const noon = noonOf(today);
    const targetRows = await loadOffices(pool, targets);
    const scored = await loadOffices(
      pool,
      given.map((o) => o.id),
    );
    const withResults = scored
      .filter(
        ({ office }) =>
          office.decidedIn === 'general' &&
          targetElection(office.elections, 'general', null, office.zone, noon).target !== null,
      )
      .slice(0, VOTES_PROOF_WITH_RESULTS);
    if (withResults.length === 0) {
      throw new ProofFailure({ step: 'votes', reason: 'no_results_office' });
    }
    if (withResults.some(({ stored }) => stored.votesEstimated !== false)) {
      throw new ProofFailure({ step: 'votes', reason: 'results_not_scored' });
    }
    const state: VotesProofState = {
      format: 'votes-proof-state-v1',
      createdAt: new Date().toISOString(),
      targets: targetRows.map(({ office, stored }) => ({
        officeId: office.id,
        slug: office.slug,
        before: stored,
      })),
      withResults: withResults.map(({ office, stored }) => ({
        officeId: office.id,
        before: stored,
      })),
    };
    const statePath = resolve(args.statePath);
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  } finally {
    await pool.end();
  }

  const pointer = await exportSteps(p);
  const votesRows = votesRowsOf(pointer);
  const needed = 3 * count;
  emit('votes_export', { votes_rows: votesRows, needed });
  if (votesRows === null || votesRows < needed) {
    throw new ProofFailure({ step: 'export', reason: 'too_few_votes_rows' });
  }
}

type ActiveModelRow = { name: string; version: string; model: unknown };

async function activeVotesRows(pool: Pool): Promise<ActiveModelRow[]> {
  const rows = await pool.query<ActiveModelRow>(
    `select name, version, model from model_versions
     where status = 'active' and name = any($1::text[])`,
    [[...VOTES_MODELS]],
  );
  return rows.rows;
}

function readVotesState(path: string): VotesProofState {
  const file = resolve(path);
  const state = existsSync(file) ? parseVotesProofState(readFileSync(file, 'utf8')) : null;
  if (state === null) {
    throw new ProofFailure({ step: 'check', reason: 'bad_state' });
  }
  return state;
}

async function checkPage(p: ProofEnv, slug: string, stored: VotesSnapshot): Promise<void> {
  const response = await fetch(`${p.baseUrl}/v1/offices/${encodeURIComponent(slug)}`, {
    headers: { 'X-OS-Client': 'web/1.0.0' },
    redirect: 'manual',
  });
  const text = await response.text();
  if (response.status !== 200) {
    throw new ProofFailure({ step: 'page', reason: 'http', status: response.status });
  }
  const office = recordOf(parseJsonOrUndefined(text));
  const shown: VotesSnapshot = {
    votesToWin: typeof office?.votesToWin === 'number' ? office.votesToWin : null,
    votesLow: typeof office?.votesLow === 'number' ? office.votesLow : null,
    votesHigh: typeof office?.votesHigh === 'number' ? office.votesHigh : null,
    votesEstimated: typeof office?.votesEstimated === 'boolean' ? office.votesEstimated : null,
  };
  if (!sameVotes(shown, stored) || shown.votesEstimated !== true) {
    throw new ProofFailure({ step: 'page', reason: 'page_mismatch', office: slug });
  }
  emit('votes_page', { office: slug, votes: shown.votesToWin, estimated: true });
}

async function runVotesCheck(
  args: Extract<ProofDataArgs, { mode: 'votes-check' }>,
  p: ProofEnv,
): Promise<void> {
  currentStep = 'check';
  const state = readVotesState(args.statePath);
  const pool = openPool(p);
  try {
    const active = await activeVotesRows(pool);
    let models: CompiledVotesModels | null = null;
    if (args.phase === 'model') {
      const byName = new Map(active.map((row) => [row.name, row.model]));
      if (VOTES_MODELS.some((name) => !byName.has(name))) {
        throw new ProofFailure({ step: 'check', reason: 'models_not_active' });
      }
      models = compileVotesModels({
        point: byName.get(VOTES_MODEL_NAMES.point),
        q10: byName.get(VOTES_MODEL_NAMES.q10),
        q90: byName.get(VOTES_MODEL_NAMES.q90),
      });
    } else if (active.length > 0) {
      throw new ProofFailure({ step: 'check', reason: 'models_still_active' });
    }
    const now = new Date();
    currentStep = 'score';
    await withBoss(p, (boss) => runScoreOffices(boss, SCORE_WAIT_MS));
    currentStep = 'check';

    const targets = await loadOffices(
      pool,
      state.targets.map((t) => t.officeId),
    );
    const byId = new Map(targets.map((entry) => [entry.office.id, entry]));
    let mismatch: string | null = null;
    let changed: { slug: string; stored: VotesSnapshot } | null = null;
    for (const target of state.targets) {
      const entry = byId.get(target.officeId);
      if (entry === undefined) {
        throw new ProofFailure({ step: 'check', reason: 'target_missing', office: target.slug });
      }
      const { stored } = entry;
      if (models !== null) {
        const want = expectedTargetVotes(models, entry.office, now);
        emit('votes_target', {
          office: target.slug,
          table: target.before.votesToWin,
          model: stored.votesToWin,
          low: stored.votesLow,
          high: stored.votesHigh,
        });
        const ordered =
          stored.votesLow !== null &&
          stored.votesToWin !== null &&
          stored.votesHigh !== null &&
          stored.votesLow <= stored.votesToWin &&
          stored.votesToWin <= stored.votesHigh;
        if (want === null || !sameVotes(stored, want) || !ordered) {
          mismatch ??= target.slug;
        }
        if (changed === null && !sameVotes(stored, target.before)) {
          changed = { slug: target.slug, stored };
        }
      } else if (!sameVotes(stored, target.before) || stored.votesEstimated !== true) {
        mismatch ??= target.slug;
      }
    }
    if (mismatch !== null) {
      throw new ProofFailure({ step: 'check', reason: 'target_mismatch', office: mismatch });
    }
    const scored = await loadOffices(
      pool,
      state.withResults.map((o) => o.officeId),
    );
    const scoredById = new Map(scored.map((entry) => [entry.office.id, entry.stored]));
    for (const office of state.withResults) {
      const stored = scoredById.get(office.officeId);
      if (stored === undefined || !sameVotes(stored, office.before)) {
        throw new ProofFailure({ step: 'check', reason: 'results_office_changed' });
      }
    }
    if (models !== null) {
      if (changed === null) {
        throw new ProofFailure({ step: 'check', reason: 'model_equals_table' });
      }
      currentStep = 'page';
      await checkPage(p, changed.slug, changed.stored);
    } else {
      emit('votes_restored', {
        targets: state.targets.length,
        with_results: state.withResults.length,
      });
    }
  } finally {
    await pool.end();
  }
}

const INSERT_ACTIVE = `insert into model_versions (id, name, version, object_key, model, metrics, status,
    activated_at)
  values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, 'active', now())
  on conflict (name, version) do update set status = 'active', activated_at = now(), retired_at = null`;

async function runScoreTiming(
  args: Extract<ProofDataArgs, { mode: 'score-timing' }>,
  p: ProofEnv,
): Promise<void> {
  currentStep = 'timing';
  const pool = openPool(p);
  try {
    const live = await pool.query(
      'select count(*)::int as n from offices where retired_at is null',
    );
    const offices = countOf(live.rows, 'n');
    if (offices === 0) {
      throw new ProofFailure({ step: 'timing', reason: 'standin_empty' });
    }
    if ((await activeVotesRows(pool)).length > 0) {
      throw new ProofFailure({ step: 'timing', reason: 'standin_models_active' });
    }
    const store = dataStore(p);
    const files: { name: string; model: string; metrics: string }[] = [];
    for (const name of VOTES_MODELS) {
      const prefix = `models/${name}/${args.version}/`;
      const [model, metrics] = await Promise.all([
        readText(store, `${prefix}model.json`),
        readText(store, `${prefix}metrics.json`),
      ]);
      if (model === null || metrics === null) {
        throw new ProofFailure({ step: 'timing', reason: 'models_missing', name });
      }
      files.push({ name, model, metrics });
    }
    const [point, q10, q90] = files;
    if (point === undefined || q10 === undefined || q90 === undefined) {
      throw new ProofFailure({ step: 'timing', reason: 'models_missing' });
    }
    // Throws VotesModelError for a set J-score.offices could not use.
    compileVotesModels({
      point: parseJsonOrUndefined(point.model),
      q10: parseJsonOrUndefined(q10.model),
      q90: parseJsonOrUndefined(q90.model),
    });

    const durations = await withBoss(p, async (boss) => {
      currentStep = 'score';
      const without = await runScoreOffices(boss, SCORE_TIMING_WAIT_MS);
      // Both are set before the return: a failed run throws past it.
      let withModels = 0;
      let restore = 0;
      try {
        currentStep = 'timing';
        await inTransaction(pool, async (client) => {
          for (const file of files) {
            await client.query(INSERT_ACTIVE, [
              newId(),
              file.name,
              args.version,
              `models/${file.name}/${args.version}/model.json`,
              file.model,
              file.metrics,
            ]);
          }
        });
        currentStep = 'score';
        withModels = (await runScoreOffices(boss, SCORE_TIMING_WAIT_MS)).durationMs;
      } finally {
        await pool.query(
          `update model_versions set status = 'retired', retired_at = now()
           where name = any($1::text[]) and status = 'active'`,
          [[...VOTES_MODELS]],
        );
        restore = (await runScoreOffices(boss, SCORE_TIMING_WAIT_MS)).durationMs;
      }
      return { without: without.durationMs, withModels, restore };
    });
    currentStep = 'timing';
    emit('score_timing', {
      offices,
      without_ms: durations.without,
      with_ms: durations.withModels,
      restore_ms: durations.restore,
      timeout_ms: SCORE_TIMEOUT_MS,
    });
    if (
      [durations.without, durations.withModels, durations.restore].some(
        (ms) => ms >= SCORE_TIMEOUT_MS,
      )
    ) {
      throw new ProofFailure({ step: 'timing', reason: 'over_timeout' });
    }
  } finally {
    await pool.end();
  }
}

// The phases.

type Role = 'model' | 'holdout' | 'personalize-off' | 'search';
const PROBE_ADDRESS: Readonly<Record<Role, string>> = {
  model: '198.51.100.201',
  holdout: '198.51.100.202',
  'personalize-off': '198.51.100.203',
  search: '198.51.100.204',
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
  probe: Pick<ProbeCandidate, 'id' | 'handle'>,
  file = join(dir, `${role}.token`),
): Promise<string> {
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

/** Waits until every API replica has reloaded its models after the change at `changedAt`. */
async function waitForSwitch(pool: Pool, changedAt: Date): Promise<void> {
  // The database's clock on both sides; one millisecond more covers the microseconds a Date drops.
  const until = new Date(changedAt.getTime() + 1);
  for (;;) {
    const ready = await pool.query<{ ready: boolean }>(
      `select now() >= $1::timestamptz + interval '${String(SWITCH_WAIT_SECONDS)} seconds' as ready`,
      [until.toISOString()],
    );
    if (ready.rows[0]?.ready === true) {
      return;
    }
    await delay(1000);
  }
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
      await waitForSwitch(pool, tChange);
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

function writeEaseState(path: string, state: EaseProofState): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`);
}

function readEaseState(path: string): EaseProofState {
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
  writeEaseState(args.statePath, {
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
  const state = readEaseState(args.statePath);
  const pool = openPool(p);
  try {
    const active = await activeEaseRows(pool);
    if (args.phase === 'before') {
      if (active > 0) {
        throw new ProofFailure({ step: 'ease_check', reason: 'ease_model_active' });
      }
      await withBoss(p, (boss) => runScoreOffices(boss, SCORE_WAIT_MS));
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
      writeEaseState(args.statePath, {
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
    await withBoss(p, (boss) => runScoreOffices(boss, SCORE_WAIT_MS));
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
// The filing matcher proof: the database, the export and the match.

const PROOF_DECISIONS_LIKE = 'proof:matcher%';
const PROOF_DECIDED_LIKE = 'proof:matcher:%';
const PROOF_FILING_SOURCE = 'proof-matcher';
const MATCHER_FILE = 'matcher.ndjson.gz'; // J-ml.export
const MINUTE_MS = 60_000;

/** The rows' columns as one array parameter each. */
function columnsOf(rows: readonly (readonly unknown[])[], count: number): unknown[][] {
  return Array.from({ length: count }, (_, c) => rows.map((row) => row[c]));
}

const INSERT_DECISIONS = `insert into unmatched_filings (id, filing_key, kind, source, state, raw, reason, suggested,
                               features, resolution, office_id, person_id, decided_by, resolved_at, created_at)
select x.id, x.filing_key, 'filing', 'proof-matcher', 'ZZ', x.raw::jsonb, 'queue', null, x.features::jsonb,
       x.resolution, null, null, $7::uuid, x.resolved_at, x.resolved_at - interval '1 day'
from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::timestamptz[])
  as x(id, filing_key, raw, features, resolution, resolved_at)
on conflict (filing_key) do nothing`;

async function insertDecisions(
  pool: Pool,
  adminId: string,
  rows: readonly { row: ProofDecisionRow; resolvedAt: Date }[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  const values = rows.map(({ row, resolvedAt }) => [
    civicId('unmatched_filings', row.filingKey),
    row.filingKey,
    JSON.stringify(row.raw),
    row.features === null ? null : JSON.stringify(row.features),
    row.resolution,
    resolvedAt.toISOString(),
  ]);
  const inserted = await inTransaction(pool, (client) =>
    client.query(INSERT_DECISIONS, [...columnsOf(values, 6), adminId]),
  );
  if (inserted.rowCount !== rows.length) {
    throw new ProofFailure({ step: 'matcher', reason: 'rows_missing' });
  }
}

function decidedRows(
  from: number,
  to: number,
  now: Date,
): { row: ProofDecisionRow; resolvedAt: Date }[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, offset) => {
    const index = from + offset;
    return {
      row: proofDecisionRow(index),
      resolvedAt: new Date(now.getTime() - (1000 - index) * MINUTE_MS),
    };
  });
}

function expectMatcherGate(decisions: number): void {
  const expected = expectedMatcherGate(decisions);
  emit('expect', {
    key: 'gate_filing_matcher',
    row: MATCHER_MODEL_NAME,
    decisions: expected.decisions,
    decisions_needed: MATCHER_GATE_DECISIONS,
    passes: expected.passes,
  });
}

/** The gate counts every decided filing, so only this script's rows may be decided on the stack. */
async function assertOnlyProofDecisions(pool: Pool): Promise<void> {
  const result = await pool.query(
    `select count(*)::int as n from unmatched_filings
     where resolved_at is not null and filing_key not like $1`,
    [PROOF_DECISIONS_LIKE],
  );
  if (countOf(result.rows, 'n') !== 0) {
    throw new ProofFailure({ step: 'matcher', reason: 'stack_not_fresh' });
  }
}

/** The seed admin's id: the synthetic decisions are recorded as its decisions. No sign-in. */
async function seedAdminId(pool: Pool): Promise<string> {
  const found = await pool.query<{ id: string }>(`select id from users where email = $1`, [
    'admin@example.test',
  ]);
  const admin = found.rows[0];
  if (admin === undefined) {
    throw new ProofFailure({ step: 'matcher', reason: 'no_admin' });
  }
  return admin.id;
}

function exportedRows(pointer: unknown, file: string): number | null {
  const files = recordOf(pointer)?.files;
  for (const entry of Array.isArray(files) ? files : []) {
    const record = recordOf(entry);
    if (record?.name === file && typeof record.rows === 'number') {
      return record.rows;
    }
  }
  return null;
}

async function runMatcher(
  args: Extract<ProofDataArgs, { mode: 'matcher' }>,
  p: ProofEnv,
): Promise<void> {
  const n = args.decisions;
  const firstEnd = Math.min(n, MATCHER_PROOF.firstReading);
  const pool = openPool(p);
  try {
    await assertOnlyProofDecisions(pool);
    if (args.part === 'one') {
      const cleared = await pool.query('delete from unmatched_filings where filing_key like $1', [
        PROOF_DECISIONS_LIKE,
      ]);
      emit('matcher_cleared', { rows: cleared.rowCount ?? 0 });
      const adminId = await seedAdminId(pool);
      const now = new Date();
      await insertDecisions(pool, adminId, [
        ...decidedRows(0, firstEnd, now),
        ...Array.from({ length: MATCHER_PROOF.rejected }, (_, r) => ({
          row: proofRejectedRow(r),
          resolvedAt: new Date(now.getTime() - (2000 - r) * MINUTE_MS),
        })),
      ]);
      expectMatcherGate(firstEnd);
      return;
    }
    const written = await pool.query(
      'select count(*)::int as n from unmatched_filings where filing_key like $1',
      [PROOF_DECIDED_LIKE],
    );
    if (countOf(written.rows, 'n') !== firstEnd) {
      throw new ProofFailure({ step: 'matcher', reason: 'part_one_missing' });
    }
    const adminId = await seedAdminId(pool);
    await insertDecisions(pool, adminId, decidedRows(firstEnd, n, new Date()));
    expectMatcherGate(n);
  } finally {
    await pool.end();
  }
  const rows = exportedRows(await exportSteps(p), MATCHER_FILE);
  currentStep = args.mode;
  const expected = n + MATCHER_PROOF.rejected;
  if (rows !== expected) {
    throw new ProofFailure({
      step: 'matcher',
      reason: 'export_rows',
      matcher_rows: rows,
      expected,
    });
  }
  emit('matcher_export', { matcher_rows: rows, expected });
  const decided = Array.from({ length: n }, (_, index) => proofDecisionRow(index));
  emit('matcher_data', {
    decisions: n,
    matched: decided.filter((row) => row.resolution === 'matched').length,
    created: decided.filter((row) => row.resolution === 'created').length,
    rejected: MATCHER_PROOF.rejected,
    patterns: new Set(decided.map((row) => row.pattern)).size,
  });
}

const REPLAY_ELECTION_DAYS = 120; // the Election factory's distance (TEST-harness-factories)
const REPLAY_TOLERANCE = 1e-12;
const CIVIC_LOCK_KEY = 7310004; // the civic lock the bundle and score jobs share
const CIVIC_LOCK_TRIES = 30;
const CIVIC_LOCK_WAIT_MS = 10_000;

/** The replay world's rows; every column not named keeps its default, geometry included. */
async function insertReplayWorld(pool: Pool, plan: readonly ReplayWorldRow[]): Promise<void> {
  const offices = plan.flatMap((w) =>
    (w.officeB === null ? [w.officeA] : [w.officeA, w.officeB]).map((o) => [
      o.id,
      o.sourceKey,
      o.slug,
      o.title,
      w.jurisdiction.id,
      w.district.id,
    ]),
  );
  const people = plan.flatMap((w) =>
    w.people.map((person) => [
      person.id,
      person.sourceKey,
      person.slug,
      person.name,
      person.firstName,
      person.middleName,
      person.lastName,
      person.suffix,
    ]),
  );
  const holders = plan.flatMap((w) =>
    w.holders.map((h) => [h.id, h.sourceKey, h.officeId, h.personId, h.seatLabel]),
  );
  const splits = plan.flatMap((w) =>
    w.split === null
      ? []
      : [[newId(), w.split.fromPersonId, w.split.toPersonId, JSON.stringify(w.split.moved)]],
  );
  await inTransaction(pool, async (client) => {
    await client.query(
      `insert into jurisdictions (id, source_key, name, kind, state)
       select x.id, x.source_key, x.name, 'county', 'ZZ'
       from unnest($1::uuid[], $2::text[], $3::text[]) as x(id, source_key, name)`,
      columnsOf(
        plan.map((w) => [w.jurisdiction.id, w.jurisdiction.sourceKey, w.jurisdiction.name]),
        3,
      ),
    );
    await client.query(
      `insert into districts (id, source_key, name, jurisdiction_id, level, geometry_quality)
       select x.id, x.source_key, x.name, x.jurisdiction_id, 'county', 'parent_fallback'
       from unnest($1::uuid[], $2::text[], $3::text[], $4::uuid[])
         as x(id, source_key, name, jurisdiction_id)`,
      columnsOf(
        plan.map((w) => [w.district.id, w.district.sourceKey, w.district.name, w.jurisdiction.id]),
        4,
      ),
    );
    await client.query(
      `insert into offices (id, source_key, slug, title, jurisdiction_id, district_id, office_type_id, state)
       select x.id, x.source_key, x.slug, x.title, x.jurisdiction_id, x.district_id,
              (select id from office_types order by id limit 1), 'ZZ'
       from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::uuid[], $6::uuid[])
         as x(id, source_key, slug, title, jurisdiction_id, district_id)`,
      columnsOf(offices, 6),
    );
    await client.query(
      `insert into elections (id, source_key, office_id, election_date, kind, party, turnout_class)
       select x.id, x.source_key, x.office_id, x.election_date, 'general', null, 'standalone_local'
       from unnest($1::uuid[], $2::text[], $3::uuid[], $4::date[])
         as x(id, source_key, office_id, election_date)`,
      columnsOf(
        plan.map((w) => [
          w.election.id,
          w.election.sourceKey,
          w.officeA.id,
          w.election.electionDate,
        ]),
        4,
      ),
    );
    await client.query(
      `insert into people (id, source_key, slug, name, first_name, middle_name, last_name, suffix)
       select x.id, x.source_key, x.slug, x.name, x.first_name, x.middle_name, x.last_name, x.suffix
       from unnest($1::uuid[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[])
         as x(id, source_key, slug, name, first_name, middle_name, last_name, suffix)`,
      columnsOf(people, 8),
    );
    await client.query(
      `insert into officeholders (id, source_key, office_id, person_id, seat_label)
       select x.id, x.source_key, x.office_id, x.person_id, x.seat_label
       from unnest($1::uuid[], $2::text[], $3::uuid[], $4::uuid[], $5::text[])
         as x(id, source_key, office_id, person_id, seat_label)`,
      columnsOf(holders, 5),
    );
    await client.query(
      `insert into person_merges (id, kind, from_person_id, to_person_id, moved, admin_id)
       select x.id, 'split', x.from_person_id, x.to_person_id, x.moved::jsonb, null
       from unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::text[])
         as x(id, from_person_id, to_person_id, moved)`,
      columnsOf(splits, 4),
    );
  });
}

type ReplayFiling = { row: number; world: ReplayWorldRow; pair: ReplayPair; filing: BFiling };

function replayFilings(plan: readonly ReplayWorldRow[]): ReplayFiling[] {
  return plan.map((world, index) => {
    const pair = REPLAY_PAIRS[index];
    if (pair?.row !== world.row) {
      throw new ProofFailure({ step: 'replay', reason: 'bad_plan' });
    }
    const parts = parseName(pair.filing, pair.filing.includes(',') ? 'last_first' : 'first_last');
    const key = filingKey({
      state: 'ZZ',
      source: PROOF_FILING_SOURCE,
      electionDate: world.election.electionDate,
      officeText: world.officeA.title,
      rawName: pair.filing,
    });
    const filing = BFilingSchema.parse({
      source_key: key,
      filing_key: key,
      source: PROOF_FILING_SOURCE,
      state: 'ZZ',
      election_kind: 'general',
      office_hint: world.officeA.slug,
      raw: {
        name: pair.filing,
        first_name: parts.first,
        middle_name: parts.middle,
        last_name: parts.last,
        suffix: parts.suffix,
        office_text: world.officeA.title,
        district_text: null,
        jurisdiction_text: world.jurisdiction.name,
        party: null,
        filed_on: null,
        status: 'filed',
        election_date: world.election.electionDate,
        source_url: PROOF_FILING_URL,
      },
    });
    return { row: world.row, world, pair, filing };
  });
}

type DryRun = {
  outcome: ReplayOutcome;
  candidates: { personId: string; nameSim: number; probability: number | null }[];
};

/** What decideFilingMatch gives for each filing over the same pool the match will read. */
async function replayDryRun(
  pool: Pool,
  filings: readonly ReplayFiling[],
  model: LinearModelFile | null,
): Promise<DryRun[]> {
  return createDb(pool).transaction(
    async (tx) => {
      const pairs = await loadNicknamePairs(tx);
      const runs: DryRun[] = [];
      for (const { world, filing } of filings) {
        const name = await filingNameFromRaw(tx, filing.raw);
        const candidates = await poolCandidates(tx, { officeId: world.officeA.id, name, pairs });
        runs.push({
          outcome: outcomeOfDecision(decideFilingMatch(candidates, model)),
          candidates: candidates.map((c) => ({
            personId: c.personId,
            nameSim: c.nameSim,
            probability: model === null ? null : matcherProbability(model, c),
          })),
        });
      }
      return runs;
    },
    { accessMode: 'read only' },
  );
}

/** One loaded filings bundle, its rows staged as the loader stages them. */
async function insertReplayBundle(pool: Pool, filings: readonly ReplayFiling[]): Promise<string> {
  const bundleId = newId();
  const version = `${new Date()
    .toISOString()
    .replace(/\.[0-9]{3}Z$/, 'Z')
    .replace(/[-:]/g, '')}-filings`;
  const staged: unknown[][] = filings.map(({ filing }, line) => [
    'filings',
    line,
    civicId('candidacies', filing.filing_key),
    filing.source_key,
    JSON.stringify(filing),
  ]);
  // A `none` snapshot: a missing row can never be read as a withdrawal (D-328).
  staged.push([
    'filing_sources',
    0,
    null,
    `${PROOF_FILING_SOURCE}|ZZ`,
    JSON.stringify({
      source: PROOF_FILING_SOURCE,
      state: 'ZZ',
      snapshot: 'none',
      fetched_at: null,
      rows: filings.length,
    }),
  ]);
  await inTransaction(pool, async (client) => {
    await client.query(
      `insert into data_bundles (id, version, kind, status, stats, loaded_at)
       values ($1, $2, 'filings', 'loaded', '{}'::jsonb, now())`,
      [bundleId, version],
    );
    await client.query(
      `insert into staging.bundle_rows (bundle_id, file, line, id, source_key, data)
       select $6::uuid, x.file, x.line, x.id, x.source_key, x.data::jsonb
       from unnest($1::text[], $2::int[], $3::uuid[], $4::text[], $5::text[])
         as x(file, line, id, source_key, data)`,
      [...columnsOf(staged, 5), bundleId],
    );
  });
  return bundleId;
}

/** Runs `body` holding the civic lock on a connection of its own, as J-filings.match holds it. */
async function withCivicLock<T>(pool: Pool, body: () => Promise<T>): Promise<T> {
  const client = await connectClient(pool);
  try {
    for (let attempt = 1; ; attempt += 1) {
      const answer = await client.query<{ locked: boolean }>(
        'select pg_try_advisory_lock($1) as locked',
        [CIVIC_LOCK_KEY],
      );
      if (answer.rows[0]?.locked === true) {
        break;
      }
      if (attempt >= CIVIC_LOCK_TRIES) {
        throw new ProofFailure({ step: 'replay', reason: 'civic_lock_busy' });
      }
      await delay(CIVIC_LOCK_WAIT_MS);
    }
    try {
      return await body();
    } finally {
      await client.query('select pg_advisory_unlock($1)', [CIVIC_LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}

/** What the match wrote for each filing, by its key. */
async function replayOutcomes(
  pool: Pool,
  filings: readonly ReplayFiling[],
): Promise<ReplayOutcome[]> {
  const keys = filings.map(({ filing }) => filing.filing_key);
  const queued = await pool.query<{
    filing_key: string;
    reason: string | null;
    suggested: unknown;
  }>(
    'select filing_key, reason, suggested from unmatched_filings where filing_key = any($1::text[])',
    [keys],
  );
  const attached = await pool.query<{
    filing_key: string;
    person_id: string;
    person_key: string;
    match_confidence: string | number | null;
  }>(
    `select f.filing_key, c.person_id, p.source_key as person_key, c.match_confidence
     from candidacy_filings f
     join candidacies c on c.id = f.candidacy_id
     join people p on p.id = c.person_id
     where f.filing_key = any($1::text[])`,
    [keys],
  );
  const queueOf = new Map(queued.rows.map((row) => [row.filing_key, row]));
  const attachedOf = new Map(attached.rows.map((row) => [row.filing_key, row]));
  return filings.map(({ row, filing }): ReplayOutcome => {
    const open = queueOf.get(filing.filing_key);
    if (open !== undefined) {
      if (open.reason !== 'queue') {
        throw new ProofFailure({ step: 'replay', reason: 'not_decided', row });
      }
      const entries: unknown[] = Array.isArray(open.suggested) ? open.suggested : [];
      return {
        decision: 'queue',
        personId: null,
        confidence: null,
        suggested: entries.map((entry) => {
          const value = recordOf(entry);
          const reasons: unknown[] = Array.isArray(value?.reasons) ? value.reasons : [];
          return {
            personId: String(value?.person_id),
            score: Number(value?.score),
            reasons: reasons.map(String),
          };
        }),
      };
    }
    const made = attachedOf.get(filing.filing_key);
    if (made === undefined) {
      throw new ProofFailure({ step: 'replay', reason: 'outcome_missing', row });
    }
    return made.person_key === `filing:${filing.filing_key}`
      ? { decision: 'new', personId: null, confidence: null, suggested: [] }
      : {
          decision: 'match',
          personId: made.person_id,
          confidence: made.match_confidence === null ? null : Number(made.match_confidence),
          suggested: [],
        };
  });
}

type ReplayPhaseState = {
  bundleId: string;
  matcher: { status: string; version: string | null };
  rows: {
    row: number;
    officeId: string;
    personIds: string[];
    outcome: ReplayOutcome;
    candidates: DryRun['candidates'];
  }[];
};
/** Ids and figures only, never a name or a filing key. */
type ReplayState = {
  format: 'matcher-replay-state-v1';
  phases: Partial<Record<ReplayPhase, ReplayPhaseState>>;
};

function readReplayState(path: string): ReplayState {
  if (!existsSync(path)) {
    return { format: 'matcher-replay-state-v1', phases: {} };
  }
  const value = recordOf(parseJsonOrUndefined(readFileSync(path, 'utf8')));
  if (value?.format !== 'matcher-replay-state-v1' || recordOf(value.phases) === null) {
    throw new ProofFailure({ step: 'replay', reason: 'state_invalid' });
  }
  return value as ReplayState;
}

function reasonsOf(outcome: ReplayOutcome): string {
  const reasons = [...new Set(outcome.suggested.flatMap((s) => s.reasons))];
  return reasons.length === 0 ? 'none' : reasons.join('+');
}

async function runMatcherReplay(
  args: Extract<ProofDataArgs, { mode: 'matcher-replay' }>,
  p: ProofEnv,
): Promise<void> {
  const { phase } = args;
  currentStep = 'replay';
  const state = readReplayState(args.statePath);
  // One connection holds the civic lock while the match uses the others.
  const pool = openPool(p, 4);
  try {
    const db = createDb(pool);
    const active = await readActiveMatcher(db);
    if (active.status === 'unusable') {
      throw new ProofFailure({ step: 'replay', reason: 'matcher_unusable' });
    }
    if (phase === 'model' && active.status !== 'active') {
      throw new ProofFailure({ step: 'replay', reason: 'matcher_not_active' });
    }
    if (phase === 'rules' && active.status !== 'none') {
      throw new ProofFailure({ step: 'replay', reason: 'matcher_still_active' });
    }
    const model = active.status === 'active' ? active.model : null;
    const version = active.status === 'active' ? active.version : null;
    const earlier = await pool.query('select count(*)::int as n from offices where slug like $1', [
      `proof-matcher-${phase}-%`,
    ]);
    if (countOf(earlier.rows, 'n') > 0) {
      throw new ProofFailure({ step: 'replay', reason: 'phase_done' });
    }
    const pairs = [...PROOF_NICKNAME_PAIRS].map((pair) => pair.split('|'));
    await pool.query(
      `insert into given_name_aliases (canonical, alias, source)
       select x.canonical, x.alias, 'admin' from unnest($1::text[], $2::text[]) as x(canonical, alias)
       on conflict do nothing`,
      columnsOf(pairs, 2),
    );
    const electionDate = addDays(new Date().toISOString().slice(0, 10), REPLAY_ELECTION_DAYS);
    const plan = planReplayWorld(phase, electionDate);
    await insertReplayWorld(pool, plan);
    const filings = replayFilings(plan);
    const expected = await replayDryRun(pool, filings, model);

    const bundleId = await insertReplayBundle(pool, filings);
    const notices: string[] = [];
    // Records the notice kinds the match would send; nothing reaches the queue.
    const enqueue: Enqueue = (_name, payload) => {
      const event = recordOf(payload)?.event;
      notices.push(typeof event === 'string' ? event : 'other');
      return Promise.resolve(null);
    };
    const result = await withCivicLock(pool, () =>
      matchFilings(db, bundleId, { approved: true, now: new Date(), enqueue }),
    );
    const outcomes = await replayOutcomes(pool, filings);

    const wanted = phase === 'model' ? 'active' : 'none';
    if (result.matcher.status !== wanted || result.matcher.version !== version) {
      throw new ProofFailure({ step: 'replay', reason: 'matcher_mismatch' });
    }
    const rows: ReplayPhaseState['rows'] = [];
    for (const [index, { row, world, pair }] of filings.entries()) {
      const dry = expected[index];
      const actual = outcomes[index];
      if (dry === undefined || actual === undefined) {
        throw new ProofFailure({ step: 'replay', reason: 'outcome_missing', row });
      }
      const field = compareOutcome(dry.outcome, actual, REPLAY_TOLERANCE);
      if (field !== null) {
        throw new ProofFailure({ step: 'replay', reason: 'outcome_mismatch', row, field });
      }
      if (phase === 'rules' && actual.decision !== pair.expected) {
        throw new ProofFailure({ step: 'replay', reason: 'launch_outcome', row });
      }
      if (phase === 'model' && REPLAY_NICKNAME_ROWS.includes(row) && actual.decision === 'match') {
        throw new ProofFailure({ step: 'replay', reason: 'nickname_matched', row });
      }
      if (row === REPLAY_SPLIT_ROW && actual.personId === world.split?.fromPersonId) {
        throw new ProofFailure({ step: 'replay', reason: 'split_matched', row });
      }
      rows.push({
        row,
        officeId: world.officeA.id,
        personIds: world.people.map((person) => person.id),
        outcome: actual,
        candidates: dry.candidates,
      });
      emit('matcher_pair', {
        phase,
        row,
        decision: actual.decision,
        reasons: reasonsOf(actual),
        top: actual.confidence ?? actual.suggested[0]?.score ?? null,
        expected: pair.expected,
      });
    }
    const count = (decision: ReplayOutcome['decision']): number =>
      outcomes.filter((outcome) => outcome.decision === decision).length;
    emit('matcher_replay', {
      phase,
      matcher: result.matcher.status,
      version: version ?? 'none',
      auto: count('match'),
      queue: count('queue'),
      new: count('new'),
      known: result.match.known,
      matched: result.match.matched,
      created: result.match.created,
      queued: result.match.queued,
      gone: result.match.gone,
      results_closed: result.match.results_closed,
      notices: notices.filter((event) => event === 'new_candidacy').length,
    });
    const modelPhase = state.phases.model;
    if (phase === 'rules' && modelPhase !== undefined) {
      const changed = rows.filter((now) => {
        const before = modelPhase.rows.find((entry) => entry.row === now.row)?.outcome;
        return (
          before?.decision !== now.outcome.decision || reasonsOf(before) !== reasonsOf(now.outcome)
        );
      });
      emit('matcher_diff', {
        rows_changed: changed.length,
        rows: changed.length === 0 ? 'none' : changed.map(({ row }) => String(row)).join('+'),
      });
    }
    state.phases[phase] = {
      bundleId,
      matcher: { status: result.matcher.status, version },
      rows,
    };
    mkdirSync(dirname(args.statePath), { recursive: true });
    writeFileSync(args.statePath, `${JSON.stringify(state, null, 2)}\n`);
  } finally {
    await pool.end();
  }
}

// ---------------------------------------------------------------------------------------------
// The search re-rank proof: the logged searches and the three phases.

const SEARCH_POOL_OTHERS = 2_000;
const SEARCH_INSERT_BATCH = 500;
const INSERT_SEARCHES = `insert into search_log (query, result_count, power_scores, result_office_ids, clicked_office_id, created_at)
select x.query, x.result_count, x.power_scores::jsonb, x.result_office_ids::uuid[], x.clicked_office_id, x.created_at
from unnest($1::text[], $2::int[], $3::text[], $4::text[], $5::uuid[], $6::timestamptz[])
  as x(query, result_count, power_scores, result_office_ids, clicked_office_id, created_at)`;

async function loadSearchPool(pool: Pool): Promise<SearchProofPool> {
  const held = await pool.query<{
    power_id: string;
    office_id: string;
    relevance: number;
    level: OfficeLevel;
  }>(
    `select op.power_id, op.office_id, op.relevance, t.level
     from office_powers op
     join offices o on o.id = op.office_id and o.retired_at is null and not o.placeholder
     join office_types t on t.id = o.office_type_id
     order by op.power_id, op.office_id`,
  );
  const offices = await pool.query<{ id: string; level: OfficeLevel }>(
    `select o.id, t.level from offices o join office_types t on t.id = o.office_type_id
     where o.retired_at is null and not o.placeholder
     order by o.id limit ${String(SEARCH_POOL_OTHERS)}`,
  );
  const holders = new Map<string, string[]>();
  const relevance = new Map<string, number>();
  const levels = new Map<string, OfficeLevel>(offices.rows.map((row) => [row.id, row.level]));
  for (const row of held.rows) {
    holders.set(row.power_id, [...(holders.get(row.power_id) ?? []), row.office_id]);
    relevance.set(`${row.office_id}|${row.power_id}`, row.relevance);
    levels.set(row.office_id, row.level);
  }
  return {
    powers: [...holders]
      .filter(([, ids]) => ids.length >= SEARCH_PROOF.minHolders)
      .map(([id]) => id)
      .sort(),
    holders,
    relevance,
    levels,
    others: offices.rows.map((row) => row.id),
  };
}

async function runSearchData(p: ProofEnv): Promise<void> {
  currentStep = 'search';
  const pool = openPool(p);
  try {
    const versions = await pool.query(
      'select count(*)::int as n from model_versions where name = $1',
      [SEARCH_RERANK_MODEL],
    );
    if (countOf(versions.rows, 'n') !== 0) {
      throw new ProofFailure({ step: 'search', reason: 'stack_not_fresh' });
    }
    const offices = await loadSearchPool(pool);
    const check = checkSearchPool(offices);
    if (check !== 'ok') {
      throw new ProofFailure({ step: 'search', reason: check });
    }
    const rows = searchProofRows(offices, new Date());
    const clicked = rows.filter((row) => row.clickedOfficeId !== null).length;
    await inTransaction(pool, async (client) => {
      await client.query(
        `delete from search_log
         where query like 'proof search topic %' or query like 'who proof search topic %'`,
      );
      for (const batch of chunk(rows, SEARCH_INSERT_BATCH)) {
        await client.query(
          INSERT_SEARCHES,
          columnsOf(
            batch.map((row) => [
              row.query,
              row.resultOfficeIds.length,
              JSON.stringify(row.powerScores),
              `{${row.resultOfficeIds.join(',')}}`,
              row.clickedOfficeId,
              row.createdAt.toISOString(),
            ]),
            6,
          ),
        );
      }
    });
    const stored = await pool.query(
      `select count(*) filter (where clicked_office_id is not null)::int as n
       from search_log where query like '%proof search topic %'`,
    );
    if (countOf(stored.rows, 'n') !== clicked || clicked < SEARCH_PROOF.minClicked) {
      throw new ProofFailure({ step: 'search', reason: 'clicked_mismatch' });
    }
    emit('search_data', { rows: rows.length, clicked, queries: SEARCH_PROOF.queries });
  } finally {
    await pool.end();
  }
}

const SEARCH_PROBE_HANDLE = 'seed_user_01';
/** The `search` limit is 60 a minute for a user. */
const SEARCH_GAP_MS = 1_050;
const SEARCH_PAGE = 50; // the largest page of E-EXP-04
const SEARCH_HOLDOUT_PROBES = 2;
const SEARCH_RERANKED_PROBES = 8;
const SEARCH_MIN_HOLDOUT = 1;
const SEARCH_MIN_RERANKED = 3;
/** No baseline starts in the last hour of a UTC day: the holdout turns over at midnight. */
const SEARCH_LAST_HOUR = 23;

type SearchProbe = SearchProofState['probes'][number];
type ProbeUser = { id: string; token: string };
type SearchAnswer = { searchId: string | null; items: ProofSearchItem[] };

function normalizedOf(question: string): string {
  const normalized = normalizeQuery(question);
  if (normalized === null) {
    throw new RangeError('a proof question normalizes to nothing');
  }
  return normalized;
}

async function askSearch(baseUrl: string, token: string, question: string): Promise<SearchAnswer> {
  const params = new URLSearchParams({ q: question, type: 'all', limit: String(SEARCH_PAGE) });
  const answer = await call(baseUrl, 'search', 'GET', `/v1/search?${params.toString()}`, token);
  expectStatus(answer, 200, currentStep);
  const parsed = SearchResultSchema.safeParse(answer.body);
  if (!parsed.success) {
    throw new ProofFailure({ step: currentStep, reason: 'bad_answer' });
  }
  return {
    searchId: parsed.data.searchId,
    items: parsed.data.items.map((item): ProofSearchItem => {
      switch (item.kind) {
        case 'office':
          return { kind: 'office', id: item.office.id, via: item.via };
        case 'person':
          return { kind: 'person', id: item.person.id, via: null };
        case 'user':
          return { kind: 'user', id: item.user.id, via: null };
      }
    }),
  };
}

async function searchLogCount(pool: Pool): Promise<number> {
  return countOf((await pool.query('select count(*)::int as n from search_log')).rows, 'n');
}

/** Seconds from `at` to now, on the database's clock. */
async function secondsSince(pool: Pool, at: Date): Promise<number> {
  const result = await pool.query<{ seconds: number }>(
    'select extract(epoch from now() - $1::timestamptz)::float8 as seconds',
    [at.toISOString()],
  );
  return round(result.rows[0]?.seconds ?? Number.NaN, 1);
}

/** The probe's id and session, checked against the guarded database. */
async function searchProbeUser(pool: Pool, p: ProofEnv, sessionsDir: string): Promise<ProbeUser> {
  const found = await pool.query<{ id: string }>(
    `select u.id from users u
     where u.handle = $1 and exists (select 1 from user_districts d where d.user_id = u.id)`,
    [SEARCH_PROBE_HANDLE],
  );
  const id = found.rows[0]?.id;
  if (id === undefined) {
    throw new ProofFailure({ step: 'search-proof', reason: 'no_probe' });
  }
  if (!existsSync(sessionsDir)) {
    mkdirSync(sessionsDir, { recursive: true, mode: 0o700 });
  }
  const token = await probeSession(
    p.baseUrl,
    sessionsDir,
    'search',
    { id, handle: SEARCH_PROBE_HANDLE },
    join(sessionsDir, 'probe'),
  );
  // The seeded stack and the stand-in both serve this port: the API must read the guarded database.
  const me = await call(p.baseUrl, 'search', 'GET', '/v1/me', token);
  if (me.status !== 200 || recordOf(me.body)?.id !== id) {
    throw new ProofFailure({ step: 'guard', reason: 'api_database_mismatch' }, 2);
  }
  return { id, token };
}

async function loggedSearch(pool: Pool, question: string): Promise<SearchProbe['row'] | null> {
  // The stored form of the query; the office id only makes the row exist.
  const stored = searchLogRow(question, normalizedOf(question), [], [SEARCH_PROBE_HANDLE])?.query;
  const result = await pool.query<{
    power_scores: { power_id: string; score: number }[] | null;
    result_office_ids: string[] | null;
    result_count: number;
  }>(
    `select power_scores, result_office_ids, result_count from search_log
     where query = $1 order by id desc limit 1`,
    [stored],
  );
  const row = result.rows[0];
  return row === undefined
    ? null
    : {
        powerScores: row.power_scores ?? [],
        resultOfficeIds: row.result_office_ids ?? [],
        resultCount: row.result_count,
      };
}

const officeIdsOf = (items: readonly ProofSearchItem[]): string[] =>
  items.filter((item) => item.kind === 'office').map((item) => item.id);

async function searchBaseline(
  pool: Pool,
  p: ProofEnv,
  user: ProbeUser,
  version: string,
): Promise<SearchProofState> {
  const recent = await pool.query<{ at: Date | null; active: boolean | null }>(
    `select max(retired_at) as at, bool_or(status = 'active') as active
     from model_versions where name = $1`,
    [SEARCH_RERANK_MODEL],
  );
  if (recent.rows[0]?.active === true) {
    throw new ProofFailure({ step: 'search-proof', reason: 'model_active' });
  }
  const retiredAt = recent.rows[0]?.at ?? null;
  if (retiredAt !== null) {
    await waitForSwitch(pool, retiredAt);
  }
  const probes: SearchProbe[] = [];
  const kept = (holdout: boolean): number =>
    probes.filter((probe) => probe.holdout === holdout).length;
  for (const question of SEARCH_PROOF_QUESTIONS) {
    if (kept(true) >= SEARCH_HOLDOUT_PROBES && kept(false) >= SEARCH_RERANKED_PROBES) {
      break;
    }
    const holdout = isRerankHoldout(normalizedOf(question), new Date());
    if (kept(holdout) >= (holdout ? SEARCH_HOLDOUT_PROBES : SEARCH_RERANKED_PROBES)) {
      continue;
    }
    await delay(SEARCH_GAP_MS);
    const answer = await askSearch(p.baseUrl, user.token, question);
    const officeIds = officeIdsOf(answer.items);
    if (answer.searchId === null || officeIds.length < 2 || officeIds.length >= SEARCH_PAGE) {
      continue;
    }
    const row = await loggedSearch(pool, question);
    if (row === null || !isDeepStrictEqual(row.resultOfficeIds, officeIds)) {
      throw new ProofFailure({ step: 'search-proof', reason: 'log_mismatch' });
    }
    probes.push({ question, holdout, items: answer.items, row });
  }
  if (kept(true) < SEARCH_MIN_HOLDOUT || kept(false) < SEARCH_MIN_RERANKED) {
    throw new ProofFailure({
      step: 'search-proof',
      reason: 'too_few_probes',
      holdout: kept(true),
      reranked: kept(false),
    });
  }
  emit('search_phase', {
    name: 'baseline',
    probes: probes.length,
    holdout: kept(true),
    reranked: kept(false),
    logged: probes.length,
  });
  return { format: 'search-proof-state-v1', utcDate: todayUtc(new Date()), version, probes };
}

/** The page the active model must give for a probe (L-search step 4), from its logged row. */
async function rerankedItems(
  pool: Pool,
  model: ReturnType<typeof compileGbdt>,
  userId: string,
  probe: SearchProbe,
): Promise<ProofSearchItem[]> {
  const { row } = probe;
  const loggedPowers = row.powerScores.map((s) => ({ powerId: s.power_id, score: s.score }));
  const powerIds = loggedPowers.map((power) => power.powerId);
  const facts = await searchRerankFacts(createDb(pool), row.resultOfficeIds, powerIds);
  const query = {
    normalized: normalizedOf(probe.question),
    loggedPowers,
    officeCount: row.resultCount,
  };
  const scores = new Map<string, number>();
  for (const [i, id] of row.resultOfficeIds.entries()) {
    const fact = facts.get(id);
    if (fact !== undefined) {
      const features = searchRerankFeatures(toSearchRerankOffice(fact, powerIds), i, query);
      scores.set(id, predict(model, featureVector(model, features)));
    }
  }
  const districts = await pool.query<{ id: string }>(
    `select o.id from offices o where o.id = any($2::uuid[])
       and exists (select 1 from user_districts ud where ud.user_id = $1 and ud.district_id = o.district_id)`,
    [userId, row.resultOfficeIds],
  );
  return expectedItems(probe.items, scores, new Set(districts.rows.map((office) => office.id)));
}

async function searchActive(
  pool: Pool,
  p: ProofEnv,
  user: ProbeUser,
  state: SearchProofState,
): Promise<void> {
  currentStep = 'active';
  const found = await pool.query<{ status: string; activated_at: Date | null; model: unknown }>(
    'select status, activated_at, model from model_versions where name = $1 and version = $2',
    [SEARCH_RERANK_MODEL, state.version],
  );
  const row = found.rows[0];
  if (row?.status !== 'active' || row.activated_at === null) {
    throw new ProofFailure({ step: 'active', reason: 'not_active' });
  }
  const model = compileGbdt(GbdtModelFileSchema.parse(row.model));
  await waitForSwitch(pool, row.activated_at);
  let logged = 0;
  let reordered = 0;
  let switchSeconds: number | null = null;
  for (const [index, probe] of state.probes.entries()) {
    const fail = (reason: string): ProofFailure =>
      new ProofFailure({ step: 'active', reason, probe: index + 1 });
    await delay(SEARCH_GAP_MS);
    const before = await searchLogCount(pool);
    const answer = await askSearch(p.baseUrl, user.token, probe.question);
    const written = (await searchLogCount(pool)) - before;
    if (probe.holdout) {
      if (!isDeepStrictEqual(answer.items, probe.items)) {
        throw fail('holdout_changed');
      }
      if (answer.searchId === null || written !== 1) {
        throw fail('not_logged');
      }
      logged += written;
      continue;
    }
    if (answer.searchId !== null || written !== 0) {
      throw fail('logged');
    }
    const expected = await rerankedItems(pool, model, user.id, probe);
    if (!isDeepStrictEqual(answer.items, expected)) {
      throw fail('order_mismatch');
    }
    switchSeconds ??= await secondsSince(pool, row.activated_at);
    if (!isDeepStrictEqual(answer.items, probe.items)) {
      reordered += 1;
    }
  }
  if (reordered === 0) {
    throw new ProofFailure({ step: 'active', reason: 'order_unchanged' });
  }
  const holdout = state.probes.filter((probe) => probe.holdout).length;
  emit('search_phase', {
    name: 'active',
    probes: state.probes.length,
    holdout,
    reranked: state.probes.length - holdout,
    logged,
    reordered,
    switch_seconds: switchSeconds,
  });
}

async function searchDeactivated(
  pool: Pool,
  p: ProofEnv,
  user: ProbeUser,
  state: SearchProofState,
): Promise<void> {
  currentStep = 'deactivated';
  const found = await pool.query<{ version: string; status: string; retired_at: Date | null }>(
    'select version, status, retired_at from model_versions where name = $1',
    [SEARCH_RERANK_MODEL],
  );
  if (found.rows.some((row) => row.status === 'active')) {
    throw new ProofFailure({ step: 'deactivated', reason: 'still_active' });
  }
  const retiredAt = found.rows.find((row) => row.version === state.version)?.retired_at ?? null;
  if (retiredAt === null) {
    throw new ProofFailure({ step: 'deactivated', reason: 'not_retired' });
  }
  await waitForSwitch(pool, retiredAt);
  let logged = 0;
  let switchSeconds: number | null = null;
  for (const [index, probe] of state.probes.entries()) {
    await delay(SEARCH_GAP_MS);
    const before = await searchLogCount(pool);
    const answer = await askSearch(p.baseUrl, user.token, probe.question);
    const written = (await searchLogCount(pool)) - before;
    if (!isDeepStrictEqual(answer.items, probe.items)) {
      throw new ProofFailure({ step: 'deactivated', reason: 'order_mismatch', probe: index + 1 });
    }
    if (answer.searchId === null || written !== 1) {
      throw new ProofFailure({ step: 'deactivated', reason: 'not_logged', probe: index + 1 });
    }
    logged += written;
    switchSeconds ??= await secondsSince(pool, retiredAt);
  }
  emit('search_phase', {
    name: 'deactivated',
    probes: state.probes.length,
    logged,
    switch_seconds: switchSeconds,
  });
}

async function runSearchProof(
  args: Extract<ProofDataArgs, { mode: 'search-proof' }>,
  p: ProofEnv,
): Promise<void> {
  const { phase, version, statePath, sessionsDir } = args;
  currentStep = 'search-proof';
  if (phase === 'baseline' && new Date().getUTCHours() >= SEARCH_LAST_HOUR) {
    throw new ProofFailure({ step: 'search-proof', reason: 'utc_day_end' });
  }
  const pool = openPool(p);
  try {
    const found = await pool.query<{ has_model: boolean }>(
      `select status, (model is not null) as has_model from model_versions
       where name = $1 and version = $2`,
      [SEARCH_RERANK_MODEL, version],
    );
    if (found.rows[0]?.has_model !== true) {
      throw new ProofFailure({ step: 'search-proof', reason: 'missing_version' });
    }
    if (phase === 'baseline') {
      const user = await searchProbeUser(pool, p, sessionsDir);
      const state = await searchBaseline(pool, p, user, version);
      // The state holds the probes' questions: only this account reads it.
      mkdirSync(dirname(statePath), { recursive: true });
      writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
      chmodSync(statePath, 0o600);
      return;
    }
    const state = existsSync(statePath)
      ? parseSearchProofState(readFileSync(statePath, 'utf8'))
      : null;
    if (state?.version !== version) {
      throw new ProofFailure({ step: 'search-proof', reason: 'no_state' });
    }
    if (state.utcDate !== todayUtc(new Date())) {
      throw new ProofFailure({ step: 'search-proof', reason: 'utc_day_changed' });
    }
    const user = await searchProbeUser(pool, p, sessionsDir);
    if (phase === 'active') {
      await searchActive(pool, p, user, state);
    } else {
      await searchDeactivated(pool, p, user, state);
      emit('done', { phases: 3 });
    }
  } finally {
    await pool.end();
  }
}

// ---------------------------------------------------------------------------------------------

export async function main(argv: readonly string[], env: Env = process.env): Promise<number> {
  try {
    const args = parseProofDataArgs(argv);
    const p = proofEnv(env, args.baseUrl);
    if (args.mode === 'score-timing') {
      assertStandInTarget(p);
    } else {
      assertLocalProofTarget(p);
    }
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
      case 'votes':
        await runVotes(args, p);
        break;
      case 'votes-check':
        await runVotesCheck(args, p);
        break;
      case 'score-timing':
        await runScoreTiming(args, p);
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
      case 'matcher':
        await runMatcher(args, p);
        break;
      case 'matcher-replay':
        await runMatcherReplay(args, p);
        break;
      case 'search':
        await runSearchData(p);
        break;
      case 'search-proof':
        await runSearchProof(args, p);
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
    if (error instanceof ScoreRunError) {
      console.log(proofLine('failed', { step: 'score', reason: error.reason }));
      return 1;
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
