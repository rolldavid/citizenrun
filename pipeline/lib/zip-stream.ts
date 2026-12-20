// A zip read front to back from a stream: `fec-indiv` and the FEC's daily e-filing zips
// are never stored, and a random-access reader needs the whole file. Methods 0 (stored) and 8
// (deflate) only; ZIP64 sizes; entries whose sizes follow the data in a data descriptor are
// inflated to the end of their deflate stream to find where the next header starts. Nothing is
// written to disk or to the bucket.
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { createInflateRaw } from 'node:zlib';
import type { InflateRaw } from 'node:zlib';

export type ZipEntryAction = 'consume' | 'skip' | 'stop';

/** A zip the reader cannot read. `code` names the rule, never a value of the file. */
export class ZipStreamError extends Error {
  override readonly name = 'ZipStreamError';
  readonly code:
    'zip_method_unsupported' | 'zip_truncated' | 'zip_bad_signature' | 'zip_stored_without_size';

  constructor(code: ZipStreamError['code']) {
    super(code);
    this.code = code;
  }
}

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
const ZIP64_END_OF_CENTRAL = 0x06064b50;
const DATA_DESCRIPTOR = 0x08074b50;
const ZIP64_EXTRA = 0x0001;
const MAX32 = 0xffffffff;
const FLAG_DESCRIPTOR = 0x0008;

/** Pulls exact byte counts from a stream, with bytes that were read too far pushed back. */
class ByteSource {
  readonly #iterator: AsyncIterator<unknown>;
  #pending: Buffer[] = [];
  #done = false;

  constructor(source: Readable) {
    this.#iterator = source[Symbol.asyncIterator]();
  }

  /** The next chunk of whatever size is ready, or null at the end of the stream. */
  async chunk(): Promise<Buffer | null> {
    const ready = this.#pending.shift();
    if (ready !== undefined) {
      return ready;
    }
    if (this.#done) {
      return null;
    }
    const next = await this.#iterator.next();
    if (next.done === true) {
      this.#done = true;
      return null;
    }
    const value: unknown = next.value;
    return Buffer.isBuffer(value)
      ? value
      : Buffer.from(value instanceof Uint8Array ? value : String(value));
  }

  unshift(bytes: Buffer): void {
    if (bytes.length > 0) {
      this.#pending.unshift(bytes);
    }
  }

  /** Exactly `n` bytes; `null` when the stream ends before the first byte; ZipStreamError when it ends in between. */
  async exact(n: number, atBoundary = false): Promise<Buffer | null> {
    const parts: Buffer[] = [];
    let have = 0;
    while (have < n) {
      const chunk = await this.chunk();
      if (chunk === null) {
        if (have === 0 && atBoundary) {
          return null;
        }
        throw new ZipStreamError('zip_truncated');
      }
      const need = n - have;
      if (chunk.length > need) {
        parts.push(chunk.subarray(0, need));
        this.unshift(chunk.subarray(need));
        have = n;
      } else {
        parts.push(chunk);
        have += chunk.length;
      }
    }
    return parts.length === 1 ? (parts[0] ?? Buffer.alloc(0)) : Buffer.concat(parts, n);
  }

  async must(n: number): Promise<Buffer> {
    const bytes = await this.exact(n);
    if (bytes === null) {
      throw new ZipStreamError('zip_truncated');
    }
    return bytes;
  }

  /** The next `n` bytes, chunk by chunk. */
  async *take(n: number): AsyncGenerator<Buffer> {
    let left = n;
    while (left > 0) {
      const chunk = await this.chunk();
      if (chunk === null) {
        throw new ZipStreamError('zip_truncated');
      }
      if (chunk.length > left) {
        yield chunk.subarray(0, left);
        this.unshift(chunk.subarray(left));
        left = 0;
      } else {
        yield chunk;
        left -= chunk.length;
      }
    }
  }

  /** Drops the next `n` bytes. */
  async skip(n: number): Promise<void> {
    let dropped = 0;
    for await (const chunk of this.take(n)) {
      dropped += chunk.length;
    }
    if (dropped !== n) {
      throw new ZipStreamError('zip_truncated');
    }
  }
}

type LocalHeader = {
  name: string;
  flags: number;
  method: number;
  compressedSize: number;
  zip64: boolean;
};

function readUInt64(bytes: Buffer, at: number): number {
  const value = bytes.readBigUInt64LE(at);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new ZipStreamError('zip_truncated');
  }
  return Number(value);
}

async function readLocalHeader(source: ByteSource): Promise<LocalHeader> {
  const fixed = await source.must(26);
  const flags = fixed.readUInt16LE(2);
  const method = fixed.readUInt16LE(4);
  let compressedSize = fixed.readUInt32LE(14);
  const uncompressedSize = fixed.readUInt32LE(18);
  const nameLength = fixed.readUInt16LE(22);
  const extraLength = fixed.readUInt16LE(24);
  const name = (await source.must(nameLength)).toString('utf8');
  const extra = await source.must(extraLength);
  let zip64 = false;
  for (let at = 0; at + 4 <= extra.length;) {
    const id = extra.readUInt16LE(at);
    const size = extra.readUInt16LE(at + 2);
    if (id === ZIP64_EXTRA) {
      zip64 = true;
      let field = at + 4;
      // The uncompressed size comes first, then the compressed size, each only when its header field is 0xFFFFFFFF.
      if (uncompressedSize === MAX32 && field + 8 <= at + 4 + size) {
        field += 8;
      }
      if (compressedSize === MAX32 && field + 8 <= at + 4 + size) {
        compressedSize = readUInt64(extra, field);
      }
    }
    at += 4 + size;
  }
  if (method !== 0 && method !== 8) {
    throw new ZipStreamError('zip_method_unsupported');
  }
  return { name, flags, method, compressedSize, zip64 };
}

/** Reads the data descriptor after an entry: an optional signature, then crc and the two sizes. */
async function readDescriptor(source: ByteSource, zip64: boolean): Promise<void> {
  const first = await source.must(4);
  const sizes = zip64 ? 16 : 8;
  if (first.readUInt32LE(0) === DATA_DESCRIPTOR) {
    await source.must(4 + sizes);
    return;
  }
  // No signature: the four bytes were the crc.
  await source.must(sizes);
}

/** Writes one chunk to the inflater and waits until it has been processed. */
function writeChunk(inflater: InflateRaw, chunk: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    inflater.write(chunk, (error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

/**
 * Feeds the inflater until its deflate stream ends; bytes fed past the end go back to the
 * source. The inflater's `bytesWritten` counts only the compressed bytes it consumed.
 */
async function inflateToEnd(source: ByteSource, inflater: InflateRaw): Promise<void> {
  let fed = 0;
  for (;;) {
    const chunk = await source.chunk();
    if (chunk === null) {
      inflater.destroy(new ZipStreamError('zip_truncated'));
      throw new ZipStreamError('zip_truncated');
    }
    fed += chunk.length;
    await writeChunk(inflater, chunk);
    const consumed = inflater.bytesWritten;
    if (consumed < fed) {
      const leftover = fed - consumed;
      source.unshift(chunk.subarray(chunk.length - leftover));
      inflater.end();
      return;
    }
  }
}

/** An entry's bytes as a stream, and a promise that settles once the entry's data has passed. */
function openEntry(
  source: ByteSource,
  header: LocalHeader,
): { stream: Readable; done: Promise<void> } {
  const hasDescriptor = (header.flags & FLAG_DESCRIPTOR) !== 0;
  if (header.method === 8 && hasDescriptor) {
    const inflater = createInflateRaw();
    const pump = inflateToEnd(source, inflater);
    // Awaited by the reader; a failure before that is not an unhandled rejection.
    pump.catch(() => undefined);
    return { stream: inflater, done: pump };
  }
  if (hasDescriptor && header.compressedSize === 0) {
    throw new ZipStreamError('zip_stored_without_size');
  }
  const raw = Readable.from(source.take(header.compressedSize), { objectMode: false });
  const done = finished(raw);
  done.catch(() => undefined);
  if (header.method === 0) {
    return { stream: raw, done };
  }
  const inflater = createInflateRaw();
  raw.on('error', (error) => inflater.destroy(error));
  raw.pipe(inflater);
  return { stream: inflater, done };
}

/** Reads `stream` to its end and drops what it gives. */
async function drain(stream: Readable): Promise<void> {
  if (stream.readableEnded || stream.destroyed) {
    return;
  }
  stream.resume();
  await finished(stream);
}

/**
 * Reads a zip front to back. `onEntry` is called once per entry with its name and an `open` that
 * gives the entry's uncompressed bytes; `consume` reads it (whatever `onEntry` left unread is
 * drained), `skip` passes over it (without inflating when its compressed size is known) and `stop`
 * ends the read at once. The read ends at the central directory.
 */
export async function readZipSequential(
  source: Readable,
  onEntry: (name: string, open: () => Readable) => Promise<ZipEntryAction>,
): Promise<{ entries: number; stopped: boolean }> {
  const bytes = new ByteSource(source);
  let entries = 0;
  for (;;) {
    const signature = await bytes.exact(4, true);
    if (signature === null) {
      return { entries, stopped: false };
    }
    const sig = signature.readUInt32LE(0);
    if (sig === CENTRAL_HEADER || sig === END_OF_CENTRAL || sig === ZIP64_END_OF_CENTRAL) {
      return { entries, stopped: false };
    }
    if (sig !== LOCAL_HEADER) {
      throw new ZipStreamError('zip_bad_signature');
    }
    const header = await readLocalHeader(bytes);
    entries += 1;
    let opened: { stream: Readable; done: Promise<void> } | null = null;
    const action = await onEntry(header.name, () => {
      opened ??= openEntry(bytes, header);
      return opened.stream;
    });
    if (action === 'stop') {
      return { entries, stopped: true };
    }
    const hasDescriptor = (header.flags & FLAG_DESCRIPTOR) !== 0;
    const entry = opened as { stream: Readable; done: Promise<void> } | null;
    if (entry !== null) {
      await Promise.all([drain(entry.stream), entry.done]);
    } else if (header.method === 8 && hasDescriptor) {
      // Its size is known only at the end of its deflate stream: inflate it to nothing.
      const skipped = openEntry(bytes, header);
      await Promise.all([drain(skipped.stream), skipped.done]);
    } else {
      if (hasDescriptor && header.compressedSize === 0) {
        throw new ZipStreamError('zip_stored_without_size');
      }
      await bytes.skip(header.compressedSize);
    }
    if (hasDescriptor) {
      await readDescriptor(bytes, header.zip64);
    }
  }
}

/**
 * Owns a bucket object's response for exactly one ZIP read. A successful
 * sequential scan ends at the first central directory header, often megabytes
 * before EOF. Leaving that response open exhausts the storage client's socket
 * pool on long runs. Live downloads and tee readers manage their own streams.
 */
export async function readStoredZip(
  source: Readable,
  onEntry: (name: string, open: () => Readable) => Promise<ZipEntryAction>,
): Promise<{ entries: number; stopped: boolean }> {
  try {
    return await readZipSequential(source, onEntry);
  } finally {
    source.destroy();
  }
}
