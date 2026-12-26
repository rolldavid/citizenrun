// Raw candidate-list snapshots under raw/filings/ (D-327), in the archiver's layout and sidecar so
// archived and adapter snapshots are one series. A body holds personal data (D-084): no function
// here logs a key, a URL or a byte of a body, and nothing here deletes under raw/filings/.
import { createHash } from 'node:crypto';
import { addDays } from '@citizenrun/rules';
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { SnapshotSidecarSchema } from '../crawlers/archiver.ts';
import { BucketJsonError, BucketMissingError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { FilingFormatError } from './types.ts';
import type { RawPart, RawSnapshot } from './types.ts';

/**
 * The archiver's sidecar with two optional fields: `parts`, the URLs of a combined body, and
 * `seeded`, present on a list the owner saved by hand (`filings seed`): when it was stored, whether
 * any part is an archive capture, and each part's own address, fetch or capture instant and
 * archive address. `fetched_at` is then the newest part's instant, never the day it was stored.
 */
export const FilingSidecarSchema = SnapshotSidecarSchema.extend({
  parts: z.array(z.string().min(1).max(2048)).min(1).max(500).optional(),
  seeded: z
    .strictObject({
      seeded_at: IsoInstantSchema,
      archived: z.boolean(),
      parts: z
        .array(
          z.strictObject({
            url: z.string().min(1).max(2048),
            fetched_at: IsoInstantSchema,
            archive_url: z.string().min(1).max(4096).nullable(),
          }),
        )
        .min(1)
        .max(500),
    })
    .optional(),
});
export type FilingSidecar = z.infer<typeof FilingSidecarSchema>;

export type RawExt = 'csv' | 'html' | 'json' | 'txt' | 'xlsx';

const CONTENT_TYPES: Readonly<Record<RawExt, string>> = {
  csv: 'text/csv',
  html: 'text/html',
  json: 'application/json',
  txt: 'text/plain',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** How far back an `unchanged` sidecar is resolved: the raw prefix's retention (D-327). */
const RESOLVE_DAYS = 400;

/** `<HHMMSS>Z` or `<HHMMSS>Z-<part>`, then the extension. */
const NAME = /^(\d{6}Z(?:-\d{1,10})?)\.([a-z0-9]{1,10})$/;

function hhmmssOf(now: Date): string {
  return now.toISOString().slice(11, 19).replaceAll(':', '');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** `raw/filings/<ST>/<YYYY-MM-DD>/<source>/<HHMMSS>Z.<ext>` for the UTC date and time of `now`. */
export function rawSnapshotKey(state: string, source: string, now: Date, ext: RawExt): string {
  if (ext === 'json') {
    // A json body would share its key with its own sidecar.
    throw new RangeError('a raw snapshot body is never stored as json');
  }
  return bucketKeys.rawFilings(state, now.toISOString().slice(0, 10), source, hhmmssOf(now), ext);
}

/** The sidecar key of a body key: the same name with `.json`. */
function sidecarKeyOf(bodyKey: string): string {
  const parts = bucketKeysOf(bodyKey);
  if (parts === null) {
    throw new RangeError('not a raw filings body key');
  }
  return bucketKeys.rawFilingsSidecar(
    parts.state,
    parts.day,
    parts.source,
    parts.stem.slice(0, 6),
    parts.part ?? undefined,
  );
}

type KeyParts = {
  state: string;
  day: string;
  source: string;
  stem: string;
  part: string | null;
  ext: string;
};

/** The parts of a raw filings key, or null for any other key. */
function bucketKeysOf(key: string): KeyParts | null {
  const segments = key.split('/');
  if (segments.length !== 6 || segments[0] !== 'raw' || segments[1] !== 'filings') {
    return null;
  }
  const [, , state, day, source, name] = segments;
  const match = NAME.exec(name ?? '');
  if (state === undefined || day === undefined || source === undefined || match === null) {
    return null;
  }
  const stem = match[1] ?? '';
  const dash = stem.indexOf('-');
  return {
    state,
    day,
    source,
    stem,
    part: dash === -1 ? null : stem.slice(dash + 1),
    ext: match[2] ?? '',
  };
}

/** Writes the sidecar of a body already written to `bodyKey` (by `fetcher.download`) and returns its RawSnapshot. */
export async function recordRawSnapshot(
  bucket: DataBucket,
  input: {
    bodyKey: string;
    url: string;
    fetchedAt: string;
    status: number;
    etag: string | null;
    lastModified: string | null;
    sha256: string;
    bytes: number;
    parts?: readonly string[];
  },
): Promise<RawSnapshot> {
  const sidecar: FilingSidecar = {
    url: input.url,
    fetched_at: input.fetchedAt,
    status: input.status,
    etag: input.etag,
    last_modified: input.lastModified,
    sha256: input.sha256,
    bytes: input.bytes,
    ...(input.parts === undefined ? {} : { parts: [...input.parts] }),
  };
  await bucket.putJson(sidecarKeyOf(input.bodyKey), sidecar, FilingSidecarSchema);
  return {
    bodyKey: input.bodyKey,
    fetchedAt: input.fetchedAt,
    url: input.url,
    sha256: input.sha256,
    etag: input.etag,
    lastModified: input.lastModified,
  };
}

/** Writes an in-memory body (a Playwright export, a combined multi-part body) and its sidecar. */
export async function putRawSnapshot(
  bucket: DataBucket,
  input: {
    state: string;
    source: string;
    now: Date;
    ext: RawExt;
    body: Uint8Array;
    url: string;
    status: number;
    parts?: readonly string[];
  },
): Promise<RawSnapshot> {
  const bodyKey = rawSnapshotKey(input.state, input.source, input.now, input.ext);
  const written = await bucket.putBytes(bodyKey, input.body, CONTENT_TYPES[input.ext]);
  return recordRawSnapshot(bucket, {
    bodyKey,
    url: input.url,
    fetchedAt: input.now.toISOString(),
    status: input.status,
    etag: null,
    lastModified: null,
    sha256: written.sha256,
    bytes: written.bytes,
    ...(input.parts === undefined ? {} : { parts: input.parts }),
  });
}

/** The bytes of a stored body; throws BucketMissingError when it is gone. */
export async function readRawBody(bucket: DataBucket, bodyKey: string): Promise<Uint8Array> {
  const bytes = await bucket.getBytes(bodyKey);
  if (bytes === null) {
    throw new BucketMissingError(bodyKey);
  }
  return bytes;
}

export type ArchivedSnapshot = {
  readonly bodyKey: string;
  readonly url: string;
  readonly fetchedAt: string;
  readonly sha256: string;
  readonly parts: readonly string[] | null;
}; // `bodyKey` already resolved for an `unchanged` sidecar

/** One source's files of one state, by day: sidecar keys and body keys by stem. */
export type SourceIndex = Map<
  string,
  { sidecars: Map<string, string>; bodies: Map<string, string> }
>;

/** Every raw filings key of the state for `source`, grouped by day. */
export async function indexRawFilings(
  bucket: DataBucket,
  state: string,
  source: string,
): Promise<SourceIndex> {
  const index: SourceIndex = new Map();
  for await (const info of bucket.list(bucketKeys.rawFilingsPrefix(state))) {
    const parts = bucketKeysOf(info.key);
    if (parts === null || parts.source !== source) {
      continue;
    }
    let day = index.get(parts.day);
    if (day === undefined) {
      day = { sidecars: new Map(), bodies: new Map() };
      index.set(parts.day, day);
    }
    if (parts.ext === 'json') {
      day.sidecars.set(parts.stem, info.key);
    } else {
      day.bodies.set(parts.stem, info.key);
    }
  }
  return index;
}

async function readSidecar(bucket: DataBucket, key: string): Promise<FilingSidecar | null> {
  try {
    return await bucket.getJson(key, FilingSidecarSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return null;
    }
    throw error;
  }
}

/** The newest body of the source at or before (`day`, `stem`) and within 400 days whose sidecar has `sha256`. */
async function resolveUnchanged(
  bucket: DataBucket,
  index: SourceIndex,
  day: string,
  stem: string,
  sha256: string,
): Promise<string | null> {
  const earliest = addDays(day, -RESOLVE_DAYS);
  const days = [...index.keys()]
    .filter((d) => d <= day && d >= earliest)
    .sort(byteOrder)
    .reverse();
  for (const d of days) {
    const entry = index.get(d);
    if (entry === undefined) {
      continue;
    }
    const stems = [...entry.bodies.keys()]
      .filter((s) => d < day || byteOrder(s, stem) < 0)
      .sort(byteOrder)
      .reverse();
    for (const s of stems) {
      const sidecarKey = entry.sidecars.get(s);
      const bodyKey = entry.bodies.get(s);
      if (sidecarKey === undefined || bodyKey === undefined) {
        continue;
      }
      const sidecar = await readSidecar(bucket, sidecarKey);
      if (sidecar !== null && sidecar.unchanged !== true && sidecar.sha256 === sha256) {
        return bodyKey;
      }
    }
  }
  return null;
}

/** The snapshots of one day of an index, newest first. */
export async function snapshotsOfDay(
  bucket: DataBucket,
  index: SourceIndex,
  day: string,
): Promise<readonly ArchivedSnapshot[]> {
  const entry = index.get(day);
  if (entry === undefined) {
    return [];
  }
  const out: ArchivedSnapshot[] = [];
  for (const stem of [...entry.sidecars.keys()].sort(byteOrder).reverse()) {
    const sidecarKey = entry.sidecars.get(stem);
    if (sidecarKey === undefined) {
      continue;
    }
    const sidecar = await readSidecar(bucket, sidecarKey);
    if (sidecar === null) {
      continue;
    }
    const bodyKey =
      sidecar.unchanged === true
        ? await resolveUnchanged(bucket, index, day, stem, sidecar.sha256)
        : (entry.bodies.get(stem) ?? null);
    if (bodyKey === null) {
      continue;
    }
    out.push({
      bodyKey,
      url: sidecar.url,
      fetchedAt: sidecar.fetched_at,
      sha256: sidecar.sha256,
      parts: sidecar.parts ?? null,
    });
  }
  return out;
}

/** Bodies and sidecars of one source and day, newest first; a sidecar marked `unchanged` resolves to the newest earlier body with its sha256 (at most 400 days back). */
export async function listRawSnapshots(
  bucket: DataBucket,
  state: string,
  day: string,
  source: string,
): Promise<readonly ArchivedSnapshot[]> {
  return snapshotsOfDay(bucket, await indexRawFilings(bucket, state, source), day);
}

/** The newest archived snapshot of a source on any day (the greatest day folder under `raw/filings/<ST>/` that holds one), or null. */
export async function newestArchivedSnapshot(
  bucket: DataBucket,
  state: string,
  source: string,
): Promise<ArchivedSnapshot | null> {
  const index = await indexRawFilings(bucket, state, source);
  for (const day of [...index.keys()].sort(byteOrder).reverse()) {
    const [newest] = await snapshotsOfDay(bucket, index, day);
    if (newest !== undefined) {
      return newest;
    }
  }
  return null;
}

/** The UTC day folder of a raw filings key, or null for any other key. */
export function dayOfRawKey(key: string): string | null {
  return bucketKeysOf(key)?.day ?? null;
}

/** SHA-256 (hex) of a body. */
export function bodySha256(body: Uint8Array): string {
  return createHash('sha256').update(body).digest('hex');
}

/** The body a run or replay parses for one source and day, or why there is none. */
export type ArchivedBody =
  | {
      readonly kind: 'body';
      readonly body: Uint8Array;
      readonly snapshot: RawSnapshot;
      /** The addresses of the parts it was built from; empty for a list of one file. */
      readonly parts: readonly string[];
    }
  | { readonly kind: 'none' }
  | { readonly kind: 'format' };

/** The parts' labels of a multi-part source, by URL. */
export type PartLabels = Readonly<Record<string, { readonly label: string | null }>>;

/**
 * The body of one source and day (PIPE-filings-replay): a single-file source's newest body; a
 * multi-part source's newest combined body (one whose sidecar has `parts`), else the newest
 * archiver body per distinct URL, labelled from `labels` and combined. `format` when
 * `combineParts` refuses the parts with FilingFormatError; `none` when the day holds no body.
 */
export async function archivedBodyOfDay(
  bucket: DataBucket,
  input: {
    index: SourceIndex;
    day: string;
    combineParts: ((parts: readonly RawPart[]) => Uint8Array) | null;
    labels: PartLabels;
  },
): Promise<ArchivedBody> {
  const snapshots = await snapshotsOfDay(bucket, input.index, input.day);
  const asBody = async (snapshot: ArchivedSnapshot): Promise<ArchivedBody> => ({
    kind: 'body',
    body: await readRawBody(bucket, snapshot.bodyKey),
    parts: snapshot.parts ?? [],
    snapshot: {
      bodyKey: snapshot.bodyKey,
      fetchedAt: snapshot.fetchedAt,
      url: snapshot.url,
      sha256: snapshot.sha256,
      etag: null,
      lastModified: null,
    },
  });
  const combine = input.combineParts;
  if (combine === null) {
    const [newest] = snapshots;
    return newest === undefined ? { kind: 'none' } : asBody(newest);
  }
  const combined = snapshots.find((snapshot) => snapshot.parts !== null);
  if (combined !== undefined) {
    return asBody(combined);
  }
  const newestPerUrl: ArchivedSnapshot[] = [];
  const seen = new Set<string>();
  for (const snapshot of snapshots) {
    if (!seen.has(snapshot.url)) {
      seen.add(snapshot.url);
      newestPerUrl.push(snapshot);
    }
  }
  const [newest] = newestPerUrl;
  if (newest === undefined) {
    return { kind: 'none' };
  }
  const parts: RawPart[] = [];
  for (const snapshot of newestPerUrl) {
    parts.push({
      url: snapshot.url,
      label: input.labels[snapshot.url]?.label ?? null,
      fetchedAt: snapshot.fetchedAt,
      body: await readRawBody(bucket, snapshot.bodyKey),
    });
  }
  let body: Uint8Array;
  try {
    body = combine(parts);
  } catch (error) {
    if (error instanceof FilingFormatError) {
      return { kind: 'format' };
    }
    throw error;
  }
  return {
    kind: 'body',
    body,
    parts: newestPerUrl.map((snapshot) => snapshot.url),
    snapshot: {
      bodyKey: newest.bodyKey,
      fetchedAt: newest.fetchedAt,
      url: newest.url,
      sha256: bodySha256(body),
      etag: null,
      lastModified: null,
    },
  };
}

/** The greatest day of the index that holds a snapshot, or null. */
export async function newestArchivedDay(
  bucket: DataBucket,
  index: SourceIndex,
): Promise<string | null> {
  for (const day of [...index.keys()].sort(byteOrder).reverse()) {
    if ((await snapshotsOfDay(bucket, index, day)).length > 0) {
      return day;
    }
  }
  return null;
}
