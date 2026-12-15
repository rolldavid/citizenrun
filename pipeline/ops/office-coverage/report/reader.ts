// Reads one immutable bundle version: its manifest by version (never through a pointer) and each
// file streamed and checked against the manifest's size and SHA-256. A file that is missing, moved,
// changed or unreadable stops its read with InputIncomplete; nothing partial is counted.
import { createHash } from 'node:crypto';
import { posix } from 'node:path';
import { Transform } from 'node:stream';
import type { z } from 'zod';
import { bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import { NdjsonLineError, readNdjsonGz } from '../../../lib/ndjson.ts';
import type { IncompleteCode } from './schema.ts';

/** An input the report could not read in full; `input` names the kind and file, never a value. */
export class InputIncomplete extends Error {
  override readonly name = 'InputIncomplete';
  readonly code: IncompleteCode;
  readonly input: string;

  constructor(code: IncompleteCode, input: string) {
    super(`office coverage input ${input}: ${code}`);
    this.code = code;
    this.input = input;
  }
}

/** One file of a manifest, full or kind. */
export type ManifestFile = {
  readonly name: string;
  readonly part: string;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly rows: number;
};

/** A manifest as read: parsed, with the SHA-256 of its bytes. */
export type ReadManifest<T> = {
  readonly key: string;
  readonly manifest: T;
  readonly sha256: string;
};

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The manifest key of a version. */
export function manifestKey(version: string): string {
  return bucketKeys.bundleFile(version, 'manifest.json');
}

/**
 * The manifest of `version`, by its own key. Missing, not JSON, failing `schema` or naming another
 * version (a moved manifest) is InputIncomplete.
 */
export async function readManifest<T extends { readonly version: string }>(
  bucket: DataBucket,
  version: string,
  schema: z.ZodType<T>,
  input: string,
): Promise<ReadManifest<T>> {
  const key = manifestKey(version);
  const bytes = await bucket.getBytes(key);
  if (bytes === null) {
    throw new InputIncomplete('manifest_missing', input);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new InputIncomplete('manifest_invalid', input);
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new InputIncomplete('manifest_invalid', input);
  }
  if (result.data.version !== version) {
    throw new InputIncomplete('manifest_moved', input);
  }
  return { key, manifest: result.data, sha256: sha256(bytes) };
}

/** The SHA-256 of the manifest's bytes now, or null when it is gone. */
export async function manifestDigestNow(bucket: DataBucket, key: string): Promise<string | null> {
  const bytes = await bucket.getBytes(key);
  return bytes === null ? null : sha256(bytes);
}

/** A file's key from the manifest's folder; a path that leaves bundles/ is a moved input. */
function fileKey(manifestKeyValue: string, path: string, input: string): string {
  const key = posix.normalize(posix.join(posix.dirname(manifestKeyValue), path));
  if (!key.startsWith('bundles/') || key.split('/').includes('..')) {
    throw new InputIncomplete('file_missing', input);
  }
  return key;
}

/** A gzip stream that does not inflate: zlib's errors carry a `Z_` code. */
function isZlibError(error: unknown): boolean {
  if (!(error instanceof Error) || !('code' in error)) {
    return false;
  }
  const { code } = error;
  return typeof code === 'string' && code.startsWith('Z_');
}

/** Every row of one manifest file, streamed; the bytes are checked against the entry at the end. */
export async function* verifiedRows<T>(
  bucket: DataBucket,
  manifestKeyValue: string,
  entry: ManifestFile,
  schema: z.ZodType<T>,
  input: string,
): AsyncIterable<T> {
  const key = fileKey(manifestKeyValue, entry.path, input);
  const found = await bucket.getStream(key);
  if (found === null) {
    throw new InputIncomplete('file_missing', input);
  }
  const hash = createHash('sha256');
  let bytes = 0;
  const counted = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      hash.update(chunk);
      bytes += chunk.length;
      done(null, chunk);
    },
  });
  const onError = (error: Error): void => {
    if (!counted.destroyed) {
      counted.destroy(error);
    }
  };
  found.body.on('error', onError);
  found.body.pipe(counted);
  try {
    yield* readNdjsonGz(counted, schema);
  } catch (error) {
    if (error instanceof NdjsonLineError) {
      throw new InputIncomplete('file_invalid', input);
    }
    if (isZlibError(error)) {
      throw new InputIncomplete('file_invalid', input);
    }
    throw error;
  } finally {
    found.body.off('error', onError);
    found.body.unpipe(counted);
    if (!found.body.destroyed) {
      found.body.destroy();
    }
    if (!counted.destroyed) {
      counted.destroy();
    }
  }
  if (bytes !== entry.bytes || hash.digest('hex') !== entry.sha256) {
    throw new InputIncomplete('file_changed', input);
  }
}

/**
 * The rows of every file of `name` in the manifest that `keep` takes, in manifest order. Each line
 * is read with the loose `filter` shape; a kept row must then pass its full `schema`, or the file
 * is invalid. Rows outside the scope are counted, not held.
 */
export async function collectRows<L, T>(
  bucket: DataBucket,
  manifestKeyValue: string,
  files: readonly ManifestFile[],
  name: string,
  input: string,
  filter: z.ZodType<L>,
  keep: (row: L) => boolean,
  schema: z.ZodType<T>,
): Promise<{ rows: T[]; read: number }> {
  const rows: T[] = [];
  let read = 0;
  for (const entry of files.filter((file) => file.name === name)) {
    for await (const row of verifiedRows(bucket, manifestKeyValue, entry, filter, input)) {
      read += 1;
      if (!keep(row)) {
        continue;
      }
      const parsed = schema.safeParse(row);
      if (!parsed.success) {
        throw new InputIncomplete('file_invalid', input);
      }
      rows.push(parsed.data);
    }
  }
  return { rows, read };
}
