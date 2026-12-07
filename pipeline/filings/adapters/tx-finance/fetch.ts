// The filer index of the Texas Ethics Commission's campaign-finance download, read out of the
// 1.09 GB zip with byte ranges: the zip's end (its central directory), then the one member's bytes.
// The whole zip is never requested, and nothing but the filer index is read or stored. The first
// request carries the last snapshot's validators, so an unchanged zip costs one 304. The index holds
// filers' and treasurers' addresses and phones (D-084): it is stored only as the source's raw body
// under raw/filings/, never in the cache, and the bytes of every other member never arrive.
import { crc32, inflateRawSync } from 'node:zlib';
import type { Fetcher } from '../../../lib/fetch/types.ts';
import { bodySha256, rawSnapshotKey, recordRawSnapshot } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, RawSnapshot } from '../../types.ts';

export const TX_FINANCE_SOURCE_ID = 'tx-finance';
export const TX_FINANCE_STATE = 'TX';

/** The Commission's campaign-finance download (the `tx-tec` dataset's file). */
export const TX_FINANCE_ZIP_URL =
  'https://prd.tecprd.ethicsefile.com/public/cf/public/TEC_CF_CSV.zip';

/** The member that is the filer index. */
export const TX_FINANCE_MEMBER = 'filers.csv';

/** The end of the zip asked for first: the end record and the longest comment it may carry. */
export const TAIL_BYTES = 22 + 65_535;

/** The largest compressed member read (the index was 1.8 MB compressed in December 2026). */
export const MAX_MEMBER_BYTES = 64 * 1024 * 1024;

/** The largest central directory read (it was 9 KB for 149 members). */
const MAX_DIRECTORY_BYTES = 4 * 1024 * 1024;

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
const MAX32 = 0xffffffff;
const STORED = 0;
const DEFLATE = 8;

type Validators = { readonly etag: string | null; readonly lastModified: string | null };

/** One answered range: its bytes, where they start, the file's size and its validators. */
type RangeAnswer = Validators & {
  readonly kind: 'bytes';
  readonly start: number;
  readonly size: number;
  readonly bytes: Buffer;
};

const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+)$/u;

/**
 * One ranged GET. The answer must be 206 with a `Content-Range` inside the file; a server that
 * ignores `Range` is aborted before its body is read. A 304 to the first request is `not_modified`.
 */
async function readRange(
  fetcher: Fetcher,
  range: string,
  conditional: Validators | undefined,
): Promise<RangeAnswer | { readonly kind: 'not_modified' }> {
  const seen: { answer: Omit<RangeAnswer, 'bytes'> | null; refused: boolean } = {
    answer: null,
    refused: false,
  };
  const chunks: Buffer[] = [];
  const result = await fetcher.stream(
    {
      url: TX_FINANCE_ZIP_URL,
      class: 'adapter',
      state: TX_FINANCE_STATE,
      purpose: `snapshot:${TX_FINANCE_SOURCE_ID}`,
      headers: { Range: range },
      ...(conditional === undefined ? {} : { conditional }),
    },
    async (body, meta) => {
      const match = CONTENT_RANGE.exec((meta.contentRange ?? '').trim());
      const start = Number(match?.[1]);
      const end = Number(match?.[2]);
      const size = Number(match?.[3]);
      if (meta.status !== 206 || match === null || end < start || end >= size) {
        seen.refused = true;
        return 'abort';
      }
      seen.answer = {
        kind: 'bytes',
        start,
        size,
        etag: meta.etag,
        lastModified: meta.lastModified,
      };
      for await (const chunk of body as AsyncIterable<Buffer | string>) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
      }
      return 'done';
    },
  );
  if (result.kind === 'not_modified') {
    return { kind: 'not_modified' };
  }
  if (result.kind === 'disallowed') {
    throw new FilingFetchError('disallowed');
  }
  if (result.kind === 'challenge') {
    throw new FilingFetchError('challenge');
  }
  if (result.kind !== 'streamed' || seen.refused || seen.answer === null) {
    throw new FilingFetchError('fetch_failed', 'the zip was not read by range');
  }
  return { ...seen.answer, bytes: Buffer.concat(chunks) };
}

/** A later range of the same file: its validators must be the first answer's, so the reads are of one edition. */
function sameEdition(first: RangeAnswer, later: RangeAnswer): void {
  if (
    later.size !== first.size ||
    (first.etag !== null && later.etag !== first.etag) ||
    (first.lastModified !== null && later.lastModified !== first.lastModified)
  ) {
    throw new FilingFetchError('fetch_failed', 'the zip changed between its reads');
  }
}

/** Where a member's entry sits, from the central directory. */
export type MemberEntry = {
  readonly method: number;
  readonly crc: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
};

/** The central directory's offset and size, from the end record in `tail`. */
export function endRecord(tail: Buffer): { readonly offset: number; readonly size: number } {
  for (let at = tail.length - 22; at >= 0; at--) {
    if (
      tail.readUInt32LE(at) === END_OF_CENTRAL &&
      at + 22 + tail.readUInt16LE(at + 20) === tail.length
    ) {
      const size = tail.readUInt32LE(at + 12);
      const offset = tail.readUInt32LE(at + 16);
      if (size === MAX32 || offset === MAX32) {
        throw new FilingFormatError('the zip needs ZIP64 records, which are not read');
      }
      return { offset, size };
    }
  }
  throw new FilingFormatError('the zip has no end record');
}

/** The entry of `name` in a central directory; null when the zip has no such member. */
export function findMember(directory: Buffer, name: string): MemberEntry | null {
  let at = 0;
  while (at + 46 <= directory.length && directory.readUInt32LE(at) === CENTRAL_HEADER) {
    const nameLength = directory.readUInt16LE(at + 28);
    const extraLength = directory.readUInt16LE(at + 30);
    const commentLength = directory.readUInt16LE(at + 32);
    const entryName = directory.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    if (entryName === name) {
      const entry: MemberEntry = {
        method: directory.readUInt16LE(at + 10),
        crc: directory.readUInt32LE(at + 16),
        compressedSize: directory.readUInt32LE(at + 20),
        size: directory.readUInt32LE(at + 24),
        localOffset: directory.readUInt32LE(at + 42),
      };
      if (entry.compressedSize === MAX32 || entry.size === MAX32 || entry.localOffset === MAX32) {
        throw new FilingFormatError('the member needs ZIP64 records, which are not read');
      }
      return entry;
    }
    at += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

/** The member's bytes from a range that starts at its local header; checked against its size and CRC. */
export function memberBytes(range: Buffer, entry: MemberEntry, name: string): Buffer {
  if (range.length < 30 || range.readUInt32LE(0) !== LOCAL_HEADER) {
    throw new FilingFormatError('the member has no local header');
  }
  const nameLength = range.readUInt16LE(26);
  const extraLength = range.readUInt16LE(28);
  if (range.subarray(30, 30 + nameLength).toString('utf8') !== name) {
    throw new FilingFormatError('the local header names another member');
  }
  const start = 30 + nameLength + extraLength;
  const data = range.subarray(start, start + entry.compressedSize);
  if (data.length !== entry.compressedSize) {
    throw new FilingFormatError('the member was cut short');
  }
  let bytes: Buffer;
  if (entry.method === DEFLATE) {
    try {
      bytes = inflateRawSync(data, { maxOutputLength: Math.max(entry.size, 1) });
    } catch {
      throw new FilingFormatError('the member does not inflate');
    }
  } else if (entry.method === STORED) {
    bytes = Buffer.from(data);
  } else {
    throw new FilingFormatError('the member uses a compression method that is not read');
  }
  if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) {
    throw new FilingFormatError('the member fails its size or CRC check');
  }
  return bytes;
}

/** The filer index of the current zip, with the zip's validators; `not_modified` when the zip is unchanged. */
export async function readFilerIndex(
  fetcher: Fetcher,
  conditional: Validators | undefined,
): Promise<
  | { readonly kind: 'not_modified' }
  | ({ readonly kind: 'index'; readonly bytes: Buffer } & Validators)
> {
  const tail = await readRange(fetcher, `bytes=-${String(TAIL_BYTES)}`, conditional);
  if (tail.kind === 'not_modified') {
    return tail;
  }
  const { offset, size } = endRecord(tail.bytes);
  if (size > MAX_DIRECTORY_BYTES || offset + size > tail.size) {
    throw new FilingFormatError('the central directory is not inside the zip');
  }
  let directory: Buffer;
  if (offset >= tail.start) {
    directory = tail.bytes.subarray(offset - tail.start, offset - tail.start + size);
  } else {
    const read = await readRange(
      fetcher,
      `bytes=${String(offset)}-${String(offset + size - 1)}`,
      undefined,
    );
    if (read.kind === 'not_modified') {
      throw new FilingFetchError('fetch_failed', 'a range was answered not modified');
    }
    sameEdition(tail, read);
    directory = read.bytes;
  }
  const entry = findMember(directory, TX_FINANCE_MEMBER);
  if (entry === null) {
    throw new FilingFormatError('the zip has no filer index');
  }
  if (entry.compressedSize > MAX_MEMBER_BYTES) {
    throw new FilingFormatError('the filer index is larger than the read allows');
  }
  // The local header's extra field is not in the directory: read up to its longest, but not past the directory.
  const end = Math.min(
    entry.localOffset + 30 + Buffer.byteLength(TX_FINANCE_MEMBER) + 65_535 + entry.compressedSize,
    offset,
  );
  const member = await readRange(
    fetcher,
    `bytes=${String(entry.localOffset)}-${String(end - 1)}`,
    undefined,
  );
  if (member.kind === 'not_modified') {
    throw new FilingFetchError('fetch_failed', 'a range was answered not modified');
  }
  sameEdition(tail, member);
  return {
    kind: 'index',
    bytes: memberBytes(member.bytes, entry, TX_FINANCE_MEMBER),
    etag: tail.etag,
    lastModified: tail.lastModified,
  };
}

/**
 * The adapter's fetch: the filer index read by range and stored as the source's raw body with the
 * zip's validators; null when the zip is not modified or its index is byte for byte the last one.
 */
export async function fetchTxFinance(
  ctx: AdapterContext,
  fetcher: Fetcher,
): Promise<RawSnapshot | null> {
  const previous = ctx.previous;
  const conditional =
    previous !== null && previous.url === TX_FINANCE_ZIP_URL
      ? { etag: previous.etag, lastModified: previous.lastModified }
      : undefined;
  const read = await readFilerIndex(fetcher, conditional);
  if (read.kind === 'not_modified') {
    return null;
  }
  if (previous !== null && bodySha256(read.bytes) === previous.sha256) {
    return null;
  }
  const bodyKey = rawSnapshotKey(TX_FINANCE_STATE, TX_FINANCE_SOURCE_ID, ctx.run.now, 'csv');
  const written = await ctx.run.bucket.putBytes(bodyKey, read.bytes, 'text/csv');
  return recordRawSnapshot(ctx.run.bucket, {
    bodyKey,
    url: TX_FINANCE_ZIP_URL,
    fetchedAt: ctx.run.now.toISOString(),
    status: 200,
    etag: read.etag,
    lastModified: read.lastModified,
    sha256: written.sha256,
    bytes: written.bytes,
  });
}
