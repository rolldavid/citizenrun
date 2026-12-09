import {
  CopyObjectCommand,
  DeleteObjectCommand,
  DeleteObjectTaggingCommand,
  DeleteObjectsCommand,
  GetObjectAclCommand,
  GetObjectAttributesCommand,
  GetObjectCommand,
  GetObjectLegalHoldCommand,
  GetObjectRetentionCommand,
  GetObjectTaggingCommand,
  GetObjectTorrentCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectVersionsCommand,
  ListObjectsCommand,
  ListObjectsV2Command,
  SelectObjectContentCommand,
  UploadPartCopyCommand,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import type { JobName } from '@citizenrun/shared';
import { createS3Client } from '@citizenrun/shared/storage';
import type { BucketHandle } from '@citizenrun/shared/storage';
import type { WorkerEnv } from '../env.ts';
import { PermanentJobError } from '../jobs/types.ts';
import { OUTBOUND_TIMEOUT_MS } from './outbound-fetch.ts';

/** A client and the one bucket it serves (D-248). */
export type Bucket = BucketHandle;

/** One object of a listing: its key, its size in bytes and when the store last wrote it. */
export type ListedObject = { key: string; size: number; lastModified: Date };

// ListObjectsV2's own page limit.
const DEFAULT_PAGE_SIZE = 1000;

/**
 * The buckets the worker holds keys for: `backups`, `media`, `data` and `legal` (worker only,
 * D-025; nothing presigns with it). Opens no connection itself.
 */
export function createWorkerBuckets(env: WorkerEnv): {
  backups: Bucket;
  media: Bucket;
  data: Bucket;
  legal: Bucket;
} {
  return {
    backups: {
      client: createS3Client({
        endpoint: env.BACKUPS_ENDPOINT,
        region: env.BACKUPS_REGION,
        accessKeyId: env.BACKUPS_ACCESS_KEY_ID,
        secretAccessKey: env.BACKUPS_SECRET_ACCESS_KEY,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      }),
      bucket: env.BACKUPS_BUCKET,
    },
    media: {
      client: createS3Client({
        endpoint: env.MEDIA_ENDPOINT,
        region: env.MEDIA_REGION,
        accessKeyId: env.MEDIA_ACCESS_KEY_ID,
        secretAccessKey: env.MEDIA_SECRET_ACCESS_KEY,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      }),
      bucket: env.MEDIA_BUCKET,
    },
    data: {
      client: createS3Client({
        endpoint: env.DATA_ENDPOINT,
        region: env.DATA_REGION,
        accessKeyId: env.DATA_ACCESS_KEY_ID,
        secretAccessKey: env.DATA_SECRET_ACCESS_KEY,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      }),
      bucket: env.DATA_BUCKET,
    },
    legal: {
      client: createS3Client({
        endpoint: env.LEGAL_ENDPOINT,
        region: env.LEGAL_REGION,
        accessKeyId: env.LEGAL_ACCESS_KEY_ID,
        secretAccessKey: env.LEGAL_SECRET_ACCESS_KEY,
        forcePathStyle: env.S3_FORCE_PATH_STYLE,
      }),
      bucket: env.LEGAL_BUCKET,
    },
  };
}

/**
 * The host a bucket's requests go to (D-248): the endpoint's host in path style, otherwise
 * `<bucket>.<endpoint host>`.
 */
export function bucketHost(input: {
  bucket: string;
  endpoint: string;
  forcePathStyle: boolean;
}): string {
  const host = new URL(input.endpoint).host;
  return input.forcePathStyle ? host : `${input.bucket}.${host}`;
}

/**
 * Every object under `prefix`, page by page (`pageSize` keys a request, default 1,000), in the
 * store's key order. Throws on any store error, so a job's caller lets pg-boss retry it. Each
 * request is abandoned after the bucket timeout (CTL-37) or when `signal` aborts.
 */
export async function* listAllObjects(
  bucket: Bucket,
  prefix: string,
  options: { pageSize?: number; signal?: AbortSignal } = {},
): AsyncIterable<ListedObject> {
  const pageSize = options.pageSize ?? DEFAULT_PAGE_SIZE;
  let token: string | undefined;
  do {
    const timeout = AbortSignal.timeout(OUTBOUND_TIMEOUT_MS.bucket);
    const page = await bucket.client.send(
      new ListObjectsV2Command({
        Bucket: bucket.bucket,
        Prefix: prefix,
        MaxKeys: pageSize,
        ...(token === undefined ? {} : { ContinuationToken: token }),
      }),
      {
        abortSignal:
          options.signal === undefined ? timeout : AbortSignal.any([options.signal, timeout]),
      },
    );
    for (const item of page.Contents ?? []) {
      if (item.Key === undefined || item.Size === undefined || item.LastModified === undefined) {
        continue;
      }
      yield { key: item.Key, size: item.Size, lastModified: item.LastModified };
    }
    token = page.IsTruncated === true ? page.NextContinuationToken : undefined;
  } while (token !== undefined);
}

/** The private prefixes of the `data` bucket (INV-86): only the pipeline and the job named for each touch them. */
export const PRIVATE_PREFIXES = [
  'raw/fec-filings/',
  'funding-private/',
  'notices-private/',
] as const;

/** Which jobs may touch a private prefix, and how. */
export const PRIVATE_PREFIX_ACCESS: Readonly<
  Partial<Record<JobName, { read: readonly string[]; listAndDelete: readonly string[] }>>
> = {
  'record-notices.send': { read: ['notices-private/'], listAndDelete: [] },
  'cleanup.retention': { read: [], listAndDelete: ['notices-private/'] },
};

/** What a bucket call does with a key or a prefix. */
export type PrivateAccess = 'read' | 'list' | 'delete' | 'write';

type Allowed = { read: readonly string[]; listAndDelete: readonly string[] };

/** A job touched a private prefix it may not. Names the prefix, never the key (INV-86). */
export class PrivatePrefixError extends PermanentJobError {
  readonly prefix: string;
  readonly access: PrivateAccess;

  constructor(prefix: string, access: PrivateAccess) {
    super(`This job may not ${access} under ${prefix}.`);
    this.prefix = prefix;
    this.access = access;
  }
}

// Every S3 command that names a key or a prefix, by what it does with it. A command not listed that
// carries a Key writes there; one that carries only a Prefix lists. Each row names the command's
// class, for `send`, and its name, for a request built from the client's middleware stack.
type CommandClass = abstract new (...args: never[]) => unknown;
const COMMANDS: readonly { command: CommandClass; name: string; access: PrivateAccess }[] = [
  { command: GetObjectCommand, name: 'GetObjectCommand', access: 'read' },
  { command: HeadObjectCommand, name: 'HeadObjectCommand', access: 'read' },
  { command: GetObjectAttributesCommand, name: 'GetObjectAttributesCommand', access: 'read' },
  { command: GetObjectTaggingCommand, name: 'GetObjectTaggingCommand', access: 'read' },
  { command: GetObjectAclCommand, name: 'GetObjectAclCommand', access: 'read' },
  { command: GetObjectRetentionCommand, name: 'GetObjectRetentionCommand', access: 'read' },
  { command: GetObjectLegalHoldCommand, name: 'GetObjectLegalHoldCommand', access: 'read' },
  { command: GetObjectTorrentCommand, name: 'GetObjectTorrentCommand', access: 'read' },
  { command: SelectObjectContentCommand, name: 'SelectObjectContentCommand', access: 'read' },
  { command: ListObjectsV2Command, name: 'ListObjectsV2Command', access: 'list' },
  { command: ListObjectsCommand, name: 'ListObjectsCommand', access: 'list' },
  { command: ListObjectVersionsCommand, name: 'ListObjectVersionsCommand', access: 'list' },
  { command: ListMultipartUploadsCommand, name: 'ListMultipartUploadsCommand', access: 'list' },
  { command: DeleteObjectCommand, name: 'DeleteObjectCommand', access: 'delete' },
  { command: DeleteObjectsCommand, name: 'DeleteObjectsCommand', access: 'delete' },
  { command: DeleteObjectTaggingCommand, name: 'DeleteObjectTaggingCommand', access: 'delete' },
];
// Commands that read their CopySource, besides writing their Key.
const COPY_COMMANDS: readonly { command: CommandClass; name: string }[] = [
  { command: CopyObjectCommand, name: 'CopyObjectCommand' },
  { command: UploadPartCopyCommand, name: 'UploadPartCopyCommand' },
];

type Touch = { access: PrivateAccess; key: string };

function stringField(value: unknown, name: string): string | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const field: unknown = Reflect.get(value, name);
  return typeof field === 'string' ? field : null;
}

// The keys of a DeleteObjects request.
function deletedKeys(input: unknown): string[] {
  const request: unknown =
    typeof input === 'object' && input !== null ? Reflect.get(input, 'Delete') : null;
  const objects: unknown =
    typeof request === 'object' && request !== null ? Reflect.get(request, 'Objects') : null;
  if (!Array.isArray(objects)) {
    return [];
  }
  return objects.flatMap((entry: unknown) => {
    const key = stringField(entry, 'Key');
    return key === null ? [] : [key];
  });
}

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    // A source that is not URL-encoded is read as written.
    return part;
  }
}

// The key a CopySource (`bucket/key`, URL-encoded, with a leading '/' or `?versionId=` allowed)
// names in `bucket`, or null when it names another bucket.
function copiedKey(input: unknown, bucket: string): string | null {
  const source = stringField(input, 'CopySource');
  if (source === null) {
    return null;
  }
  const path = (source.startsWith('/') ? source.slice(1) : source).split('?')[0] ?? '';
  const slash = path.indexOf('/');
  if (slash < 0 || decoded(path.slice(0, slash)) !== bucket) {
    return null;
  }
  return decoded(path.slice(slash + 1));
}

// What one call does with which keys of the bucket; `access` null is a command not listed.
function touchesOf(
  access: PrivateAccess | null,
  copy: boolean,
  input: unknown,
  bucket: string,
): Touch[] {
  const touches: Touch[] = [];
  const source = copy ? copiedKey(input, bucket) : null;
  if (source !== null) {
    touches.push({ access: 'read', key: source });
  }
  const key = stringField(input, 'Key');
  const prefix = stringField(input, 'Prefix');
  if (access === 'list') {
    touches.push({ access: 'list', key: prefix ?? '' });
  } else if (access === 'delete') {
    for (const deleted of [...(key === null ? [] : [key]), ...deletedKeys(input)]) {
      touches.push({ access: 'delete', key: deleted });
    }
  } else if (key !== null) {
    touches.push({ access: access ?? 'write', key });
  } else if (prefix !== null) {
    touches.push({ access: 'list', key: prefix });
  }
  return touches;
}

// Throws PrivatePrefixError for a touch the job may not make; a listing whose prefix only could
// reach a private prefix passes here and is filtered afterwards.
function check(touch: Touch, allowed: Allowed): void {
  const prefix = PRIVATE_PREFIXES.find((candidate) => touch.key.startsWith(candidate));
  if (prefix === undefined) {
    return;
  }
  const permitted =
    touch.access === 'read'
      ? allowed.read.includes(prefix)
      : touch.access !== 'write' && allowed.listAndDelete.includes(prefix);
  if (!permitted) {
    throw new PrivatePrefixError(prefix, touch.access);
  }
}

// A listing's result without the entries under a private prefix the job may not list (Contents,
// CommonPrefixes, Versions, DeleteMarkers, Uploads); KeyCount follows.
function filtered<T>(output: T, allowed: Allowed): T {
  if (typeof output !== 'object' || output === null) {
    return output;
  }
  const hidden = PRIVATE_PREFIXES.filter((prefix) => !allowed.listAndDelete.includes(prefix));
  const isHidden = (key: string | null): boolean =>
    key !== null && hidden.some((prefix) => key.startsWith(prefix));
  const result: Record<string, unknown> = { ...(output as Record<string, unknown>) }; // a listing output
  let removed = 0;
  for (const [field, keyName] of [
    ['Contents', 'Key'],
    ['CommonPrefixes', 'Prefix'],
    ['Versions', 'Key'],
    ['DeleteMarkers', 'Key'],
    ['Uploads', 'Key'],
  ] as const) {
    const entries: unknown = result[field];
    if (!Array.isArray(entries)) {
      continue;
    }
    const kept = entries.filter((entry: unknown) => !isHidden(stringField(entry, keyName)));
    removed += entries.length - kept.length;
    result[field] = kept;
  }
  const keyCount = result['KeyCount'];
  if (typeof keyCount === 'number') {
    result['KeyCount'] = keyCount - removed;
  }
  return result as T; // the same listing output, with fewer entries
}

// Checks every touch of one call; true when the call lists, so its result is filtered.
function guardCall(
  row: { access: PrivateAccess } | undefined,
  copy: boolean,
  input: unknown,
  bucket: string,
  allowed: Allowed,
): boolean {
  const touches = touchesOf(row?.access ?? null, copy, input, bucket);
  for (const touch of touches) {
    check(touch, allowed);
  }
  return touches.some((touch) => touch.access === 'list');
}

type Send = (...args: Parameters<S3Client['send']>) => Promise<unknown>;

/**
 * The data bucket as a job sees it: reads, lists, deletes and writes under a private prefix are
 * refused unless PRIVATE_PREFIX_ACCESS allows them (INV-86). A read (an object's body, its head, a
 * stream, a signed read URL) under a private prefix throws PrivatePrefixError unless the prefix is
 * in the job's `read`; a list or delete there throws unless it is in `listAndDelete`; a listing
 * whose prefix could reach a private prefix (`''`, `notices-`) drops the keys the job may not list;
 * a write there always throws. Every other call passes to the real client unchanged.
 */
export function guardDataBucket(bucket: Bucket, jobName: JobName): Bucket {
  const allowed: Allowed = PRIVATE_PREFIX_ACCESS[jobName] ?? { read: [], listAndDelete: [] };
  const real = bucket.client;

  const send: Send = async (...args) => {
    const [command] = args;
    const lists = guardCall(
      COMMANDS.find((entry) => command instanceof entry.command),
      COPY_COMMANDS.some((entry) => command instanceof entry.command),
      command.input,
      bucket.bucket,
      allowed,
    );
    // Read at call time, so a spy on the real client still sees the call.
    const output: unknown = await (real.send as Send).apply(real, args);
    return lists ? filtered(output, allowed) : output;
  };

  // A signed URL is built from the client's middleware stack, not through `send`: the guarded
  // client's stack is one copy of the real stack with the same check first.
  let stack: S3Client['middlewareStack'] | null = null;
  const middlewareStack = (): S3Client['middlewareStack'] => {
    if (stack === null) {
      const copy = real.middlewareStack.clone();
      copy.add(
        (next, context) => async (args) => {
          const name = context.commandName;
          const lists = guardCall(
            COMMANDS.find((entry) => entry.name === name),
            COPY_COMMANDS.some((entry) => entry.name === name),
            args.input,
            bucket.bucket,
            allowed,
          );
          const result = await next(args);
          return lists ? { ...result, output: filtered(result.output, allowed) } : result;
        },
        { step: 'initialize', name: 'privatePrefixGuard', priority: 'high' },
      );
      stack = copy;
    }
    return stack;
  };

  const client = new Proxy(real, {
    get(target, property): unknown {
      if (property === 'send') {
        return send;
      }
      if (property === 'middlewareStack') {
        return middlewareStack();
      }
      return Reflect.get(target, property, target) as unknown;
    },
  });
  return { client, bucket: bucket.bucket };
}
