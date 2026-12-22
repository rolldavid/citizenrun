import { CopyObjectCommand, DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { Logger } from '@citizenrun/shared';
import { OUTBOUND_TIMEOUT_MS } from './outbound-fetch.ts';
import type { Bucket } from './storage.ts';

// OPS-media-trash: the one deleter of objects in the `media` bucket. `moderation` and `cleanup`
// keep a copy under trash/<UTC date>/ for MEDIA_TRASH_KEEP_DAYS days, so a restored database can
// put back an object a restored post still needs; `account_deletion` and `restricted` (D-491,
// D-757) delete at once and never copy. Log lines carry counts only: keys hold user,
// conversation and post ids.

export const MEDIA_DELETE_REASONS = [
  'account_deletion',
  'moderation',
  'cleanup',
  'restricted',
] as const;
export type MediaDeleteReason = (typeof MEDIA_DELETE_REASONS)[number];
export const MEDIA_TRASH_PREFIX = 'trash/';
export const MEDIA_TRASH_KEEP_DAYS = 7; // OPS-media-trash
export const MEDIA_DELETE_BATCH = 1000; // the DeleteObjects limit
export const MEDIA_COPY_CONCURRENCY = 8;

export type MediaDeleteOptions = { now: Date; log: Logger; signal?: AbortSignal };
export type MediaDeleteResult = {
  requested: number;
  deleted: number;
  trashed: number;
  missing: number;
};

/** The store refused to delete some media objects. Names no key. */
export class MediaDeleteError extends Error {
  override readonly name = 'MediaDeleteError';
  readonly failed: number;

  constructor(failed: number) {
    super('media delete failed');
    this.failed = failed;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const TRASH_FOLDER = /^trash\/(\d{4}-\d{2}-\d{2})\/$/;

// The bucket timeout of CTL-37, beside the caller's own signal when there is one.
function callSignal(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket);
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
}

function checkedKey(key: unknown): string {
  if (typeof key !== 'string' || key === '') {
    throw new RangeError('A media key is empty.');
  }
  if (key.startsWith(MEDIA_TRASH_PREFIX)) {
    throw new RangeError('A media key is already under the trash prefix.');
  }
  return key;
}

// The UTC calendar date of an instant, as YYYY-MM-DD.
function utcDate(at: Date): string {
  return at.toISOString().slice(0, 10);
}

function isCalendarDate(date: string): boolean {
  if (!ISO_DATE.test(date)) {
    return false;
  }
  const at = new Date(`${date}T00:00:00.000Z`);
  return !Number.isNaN(at.getTime()) && utcDate(at) === date;
}

/** trash/<UTC YYYY-MM-DD of now>/<originalKey>; throws RangeError for an empty key or one already under trash/. */
export function mediaTrashKey(originalKey: string, now: Date): string {
  return `${MEDIA_TRASH_PREFIX}${utcDate(now)}/${checkedKey(originalKey)}`;
}

/** trash/<date>/ for a UTC calendar date written YYYY-MM-DD; throws RangeError for anything else. */
export function mediaTrashDatePrefix(date: string): string {
  if (!isCalendarDate(date)) {
    throw new RangeError('Not a calendar date.');
  }
  return `${MEDIA_TRASH_PREFIX}${date}/`;
}

// A copy whose source does not exist: NoSuchKey by name, or any 404 other than a missing bucket
// (the local store and the hosted one name the error differently). Never reads a message.
function isMissingSource(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const name = 'name' in error ? error.name : null;
  if (name === 'NoSuchKey') {
    return true;
  }
  if (name === 'NoSuchBucket') {
    return false;
  }
  const metadata = '$metadata' in error ? error.$metadata : null;
  return (
    typeof metadata === 'object' &&
    metadata !== null &&
    'httpStatusCode' in metadata &&
    metadata.httpStatusCode === 404
  );
}

// `bucket/key` with each key segment URL-encoded and the slashes between them kept.
function copySource(s3: Bucket, key: string): string {
  return `${s3.bucket}/${key.split('/').map(encodeURIComponent).join('/')}`;
}

async function deleteBatch(
  s3: Bucket,
  keys: readonly string[],
  signal?: AbortSignal,
): Promise<void> {
  const result = await s3.client.send(
    new DeleteObjectsCommand({
      Bucket: s3.bucket,
      Delete: { Objects: keys.map((key) => ({ Key: key })), Quiet: true },
    }),
    { abortSignal: callSignal(signal) },
  );
  const failed = result.Errors?.length ?? 0;
  if (failed > 0) {
    throw new MediaDeleteError(failed);
  }
}

// DeleteObjects in chunks of MEDIA_DELETE_BATCH, the signal checked between chunks.
async function deleteChunks(
  s3: Bucket,
  keys: readonly string[],
  signal: AbortSignal | undefined,
): Promise<number> {
  for (let start = 0; start < keys.length; start += MEDIA_DELETE_BATCH) {
    if (start > 0) {
      signal?.throwIfAborted();
    }
    await deleteBatch(s3, keys.slice(start, start + MEDIA_DELETE_BATCH), signal);
  }
  return keys.length;
}

// Copies each key to its trash key, at most MEDIA_COPY_CONCURRENCY at a time. A missing source is
// counted; any other error stops new copies, lets those in flight settle and is thrown.
async function copyToTrash(
  s3: Bucket,
  keys: readonly string[],
  opts: MediaDeleteOptions,
): Promise<{ copied: string[]; missing: number }> {
  const copied: boolean[] = keys.map(() => false);
  const errors: unknown[] = [];
  let missing = 0;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (errors.length === 0 && next < keys.length) {
      const index = next;
      next += 1;
      const key = keys[index] ?? '';
      try {
        await s3.client.send(
          new CopyObjectCommand({
            Bucket: s3.bucket,
            Key: mediaTrashKey(key, opts.now),
            CopySource: copySource(s3, key),
          }),
          { abortSignal: callSignal(opts.signal) },
        );
        copied[index] = true;
      } catch (error) {
        if (isMissingSource(error)) {
          missing += 1;
        } else {
          errors.push(error);
        }
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(MEDIA_COPY_CONCURRENCY, keys.length) }, () => worker()),
  );
  if (errors.length > 0) {
    throw errors[0];
  }
  return { copied: keys.filter((_, index) => copied[index] === true), missing };
}

/** The only code that deletes objects in the media bucket (OPS-media-trash). */
export async function deleteMediaObjects(
  s3: Bucket,
  keys: readonly string[],
  reason: MediaDeleteReason,
  opts: MediaDeleteOptions,
): Promise<MediaDeleteResult> {
  // Validated before any call; a duplicate keeps its first place.
  const unique = [...new Set(keys.map((key) => checkedKey(key)))];
  if (unique.length === 0) {
    return { requested: 0, deleted: 0, trashed: 0, missing: 0 };
  }
  let result: MediaDeleteResult;
  if (reason === 'account_deletion' || reason === 'restricted') {
    const deleted = await deleteChunks(s3, unique, opts.signal);
    result = { requested: unique.length, deleted, trashed: 0, missing: 0 };
  } else {
    const { copied, missing } = await copyToTrash(s3, unique, opts);
    const deleted = await deleteChunks(s3, copied, opts.signal);
    result = { requested: unique.length, deleted, trashed: copied.length, missing };
  }
  opts.log.info('media.deleted', { reason, ...result });
  return result;
}

async function* trashFolders(s3: Bucket, signal: AbortSignal): AsyncIterable<string> {
  let token: string | undefined;
  do {
    const page = await s3.client.send(
      new ListObjectsV2Command({
        Bucket: s3.bucket,
        Prefix: MEDIA_TRASH_PREFIX,
        Delimiter: '/',
        ...(token === undefined ? {} : { ContinuationToken: token }),
      }),
      { abortSignal: callSignal(signal) },
    );
    for (const item of page.CommonPrefixes ?? []) {
      if (item.Prefix !== undefined) {
        yield item.Prefix;
      }
    }
    token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
  } while (token !== undefined);
}

async function firstKeys(s3: Bucket, prefix: string, signal: AbortSignal): Promise<string[]> {
  const page = await s3.client.send(
    new ListObjectsV2Command({ Bucket: s3.bucket, Prefix: prefix, MaxKeys: MEDIA_DELETE_BATCH }),
    { abortSignal: callSignal(signal) },
  );
  return (page.Contents ?? []).flatMap((item) => (item.Key === undefined ? [] : [item.Key]));
}

/** J-cleanup.retention N30: deletes every trash/<date>/ folder dated more than MEDIA_TRASH_KEEP_DAYS days before
 *  the UTC date of now, with DeleteObjects directly and never through deleteMediaObjects. */
export async function purgeExpiredMediaTrash(
  s3: Bucket,
  opts: { now: Date; log: Logger; signal: AbortSignal; touch: () => Promise<void> },
): Promise<{ folders: number; objects: number; skipped: number }> {
  const today = new Date(`${utcDate(opts.now)}T00:00:00.000Z`);
  const cutoff = utcDate(new Date(today.getTime() - MEDIA_TRASH_KEEP_DAYS * DAY_MS));
  const counts = { folders: 0, objects: 0, skipped: 0 };
  const expired: string[] = [];
  for await (const folder of trashFolders(s3, opts.signal)) {
    const date = TRASH_FOLDER.exec(folder)?.[1];
    if (date === undefined || !isCalendarDate(date)) {
      counts.skipped += 1;
    } else if (date < cutoff) {
      expired.push(mediaTrashDatePrefix(date));
    }
  }
  // Oldest first; an abort stops before the next batch, and the next night continues.
  for (const folder of expired.sort()) {
    const emptied = await purgeFolder(s3, folder, opts, counts);
    if (!emptied) {
      break;
    }
    counts.folders += 1;
  }
  opts.log.info('media.trash_purged', counts);
  return counts;
}

// Deletes one folder batch by batch; false when the signal stopped it first.
async function purgeFolder(
  s3: Bucket,
  folder: string,
  opts: { signal: AbortSignal; touch: () => Promise<void> },
  counts: { objects: number },
): Promise<boolean> {
  for (;;) {
    if (opts.signal.aborted) {
      return false;
    }
    const keys = await firstKeys(s3, folder, opts.signal);
    if (keys.length === 0) {
      return true;
    }
    await deleteBatch(s3, keys, opts.signal);
    counts.objects += keys.length;
    await opts.touch();
  }
}
