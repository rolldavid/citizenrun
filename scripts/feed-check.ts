import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import {
  CARD_TYPES,
  EmailStartResultSchema,
  FEED_CONSTANTS,
  FEED_FEATURE_NAMES,
  FeedPageSchema,
  FeedSnapshotItemSchema,
  ISSUE_IDS,
  LEGAL_VERSIONS,
  LocationResultSchema,
  MeSchema,
  RecordFeedEventsBodySchema,
  RecordFeedEventsResponseSchema,
  SessionInfoSchema,
  SetHandleBodySchema,
  SetIssuesBodySchema,
  SetLocationBodySchema,
  SkipOnboardingStepBodySchema,
  StartEmailSignInBodySchema,
  UpdateMeBodySchema,
  VerifyEmailSignInBodySchema,
} from '@citizenrun/shared';
import type { FeedItem, FeedPage, FeedSnapshotItem } from '@citizenrun/shared';
import { PERF_POINTS } from './perf/points.ts';

export const FEED_CHECK_ACCOUNT_PATTERN = /^(perf_01|load_(0[1-9]|[1-4][0-9]|50))@example\.test$/; // TC-32
export const FEED_CHECK_CLIENT_DEFAULT = 'ios/1.0.0'; // L-client-version
export const LOCAL_DATABASES = { standin: 'citizenrun_standin', seeded: 'citizenrun_e2e' } as const;
export const SEEDED_CHECKS = [
  'export-state',
  'pacing',
  'personalize',
  'later-cards',
  'export',
] as const;
export type SeededCheck = (typeof SEEDED_CHECKS)[number];
export const POST_CLASS_TYPES = ['post', 'repost', 'office_share'] as const; // L-feed-card-kinds
export const POSTER_TYPES = ['sleeper_win', 'results'] as const; // L-feed-pace
export const LATER_TYPES = ['repost', 'office_share', 'new_filing'] as const; // L-feed-card-kinds
const DATA_FILES = [
  'feed.ndjson.gz',
  'votes.ndjson.gz',
  'ease.ndjson.gz',
  'matcher.ndjson.gz',
  'search.ndjson.gz',
] as const; // J-ml.export
export const EXPORT_FILES = [...DATA_FILES, 'manifest.json'] as const;
export const EXPORT_FEED_KEYS = [
  'arm',
  'card_type',
  'day',
  'deep',
  'dwell_ms',
  'engage',
  'explore',
  'features',
  'group',
  'hide',
  'model_version',
  'position',
  'session',
  'snapshot',
] as const; // J-ml.export
export const MIN_ITEMS = 100; // D-486
export const MIN_TYPES_IN_FIRST_ITEMS = 5; // TC-22
export const MIN_EXPORT_FEED_LINES = 50; // TC-24
export const DWELL_VALUE_MS = 4000; // L-affinity-update
const EXPORT_DAYS = 180; // J-ml.export
const EXPORT_CRON = '30 10 * * 0'; // S-ml.export
const EXPORT_FEATURES: ReadonlySet<string> = new Set(FEED_FEATURE_NAMES);
const EXPORT_PSEUDONYM = /^[0-9a-f]{16}$/; // CTL-07
// A model arm's version is feedArm's: its engage, deep and hide model versions joined by '+',
// each in the form a model file's version takes.
const EXPORT_MODEL_VERSION = /^[0-9]{8}-[0-9a-f]{7}\+[0-9]{8}-[0-9a-f]{7}\+[0-9]{8}-[0-9a-f]{7}$/;
const EXPORT_DAY = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const OPEN_WEIGHT = 0.02; // L-affinity-update
const EXPORT_ID = /^[0-9a-f-]{36}$/;
const CLIENT = /^(ios|android)\/(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,3})$/;
const SEED_PACING = 'seed_user_01@example.test';
const SEED_PRIVACY = 'seed_user_44@example.test';

export type FeedCheckArgs =
  | {
      mode: 'standin';
      baseUrl: string;
      email: string;
      databaseUrl: string | null;
      pointIndex: number;
      client: string;
      out: string | null;
    }
  | {
      mode: 'seeded';
      baseUrl: string;
      databaseUrl: string;
      checks: readonly SeededCheck[];
      previousExport: string | null;
      waitSeconds: number;
      dataBucket: string;
      client: string;
      out: string | null;
    };
type SeededArgs = Extract<FeedCheckArgs, { mode: 'seeded' }>;
export class FeedCheckArgsError extends Error {}
class PreconditionError extends Error {}
class CheckFailure extends Error {}
class TransportError extends Error {}

function invalid(flag: string): never {
  throw new FeedCheckArgsError(`Invalid or missing ${flag}`);
}

function local(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1';
}

function origin(value: string, flag: string): URL {
  if (!URL.canParse(value)) invalid(flag);
  const url = new URL(value);
  if (
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && local(url.hostname))) ||
    url.username ||
    url.password ||
    (value !== url.origin && value !== url.origin + '/')
  )
    invalid(flag);
  return url;
}

export function assertLocalDatabaseUrl(url: string, expected: 'standin' | 'seeded'): void {
  // libpq can override the authority and transaction options in connection parameters.
  const match =
    /^postgres(?:ql)?:\/\/(?:[^@/?#\s\\]+@)?(localhost|127\.0\.0\.1)(?::[0-9]+)?\/([a-z0-9_]+)$/.exec(
      url,
    );
  if (
    !match ||
    match[2] !== LOCAL_DATABASES[expected] ||
    !URL.canParse(url) ||
    new URL(url).hostname !== match[1]
  )
    invalid('--database-url');
}

export function clientAddressFor(email: string): string {
  const match = FEED_CHECK_ACCOUNT_PATTERN.exec(email);
  if (!match) invalid('--email');
  return `192.0.2.${String(match[2] === undefined ? 101 : Number(match[2]))}`;
}

export function parseFeedCheckArgs(argv: readonly string[]): FeedCheckArgs {
  const mode = argv[0];
  if (mode !== 'standin' && mode !== 'seeded') invalid('mode');
  const allowed = [
    '--base-url',
    '--client',
    '--out',
    '--database-url',
    ...(mode === 'standin'
      ? ['--email', '--point']
      : ['--check', '--previous-export', '--wait-seconds', '--data-bucket']),
  ];
  const flags = new Map<string, string>();
  for (let i = 1; i < argv.length; i += 2) {
    const flag = argv[i],
      value = argv[i + 1];
    if (!flag || !/^--[a-z-]+$/.test(flag)) invalid('flag');
    if (
      !allowed.includes(flag) ||
      flags.has(flag) ||
      !value ||
      value.startsWith('--') ||
      value.includes('\0')
    )
      invalid(flag);
    flags.set(flag, value);
  }
  function integer(flag: string, max: number): number {
    const raw = flags.get(flag) ?? '0';
    if (!/^\d+$/.test(raw) || Number(raw) > max) invalid(flag);
    return Number(raw);
  }
  const baseUrl = flags.get('--base-url') ?? invalid('--base-url');
  const base = origin(baseUrl, '--base-url');
  const client = flags.get('--client') ?? FEED_CHECK_CLIENT_DEFAULT;
  if (!CLIENT.test(client)) invalid('--client');
  const out = flags.get('--out') ?? null;
  if (
    out !== null &&
    !isAbsolute(out) &&
    (!out.startsWith('.review-evidence/') ||
      out.split('/').includes('..') ||
      !out.split('/').at(-1))
  )
    invalid('--out');
  const databaseUrl = flags.get('--database-url') ?? null;
  if (databaseUrl !== null) assertLocalDatabaseUrl(databaseUrl, mode);
  if (mode === 'standin') {
    const email = flags.get('--email') ?? 'load_50@example.test';
    if (!FEED_CHECK_ACCOUNT_PATTERN.test(email)) invalid('--email');
    return {
      mode,
      baseUrl: base.origin,
      email,
      databaseUrl,
      pointIndex: integer('--point', PERF_POINTS.length - 1),
      client,
      out,
    };
  }
  if (baseUrl !== 'http://localhost:8080') invalid('--base-url');
  if (!databaseUrl) invalid('--database-url');
  const checks: SeededCheck[] = [];
  for (const name of (flags.get('--check') ?? '').split(',')) {
    const check = SEEDED_CHECKS.find((c) => c === name);
    if (!check || checks.includes(check)) invalid('--check');
    checks.push(check);
  }
  const previousExport = flags.get('--previous-export') ?? null;
  if (
    previousExport === null
      ? checks.includes('export')
      : previousExport !== 'none' && !EXPORT_ID.test(previousExport)
  )
    invalid('--previous-export');
  const dataBucket = flags.get('--data-bucket') ?? 'e2e-data';
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(dataBucket) || dataBucket.includes('..'))
    invalid('--data-bucket');
  return {
    mode,
    baseUrl,
    databaseUrl,
    checks,
    previousExport,
    waitSeconds: integer('--wait-seconds', 900),
    dataBucket,
    client,
    out,
  };
}

export type PagedItem = {
  snapshotId: string;
  position: number;
  key: string;
  type: string;
  officeIds: readonly string[];
};

export function toPagedItem(item: FeedItem): PagedItem {
  const { snapshotId, position, key, type } = item;
  const officeIds =
    type === 'run_against' ||
    type === 'sleeper_win' ||
    type === 'deadline' ||
    type === 'new_filing' ||
    type === 'results'
      ? [item.office.id]
      : item.type === 'issue_spotlight' || item.type === 'paid_offices'
        ? item.offices.map((o) => o.id)
        : [];
  return { snapshotId, position, key, type, officeIds };
}

export function officeOnceSubjects(item: FeedSnapshotItem): readonly string[] {
  if (item.type === 'issue_spotlight' || item.type === 'paid_offices') return item.ref.office_ids;
  return item.type === 'run_against' ||
    item.type === 'sleeper_win' ||
    item.type === 'deadline' ||
    item.type === 'new_filing' ||
    item.type === 'results'
    ? [item.ref.office_id]
    : [];
}

export type VarietyReport = {
  itemCount: number;
  snapshotCount: number;
  typesInFirstItems: readonly string[];
  repeatedKeys: readonly string[];
  repeatedOfficeKeys: readonly string[];
  officeTwiceInSnapshot: readonly { snapshotId: string; officeId: string }[];
  officeAgainInLaterSnapshot: number;
  failures: readonly string[];
  ok: boolean;
};

export function assessVariety(items: readonly PagedItem[]): VarietyReport {
  const failures: string[] = [];
  const typesInFirstItems = [...new Set(items.slice(0, MIN_ITEMS).map((i) => i.type))].sort();
  if (items.length < MIN_ITEMS)
    failures.push(`under ${String(MIN_ITEMS)} items (${String(items.length)})`);
  if (typesInFirstItems.length < MIN_TYPES_IN_FIRST_ITEMS)
    failures.push(
      `${String(typesInFirstItems.length)} card types in the first ${String(MIN_ITEMS)}`,
    );
  const keys = new Set<string>(),
    repeatedKeys: string[] = [],
    repeatedOfficeKeys: string[] = [];
  const bySnapshot = new Map<string, Set<string>>(),
    firstKey = new Map<string, string>();
  const officeTwiceInSnapshot: { snapshotId: string; officeId: string }[] = [];
  let officeAgainInLaterSnapshot = 0;
  for (const { snapshotId, key, officeIds } of items) {
    if (keys.has(key)) {
      repeatedKeys.push(key);
      failures.push('repeated item key');
      if (key.startsWith('office:')) {
        repeatedOfficeKeys.push(key);
        failures.push('repeated office key');
      }
    }
    keys.add(key);
    const offices = bySnapshot.get(snapshotId) ?? new Set<string>();
    bySnapshot.set(snapshotId, offices);
    for (const officeId of officeIds) {
      if (offices.has(officeId)) {
        officeTwiceInSnapshot.push({ snapshotId, officeId });
        failures.push('office twice in one snapshot');
      } else if (!firstKey.has(officeId)) firstKey.set(officeId, key);
      else if (firstKey.get(officeId) !== key) officeAgainInLaterSnapshot++;
      offices.add(officeId);
    }
  }
  return {
    itemCount: items.length,
    snapshotCount: bySnapshot.size,
    typesInFirstItems,
    repeatedKeys,
    repeatedOfficeKeys,
    officeTwiceInSnapshot,
    officeAgainInLaterSnapshot,
    failures,
    ok: !failures.length,
  };
}

export type PacingReport = {
  itemCount: number;
  followSlotsChecked: number;
  lastUntaggedPostPosition: number | null;
  rulesStartAt: number;
  issueWindowsChecked: number;
  posterWindowsChecked: number;
  failures: readonly string[];
  ok: boolean;
};

function postClass(item: FeedSnapshotItem): boolean {
  return POST_CLASS_TYPES.some((t) => t === item.type);
}

export function assessPacing(
  items: readonly FeedSnapshotItem[],
  followPostsAvailable: number,
): PacingReport {
  const {
    followSlots,
    pinnedMax,
    issueWindow,
    issueMaxInWindow,
    posterWindow,
    posterMaxInWindow,
    maxGeneratedInARow,
  } = FEED_CONSTANTS;
  const failures: string[] = [];
  const followSlotsChecked = followPostsAvailable >= followSlots ? followSlots : 0;
  let leading = 0;
  for (const item of items.slice(0, followSlots)) {
    if (!postClass(item) || item.reason !== 'follow') break;
    leading++;
  }
  if (leading < followSlotsChecked) failures.push('follow slots');
  let rulesStartAt = leading;
  for (const item of items.slice(leading, leading + pinnedMax)) {
    if (item.type !== 'deadline' || !item.ref.pinned) break;
    rulesStartAt++;
  }
  const lastPost = items.findLastIndex(postClass);
  const last = items.findLastIndex((i) => postClass(i) && i.issue_id === null);
  const offices = new Set<string>(),
    keys = new Set<string>();
  let generated = 0,
    issueWindowsChecked = 0,
    posterWindowsChecked = 0;
  for (const [i, item] of items.entries()) {
    generated = postClass(item) ? 0 : generated + 1;
    if (i < lastPost && generated > maxGeneratedInARow)
      failures.push(`three generated in a row at ${String(i - maxGeneratedInARow)}`);
    if (item.key.startsWith('office:') && keys.has(item.key)) failures.push('repeated office key');
    keys.add(item.key);
    for (const id of officeOnceSubjects(item)) {
      if (offices.has(id)) failures.push('office twice');
      offices.add(id);
    }
    // An untagged post is always eligible, so neither limit can have given way yet.
    if (i >= rulesStartAt && i + issueWindow - 1 <= last) {
      issueWindowsChecked++;
      const counts = new Map<string, number>();
      for (const { issue_id: id } of items.slice(i, i + issueWindow)) {
        if (id !== null) counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      for (const [id, n] of counts) {
        if (n > issueMaxInWindow)
          failures.push(`issue ${id} ${String(n)} times in six at ${String(i)}`);
      }
    }
    if (i + posterWindow - 1 <= last) {
      posterWindowsChecked++;
      if (
        items.slice(i, i + posterWindow).filter((p) => POSTER_TYPES.some((t) => t === p.type))
          .length > posterMaxInWindow
      )
        failures.push(`two posters in five at ${String(i)}`);
    }
  }
  if (!issueWindowsChecked || !posterWindowsChecked) failures.push('pacing not exercised');
  return {
    itemCount: items.length,
    followSlotsChecked,
    lastUntaggedPostPosition: last < 0 ? null : last,
    rulesStartAt,
    issueWindowsChecked,
    posterWindowsChecked,
    failures,
    ok: !failures.length,
  };
}

export type FeedEvent = {
  snapshotId: string;
  position: number;
  itemKey: string;
  event: 'impression' | 'dwell' | 'open';
  value: number | null;
};
function eventFor({ snapshotId, position, key }: PagedItem, event: FeedEvent['event']): FeedEvent {
  return {
    snapshotId,
    position,
    itemKey: key,
    event,
    value: event === 'dwell' ? DWELL_VALUE_MS : null,
  };
}

export function buildOpenDwellBatch(items: readonly PagedItem[], count: number): FeedEvent[] {
  return items.slice(0, count).flatMap((item) => [eventFor(item, 'open'), eventFor(item, 'dwell')]);
}

export type ExportManifest = {
  export_id: string;
  created_at: string;
  window_days: number;
  commit: string | null;
  files: readonly { name: string; rows: number; bytes: number; sha256: string }[];
  prefix?: string;
};

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonnegative(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
}

export function parseExportManifest(json: unknown): ExportManifest {
  if (
    !object(json) ||
    typeof json.export_id !== 'string' ||
    typeof json.created_at !== 'string' ||
    json.window_days !== EXPORT_DAYS ||
    !Object.hasOwn(json, 'commit') ||
    (typeof json.commit !== 'string' && json.commit !== null) ||
    !Array.isArray(json.files) ||
    ('prefix' in json && typeof json.prefix !== 'string')
  )
    throw new CheckFailure('invalid export manifest');
  const files = json.files.map((entry: unknown) => {
    if (
      !object(entry) ||
      typeof entry.name !== 'string' ||
      !nonnegative(entry.rows) ||
      !nonnegative(entry.bytes) ||
      typeof entry.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(entry.sha256)
    )
      throw new CheckFailure('invalid export file metadata');
    return { name: entry.name, rows: entry.rows, bytes: entry.bytes, sha256: entry.sha256 };
  });
  return {
    export_id: json.export_id,
    created_at: json.created_at,
    window_days: json.window_days,
    commit: json.commit,
    files,
    ...(typeof json.prefix === 'string' ? { prefix: json.prefix } : {}),
  };
}

export function manifestFileFailures(manifest: ExportManifest): string[] {
  const names = manifest.files.map((f) => f.name);
  const failures = DATA_FILES.filter((name) => !names.includes(name)).map(
    (name) => `missing ${name}`,
  );
  if (
    names.length !== DATA_FILES.length ||
    new Set(names).size !== names.length ||
    names.some((name) => !DATA_FILES.some((f) => f === name))
  )
    failures.push('unexpected export file list');
  return failures;
}

export function exportFileFailures(
  file: ExportManifest['files'][number],
  data: Uint8Array,
  rows: number,
): string[] {
  const failures: string[] = [];
  if (rows !== file.rows) failures.push(`row count differs for ${file.name}`);
  // The training reader checks the compressed object, including the gzip header.
  if (data.byteLength !== file.bytes) failures.push(`byte count differs for ${file.name}`);
  if (createHash('sha256').update(data).digest('hex') !== file.sha256)
    failures.push(`checksum differs for ${file.name}`);
  return failures;
}

function lines(gz: Uint8Array): string[] {
  let rows: string[];
  try {
    rows = gunzipSync(gz).toString('utf8').split(/\r?\n/);
  } catch {
    throw new CheckFailure('invalid compressed export');
  }
  if (rows.at(-1) === '') rows.pop();
  return rows;
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new CheckFailure('invalid export JSON');
  }
}

function feedRow(line: string): Record<string, unknown> {
  const row = readJson(line);
  if (!object(row)) throw new CheckFailure('invalid feed row');
  return row;
}

function isExportDay(value: unknown): boolean {
  if (typeof value !== 'string' || !EXPORT_DAY.test(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
}

function isLabel(value: unknown): boolean {
  return value === 0 || value === 1;
}

function isNullableCount(value: unknown): boolean {
  return value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0);
}

/**
 * Every scalar of a feed line holds only what J-ml.export writes there: an arm and its model
 * version, a card type, a UTC day, the explore flag, a position, three 0-or-1 labels and a dwell.
 * Text in any of them that is not one of those (an email, a handle, an id) fails the line.
 */
function feedValuesValid(row: Record<string, unknown>): boolean {
  const versioned =
    (row.arm === 'rules' && row.model_version === null) ||
    (row.arm === 'model' &&
      typeof row.model_version === 'string' &&
      EXPORT_MODEL_VERSION.test(row.model_version));
  return (
    versioned &&
    CARD_TYPES.some((type) => type === row.card_type) &&
    isExportDay(row.day) &&
    typeof row.explore === 'boolean' &&
    (row.position === null || (Number.isSafeInteger(row.position) && Number(row.position) >= 0)) &&
    isLabel(row.engage) &&
    isLabel(row.deep) &&
    isLabel(row.hide) &&
    isNullableCount(row.dwell_ms)
  );
}

export function countNdjsonLines(gz: Uint8Array): number {
  return lines(gz).length;
}

export function inspectFeedExport(gz: Uint8Array) {
  const rows = lines(gz);
  const groups = new Set<string>();
  let keys: string[] = [];
  const failures = new Set<string>();
  for (const [index, line] of rows.entries()) {
    const row = feedRow(line);
    const fields = Object.keys(row).sort();
    if (index === 0) keys = fields;
    if (!sameList(fields, EXPORT_FEED_KEYS)) failures.add('unexpected feed line keys');
    if (!feedValuesValid(row)) failures.add('invalid feed values');
    if (
      !object(row.features) ||
      Object.entries(row.features).some(
        ([name, value]) => !EXPORT_FEATURES.has(name) || !Number.isFinite(value),
      )
    ) {
      failures.add('invalid feed features');
    }
    if (typeof row.group !== 'string' || !row.group) throw new CheckFailure('invalid export group');
    if (
      !EXPORT_PSEUDONYM.test(row.group) ||
      typeof row.snapshot !== 'string' ||
      !EXPORT_PSEUDONYM.test(row.snapshot) ||
      (row.session !== null &&
        (typeof row.session !== 'string' || !EXPORT_PSEUDONYM.test(row.session)))
    ) {
      failures.add('invalid feed pseudonym');
    }
    groups.add(row.group);
  }
  if (!rows.length) failures.add('empty feed export');
  // Never reflect unrecognized field names from a malformed export.
  return {
    count: rows.length,
    groups: groups.size,
    keys: keys.filter((k) => EXPORT_FEED_KEYS.some((f) => f === k)),
    failures: [...failures],
  };
}

export function distinctGroups(gz: Uint8Array): number {
  return inspectFeedExport(gz).groups;
}

export function feedLineKeys(gz: Uint8Array): readonly string[] {
  const first = lines(gz)[0];
  return first === undefined ? [] : Object.keys(feedRow(first)).sort();
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function psqlArgs(databaseUrl: string, vars: Readonly<Record<string, string>>): string[] {
  const args = [databaseUrl, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'];
  for (const [name, value] of Object.entries(vars)) {
    if (!/^[a-z_]+$/.test(name)) throw new FeedCheckArgsError('Invalid query variable');
    args.push('-v', `${name}=${value}`);
  }
  return [...args, '-f', '-'];
}

export async function runReadOnlyQuery<T>(
  databaseUrl: string,
  sql: string,
  vars: Readonly<Record<string, string>>,
): Promise<T[]> {
  assertLocalDatabaseUrl(
    databaseUrl,
    databaseUrl.endsWith('/' + LOCAL_DATABASES.seeded) ? 'seeded' : 'standin',
  );
  if (!/^\s*select\b/i.test(sql) || /[;\\]/.test(sql)) throw new Error('Expected one select');
  return new Promise((accept, reject) => {
    const child = spawn('psql', psqlArgs(databaseUrl, vars), {
      env: {
        PATH: process.env.PATH,
        PGOPTIONS: '-c default_transaction_read_only=on',
        PGCONNECT_TIMEOUT: '10',
      },
    });
    let stdout = '',
      stderr = '';
    child.stdout.setEncoding('utf8').on('data', (s: string) => {
      stdout += s;
    });
    child.stderr.setEncoding('utf8').on('data', (s: string) => {
      stderr += s;
    });
    child.on('error', reject);
    child.stdin.on('error', reject);
    child.on('close', (code) => {
      if (code !== 0) {
        const safe = stderr
          .split('\n')
          .filter(
            (line) =>
              !line.includes(databaseUrl) &&
              !line.includes('@') &&
              !Object.values(vars).some((v) => line.includes(v)),
          );
        reject(new Error(safe.join('\n')));
        return;
      }
      try {
        const data: unknown = JSON.parse(stdout);
        if (!Array.isArray(data)) throw new Error('Expected rows');
        accept(data);
      } catch {
        reject(new Error('Invalid database result'));
      }
    });
    child.stdin.end(`select coalesce(json_agg(t), '[]'::json) from (${sql}) t;`);
  });
}

export type CheckResult = {
  name: string;
  ok: boolean;
  facts: Record<string, unknown>;
  failures: readonly string[];
};
export type FeedCheckReport = {
  tool: 'feed-check';
  mode: 'standin' | 'seeded';
  startedAt: string;
  gitSha: string;
  target: 'local' | 'remote';
  account: string | null;
  checks: readonly CheckResult[];
};

// A field named for a coordinate, or one of the measurement points' own values (rule 8).
const COORDINATE_KEY = /"(?:lat|lng|lon|latitude|longitude|coordinates?)"\s*:/i;
const POINT_VALUES = PERF_POINTS.flatMap((point) => [point.lat, point.lng]).map(
  (value) => new RegExp(`(?<![0-9.])${String(value).replace(/[.-]/g, '\\$&')}(?![0-9])`),
);

function holdsCoordinates(text: string): boolean {
  return COORDINATE_KEY.test(text) || POINT_VALUES.some((value) => value.test(text));
}

export function formatReport(report: FeedCheckReport, secrets: readonly string[]): string {
  const text = JSON.stringify(report, null, 2);
  if (
    text.includes('@') ||
    holdsCoordinates(text) ||
    secrets.some((s) => s !== '' && text.includes(s))
  )
    throw new Error('Unsafe report');
  return text;
}

function result(
  name: string,
  facts: Record<string, unknown>,
  failures: string[] = [],
): CheckResult {
  return { name, ok: failures.length === 0, facts, failures };
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

type Schema<T> = { parse: (input: unknown) => T };
const MAILBOX = '/v1/dev/mailbox';
const CODE_SCHEMA = {
  parse(input: unknown) {
    if (!object(input) || typeof input.code !== 'string' || !/^\d{6}$/.test(input.code))
      throw new Error('Invalid mailbox response');
    return input.code;
  },
};

function apiFor(args: FeedCheckArgs, secrets: string[]) {
  const address =
    args.mode === 'standin' && local(new URL(args.baseUrl).hostname)
      ? clientAddressFor(args.email)
      : null;
  async function request<T>(
    method: string,
    path: string,
    options: { schema: Schema<T>; token?: string; body?: unknown },
  ): Promise<T> {
    const headers: Record<string, string> = {};
    if (path !== MAILBOX) headers['X-OS-Client'] = args.client;
    if (address) headers['x-real-ip'] = address;
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    for (let attempt = 0; ; attempt++) {
      const response = await fetch(args.baseUrl + path, {
        method,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(60_000),
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
      if (response.status === 200) return options.schema.parse(await response.json());
      await response.body?.cancel();
      if (response.status === 409 && path.startsWith('/v1/feed?cursor='))
        throw new CheckFailure('snapshot_expired');
      if (response.status === 429 && path.startsWith('/v1/feed?cursor=') && attempt < 3) {
        const retry = response.headers.get('Retry-After');
        if (retry !== null && /^\d+$/.test(retry) && Number(retry) <= 3600) {
          await sleep((Number(retry) + 1) * 1000);
          continue;
        }
      }
      throw new TransportError(`${method} ${path.split('?')[0] ?? '/'} ${String(response.status)}`);
    }
  }

  const sessions = new Map<string, { token: string; created: boolean }>();
  async function signIn(email: string, reviewCode?: string) {
    const cached = sessions.get(email);
    if (cached) return cached;
    const { pendingToken } = await request('POST', '/v1/auth/email/start', {
      body: StartEmailSignInBodySchema.parse({ email }),
      schema: EmailStartResultSchema,
    });
    secrets.push(pendingToken);
    const code =
      reviewCode ?? (await request('POST', MAILBOX, { body: { to: email }, schema: CODE_SCHEMA }));
    secrets.push(code);
    const signup = {
      age: { method: 'none', sourceTier: null },
      agreements: {
        termsVersion: LEGAL_VERSIONS.terms,
        contentPolicyVersion: LEGAL_VERSIONS.content_policy,
        privacyPolicyVersion: LEGAL_VERSIONS.privacy_policy,
      },
      state: null,
    };
    const { token, created } = await request('POST', '/v1/auth/email/verify', {
      schema: SessionInfoSchema,
      body: VerifyEmailSignInBodySchema.parse({
        pendingToken,
        code,
        ...(reviewCode ? { signup } : {}),
      }),
    });
    if (token === null || token.length !== 43) throw new Error('Invalid session');
    const session = { token, created };
    sessions.set(email, session);
    secrets.push(token);
    return session;
  }

  async function onboard(token: string, email: string, pointIndex: number) {
    let me = await request('GET', '/v1/me', { token, schema: MeSchema });
    if (me.onboardingStep === 'photo')
      me = await request('POST', '/v1/me/onboarding/skip', {
        token,
        schema: MeSchema,
        body: SkipOnboardingStepBodySchema.parse({ step: 'photo' }),
      });
    if (me.onboardingStep === 'handle')
      me = await request('PUT', '/v1/me/handle', {
        token,
        schema: MeSchema,
        body: SetHandleBodySchema.parse({ handle: email.split('@')[0] }),
      });
    if (me.onboardingStep === 'issues')
      me = await request('PUT', '/v1/me/issues', {
        token,
        schema: MeSchema,
        body: SetIssuesBodySchema.parse({
          issues: ISSUE_IDS.slice(0, 3).map((issueId, i) => ({ issueId, starred: i === 0 })),
        }),
      });
    if (me.onboardingStep === 'location') {
      const point = PERF_POINTS[pointIndex];
      if (!point) invalid('--point');
      const location = await request('PUT', '/v1/me/location', {
        token,
        schema: LocationResultSchema,
        body: SetLocationBodySchema.parse({ lat: point.lat, lng: point.lng, precision: 'exact' }),
      });
      me = location.me;
    }
    if (me.onboardingStep !== 'done') throw new CheckFailure('onboarding incomplete');
    return me.location;
  }
  function page(token: string, query = ''): Promise<FeedPage> {
    return request('GET', '/v1/feed' + query, { token, schema: FeedPageSchema });
  }
  async function send(token: string, events: FeedEvent[]) {
    const sessionId = randomUUID();
    const { accepted, dropped } = await request('POST', '/v1/feed/events', {
      token,
      schema: RecordFeedEventsResponseSchema,
      body: RecordFeedEventsBodySchema.parse({ sessionId, events }),
    });
    return { sessionId, accepted, dropped };
  }
  async function personalize(token: string, enabled: boolean) {
    const me = await request('PATCH', '/v1/me', {
      token,
      schema: MeSchema,
      body: UpdateMeBodySchema.parse({ personalize: enabled }),
    });
    if (me.personalize !== enabled) throw new CheckFailure('personalization switch did not change');
  }
  const platform = args.client.slice(0, args.client.indexOf('/'));
  return { signIn, onboard, page, send, personalize, platform };
}
type Api = ReturnType<typeof apiFor>;

async function count(db: string, sql: string, vars: Record<string, string> = {}): Promise<number> {
  const [row] = await runReadOnlyQuery<{ n: number }>(db, sql, vars);
  if (!row || !nonnegative(row.n)) throw new Error('Missing count');
  return row.n;
}
async function readiness(db: string) {
  const queries = [
    "select version from data_bundles where kind = 'full' and status = 'loaded' and version not like 'sample-%' order by loaded_at desc limit 1",
    "select count(*)::int as n from pgboss.job where name in ('bundle.load', 'score.issues', 'score.offices', 'tiles.prewarm') and state in ('created', 'retry', 'active')",
    "select key, enabled from app_flags where key in ('feed_events_on','feed_features_on')",
  ] as const;
  const bundles = await runReadOnlyQuery(db, queries[0], {});
  if (!bundles.length) throw new PreconditionError(queries[0] + ' returned no rows');
  const jobs = await count(db, queries[1]);
  if (jobs) throw new PreconditionError(queries[1] + ' returned ' + String(jobs));
  const flags = await runReadOnlyQuery<{ key: string; enabled: boolean }>(db, queries[2], {});
  for (const key of ['feed_events_on', 'feed_features_on']) {
    const flag = flags.find((f) => f.key === key);
    if (!flag?.enabled)
      throw new PreconditionError(`${queries[2]} returned ${key} ${flag ? 'off' : 'missing'}`);
  }
}

type StoredEvent = {
  snapshot_id: string | null;
  correct_user: boolean;
  event: string;
  item_key: string;
  position: number;
  card_type: string;
  value: number | null;
  arm: string;
  platform: string;
};

export function assertFreshReviewAccount(
  account: { databaseUrl: string | null; email: string },
  created: boolean,
): void {
  if (account.databaseUrl && account.email.startsWith('load_') && !created)
    throw new PreconditionError('account already exists');
}

export function reviewAccountFacts(
  created: boolean,
  location: { isSet: boolean; districtCount: number },
) {
  // An uncovered point also completes onboarding, but leaves the user without districts.
  if (created && (!location.isSet || location.districtCount < 1))
    throw new CheckFailure('no matched districts');
  return { newAccount: created, districtCount: location.districtCount };
}

function storedEvents(db: string, sessionId: string, email: string) {
  // Keep misattributed rows in the count without returning a user identifier.
  return runReadOnlyQuery<StoredEvent>(
    db,
    `select event,item_key,position,card_type,value,arm,platform,snapshot_id,
      exists(select 1 from users u where u.id=e.user_id and u.email=:'email') as correct_user
    from feed_events e where session_id=:'sid'::uuid order by id`,
    { sid: sessionId, email },
  );
}

export function storedBatchMatches(
  batch: {
    items: readonly PagedItem[];
    events: readonly FeedEvent[];
    snapshotId: string;
    arm: string;
    platform: string;
  },
  rows: readonly StoredEvent[],
): boolean {
  return (
    batch.events.length > 0 &&
    rows.length === batch.events.length &&
    batch.events.every((event, i) => {
      const row = rows[i];
      const item = batch.items.find(
        (candidate) => candidate.position === event.position && candidate.key === event.itemKey,
      );
      return (
        row?.event === event.event &&
        row.correct_user &&
        row.snapshot_id === event.snapshotId &&
        event.snapshotId === batch.snapshotId &&
        item?.snapshotId === batch.snapshotId &&
        row.item_key === event.itemKey &&
        row.position === event.position &&
        row.value === event.value &&
        row.card_type === item.type &&
        row.platform === batch.platform &&
        row.arm === batch.arm
      );
    })
  );
}

async function standin(
  args: Extract<FeedCheckArgs, { mode: 'standin' }>,
  api: Api,
  checks: CheckResult[],
) {
  const { databaseUrl: db, email, pointIndex } = args;
  const code = process.env.PERF_REVIEW_CODE;
  if (!code || !/^\d{6}$/.test(code)) throw new PreconditionError('PERF_REVIEW_CODE is required');
  if (db) await readiness(db);
  const { token, created } = await api.signIn(email, code);
  assertFreshReviewAccount(args, created);
  const location = await api.onboard(token, email, pointIndex);
  const account = reviewAccountFacts(created, location);
  if (
    db &&
    (await count(
      db,
      "select count(*)::int as n from follows f join users u on u.id=f.follower_id where u.email=:'email'",
      { email },
    )) !== 0
  )
    throw new PreconditionError('account has follows');

  const first = await api.page(token);
  const firstPage = first.items.map(toPagedItem);
  const items = [...firstPage];
  let page = first;
  const cursors = new Set<string>();
  while (items.length < MIN_ITEMS && !page.endOfFeed) {
    const cursor = page.nextCursor;
    if (!cursor || cursors.has(cursor)) throw new CheckFailure('invalid feed continuation');
    cursors.add(cursor);
    page = await api.page(token, '?cursor=' + encodeURIComponent(cursor));
    items.push(...page.items.map(toPagedItem));
  }
  const { itemCount, snapshotCount, typesInFirstItems, officeAgainInLaterSnapshot, failures } =
    assessVariety(items);
  checks.push(
    result(
      'variety',
      { ...account, itemCount, snapshotCount, typesInFirstItems, officeAgainInLaterSnapshot },
      [...failures],
    ),
  );
  if (firstPage.length < 3) throw new CheckFailure('too few first page items for events');
  const events = buildOpenDwellBatch(firstPage, 3);
  const sent = await api.send(token, events);
  checks.push(
    result(
      'events accepted',
      sent,
      sent.accepted === events.length && sent.dropped === 0 ? [] : ['unexpected event counts'],
    ),
  );
  const { sessionId } = sent;
  if (!db) {
    checks.push(
      result('events stored', { verified: false, sessionId, snapshotId: first.snapshotId }),
    );
    return;
  }
  const rows = await storedEvents(db, sessionId, email);
  const [snapshot] = await runReadOnlyQuery<{ arm: string }>(
    db,
    "select arm from feed_snapshots where id=:'snap'::uuid",
    { snap: first.snapshotId },
  );
  const verified =
    !!snapshot &&
    storedBatchMatches(
      {
        events,
        items: firstPage,
        snapshotId: first.snapshotId,
        arm: snapshot.arm,
        platform: api.platform,
      },
      rows,
    );
  checks.push(
    result(
      'events stored',
      { verified, sessionId, snapshotId: first.snapshotId, count: rows.length },
      verified ? [] : ['stored events differ'],
    ),
  );
}

type Snapshot = { items: FeedSnapshotItem[]; arm: string; log_features: boolean };
async function snapshotOf(db: string, snap: string): Promise<Snapshot> {
  const [row] = await runReadOnlyQuery<{ items: unknown[]; arm: string; log_features: boolean }>(
    db,
    "select items,arm,log_features from feed_snapshots where id=:'snap'::uuid",
    { snap },
  );
  if (!row) throw new CheckFailure('missing snapshot');
  return { ...row, items: row.items.map((item) => FeedSnapshotItemSchema.parse(item)) };
}

async function pacing(db: string, api: Api, snapshots: Snapshot[]) {
  const { token } = await api.signIn(SEED_PACING);
  const available = await count(
    db,
    `select count(*)::int as n from posts p
    join follows f on f.target_type='user' and f.target_id=p.author_id
    join users u on u.id=f.follower_id where u.email=:'email' and p.kind='post' and p.status='live'
    and p.created_at>now()-make_interval(days=>${String(FEED_CONSTANTS.sources.followPostsDays)})`,
    { email: SEED_PACING },
  );
  if (available < FEED_CONSTANTS.followSlots)
    throw new PreconditionError('seed has too few follow posts');
  const { snapshotId } = await api.page(token);
  const snapshot = await snapshotOf(db, snapshotId);
  snapshots.push(snapshot);
  const { failures, ...facts } = assessPacing(snapshot.items, available);
  return result('pacing', { ...facts, snapshotId, followPostsAvailable: available }, [...failures]);
}

function firstItem(page: FeedPage): PagedItem {
  const item = page.items[0];
  if (!item) throw new CheckFailure('empty feed page');
  return toPagedItem(item);
}

export function offSnapshotFailures(snapshot: Snapshot, featureRows: number): string[] {
  const failures: string[] = [];
  if (snapshot.arm !== 'rules' || snapshot.log_features)
    failures.push('unexpected arm or feature logging while off');
  if (snapshot.items.some((item) => item.features !== null))
    failures.push('snapshot features while off');
  if (featureRows !== 0) failures.push('feature rows while off');
  return failures;
}

async function personalization(db: string, api: Api, snapshots: Snapshot[]) {
  const email = SEED_PRIVACY;
  const { token } = await api.signIn(email);
  const [user] = await runReadOnlyQuery<{ personalize: boolean }>(
    db,
    "select personalize from users where email=:'email'",
    { email },
  );
  const affinityCount = () =>
    count(
      db,
      "select count(*)::int as n from user_affinities a join users u on u.id=a.user_id where u.email=:'email'",
      { email },
    );
  if (user?.personalize !== false || (await affinityCount()) !== 0)
    throw new CheckFailure('expected personalization off and no affinities');
  const failures: string[] = [];
  async function sendPair(item: PagedItem) {
    const events = [eventFor(item, 'impression'), eventFor(item, 'open')];
    const sent = await api.send(token, events);
    if (sent.accepted !== 2 || sent.dropped !== 0)
      failures.push('impression and open not accepted');
    return { sessionId: sent.sessionId, events };
  }
  const started = new Date().toISOString();
  const before = await api.page(token);
  const builtAt = Date.now();
  const off = await snapshotOf(db, before.snapshotId);
  snapshots.push(off);
  const first = firstItem(before);
  const { sessionId: sid, events } = await sendPair(first);
  const stored = await storedEvents(db, sid, email);
  const offFeatureRows = await count(
    db,
    "select count(*)::int as n from feed_features where snapshot_id=:'snap'::uuid",
    { snap: before.snapshotId },
  );
  failures.push(...offSnapshotFailures(off, offFeatureRows));
  if (
    !storedBatchMatches(
      {
        events,
        items: [first],
        snapshotId: before.snapshotId,
        arm: off.arm,
        platform: api.platform,
      },
      stored,
    )
  )
    failures.push('stored events differ while off');
  const seen = await runReadOnlyQuery(
    db,
    `select 1 from feed_seen s join users u on u.id=s.user_id
    where u.email=:'email' and s.item_key=:'key' and s.last_shown_at>:'started'::timestamptz`,
    { email, key: first.key, started },
  );
  if (seen.length !== 1) failures.push('missing feed_seen');
  const offAffinityCount = await affinityCount();
  if (offAffinityCount !== 0) failures.push('affinities written while off');
  try {
    await api.personalize(token, true);
    const wait = builtAt + (FEED_CONSTANTS.snapshotMinIntervalSeconds + 1) * 1000 - Date.now();
    if (wait > 0) await sleep(wait);
    const after = await api.page(token, '?refresh=1');
    if (after.snapshotId === before.snapshotId) throw new CheckFailure('no new build');
    const on = await snapshotOf(db, after.snapshotId);
    snapshots.push(on);
    if (on.arm !== 'rules') failures.push('unexpected arm while on');
    const next = firstItem(after);
    const { sessionId: onSessionId } = await sendPair(next);
    const weights = await runReadOnlyQuery<{ weight: number }>(
      db,
      `select weight from user_affinities a join users u on u.id=a.user_id
      where u.email=:'email' and a.kind='card_type' and a.key=:'type'`,
      { email, type: next.type },
    );
    const [weight] = weights;
    if (
      weights.length !== 1 ||
      !weight ||
      !Number.isFinite(weight.weight) ||
      Math.abs(weight.weight - OPEN_WEIGHT) > 1e-6
    )
      failures.push('unexpected open affinity');
    return result(
      'personalize',
      {
        offSnapshotId: before.snapshotId,
        onSnapshotId: after.snapshotId,
        offSessionId: sid,
        onSessionId,
        storedEvents: stored.length,
        seen: seen.length,
        offArm: off.arm,
        onArm: on.arm,
        offAffinityCount,
        offFeatureRows,
        offLogFeatures: off.log_features,
        logFeatures: on.log_features,
      },
      failures,
    );
  } finally {
    await api.personalize(token, false);
  }
}

async function laterCards(db: string, snapshots: Snapshot[]) {
  const reposts = await count(db, "select count(*)::int as n from posts where kind='repost'");
  const filings = await count(
    db,
    `select count(*)::int as n from candidacies where created_at>now()-make_interval(days=>${String(FEED_CONSTANTS.sources.newFilingDays)})`,
  );
  const failures: string[] = [];
  if (reposts || filings) failures.push('later data present');
  if (!snapshots.length) {
    const [latest] = await runReadOnlyQuery<{ id: string }>(
      db,
      `select s.id from feed_snapshots s join users u on u.id=s.user_id
      where u.email=:'email' order by s.created_at desc,s.id desc limit 1`,
      { email: SEED_PACING },
    );
    if (latest) snapshots.push(await snapshotOf(db, latest.id));
    else failures.push('missing snapshot');
  }
  const types = new Set(snapshots.flatMap((s) => s.items.map((i) => i.type)));
  if (LATER_TYPES.some((type) => types.has(type))) failures.push('later card present');
  return result(
    'later-cards',
    {
      reposts,
      filings,
      snapshotCount: snapshots.length,
      types: CARD_TYPES.filter((t) => types.has(t)),
    },
    failures,
  );
}

function dataStore() {
  const endpoint = origin(process.env.DATA_ENDPOINT ?? 'http://localhost:8333', 'DATA_ENDPOINT');
  if (!local(endpoint.hostname)) invalid('DATA_ENDPOINT');
  return new S3Client({
    endpoint: endpoint.origin,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: process.env.DATA_ACCESS_KEY_ID ?? 'osdev',
      secretAccessKey: process.env.DATA_SECRET_ACCESS_KEY ?? 'osdev-secret-key',
    },
  });
}

async function readObject(client: S3Client, bucket: string, key: string) {
  const { Body } = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  if (!Body) throw new Error('Missing export body');
  return Body.transformToByteArray();
}

async function latestExport(client: S3Client, bucket: string) {
  try {
    const bytes = await readObject(client, bucket, 'ml/latest.json');
    const manifest = parseExportManifest(readJson(new TextDecoder().decode(bytes)));
    if (!EXPORT_ID.test(manifest.export_id)) throw new CheckFailure('invalid export id');
    return manifest;
  } catch (error) {
    if (error instanceof Error && error.name === 'NoSuchKey') return null;
    throw error;
  }
}

async function listFiles(client: S3Client, bucket: string, prefix: string) {
  const listing = await client.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix }));
  if (listing.IsTruncated) throw new CheckFailure('unexpected export file count');
  return (listing.Contents ?? []).map((entry) => entry.Key?.slice(prefix.length) ?? '').sort();
}

async function eligibleUsers(db: string) {
  const [row] = await runReadOnlyQuery<{
    eligible: number;
    excluded: boolean;
    has_impressions: boolean;
  }>(
    db,
    `select count(distinct ff.user_id) filter(where u.personalize and u.status='active')::int as eligible,
      count(*) filter(where u.email=:'email' and u.personalize and u.status='active')=0 as excluded,
      count(*) filter(where u.email=:'email')>0 as has_impressions
    from feed_features ff join users u on u.id=ff.user_id
    where ff.created_at>now()-make_interval(days=>${String(EXPORT_DAYS)})
      and exists(select 1 from feed_events e where e.user_id=ff.user_id and e.snapshot_id=ff.snapshot_id
        and e.item_key=ff.item_key and e.event='impression')`,
    { email: SEED_PRIVACY },
  );
  if (!row) throw new Error('Missing eligibility counts');
  return row;
}

export function assessExportReplacement(
  schedule: readonly { cron: string }[],
  previousExport: string,
  previousObjectsRemaining: number | null,
) {
  const failures: string[] = [];
  const cron = schedule.length === 1 ? schedule[0]?.cron : null;
  if (cron !== EXPORT_CRON) failures.push('incorrect export schedule');
  if (previousExport !== 'none' && previousObjectsRemaining !== 0)
    failures.push('previous export remains');
  return {
    facts: { cron: cron === EXPORT_CRON ? cron : null, previousExport, previousObjectsRemaining },
    failures,
  };
}

async function checkExport(client: S3Client, args: SeededArgs) {
  const { dataBucket: bucket, previousExport, waitSeconds, databaseUrl: db } = args;
  if (previousExport === null) invalid('--previous-export');
  const until = Date.now() + waitSeconds * 1000;
  let pointer = await latestExport(client, bucket);
  while (!pointer || pointer.export_id === previousExport) {
    const remaining = until - Date.now();
    if (remaining <= 0) throw new CheckFailure('no new export');
    await sleep(Math.min(5000, remaining));
    pointer = await latestExport(client, bucket);
  }
  const exportId = pointer.export_id;
  const prefix = `ml/exports/${exportId}/`;
  if (pointer.prefix !== prefix) throw new CheckFailure('incorrect export prefix');
  const names = await listFiles(client, bucket, prefix);
  if (!sameList(names, [...EXPORT_FILES].sort())) {
    const missing = EXPORT_FILES.find((f) => !names.includes(f));
    throw new CheckFailure(missing ? `missing ${missing}` : 'unexpected export objects');
  }
  const bytes = await readObject(client, bucket, prefix + 'manifest.json');
  const manifest = parseExportManifest(readJson(new TextDecoder().decode(bytes)));
  const failures = manifestFileFailures(manifest);
  if (JSON.stringify({ ...manifest, prefix }) !== JSON.stringify(pointer))
    failures.push('manifest differs from pointer');
  const counts: Record<string, number> = {};
  let groups = 0;
  let keys: readonly string[] = [];
  for (const name of DATA_FILES) {
    const data = await readObject(client, bucket, prefix + name);
    const feed = name === 'feed.ndjson.gz' ? inspectFeedExport(data) : null;
    const n = feed?.count ?? countNdjsonLines(data);
    counts[name] = n;
    const file = manifest.files.find((entry) => entry.name === name);
    if (file) failures.push(...exportFileFailures(file, data, n));
    if (feed) {
      if (n < MIN_EXPORT_FEED_LINES) failures.push('too few feed rows');
      groups = feed.groups;
      keys = feed.keys;
      failures.push(...feed.failures);
    }
  }
  const previousObjectsRemaining =
    previousExport === 'none'
      ? null
      : (await listFiles(client, bucket, `ml/exports/${previousExport}/`)).length;
  const { eligible, excluded, has_impressions } = await eligibleUsers(db);
  if (groups !== eligible) failures.push('eligible group count differs');
  if (!excluded) failures.push('personalization-off account eligible');
  const schedule = await runReadOnlyQuery<{ cron: string }>(
    db,
    "select cron from pgboss.schedule where name='ml.export'",
    {},
  );
  const replacement = assessExportReplacement(schedule, previousExport, previousObjectsRemaining);
  return result(
    'export',
    {
      exportId,
      counts,
      groups,
      eligible,
      keys,
      seed44HasImpressions: has_impressions,
      ...replacement.facts,
    },
    [...failures, ...replacement.failures],
  );
}

async function seeded(args: SeededArgs, api: Api, checks: CheckResult[]) {
  const snapshots: Snapshot[] = [];
  const store = args.checks.some((c) => c === 'export' || c === 'export-state')
    ? dataStore()
    : null;
  try {
    for (const name of args.checks) {
      if (name === 'pacing') checks.push(await pacing(args.databaseUrl, api, snapshots));
      else if (name === 'personalize')
        checks.push(await personalization(args.databaseUrl, api, snapshots));
      else if (name === 'later-cards') checks.push(await laterCards(args.databaseUrl, snapshots));
      else if (store && name === 'export-state') {
        const pointer = await latestExport(store, args.dataBucket);
        checks.push(result(name, { exportId: pointer?.export_id ?? 'none' }));
      } else if (store) checks.push(await checkExport(store, args));
    }
  } finally {
    store?.destroy();
  }
}

async function main(): Promise<number> {
  const secrets: string[] = [];
  try {
    const args = parseFeedCheckArgs(process.argv.slice(2));
    const checks: CheckResult[] = [];
    const report: FeedCheckReport = {
      tool: 'feed-check',
      mode: args.mode,
      startedAt: new Date().toISOString(),
      gitSha: execFileSync('git', ['rev-parse', 'HEAD'], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim(),
      target: local(new URL(args.baseUrl).hostname) ? 'local' : 'remote',
      account: args.mode === 'standin' ? (args.email.split('@')[0] ?? null) : null,
      checks,
    };
    const api = apiFor(args, secrets);
    try {
      if (args.mode === 'standin') await standin(args, api, checks);
      else await seeded(args, api, checks);
    } catch (error) {
      if (!(error instanceof CheckFailure)) throw error;
      checks.push(result('feed-check', {}, [error.message]));
    }
    const output = formatReport(report, secrets) + '\n';
    if (args.out) await writeFile(args.out, output);
    process.stdout.write(output);
    return checks.every((c) => c.ok) ? 0 : 1;
  } catch (error) {
    const code =
      error instanceof FeedCheckArgsError ? 2 : error instanceof PreconditionError ? 3 : 4;
    const message =
      error instanceof FeedCheckArgsError ||
      error instanceof PreconditionError ||
      error instanceof TransportError
        ? error.message
        : 'Feed check transport or data error';
    process.stderr.write(
      (secrets.some((s) => message.includes(s)) ? 'Feed check failed' : message) + '\n',
    );
    return code;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await main();
}
