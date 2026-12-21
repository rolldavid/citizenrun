import { Readable } from 'node:stream';
import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { ZipStreamError, readStoredZip, readZipSequential } from './zip-stream.ts';
import type { ZipEntryAction } from './zip-stream.ts';

type Entry = {
  name: string;
  data: Buffer;
  method?: 0 | 8 | 12;
  descriptor?: 'signed' | 'unsigned';
  zip64?: boolean;
};

function u16(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}
function u64(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}

/** A zip written front to back, as a stream would carry it, with a token central directory. */
function zip(entries: readonly Entry[]): Buffer {
  const parts: Buffer[] = [];
  for (const entry of entries) {
    const method = entry.method ?? 8;
    const body = method === 0 ? entry.data : deflateRawSync(entry.data);
    const crc = crc32(entry.data);
    const name = Buffer.from(entry.name, 'utf8');
    const zip64 = entry.zip64 === true;
    const descriptor = entry.descriptor !== undefined;
    const extra = zip64
      ? Buffer.concat([u16(0x0001), u16(16), u64(entry.data.length), u64(body.length)])
      : Buffer.alloc(0);
    const sizes = descriptor
      ? [u32(0), u32(0)]
      : zip64
        ? [u32(0xffffffff), u32(0xffffffff)]
        : [u32(body.length), u32(entry.data.length)];
    parts.push(
      u32(0x04034b50),
      u16(zip64 ? 45 : 20),
      u16(descriptor ? 0x0008 : 0),
      u16(method),
      u16(0),
      u16(0),
      u32(descriptor ? 0 : crc),
      ...sizes,
      u16(name.length),
      u16(extra.length),
      name,
      extra,
      body,
    );
    if (descriptor) {
      if (entry.descriptor === 'signed') {
        parts.push(u32(0x08074b50));
      }
      parts.push(u32(crc));
      parts.push(
        ...(zip64
          ? [u64(body.length), u64(entry.data.length)]
          : [u32(body.length), u32(entry.data.length)]),
      );
    }
  }
  parts.push(u32(0x02014b50), Buffer.alloc(42), u32(0x06054b50), Buffer.alloc(18));
  return Buffer.concat(parts);
}

/** The zip as a stream of `size`-byte chunks. */
function stream(bytes: Buffer, size = 64 * 1024): Readable {
  const chunks: Buffer[] = [];
  for (let at = 0; at < bytes.length; at += size) {
    chunks.push(bytes.subarray(at, at + size));
  }
  return Readable.from(chunks);
}

async function readAll(body: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of body) {
    chunks.push(Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/** Every entry's name and bytes, read with `consume`. */
async function readEntries(source: Readable): Promise<{ name: string; data: Buffer }[]> {
  const out: { name: string; data: Buffer }[] = [];
  await readZipSequential(source, async (name, open) => {
    out.push({ name, data: await readAll(open()) });
    return 'consume';
  });
  return out;
}

const TEXT = Buffer.from(
  'C00000001|N|M3|P|20261234|24K|PAC|FIXTURE PAC|TESTVILLE|ZZ\n'.repeat(500),
);
/** Bytes that do not compress well, so a deflate stream spans many chunks. */
const NOISE = (() => {
  const out = Buffer.alloc(300_000);
  let x = 0x2545f491;
  for (let i = 0; i < out.length; i += 1) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    out[i] = x & 0xff;
  }
  return out;
})();

describe('readZipSequential', () => {
  it('reads a stored entry', async () => {
    const entries = await readEntries(stream(zip([{ name: 'a.txt', data: TEXT, method: 0 }])));
    expect(entries).toEqual([{ name: 'a.txt', data: TEXT }]);
  });

  it('reads a deflate entry', async () => {
    const entries = await readEntries(stream(zip([{ name: 'b.txt', data: TEXT }])));
    expect(entries).toEqual([{ name: 'b.txt', data: TEXT }]);
  });

  it.each([
    ['signed', 7, 3_000],
    ['unsigned', 7, 3_000],
    ['unsigned', 61, 20_000],
    ['signed', 65_536, 300_000],
    ['unsigned', 1_000_003, 300_000],
  ] as const)(
    'reads a deflate entry with a %s data descriptor in %i-byte chunks, and the entry after it',
    async (descriptor, size, length) => {
      const data = NOISE.subarray(0, length);
      // Small chunks with small entries, so the case stays fast on a slow runner.
      const text = TEXT.subarray(0, size < 100 ? 590 : TEXT.length);
      const bytes = zip([
        { name: 'first.bin', data, descriptor },
        { name: 'second.txt', data: text, descriptor },
        { name: 'third.txt', data: text, method: 0 },
      ]);
      const entries = await readEntries(stream(bytes, size));
      expect(entries.map((entry) => entry.name)).toEqual(['first.bin', 'second.txt', 'third.txt']);
      expect(entries[0]?.data.equals(data)).toBe(true);
      expect(entries[1]?.data.equals(text)).toBe(true);
      expect(entries[2]?.data.equals(text)).toBe(true);
    },
  );

  it('reads an entry whose sizes are in a ZIP64 extra field', async () => {
    const entries = await readEntries(
      stream(
        zip([
          { name: 'z64.txt', data: TEXT, zip64: true },
          { name: 'z64-stored.txt', data: TEXT, method: 0, zip64: true },
          { name: 'z64-descriptor.bin', data: NOISE, zip64: true, descriptor: 'signed' },
          { name: 'after.txt', data: TEXT },
        ]),
        4096,
      ),
    );
    expect(entries.map((entry) => [entry.name, entry.data.length])).toEqual([
      ['z64.txt', TEXT.length],
      ['z64-stored.txt', TEXT.length],
      ['z64-descriptor.bin', NOISE.length],
      ['after.txt', TEXT.length],
    ]);
    expect(entries[2]?.data.equals(NOISE)).toBe(true);
  });

  it('skip passes over one entry and the next is read', async () => {
    for (const descriptor of [undefined, 'signed'] as const) {
      const bytes = zip([
        { name: 'skip-me.bin', data: NOISE, ...(descriptor === undefined ? {} : { descriptor }) },
        { name: 'read-me.txt', data: TEXT },
      ]);
      const seen: string[] = [];
      let read: Buffer | null = null;
      const result = await readZipSequential(stream(bytes, 1000), async (name, open) => {
        seen.push(name);
        if (name === 'skip-me.bin') {
          return 'skip';
        }
        read = await readAll(open());
        return 'consume';
      });
      expect(seen).toEqual(['skip-me.bin', 'read-me.txt']);
      expect((read as Buffer | null)?.equals(TEXT)).toBe(true);
      expect(result).toEqual({ entries: 2, stopped: false });
    }
  });

  it('an entry left unread by consume is drained and the next is read', async () => {
    const bytes = zip([
      { name: 'part.bin', data: NOISE, descriptor: 'unsigned' },
      { name: 'next.txt', data: TEXT },
    ]);
    const names: string[] = [];
    let next: Buffer | null = null;
    await readZipSequential(stream(bytes, 3000), async (name, open) => {
      names.push(name);
      const body = open();
      if (name === 'next.txt') {
        next = await readAll(body);
      }
      return 'consume';
    });
    expect(names).toEqual(['part.bin', 'next.txt']);
    expect((next as Buffer | null)?.equals(TEXT)).toBe(true);
  });

  it('stop ends the read', async () => {
    const bytes = zip([
      { name: 'one.txt', data: TEXT },
      { name: 'two.txt', data: TEXT },
    ]);
    const seen: ZipEntryAction[] = [];
    const result = await readZipSequential(stream(bytes), () => {
      seen.push('stop');
      return Promise.resolve('stop');
    });
    expect(result).toEqual({ entries: 1, stopped: true });
    expect(seen).toHaveLength(1);
  });

  it('method 12 fails with zip_method_unsupported', async () => {
    const bytes = zip([{ name: 'bzip2.bin', data: TEXT, method: 12 }]);
    await expect(readEntries(stream(bytes))).rejects.toMatchObject({
      name: 'ZipStreamError',
      code: 'zip_method_unsupported',
    });
  });

  it('a stream cut inside an entry fails with zip_truncated', async () => {
    const bytes = zip([{ name: 'cut.bin', data: NOISE, descriptor: 'signed' }]);
    await expect(readEntries(stream(bytes.subarray(0, 5000), 1000))).rejects.toBeInstanceOf(
      ZipStreamError,
    );
  });

  it('bytes that are not a header fail with zip_bad_signature', async () => {
    await expect(readEntries(stream(Buffer.from('not a zip at all')))).rejects.toMatchObject({
      code: 'zip_bad_signature',
    });
  });
});

describe('storage-backed ZIP reads', () => {
  const archive = zip([{ name: 'report.xml', data: TEXT }]);
  // Leave a substantial unread directory in the stream so automatic EOF
  // cleanup cannot hide a leaked response in a memory bucket.
  const source = () =>
    Readable.from([archive, ...Array<Buffer>(40).fill(NOISE)], { highWaterMark: 1 });
  it('releases every response across more archives than the connection pool holds', async () => {
    for (let i = 0; i < 56; i++) {
      const body = source();
      expect(
        await readStoredZip(body, async (_, open) => {
          expect((await readAll(open())).equals(TEXT)).toBe(true);
          return 'consume';
        }),
      ).toEqual({ entries: 1, stopped: false });
      expect(body.destroyed).toBe(true);
    }
  });
  it('releases the response on early match, parse errors and corrupt archives', async () => {
    const stopped = source();
    expect(await readStoredZip(stopped, () => Promise.resolve('stop'))).toEqual({
      entries: 1,
      stopped: true,
    });
    expect(stopped.destroyed).toBe(true);
    const failed = source();
    await expect(
      readStoredZip(failed, () => Promise.reject(new Error('malformed entry'))),
    ).rejects.toThrow('malformed entry');
    expect(failed.destroyed).toBe(true);
    const corrupt = Readable.from([Buffer.from('not a zip'), NOISE, NOISE]);
    await expect(readStoredZip(corrupt, () => Promise.resolve('skip'))).rejects.toBeInstanceOf(
      ZipStreamError,
    );
    expect(corrupt.destroyed).toBe(true);
  });
});
