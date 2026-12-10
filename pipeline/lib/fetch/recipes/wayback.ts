// The Wayback Machine as a mirror for a source whose live host refuses technically or is gone
// (D-1005 item 1, D-987 item 1). A capture is found in the archive's index, and its time is the
// index's timestamp; the raw bytes are read from the `id_` address, which serves them without the
// archive's banner. A Wayback copy cites the original URL, its proof carries the capture URL, and
// its as-of date is the capture time. A source whose own terms forbid automated collection is
// never read through the archive.
import { gunzipSync } from 'node:zlib';
import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import type { DataBucket } from '../../bucket.ts';
import { PAGE_MAX_BYTES } from '../fetcher.ts';
import type { FetchResult, Fetcher } from '../types.ts';
import { hostOf, readInMemory, resultFields } from './json-export.ts';
import type { InMemoryAnswer } from './json-export.ts';

/** The archive's availability API: the capture closest to a time. */
export const WAYBACK_AVAILABLE_URL = 'https://archive.org/wayback/available';
/** The archive's capture index, the fallback when the availability API has no answer. */
export const WAYBACK_CDX_URL = 'https://web.archive.org/cdx/search/cdx';
/** Where captures are served. */
export const WAYBACK_WEB_PREFIX = 'https://web.archive.org/web/';
/** The largest index answer read. */
export const WAYBACK_INDEX_MAX_BYTES = 1_000_000;

/** A capture of `originalUrl`, as the archive's index lists it. */
export type WaybackCapture = {
  readonly originalUrl: string;
  /** The `id_` address of the capture: its raw bytes, without the archive's banner. */
  readonly captureUrl: string;
  /** The index's 14-digit timestamp. */
  readonly timestamp: string;
  /** The timestamp as an instant: the copy's as-of date. */
  readonly capturedAt: string;
};

/** The provenance of a mirror read (D-987, D-1005): the original URL cited, the capture as its proof. */
export type WaybackProvenance = {
  readonly via: 'wayback';
  readonly url: string;
  readonly capture: { readonly url: string; readonly capturedAt: string };
  readonly asOf: string;
};

/** Neither index endpoint could be read: the fetcher's result of the last one tried. */
export class WaybackIndexError extends Error {
  override readonly name = 'WaybackIndexError';
  readonly result: Exclude<InMemoryAnswer, { kind: 'read' }> | { readonly kind: 'invalid' };

  constructor(result: Exclude<InMemoryAnswer, { kind: 'read' }> | { readonly kind: 'invalid' }) {
    super(`wayback index ${result.kind}`);
    this.result = result;
  }
}

/** A register row whose own terms forbid automated collection (D-987): never read through a mirror. */
export class MirrorRefusedError extends Error {
  override readonly name = 'MirrorRefusedError';
  readonly sourceId: string;

  constructor(sourceId: string) {
    super(`source ${sourceId} is not read through a mirror`);
    this.sourceId = sourceId;
  }
}

/** What `assertMirrorAllowed` reads of a register row. */
export type MirrorRow = {
  readonly id: string;
  readonly mode_reason?: string | undefined;
  readonly forbidden?: boolean | undefined;
  readonly link_only?: true | undefined;
};

/**
 * Throws MirrorRefusedError for a row whose terms forbid automated collection (`terms_forbid`,
 * D-987), and for a `forbidden` or `link_only` row, which the pipeline never fetches (7.1 rule 11).
 */
export function assertMirrorAllowed(row: MirrorRow): void {
  if (row.mode_reason === 'terms_forbid' || row.forbidden === true || row.link_only === true) {
    throw new MirrorRefusedError(row.id);
  }
}

const TIMESTAMP = /^\d{14}$/;

/** A 14-digit index timestamp as an ISO instant, or null when it is not a real time. */
export function timestampToInstant(timestamp: string): string | null {
  if (!TIMESTAMP.test(timestamp)) {
    return null;
  }
  const iso = `${timestamp.slice(0, 4)}-${timestamp.slice(4, 6)}-${timestamp.slice(6, 8)}T${timestamp.slice(8, 10)}:${timestamp.slice(10, 12)}:${timestamp.slice(12, 14)}.000Z`;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) || parsed.toISOString() !== iso ? null : iso;
}

/** An ISO date or instant, or a 14-digit timestamp, as a 14-digit timestamp. */
export function toTimestamp(at: string): string {
  if (TIMESTAMP.test(at)) {
    return at;
  }
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) {
    throw new RangeError('not a date');
  }
  return parsed
    .toISOString()
    .replace(/[^0-9]/gu, '')
    .slice(0, 14);
}

/** The `id_` address of a capture of `originalUrl` at `timestamp`. */
export function captureUrlOf(timestamp: string, originalUrl: string): string {
  return `${WAYBACK_WEB_PREFIX}${timestamp}id_/${originalUrl}`;
}

const ARCHIVED_URL = /^https?:\/\/web\.archive\.org\/web\/(\d{14})[a-z_]*\/(.+)$/u;

function captureOf(timestamp: string, originalUrl: string): WaybackCapture | null {
  const capturedAt = timestampToInstant(timestamp);
  if (capturedAt === null) {
    return null;
  }
  return { originalUrl, captureUrl: captureUrlOf(timestamp, originalUrl), timestamp, capturedAt };
}

const AvailableSchema = z.object({
  archived_snapshots: z.object({
    closest: z
      .object({
        available: z.boolean(),
        url: z.string(),
        timestamp: z.string(),
        status: z.string(),
      })
      .optional(),
  }),
});

/** The availability answer's closest 2xx capture, or null. */
export function captureFromAvailable(body: unknown, url: string): WaybackCapture | null {
  const parsed = AvailableSchema.safeParse(body);
  const closest = parsed.success ? parsed.data.archived_snapshots.closest : undefined;
  if (closest === undefined || !closest.available || !/^2\d\d$/u.test(closest.status)) {
    return null;
  }
  const match = ARCHIVED_URL.exec(closest.url);
  const original = match?.[2] ?? url;
  return captureOf(closest.timestamp, original);
}

const CdxSchema = z.array(z.array(z.string()));

/** The index answer's first capture row, or null when it lists none. */
export function captureFromCdx(body: unknown): WaybackCapture | null {
  const parsed = CdxSchema.safeParse(body);
  if (!parsed.success) {
    return null;
  }
  const [header, ...rows] = parsed.data;
  if (header === undefined) {
    return null;
  }
  const at = header.indexOf('timestamp');
  const original = header.indexOf('original');
  const row = rows[0];
  if (at === -1 || original === -1 || row === undefined) {
    return null;
  }
  const timestamp = row[at];
  const url = row[original];
  return timestamp === undefined || url === undefined ? null : captureOf(timestamp, url);
}

function availableUrl(url: string, at: string | undefined): string {
  const params = new URLSearchParams({ url });
  if (at !== undefined) {
    params.set('timestamp', toTimestamp(at));
  }
  return `${WAYBACK_AVAILABLE_URL}?${params.toString()}`;
}

function cdxUrl(url: string, at: string | undefined): string {
  const params = new URLSearchParams({
    url,
    output: 'json',
    fl: 'timestamp,original,statuscode,mimetype',
    filter: 'statuscode:200',
  });
  if (at === undefined) {
    params.set('limit', '-1');
  } else {
    params.set('closest', toTimestamp(at));
    params.set('sort', 'closest');
    params.set('limit', '1');
  }
  return `${WAYBACK_CDX_URL}?${params.toString()}`;
}

function jsonOf(answer: Extract<InMemoryAnswer, { kind: 'read' }>): unknown {
  try {
    return JSON.parse(Buffer.from(answer.bytes).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The capture of `url` closest to `at` (the latest when absent), from the availability API, or
 * from the capture index when that has no 2xx capture. `capturedAt` is the index's timestamp,
 * never a date from a note. Null when neither lists one; WaybackIndexError when neither answered.
 */
export async function findCapture(
  fetcher: Pick<Fetcher, 'stream'>,
  url: string,
  opts: { readonly at?: string; readonly log?: Logger } = {},
): Promise<WaybackCapture | null> {
  const available = await readInMemory(
    fetcher,
    { url: availableUrl(url, opts.at), class: 'api', method: 'GET' },
    WAYBACK_INDEX_MAX_BYTES,
  );
  if (available.kind === 'read') {
    const capture = captureFromAvailable(jsonOf(available), url);
    if (capture !== null) {
      opts.log?.info('wayback.find', { source: 'available', result: 'found' });
      return capture;
    }
  }
  const cdx = await readInMemory(
    fetcher,
    { url: cdxUrl(url, opts.at), class: 'api', method: 'GET' },
    WAYBACK_INDEX_MAX_BYTES,
  );
  if (cdx.kind !== 'read') {
    opts.log?.warn('wayback.find', { source: 'cdx', ...resultFields(cdx) });
    if (available.kind === 'read') {
      return null;
    }
    throw new WaybackIndexError(cdx);
  }
  const body = jsonOf(cdx);
  if (body === undefined && available.kind !== 'read') {
    throw new WaybackIndexError({ kind: 'invalid' });
  }
  const capture = captureFromCdx(body);
  opts.log?.info('wayback.find', { source: 'cdx', result: capture === null ? 'none' : 'found' });
  return capture;
}

/** The provenance of a capture. */
export function waybackProvenance(capture: WaybackCapture): WaybackProvenance {
  return {
    via: 'wayback',
    url: capture.originalUrl,
    capture: { url: capture.captureUrl, capturedAt: capture.capturedAt },
    asOf: capture.capturedAt,
  };
}

const GZIP_MAGIC = [0x1f, 0x8b] as const;

function isGzip(bytes: Uint8Array): boolean {
  return bytes[0] === GZIP_MAGIC[0] && bytes[1] === GZIP_MAGIC[1];
}

/** True for a declared text type (or none): a gzip body under it is an encoded text capture. */
function declaredText(contentType: string | null): boolean {
  if (contentType === null) {
    return true;
  }
  const type = (contentType.split(';')[0] ?? '').trim().toLowerCase();
  return (
    type.startsWith('text/') ||
    type === 'application/json' ||
    type === 'application/xml' ||
    type === 'application/xhtml+xml'
  );
}

/** A redirect is followed only to the same capture time on the archive (the as-of date holds). */
function sameCapture(timestamp: string): (url: string) => boolean {
  return (next) => {
    const match = ARCHIVED_URL.exec(next);
    return match !== null && next.startsWith(WAYBACK_WEB_PREFIX) && match[1] === timestamp;
  };
}

/**
 * Downloads the capture's raw bytes (`id_`) to `key` through `Fetcher.download`. Some captures
 * store a text page gzip-encoded with no Content-Encoding header: such a body under a text type is
 * decoded (at most `maxBytes`) and stored in its place. Returns the fetcher's result, with the
 * decoded size and digest, and its provenance.
 */
export async function fetchCapture(
  fetcher: Pick<Fetcher, 'download'>,
  capture: WaybackCapture,
  key: string,
  deps: { readonly bucket: DataBucket; readonly maxBytes?: number; readonly log?: Logger },
): Promise<{ readonly result: FetchResult; readonly provenance: WaybackProvenance }> {
  const provenance = waybackProvenance(capture);
  const maxBytes = deps.maxBytes ?? PAGE_MAX_BYTES;
  const result = await fetcher.download(
    {
      url: capture.captureUrl,
      class: 'dataset',
      method: 'GET',
      maxBytes,
      followRedirect: sameCapture(capture.timestamp),
    },
    key,
  );
  if (result.kind !== 'ok') {
    deps.log?.warn('wayback.capture', {
      host: hostOf(capture.originalUrl),
      ...resultFields(result),
    });
    return { result, provenance };
  }
  const stored = await deps.bucket.getBytes(key);
  if (stored === null || !isGzip(stored) || !declaredText(result.contentType)) {
    deps.log?.info('wayback.capture', {
      host: hostOf(capture.originalUrl),
      result: 'ok',
      gzip: false,
      bytes: result.bytes,
    });
    return { result, provenance };
  }
  let decoded: Buffer;
  try {
    decoded = gunzipSync(stored, { maxOutputLength: maxBytes });
  } catch (error) {
    if ((error as { code?: unknown }).code === 'ERR_BUFFER_TOO_LARGE') {
      await deps.bucket.delete([key]);
      deps.log?.warn('wayback.capture', {
        host: hostOf(capture.originalUrl),
        result: 'error',
        reason: 'too_large',
      });
      return { result: { kind: 'error', status: result.status, reason: 'too_large' }, provenance };
    }
    // Not a gzip stream after all: the bytes stay as the archive served them.
    deps.log?.warn('wayback.capture', {
      host: hostOf(capture.originalUrl),
      result: 'ok',
      gzip: 'unreadable',
      bytes: result.bytes,
    });
    return { result, provenance };
  }
  const written = await deps.bucket.putBytes(
    key,
    new Uint8Array(decoded),
    result.contentType ?? 'text/plain',
  );
  deps.log?.info('wayback.capture', {
    host: hostOf(capture.originalUrl),
    result: 'ok',
    gzip: true,
    bytes: written.bytes,
  });
  return { result: { ...result, sha256: written.sha256, bytes: written.bytes }, provenance };
}
