import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import type { CompletedPart } from '@aws-sdk/client-s3';
import { ObjectTooLargeError } from '../../lib/bucket-ops.ts';
import { OUTBOUND_TIMEOUT_MS } from '../../lib/outbound-fetch.ts';
import type { Bucket } from '../../lib/storage.ts';

// J-data-ops.save-copy's copy of one object from one bucket into another, streamed: a saved file
// may be a gigabyte, so at most one part is ever held in memory.

/** The size of one multipart part (J-data-ops.save-copy). */
export const COPY_PART_BYTES = 64 * 1024 * 1024;

/** How long the cleanup abort of a failed copy may take before it is left to the store. */
export const ABORT_COPY_LIMIT_MS = 10_000;

/** The source object is gone. Names no key. */
export class CopySourceMissingError extends Error {
  override readonly name = 'CopySourceMissingError';

  constructor() {
    super('The object to copy does not exist.');
  }
}

/** What one copy wrote: its bytes and the SHA-256 of them, in lower-case hex. */
export type CopyResult = { bytes: number; sha256: string };

function isNotFound(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }
  const name = 'name' in error ? error.name : null;
  if (name === 'NoSuchKey' || name === 'NotFound') {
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

// The bucket timeout bounds the request until the body starts; the body then streams for as long
// as it takes, which the job's heartbeat covers, and stops when `signal` aborts.
async function openSource(source: Bucket, key: string, signal?: AbortSignal): Promise<Readable> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, OUTBOUND_TIMEOUT_MS.bucket);
  const onAbort = (): void => {
    controller.abort();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const result = await source.client.send(
      new GetObjectCommand({ Bucket: source.bucket, Key: key }),
      { abortSignal: controller.signal },
    );
    if (!(result.Body instanceof Readable)) {
      throw new TypeError('The object body is not a stream.');
    }
    return result.Body;
  } catch (error) {
    if (isNotFound(error)) {
      throw new CopySourceMissingError();
    }
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

// Sends the abort of a failed multipart upload with its own signal, cut off after
// ABORT_COPY_LIMIT_MS, so a store that stalls cannot hold the job open. Never throws.
async function abortUpload(target: Bucket, key: string, uploadId: string): Promise<void> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve();
    }, ABORT_COPY_LIMIT_MS);
  });
  try {
    await Promise.race([
      target.client
        .send(
          new AbortMultipartUploadCommand({ Bucket: target.bucket, Key: key, UploadId: uploadId }),
          { abortSignal: controller.signal },
        )
        .then(
          () => undefined,
          () => undefined,
        ),
      limit,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// One part's request: a 64 MiB part at 1 MiB a second fits.
const PART_TIMEOUT_MS = 300_000;

function callSignal(signal: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(PART_TIMEOUT_MS);
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout]);
}

// A stream chunk as a Buffer: the SDK's body yields Buffers; a string or other bytes are wrapped.
function asBuffer(chunk: unknown): Buffer {
  if (Buffer.isBuffer(chunk)) {
    return chunk;
  }
  if (typeof chunk === 'string') {
    return Buffer.from(chunk);
  }
  if (chunk instanceof Uint8Array) {
    return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  throw new TypeError('The object body yielded something other than bytes.');
}

/**
 * Copies `sourceKey` of `source` to `targetKey` of `target` as a multipart upload of `partBytes`
 * (default COPY_PART_BYTES) parts, streaming the body and computing its SHA-256 on the way; one
 * part buffer is held at a time. Throws CopySourceMissingError when the source is gone and
 * ObjectTooLargeError when the body passes `maxBytes`. On any failure after the upload is
 * created, the multipart upload is aborted and the error rethrown. Calls `afterPart` after each
 * part. Logs nothing.
 */
export async function copyAcross(input: {
  source: Bucket;
  sourceKey: string;
  target: Bucket;
  targetKey: string;
  contentType: string;
  maxBytes: number;
  partBytes?: number;
  signal?: AbortSignal;
  afterPart?: () => Promise<void>;
}): Promise<CopyResult> {
  const partBytes = input.partBytes ?? COPY_PART_BYTES;
  if (!Number.isInteger(partBytes) || partBytes < 1) {
    throw new RangeError('partBytes must be a positive integer');
  }
  const body = await openSource(input.source, input.sourceKey, input.signal);
  const { target, targetKey } = input;
  let uploadId: string | undefined;
  try {
    const created = await target.client.send(
      new CreateMultipartUploadCommand({
        Bucket: target.bucket,
        Key: targetKey,
        ContentType: input.contentType,
      }),
      { abortSignal: callSignal(input.signal) },
    );
    uploadId = created.UploadId;
    if (uploadId === undefined) {
      throw new Error('multipart upload has no id');
    }
    const hash = createHash('sha256');
    const parts: CompletedPart[] = [];
    const buffer = Buffer.allocUnsafe(partBytes);
    let filled = 0;
    let bytes = 0;
    const sendPart = async (): Promise<void> => {
      const partNumber = parts.length + 1;
      // The part is awaited before the buffer is filled again, so it is never sent twice at once.
      const sent = await target.client.send(
        new UploadPartCommand({
          Bucket: target.bucket,
          Key: targetKey,
          UploadId: uploadId,
          PartNumber: partNumber,
          Body: buffer.subarray(0, filled),
          ContentLength: filled,
        }),
        { abortSignal: callSignal(input.signal) },
      );
      if (sent.ETag === undefined) {
        throw new Error('uploaded part has no ETag');
      }
      parts.push({ PartNumber: partNumber, ETag: sent.ETag });
      filled = 0;
      if (input.afterPart !== undefined) {
        await input.afterPart();
      }
    };
    // Leaving the loop early closes the stream.
    for await (const chunk of body) {
      input.signal?.throwIfAborted();
      const data = asBuffer(chunk);
      bytes += data.byteLength;
      if (bytes > input.maxBytes) {
        throw new ObjectTooLargeError();
      }
      hash.update(data);
      let offset = 0;
      while (offset < data.byteLength) {
        const take = Math.min(partBytes - filled, data.byteLength - offset);
        data.copy(buffer, filled, offset, offset + take);
        filled += take;
        offset += take;
        if (filled === partBytes) {
          await sendPart();
        }
      }
    }
    if (filled > 0 || parts.length === 0) {
      await sendPart();
    }
    await target.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: target.bucket,
        Key: targetKey,
        UploadId: uploadId,
        MultipartUpload: { Parts: parts },
      }),
      { abortSignal: callSignal(input.signal) },
    );
    return { bytes, sha256: hash.digest('hex') };
  } catch (error) {
    body.destroy();
    if (uploadId !== undefined) {
      // Not sent with the job's signal, which may be the reason for the failure.
      await abortUpload(target, targetKey, uploadId);
    }
    throw error;
  }
}
