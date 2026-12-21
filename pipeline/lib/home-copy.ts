import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import {
  BUNDLE_LOAD_STATUS_KEY,
  BundleManifestSchema,
  BundlePointerSchema,
} from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { KindManifestSchema, KindPointerSchema } from '@citizenrun/shared/kinds';
import type { z } from 'zod';
import {
  BucketJsonError,
  MONEY_PREFIXES,
  RECORDS_PREFIXES,
  bucketKeyParts,
  bucketKeys,
  isPrivateKey,
  topLevelPrefix,
} from './bucket.ts';
import type { BucketConfig, DataBucket, ObjectInfo } from './bucket.ts';

/**
 * The source of the home copy: always the compose store's `data` bucket with the public
 * development key, path-style (D-589). A constant of the command, never a variable.
 */
export const HOME_COPY_SOURCE: BucketConfig = Object.freeze({
  bucket: 'data',
  endpoint: 'http://localhost:8333',
  region: 'us-east-1',
  accessKeyId: 'osdev',
  secretAccessKey: 'osdev-secret-key',
  forcePathStyle: true,
});

export type HomeCopyErrorCode =
  'home_copy.bad_target' | 'home_copy.target_differs' | 'home_copy.verify_failed';

/** A stopped home copy. `keys` lists the keys concerned, except those under a private prefix, which are only counted. */
export class HomeCopyError extends Error {
  override readonly name = 'HomeCopyError';
  readonly errorCode: HomeCopyErrorCode;
  readonly keys: readonly string[];
  readonly rawKeys: number;

  constructor(errorCode: HomeCopyErrorCode, keys: readonly string[] = []) {
    const listed = keys.filter((key) => !isRawKey(key));
    super(errorCode);
    this.errorCode = errorCode;
    this.keys = Object.freeze(listed);
    this.rawKeys = keys.length - listed.length;
  }
}

export type PrefixCount = { objects: number; bytes: number };

export type HomeCopyReport = {
  readonly dryRun: boolean;
  /** Objects and bytes copied (or, in a dry run, to be copied) per top-level prefix. */
  readonly copied: Readonly<Record<string, PrefixCount>>;
  readonly skippedPresent: number;
  readonly neverCopied: number;
};

const POINTER_KINDS = ['full', 'filings', 'geometry'] as const;
// The money and records kinds: their pointers and manifests have their own schemas.
const KIND_POINTER_KEYS: ReadonlySet<string> = new Set([
  `${bucketKeys.bundlesIndexPrefix()}money.json`,
  `${bucketKeys.bundlesIndexPrefix()}records.json`,
]);
const KIND_VERSION = /-(money|records)$/;
const AI_LEDGER_WORKER = /^ai-ledger\/\d{4}-(0[1-9]|1[0-2])\/worker\.json$/;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', 'seaweedfs']);

// `raw/`, `funding-private/` and `notices-private/` hold personal or private data (D-084,
// INV-86): their keys are counted, never listed.
function isRawKey(key: string): boolean {
  return isPrivateKey(key);
}

/**
 * The files a local worker wrote, local notice lists and local data that is never registered on
 * staging: they stay in the local home (PIPE-home-copy "Never copied"; D-588, D-589).
 */
export function isNeverCopied(key: string): boolean {
  return (
    key === bucketKeys.loaderInfo() ||
    key === BUNDLE_LOAD_STATUS_KEY ||
    key.startsWith(bucketKeys.fieldReportsPrefix()) ||
    AI_LEDGER_WORKER.test(key) ||
    key === bucketKeys.fieldReportsProcessed() ||
    key.startsWith(bucketKeys.mlPrefix()) ||
    key.startsWith(bucketKeys.modelsPrefix()) ||
    // A local worker's record-report and override exports (D-589).
    key.startsWith(MONEY_PREFIXES.recordReports) ||
    key.startsWith(MONEY_PREFIXES.recordOverrides) ||
    // Notice lists are written in the bucket of the environment whose worker sends them (D-588).
    key.startsWith(RECORDS_PREFIXES.noticesPrivate)
  );
}

/** Refuses a target on the local machine, and a target that is the source itself. */
export function assertRemoteTarget(source: BucketConfig, target: BucketConfig): void {
  let hostname: string;
  try {
    hostname = new URL(target.endpoint).hostname.toLowerCase();
  } catch {
    throw new HomeCopyError('home_copy.bad_target');
  }
  if (LOCAL_HOSTS.has(hostname)) {
    throw new HomeCopyError('home_copy.bad_target');
  }
  if (target.endpoint === source.endpoint && target.bucket === source.bucket) {
    throw new HomeCopyError('home_copy.bad_target');
  }
}

async function listAll(bucket: DataBucket): Promise<ObjectInfo[]> {
  const all: ObjectInfo[] = [];
  for await (const info of bucket.list('')) {
    all.push(info);
  }
  return all;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function addCount(counts: Record<string, PrefixCount>, key: string, bytes: number): void {
  const prefix = topLevelPrefix(key);
  const current = counts[prefix] ?? { objects: 0, bytes: 0 };
  counts[prefix] = { objects: current.objects + 1, bytes: current.bytes + bytes };
}

async function sha256Of(bucket: DataBucket, key: string): Promise<string | null> {
  const found = await bucket.getStream(key);
  if (found === null) {
    return null;
  }
  const hash = createHash('sha256');
  for await (const chunk of found.body as AsyncIterable<Buffer>) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

/**
 * The key of a manifest's file: its path resolved against the manifest's folder, as the loader
 * reads it (a geometry manifest may name an earlier version's file as `../<version>/...`); null
 * when the result leaves `bundles/` and `assets/`.
 */
function manifestFileKey(manifestKey: string, path: string): string | null {
  if (path.startsWith('/')) {
    return null;
  }
  const key = posix.normalize(posix.join(posix.dirname(manifestKey), path));
  return key.startsWith('bundles/') || key.startsWith('assets/') ? key : null;
}

/** True when the object parses with `schema`; false when it is absent, not JSON or fails it. */
async function parses<T>(target: DataBucket, key: string, schema: z.ZodType<T>): Promise<boolean> {
  try {
    return (await target.getJson(key, schema)) !== null;
  } catch (error) {
    if (!(error instanceof BucketJsonError)) {
      throw error;
    }
    return false;
  }
}

/** A copied manifest's files; a `money` or `records` manifest has the kind schema. Null when it does not parse. */
async function manifestFiles(
  target: DataBucket,
  key: string,
  version: string,
): Promise<readonly { path: string; sha256: string }[] | null> {
  try {
    const manifest = KIND_VERSION.test(version)
      ? await target.getJson(key, KindManifestSchema)
      : await target.getJson(key, BundleManifestSchema);
    return manifest === null ? null : manifest.files;
  } catch (error) {
    if (!(error instanceof BucketJsonError)) {
      throw error;
    }
    return null;
  }
}

async function verify(
  target: DataBucket,
  copied: readonly ObjectInfo[],
): Promise<readonly string[]> {
  const failed: string[] = [];
  const sizes = new Map<string, number>();
  for (const info of await listAll(target)) {
    sizes.set(info.key, info.size);
  }
  const pointerKeys = new Set(POINTER_KINDS.map((kind) => bucketKeys.pointer(kind)));
  for (const info of copied) {
    if (sizes.get(info.key) !== info.size) {
      failed.push(info.key);
      continue;
    }
    const version = bucketKeyParts.bundleManifest(info.key);
    if (version !== null) {
      const manifest = await manifestFiles(target, info.key, version);
      if (manifest === null) {
        failed.push(info.key);
        continue;
      }
      for (const file of manifest) {
        const fileKey = manifestFileKey(info.key, file.path);
        if (fileKey === null) {
          failed.push(info.key);
          continue;
        }
        if ((await sha256Of(target, fileKey)) !== file.sha256) {
          failed.push(fileKey);
        }
      }
    }
    if (pointerKeys.has(info.key) && !(await parses(target, info.key, BundlePointerSchema))) {
      failed.push(info.key);
    }
    if (KIND_POINTER_KEYS.has(info.key) && !(await parses(target, info.key, KindPointerSchema))) {
      failed.push(info.key);
    }
  }
  return failed;
}

/**
 * Copies the local home to staging's bucket (PIPE-home-copy): (1) lists both; (2) stops before any
 * write when a key to be copied is in the target at another length; (3) copies every object the
 * target lacks, everything outside `bundles/index/` first in byte order of key, then the pointers;
 * (4) verifies lengths, the hashes of every copied manifest's files and every copied pointer
 * (`money.json` and `records.json` with KindPointerSchema). A dry run runs steps 1 and 2 and reports the counts of
 * step 3. Logs keys only for a failure, and never a key under a private prefix.
 */
export async function homeCopy(
  source: DataBucket,
  target: DataBucket,
  opts: { dryRun: boolean; log: Logger },
): Promise<HomeCopyReport> {
  const sourceObjects = await listAll(source);
  const targetSizes = new Map<string, number>();
  for (const info of await listAll(target)) {
    targetSizes.set(info.key, info.size);
  }

  let neverCopied = 0;
  const candidates: ObjectInfo[] = [];
  for (const info of sourceObjects) {
    if (isNeverCopied(info.key)) {
      neverCopied += 1;
    } else {
      candidates.push(info);
    }
  }

  const differs = candidates
    .filter((info) => {
      const size = targetSizes.get(info.key);
      return size !== undefined && size !== info.size;
    })
    .map((info) => info.key);
  if (differs.length > 0) {
    const error = new HomeCopyError('home_copy.target_differs', differs);
    opts.log.error('home_copy.target_differs', {
      keys: error.keys,
      rawKeys: error.rawKeys,
    });
    throw error;
  }

  const missing = candidates.filter((info) => !targetSizes.has(info.key));
  const skippedPresent = candidates.length - missing.length;
  const indexPrefix = bucketKeys.bundlesIndexPrefix();
  const ordered = [
    ...missing
      .filter((info) => !info.key.startsWith(indexPrefix))
      .sort((a, b) => byteOrder(a.key, b.key)),
    ...missing
      .filter((info) => info.key.startsWith(indexPrefix))
      .sort((a, b) => byteOrder(a.key, b.key)),
  ];

  const copied: Record<string, PrefixCount> = {};
  for (const info of ordered) {
    addCount(copied, info.key, info.size);
  }
  if (opts.dryRun) {
    const report: HomeCopyReport = { dryRun: true, copied, skippedPresent, neverCopied };
    opts.log.info('home_copy.done', { ...report });
    return report;
  }

  for (const info of ordered) {
    await target.copyFrom(source, info.key);
  }

  const failed = await verify(target, ordered);
  if (failed.length > 0) {
    const error = new HomeCopyError('home_copy.verify_failed', failed);
    opts.log.error('home_copy.verify_failed', { keys: error.keys, rawKeys: error.rawKeys });
    throw error;
  }

  const report: HomeCopyReport = { dryRun: false, copied, skippedPresent, neverCopied };
  opts.log.info('home_copy.done', { ...report });
  return report;
}
