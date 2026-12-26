// The filings runner's own files (PIPE-bucket-layout rows `stage-out/s08-filings/` and
// `pipeline-state/filings/`): their schemas, keys and typed reads and writes. Every reader
// validates and treats a file that fails as absent, logging `index_file.invalid` with its key only.
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import {
  AllowedFilingRowSchema,
  BFilingSchema,
  Hex64Schema,
  IsoInstantSchema,
  SlugSchema,
  StateCodeSchema,
} from '@citizenrun/shared';
import type { BFiling, FilingsRead } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { orderKeys } from '../lib/ndjson.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { StageMeta } from '../lib/runner.ts';
import { NONE_REASONS, UNSTATED_REASONS } from './types.ts';

export const FILINGS_STAGE = 's08-filings';

const RunIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const LabelsSchema = z.array(z.string().min(1).max(200)).max(1000);

/** A filing that was read and has no row, by its filingHash: its key has a name in it. */
const UnstatedSchema = z.strictObject({
  filing: z.string().regex(/^[0-9a-f]{16}$/),
  reason: z.enum(UNSTATED_REASONS),
});
export type Unstated = z.infer<typeof UnstatedSchema>;

/** `stage-out/s08-filings/<ST>/<source>.snapshot.json`: the last `full` snapshot's record. */
export const SourceSnapshotSchema = z.strictObject({
  source: SlugSchema,
  state: StateCodeSchema,
  snapshot: z.literal('full'),
  url: z.string().min(1).max(2048),
  fetched_at: IsoInstantSchema,
  rows: z.int().min(0),
  rows_sha256: Hex64Schema,
  parse_errors: z.int().min(0),
  raw_key: z.string().min(1).max(600),
  raw_sha256: Hex64Schema,
  etag: z.string().max(1000).nullable(),
  last_modified: z.string().max(200).nullable(),
  party_labels: LabelsSchema,
  status_labels: LabelsSchema,
  run_id: RunIdSchema,
  /** Whether a filing it lacks is not on the list (isComplete); absent from an older record. */
  complete: z.boolean().optional(),
  /** When the first read of the list was that no complete one has followed; absent when this one is. */
  incomplete_since: IsoInstantSchema.optional(),
  /** The rows it has and no status is true of (unstatedAfter); absent when it has none. */
  unstated: z.array(UnstatedSchema).max(10_000).optional(),
});
export type SourceSnapshot = z.infer<typeof SourceSnapshotSchema>;

/** `stage-out/s08-filings/<ST>/_failed-<run id>.json`: a failed source's record (PIPE-runner rule 2). */
export const SourceFailureSchema = z.strictObject({
  stage: z.literal(FILINGS_STAGE),
  state: StateCodeSchema,
  source: SlugSchema,
  run_id: RunIdSchema,
  attempted_at: IsoInstantSchema,
  reason: z.enum(NONE_REASONS),
  detail: z.string().max(2000),
});
export type SourceFailure = z.infer<typeof SourceFailureSchema>;

/** `pipeline-state/filings/attempts.json`: the last attempt per source, for the daily and weekly due rules. */
export const AttemptsFileSchema = z.record(
  SlugSchema,
  z.strictObject({
    state: StateCodeSchema,
    attempted_at: IsoInstantSchema,
    outcome: z.enum(['full', 'none', 'not_modified']),
  }),
);
export type AttemptsFile = z.infer<typeof AttemptsFileSchema>;

/** `pipeline-state/filings/published.json`: the last snapshot of each source a published bundle carries. */
export const PublishedFileSchema = z.record(
  SlugSchema,
  z.strictObject({
    state: StateCodeSchema,
    rows: z.int().min(0),
    rows_sha256: Hex64Schema,
    version: z.string().regex(/^\d{8}T\d{6}Z-(full|filings)$/),
    published_at: IsoInstantSchema,
  }),
);
export type PublishedFile = z.infer<typeof PublishedFileSchema>;

/**
 * `pipeline-state/filings/<source>.parts.json`: a multi-part source's part labels by URL, or by
 * `<url>#<label>` for a source whose parts share one URL.
 */
export const PartsFileSchema = z.record(
  z.string().min(1).max(2600),
  z.strictObject({ label: z.string().max(500).nullable(), seen_at: IsoInstantSchema }),
);
export type PartsFile = z.infer<typeof PartsFileSchema>;

/**
 * `pipeline-state/filings/<source>.last-read.json`: the last read that found the list as its last
 * `full` snapshot has it, which writes no snapshot. A file of its own, so that no failed read and no
 * run of another source touches it (D-1140).
 */
export const LastReadSchema = z.strictObject({
  read_at: IsoInstantSchema,
  /** The body the read confirmed: the record says nothing of another one. */
  raw_sha256: Hex64Schema,
  /** As the snapshot's, for this read. */
  complete: z.boolean().optional(),
  incomplete_since: IsoInstantSchema.optional(),
});

/** Sources that list only the filings of their last days: one they no longer have is not gone. */
const ROLLING_SOURCES: ReadonlySet<string> = new Set(['fec-f2', 'ok-filings']);
/** How long a part of a list that no longer answers is waited for before it counts as taken down. */
const PART_WAIT_DAYS = 14;
const DAY_MS = 86_400_000;

/** The three files a source keeps under the state's stage output. */
export type SourceFileKind = 'rows' | 'facts' | 'snapshot';

const FILE_SUFFIX: Readonly<Record<SourceFileKind, string>> = {
  rows: '.ndjson.gz',
  facts: '.facts.ndjson.gz',
  snapshot: '.snapshot.json',
};

/** The key of one of a source's files: `<source>.ndjson.gz`, `<source>.facts.ndjson.gz` or `<source>.snapshot.json`. */
export function sourceFileKey(state: string, source: string, kind: SourceFileKind): string {
  return bucketKeys.stageOut(FILINGS_STAGE, state, sourceFileName(source, kind));
}

/** The object name of one of a source's files, under the state's stage output. */
export function sourceFileName(source: string, kind: SourceFileKind): string {
  return `${SlugSchema.parse(source)}${FILE_SUFFIX[kind]}`;
}

/**
 * The `files[].name` a source's file has in `_meta.json`, whose names are `[a-z0-9_]+`: the source
 * id with `-` as `_`, then `_facts` or `_snapshot` for the other two files.
 */
export function metaFileName(source: string, kind: SourceFileKind): string {
  const base = SlugSchema.parse(source).replaceAll('-', '_');
  return kind === 'rows' ? base : `${base}_${kind}`;
}

const SOURCE_FILE_KINDS = [
  'rows',
  'facts',
  'snapshot',
] as const satisfies readonly SourceFileKind[];

/** The source and kind of a `_meta.json` file name, against the state's sources; null when none matches. */
export function parseMetaFileName(
  name: string,
  sources: readonly string[],
): { source: string; kind: SourceFileKind } | null {
  for (const source of sources) {
    for (const kind of SOURCE_FILE_KINDS) {
      if (metaFileName(source, kind) === name) {
        return { source, kind };
      }
    }
  }
  return null;
}

const FILING_KEYS = [
  'source_key',
  'filing_key',
  'source',
  'state',
  'election_kind',
  'office_hint',
  'raw',
] as const;
const RAW_KEYS = Object.keys(AllowedFilingRowSchema.shape) as (keyof BFiling['raw'])[];

/** The row with its keys, and those of `raw`, in the schema's order. */
export function canonicalFiling(row: BFiling): BFiling {
  const ordered = orderKeys(row, [...FILING_KEYS]);
  return { ...ordered, raw: orderKeys(row.raw, RAW_KEYS) };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** The rows sorted by `source_key` in byte order (UTF-8), keys in the schema's order. */
export function sortFilings(rows: readonly BFiling[]): BFiling[] {
  return rows.map(canonicalFiling).sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/** One JSON line per row, `\n` after each: the bytes the rows file holds before gzip. */
export function filingsNdjson(rows: readonly BFiling[]): string {
  return sortFilings(rows)
    .map((row) => `${JSON.stringify(row)}\n`)
    .join('');
}

/** SHA-256 (hex) of the rows sorted by `source_key` in byte order, one JSON object per line in the schema's key order. */
export function rowsSha256(rows: readonly BFiling[]): string {
  return createHash('sha256').update(filingsNdjson(rows), 'utf8').digest('hex');
}

/** attempts.json, or an empty record when absent or invalid. */
export async function readAttempts(bucket: DataBucket): Promise<AttemptsFile> {
  return (await bucket.readIndexFile(bucketKeys.filingsAttempts(), AttemptsFileSchema)) ?? {};
}

/** Writes attempts.json, validated. */
export async function writeAttempts(bucket: DataBucket, value: AttemptsFile): Promise<void> {
  await bucket.putJson(bucketKeys.filingsAttempts(), value, AttemptsFileSchema);
}

/** published.json, or an empty record when absent or invalid. */
export async function readPublished(bucket: DataBucket): Promise<PublishedFile> {
  return (await bucket.readIndexFile(bucketKeys.filingsPublished(), PublishedFileSchema)) ?? {};
}

/** Writes published.json, validated. */
export async function writePublished(bucket: DataBucket, value: PublishedFile): Promise<void> {
  await bucket.putJson(bucketKeys.filingsPublished(), value, PublishedFileSchema);
}

/** A multi-part source's parts.json, or an empty record when absent or invalid. */
export async function readParts(bucket: DataBucket, source: string): Promise<PartsFile> {
  return (await bucket.readIndexFile(bucketKeys.filingsParts(source), PartsFileSchema)) ?? {};
}

/**
 * Merges `parts` into the source's parts.json: each URL's label and the time it was seen. With
 * `sharedUrl` the parts are told apart by their labels.
 */
export async function mergeParts(
  bucket: DataBucket,
  source: string,
  parts: readonly { url: string; label: string | null; seenAt: string }[],
  opts: { readonly sharedUrl?: boolean } = {},
): Promise<void> {
  const shared = opts.sharedUrl === true;
  const urls = new Set(parts.map((part) => part.url));
  // An entry by the bare URL is of the code before this one: it names no one part.
  const merged: PartsFile = Object.fromEntries(
    Object.entries(await readParts(bucket, source)).filter(([key]) => !shared || !urls.has(key)),
  );
  for (const part of parts) {
    const key = shared ? `${part.url}#${part.label ?? ''}` : part.url;
    merged[key] = { label: part.label, seen_at: part.seenAt };
  }
  await bucket.putJson(bucketKeys.filingsParts(source), merged, PartsFileSchema);
}

/**
 * Whether a read is proof of who is not on the list: every row was read, no part seen in the
 * PART_WAIT_DAYS before it is missing, and the source lists more than its latest filings. A fetch
 * records each part it reads (mergeParts); a body from the archive names its own.
 */
export async function isComplete(
  bucket: DataBucket,
  source: string,
  input: {
    readonly errors: number;
    /** When the read began. */
    readonly startedAt: Date;
    readonly parts?: readonly string[];
  },
): Promise<boolean> {
  if (input.errors > 0 || ROLLING_SOURCES.has(source)) {
    return false;
  }
  const started = input.startedAt.getTime();
  return !Object.entries(await readParts(bucket, source)).some(([url, part]) => {
    const seen = Date.parse(part.seen_at);
    return (
      seen < started &&
      seen >= started - PART_WAIT_DAYS * DAY_MS &&
      input.parts?.includes(url) !== true
    );
  });
}

/**
 * When the first read was that no complete one has followed: this one, at `at`, or an earlier one that the
 * list's last record tells of. Undefined for a complete read and for a source no read of which can be.
 */
export async function incompleteSince(
  bucket: DataBucket,
  source: string,
  read: { readonly complete: boolean; readonly at: string },
  last: SourceSnapshot | null,
  now: Date,
): Promise<string | undefined> {
  if (read.complete || ROLLING_SOURCES.has(source)) {
    return undefined;
  }
  const before = last === null ? null : await lastReadOf(bucket, last, now);
  return before?.incompleteSince ?? read.at;
}

/** A filing key as the matcher remembers it (FILING_HASH): the first 16 hex digits of its SHA-256. */
export function filingHash(key: string): string {
  return sha256(Buffer.from(key, 'utf8')).slice(0, 16);
}

/**
 * The unstated of a list after a read: the read's own, and of those before it the ones who have died, who
 * stay when the list drops them, for they never withdrew (D-1145). None that has a row again.
 */
export function unstatedAfter(
  read: { readonly rows: readonly BFiling[]; readonly unstated: readonly Unstated[] },
  before: readonly Unstated[] = [],
): Unstated[] {
  const found = new Map(
    [...before.filter(({ reason }) => reason === 'deceased'), ...read.unstated].map((entry) => [
      entry.filing,
      entry,
    ]),
  );
  for (const row of found.size === 0 ? [] : read.rows) {
    found.delete(filingHash(row.filing_key));
  }
  return [...found.values()].sort((a, b) => byteOrder(a.filing, b.filing));
}

/** Records that the source was read at `readAt` and its body was that of this SHA-256. */
export async function writeLastRead(
  bucket: DataBucket,
  source: string,
  input: {
    readonly readAt: string;
    readonly rawSha256: string;
    readonly complete: boolean;
    readonly incompleteSince?: string | undefined;
  },
): Promise<void> {
  await bucket.putJson(
    bucketKeys.filingsLastRead(source),
    {
      read_at: input.readAt,
      raw_sha256: input.rawSha256,
      complete: input.complete,
      ...(input.incompleteSince === undefined ? {} : { incomplete_since: input.incompleteSince }),
    },
    LastReadSchema,
  );
}

/** When a list was last read, and whether that read proves who is not on it. */
export type LastRead = {
  readonly at: string;
  readonly complete: boolean;
  readonly incompleteSince?: string | undefined;
};

/**
 * The last read of a snapshot's list: its fetch, or a later one that found it unchanged. A record later
 * than `now` is of a clock ahead of this one and says nothing.
 */
export async function lastReadOf(
  bucket: DataBucket,
  snapshot: Pick<
    SourceSnapshot,
    'source' | 'fetched_at' | 'raw_sha256' | 'complete' | 'incomplete_since'
  >,
  now: Date,
): Promise<LastRead> {
  const read = await bucket.readIndexFile(
    bucketKeys.filingsLastRead(snapshot.source),
    LastReadSchema,
  );
  return read?.raw_sha256 === snapshot.raw_sha256 &&
    Date.parse(read.read_at) > Date.parse(snapshot.fetched_at) &&
    Date.parse(read.read_at) <= now.getTime()
    ? {
        at: read.read_at,
        complete: read.complete === true,
        incompleteSince: read.incomplete_since,
      }
    : {
        at: snapshot.fetched_at,
        complete: snapshot.complete === true,
        incompleteSince: snapshot.incomplete_since,
      };
}

/** What the last read of a snapshot's list proves, for the manifest of an edition that carries it. */
export function provenBy(
  snapshot: Pick<SourceSnapshot, 'parse_errors' | 'unstated'>,
  { complete, incompleteSince: since }: LastRead,
): FilingsRead {
  return {
    complete,
    incomplete: since === undefined ? null : { since, bad_rows: snapshot.parse_errors },
    unstated: (snapshot.unstated ?? []).map(({ filing }) => filing),
  };
}

/** A source's snapshot record, or null when absent or invalid. */
export async function readSourceSnapshot(
  bucket: DataBucket,
  state: string,
  source: string,
): Promise<SourceSnapshot | null> {
  return bucket.readIndexFile(sourceFileKey(state, source, 'snapshot'), SourceSnapshotSchema);
}

/** The state's s08-filings `_meta.json`, or null when absent or invalid. */
export async function readFilingsMeta(
  bucket: DataBucket,
  state: string,
): Promise<StageMeta | null> {
  try {
    return await readStageMeta(bucket, FILINGS_STAGE, state);
  } catch {
    return null;
  }
}

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * The rows of a source's last `full` snapshot: the rows file's sha256 checked against `_meta.json`
 * and the rows against the record's `rows_sha256`; null when any file is missing or differs.
 */
export async function readSourceRows(
  bucket: DataBucket,
  state: string,
  source: string,
): Promise<{ snapshot: SourceSnapshot; rows: BFiling[] } | null> {
  const meta = await readFilingsMeta(bucket, state);
  const entry = meta?.files.find((file) => file.name === metaFileName(source, 'rows'));
  const snapshot = await readSourceSnapshot(bucket, state, source);
  const bytes = await bucket.getBytes(sourceFileKey(state, source, 'rows'));
  if (
    entry === undefined ||
    snapshot === null ||
    bytes === null ||
    sha256(bytes) !== entry.sha256
  ) {
    return null;
  }
  const rows: BFiling[] = [];
  for (const line of gunzipSync(bytes).toString('utf8').split('\n')) {
    if (line === '') {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return null;
    }
    const parsed = BFilingSchema.safeParse(value);
    if (!parsed.success) {
      return null;
    }
    rows.push(parsed.data);
  }
  return rowsSha256(rows) === snapshot.rows_sha256 ? { snapshot, rows } : null;
}
