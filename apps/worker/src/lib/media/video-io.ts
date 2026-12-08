import { GetObjectCommand } from '@aws-sdk/client-s3';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { Readable, Transform } from 'node:stream';
import type { TransformCallback } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ObjectTooLargeError } from '../bucket-ops.ts';
import type { Bucket } from '../storage.ts';

// A video is never held in memory whole: the original streams from the bucket to a file in the
// job's scratch folder, hashed and counted on the way.

/** The magic numbers of CTL-06 lie in the first 12 bytes. */
export const HEAD_BYTES = 12;

function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const name = 'name' in error ? error.name : null;
  if (name === 'NotFound' || name === 'NoSuchKey') {
    return true;
  }
  const metadata = '$metadata' in error ? error.$metadata : null;
  return (
    typeof metadata === 'object' &&
    metadata !== null &&
    'httpStatusCode' in metadata &&
    metadata.httpStatusCode === 404
  );
}

function isAsyncIterable(value: unknown): value is AsyncIterable<Uint8Array | string> {
  return typeof value === 'object' && value !== null && Symbol.asyncIterator in value;
}

function asReadable(body: unknown): Readable {
  if (body instanceof Readable) {
    return body;
  }
  if (isAsyncIterable(body)) {
    return Readable.from(body);
  }
  throw new TypeError('The object body is not a stream.');
}

/** Counts, hashes and keeps the head of what passes through; fails past `maxBytes`. */
class Measure extends Transform {
  bytes = 0;
  readonly hash = createHash('sha256');
  readonly head = new Uint8Array(HEAD_BYTES);
  private headLength = 0;
  private readonly maxBytes: number;

  constructor(maxBytes: number) {
    super();
    this.maxBytes = maxBytes;
  }

  get headBytes(): Uint8Array {
    return this.head.slice(0, this.headLength);
  }

  override _transform(chunk: Buffer, _encoding: BufferEncoding, done: TransformCallback): void {
    this.bytes += chunk.byteLength;
    if (this.bytes > this.maxBytes) {
      done(new ObjectTooLargeError());
      return;
    }
    if (this.headLength < HEAD_BYTES) {
      const take = chunk.subarray(0, HEAD_BYTES - this.headLength);
      this.head.set(take, this.headLength);
      this.headLength += take.byteLength;
    }
    this.hash.update(chunk);
    done(null, chunk);
  }
}

/**
 * Streams the object at `key` to `path`: its length, its SHA-256 (lower-case hex) and its first 12
 * bytes; null when the object does not exist. Past `maxBytes` the transfer stops, the file is
 * deleted and ObjectTooLargeError is thrown. Any other failure deletes the file and rethrows.
 */
export async function downloadToFile(
  bucket: Bucket,
  key: string,
  path: string,
  maxBytes: number,
  signal: AbortSignal,
): Promise<{ bytes: number; sha256: string; head: Uint8Array } | null> {
  let body: unknown;
  let length: number | undefined;
  try {
    const object = await bucket.client.send(
      new GetObjectCommand({ Bucket: bucket.bucket, Key: key }),
      { abortSignal: signal },
    );
    body = object.Body;
    length = object.ContentLength;
  } catch (error) {
    if (isNotFound(error)) {
      return null;
    }
    throw error;
  }
  const source = body === undefined || body === null ? Readable.from([]) : asReadable(body);
  if (length !== undefined && length > maxBytes) {
    // Not read: close the connection now rather than at the timeout.
    source.destroy();
    throw new ObjectTooLargeError();
  }
  const measure = new Measure(maxBytes);
  try {
    await pipeline(source, measure, createWriteStream(path), { signal });
  } catch (error) {
    await rm(path, { force: true });
    throw error;
  }
  return { bytes: measure.bytes, sha256: measure.hash.digest('hex'), head: measure.headBytes };
}

/** The SHA-256 (lower-case hex) and length of a file, read as a stream. */
export async function fileDigest(path: string): Promise<{ bytes: number; sha256: string }> {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    const buffer = chunk instanceof Buffer ? chunk : Buffer.from(String(chunk));
    bytes += buffer.byteLength;
    hash.update(buffer);
  }
  return { bytes, sha256: hash.digest('hex') };
}
