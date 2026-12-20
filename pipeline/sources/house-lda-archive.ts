// The Clerk's downloads are bounded (one compressed quarter at a time). Finish and hash
// the incoming object before starting its upload. Piping one S3 socket directly into
// another stalled the first complete build partway through the 2026 first quarter.
import { createHash } from 'node:crypto';
import type { DataBucket } from '../lib/bucket.ts';

export const HOUSE_LDA_MAX_BYTES = 200_000_000;
const TRANSFER_MS = 120_000;
type Receipt = { sha256: string; bytes: number };
type Failure =
  | 'part_missing'
  | 'part_integrity'
  | 'part_read'
  | 'archive_write'
  | 'archive_integrity'
  | 'archive_timeout';
type Outcome = Receipt | { failed: Failure };

/** A ref'ed deadline lets the optional source report a failure even when no socket
 * remains open. A late read cannot proceed to writing. A timed-out write is never
 * retried in the background or used as evidence of a successful download. */
async function transfer<T>(read: (signal: AbortSignal) => Promise<T>): Promise<T | null> {
  const control = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      resolve(null);
      control.abort();
    }, TRANSFER_MS);
  });
  try {
    return await Promise.race([read(control.signal), limit]);
  } finally {
    clearTimeout(timer);
  }
}

async function incoming(
  bucket: DataBucket,
  part: string,
  expected: Receipt,
  signal: AbortSignal,
): Promise<Buffer | { failed: Failure }> {
  const source = await bucket.getStream(part);
  if (!source) return { failed: 'part_missing' };
  const close = () => {
    source.body.destroy();
  };
  try {
    if (signal.aborted) return { failed: 'archive_timeout' };
    if (source.size !== expected.bytes) return { failed: 'part_integrity' };
    signal.addEventListener('abort', close, { once: true });
    const bytes = Buffer.alloc(expected.bytes);
    let size = 0;
    for await (const chunk of source.body as AsyncIterable<Uint8Array>) {
      if (chunk.byteLength > bytes.byteLength - size) return { failed: 'part_integrity' };
      bytes.set(chunk, size);
      size += chunk.byteLength;
    }
    if (
      size !== expected.bytes ||
      createHash('sha256').update(bytes).digest('hex') !== expected.sha256
    )
      return { failed: 'part_integrity' };
    return bytes;
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}

export async function archiveHouseFile(
  bucket: DataBucket,
  part: string,
  key: string,
  expected: Receipt & { contentType: string | null },
): Promise<Outcome> {
  if (
    !Number.isSafeInteger(expected.bytes) ||
    expected.bytes <= 0 ||
    expected.bytes > HOUSE_LDA_MAX_BYTES
  )
    return { failed: 'part_integrity' };
  // Retry a lost storage read once, never a second request to the House.
  const read = async () => {
    try {
      return (
        (await transfer((signal) => incoming(bucket, part, expected, signal))) ?? {
          failed: 'archive_timeout' as const,
        }
      );
    } catch {
      return { failed: 'part_read' as const };
    }
  };
  let data = await read();
  if (!Buffer.isBuffer(data) && data.failed !== 'part_integrity') data = await read();
  if (!Buffer.isBuffer(data)) return data;
  const bytes = data;
  try {
    const stored = await transfer(() =>
      bucket.putBytes(key, bytes, expected.contentType ?? 'application/octet-stream'),
    );
    if (!stored) return { failed: 'archive_timeout' };
    if (stored.bytes !== expected.bytes || stored.sha256 !== expected.sha256)
      return { failed: 'archive_integrity' };
    return stored;
  } catch {
    return { failed: 'archive_write' };
  }
}
