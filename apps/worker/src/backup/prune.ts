import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { BackupManifestSchema, DUMP_FOLDERS } from './manifest.ts';
import type { DumpFolder } from './manifest.ts';

export const DUMP_KEY_PATTERN =
  /^(?:pg|pg-keylog)\/\d{4}\/\d{2}\/(\d{8}T\d{6}Z)\.(dump\.enc|json)$/;
export const REPLAY_KEY_PATTERN = /^replay\/([a-z]+)\/(\d{4}-\d{2}-\d{2})\/[^/]+\.json$/;

/** Of ended sessions, of lists of devices and of stores set aside: as long as the oldest backup, and no longer (D-1200). */
export const REPLAY_SHORT_KEEP_DAYS = 28;
const SHORTER: Readonly<Record<string, number>> = {
  sessions: REPLAY_SHORT_KEEP_DAYS,
  devices: REPLAY_SHORT_KEEP_DAYS,
  stores: REPLAY_SHORT_KEEP_DAYS,
};

const DAY_MS = 24 * 60 * 60 * 1000;

type Listed = { key: string; modified: Date | undefined };

async function list(s3: S3Client, bucket: string, prefix: string): Promise<Listed[]> {
  const objects: Listed[] = [];
  let token: string | undefined;
  do {
    const page = await s3.send(
      new ListObjectsV2Command({
        Bucket: bucket,
        Prefix: prefix,
        ...(token === undefined ? {} : { ContinuationToken: token }),
      }),
    );
    for (const item of page.Contents ?? []) {
      if (item.Key !== undefined) {
        objects.push({ key: item.Key, modified: item.LastModified });
      }
    }
    token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
  } while (token !== undefined);
  return objects;
}

const listKeys = async (s3: S3Client, bucket: string, prefix: string): Promise<string[]> =>
  (await list(s3, bucket, prefix)).map(({ key }) => key);

// The keys of one folder that follow the dump layout, grouped by stamp. Any other key is left out.
async function dumpStamps(
  s3: S3Client,
  bucket: string,
  folder: DumpFolder = DUMP_FOLDERS.app,
): Promise<Map<string, string[]>> {
  const stamps = new Map<string, string[]>();
  for (const key of await listKeys(s3, bucket, folder)) {
    const stamp = DUMP_KEY_PATTERN.exec(key)?.[1];
    if (stamp !== undefined) {
      const keys = stamps.get(stamp) ?? [];
      keys.push(key);
      stamps.set(stamp, keys);
    }
  }
  return stamps;
}

/**
 * Keeps the newest `keep` dump stamps of a folder, `pg/` unless told, and deletes every object of the
 * older ones, one DeleteObject per key; returns the deleted stamps, oldest first. A key that does not
 * follow the dump layout is never deleted. `keep` below 1 throws before any call (D-028).
 */
export async function pruneDumps(
  s3: S3Client,
  bucket: string,
  keep: number,
  folder: DumpFolder = DUMP_FOLDERS.app,
): Promise<string[]> {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new RangeError('keep must be at least 1');
  }
  const stamps = await dumpStamps(s3, bucket, folder);
  // The fixed-width stamp sorts as text.
  const newestFirst = [...stamps.keys()].sort().reverse();
  const deleted: string[] = [];
  for (const stamp of newestFirst.slice(keep)) {
    for (const key of stamps.get(stamp) ?? []) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    }
    deleted.push(stamp);
  }
  return deleted.sort();
}

/** The number of distinct dump stamps under `pg/`. */
export async function countDumpStamps(s3: S3Client, bucket: string): Promise<number> {
  return (await dumpStamps(s3, bucket)).size;
}

/**
 * Deletes each `replay/` entry dated more than `keepDays` days before the UTC date of `now`
 * (OPS-replay-log), and those of ended sessions and of lists of devices after 28 days; an entry exactly
 * that old is kept, and a key that does not follow the replay layout is never deleted. Returns the
 * number deleted.
 */
export async function pruneReplay(
  s3: S3Client,
  bucket: string,
  now: Date,
  keepDays: number,
): Promise<number> {
  if (!Number.isInteger(keepDays) || keepDays < 0) {
    throw new RangeError('keepDays must be a non-negative integer');
  }
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const cutoffAfter = (days: number): string =>
    new Date(today - days * DAY_MS).toISOString().slice(0, 10);
  let deleted = 0;
  for (const key of await listKeys(s3, bucket, 'replay/')) {
    const [, prefix = '', date] = REPLAY_KEY_PATTERN.exec(key) ?? [];
    const days = Math.min(keepDays, SHORTER[prefix] ?? keepDays);
    if (date !== undefined && date < cutoffAfter(days)) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      deleted += 1;
    }
  }
  return deleted;
}

// As the key log names the pages of its journal: the number counts down, so that the newest is first.
const PAGE_KEY_PATTERN = /^key-log\/epoch-(\d{12})$/;
const PAGE_NUMBER_OF_EPOCH_0 = 999_999_999_999;

/**
 * Deletes the pages of the key log's journal that no backup needs any more: written more than
 * `keepDays` days ago and a day before the oldest dump that is kept, and in that dump. When the dumps stay out, so do the deletions.
 * The newest page always stays. Returns the number deleted.
 */
export async function pruneKeyLogPages(
  s3: S3Client,
  bucket: string,
  now: Date,
  keepDays: number,
): Promise<number> {
  const stamps = await dumpStamps(s3, bucket, DUMP_FOLDERS.keyLog);
  const oldest = stamps.get([...stamps.keys()].sort()[0] ?? '');
  const manifestKey = oldest?.find((key) => key.endsWith('.json'));
  if (manifestKey === undefined) {
    return 0;
  }
  const object = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: manifestKey }));
  const text = (await object.Body?.transformToString('utf-8')) ?? '';
  const { keyLogEpoch: held = 0, createdAt } = BackupManifestSchema.parse(JSON.parse(text));
  // A restore also reads the pages of the last minutes before its dump: a day more than enough.
  const cutoff = Math.min(now.getTime() - keepDays * DAY_MS, Date.parse(createdAt) - DAY_MS);
  const pages = (await list(s3, bucket, 'key-log/')).flatMap(({ key, modified }) => {
    const number = PAGE_KEY_PATTERN.exec(key)?.[1];
    return number === undefined
      ? []
      : { key, modified, epoch: PAGE_NUMBER_OF_EPOCH_0 - Number(number) };
  });
  const newest = Math.max(...pages.map(({ epoch }) => epoch));
  let deleted = 0;
  for (const { key, modified, epoch } of pages) {
    const isOld = modified !== undefined && modified.getTime() < cutoff;
    if (isOld && epoch <= held && epoch < newest) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      deleted += 1;
    }
  }
  return deleted;
}
