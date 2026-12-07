import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { crc32, deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { bodySha256 } from '../../raw-snapshot.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, PreviousSnapshot } from '../../types.ts';
import { txFinanceParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { TX_FINANCE_ZIP_URL, fetchTxFinance, findMember, readFilerIndex } from './fetch.ts';

const INDEX = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'tx-finance-filers-2026-12-04.csv'),
);

type Member = { readonly name: string; readonly data: Buffer };

/**
 * A zip written as the Commission's is: deflated members whose sizes follow their data in a data
 * descriptor (flag 0x0808), then the central directory and its end record.
 */
function deflatedZip(members: readonly Member[], corruptCrcOf: string | null = null): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const member of members) {
    const name = Buffer.from(member.name, 'utf8');
    const data = deflateRawSync(member.data);
    const crc = member.name === corruptCrcOf ? (crc32(member.data) ^ 1) >>> 0 : crc32(member.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0808, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(name.length, 26);
    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(0x08074b50, 0);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(data.length, 8);
    descriptor.writeUInt32LE(member.data.length, 12);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0808, 8);
    header.writeUInt16LE(8, 10);
    header.writeUInt32LE(crc, 16);
    header.writeUInt32LE(data.length, 20);
    header.writeUInt32LE(member.data.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offset, 42);
    central.push(header, name);
    parts.push(local, name, data, descriptor);
    offset += local.length + name.length + data.length + descriptor.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(members.length, 8);
  end.writeUInt16LE(members.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

/** A member of random bytes that do not compress, so the zip is larger than the first range. */
function filler(name: string, bytes: number): Member {
  const data = Buffer.alloc(bytes);
  let seed = 7;
  for (let i = 0; i < bytes; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    data[i] = seed & 0xff;
  }
  return { name, data };
}

const ZIP = deflatedZip([
  filler('contribs_01.csv', 120_000),
  { name: 'filers.csv', data: INDEX },
  filler('contribs_02.csv', 120_000),
]);

type Served = { req: FetchRequest; range: string | null };

/** A fetcher that answers ranged GETs of `zip`; `etags` gives each answer's ETag in turn. */
function rangeFetcher(
  zip: Buffer,
  opts: { etags?: readonly string[]; ignoreRange?: boolean } = {},
): { fetcher: Fetcher; served: Served[] } {
  const served: Served[] = [];
  const fetcher: Fetcher = {
    fetch() {
      return Promise.reject(new Error('fetch is not used: the index never enters the cache'));
    },
    download() {
      return Promise.reject(new Error('download is not used: the zip is never stored'));
    },
    async stream(req, consume): Promise<StreamResult> {
      const range = req.headers?.['Range'] ?? null;
      served.push({ req, range });
      const etag = opts.etags?.[served.length - 1] ?? opts.etags?.at(-1) ?? '"fixture-zip-1"';
      if (req.conditional !== undefined && req.conditional.etag === etag) {
        return { kind: 'not_modified', finalUrl: req.url };
      }
      let start = 0;
      let end = zip.length - 1;
      const suffix = /^bytes=-(\d+)$/u.exec(range ?? '');
      const span = /^bytes=(\d+)-(\d+)$/u.exec(range ?? '');
      if (suffix !== null) {
        start = Math.max(0, zip.length - Number(suffix[1]));
      } else if (span !== null) {
        start = Number(span[1]);
        end = Math.min(zip.length - 1, Number(span[2]));
      }
      const ranged = !opts.ignoreRange && range !== null;
      const bytes = ranged ? zip.subarray(start, end + 1) : zip;
      const outcome = await consume(Readable.from([bytes]), {
        status: ranged ? 206 : 200,
        contentType: 'application/zip',
        etag,
        lastModified: 'Sun, 06 Dec 2026 11:35:03 GMT',
        contentRange: ranged ? `bytes ${String(start)}-${String(end)}/${String(zip.length)}` : null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: ranged ? 206 : 200,
        bytes: outcome === 'done' ? bytes.length : 0,
        aborted: outcome === 'abort',
      };
    },
  };
  return { fetcher, served };
}

function adapterContext(
  bucket: ReturnType<typeof memoryBucket>,
  previous: PreviousSnapshot | null,
): AdapterContext {
  return {
    run: filingsRunContext({ bucket, now: '2026-12-07T14:29:00.000Z' }),
    parse: txFinanceParseContext,
    previous,
  };
}

function previousOf(etag: string, sha256: string): PreviousSnapshot {
  return {
    url: TX_FINANCE_ZIP_URL,
    rawKey: 'raw/filings/TX/2026-12-06/tx-finance/092900Z.csv',
    sha256,
    etag,
    lastModified: 'Sat, 05 Dec 2026 11:35:03 GMT',
    fetchedAt: '2026-12-06T09:29:00.000Z',
  };
}

describe('the Texas filer index read by range', () => {
  it('reads the end of the zip and the one member, never the whole file', async () => {
    const { fetcher, served } = rangeFetcher(ZIP);
    const read = await readFilerIndex(fetcher, undefined);
    expect(read.kind).toBe('index');
    expect(read.kind === 'index' ? read.bytes.equals(INDEX) : false).toBe(true);
    expect(served.map((call) => call.range)).toEqual([
      'bytes=-65557',
      expect.stringMatching(/^bytes=\d+-\d+$/u) as unknown,
    ]);
    for (const call of served) {
      expect(call.req).toMatchObject({ url: TX_FINANCE_ZIP_URL, class: 'adapter', state: 'TX' });
    }
  });

  it('stores a changed index as the raw body with the zip validators', async () => {
    const bucket = memoryBucket();
    const { fetcher, served } = rangeFetcher(ZIP);
    const snapshot = await fetchTxFinance(
      adapterContext(bucket, previousOf('"fixture-zip-0"', 'e'.repeat(64))),
      fetcher,
    );
    expect(served[0]?.req.conditional).toEqual({
      etag: '"fixture-zip-0"',
      lastModified: 'Sat, 05 Dec 2026 11:35:03 GMT',
    });
    expect(snapshot).toMatchObject({
      url: TX_FINANCE_ZIP_URL,
      etag: '"fixture-zip-1"',
      sha256: bodySha256(INDEX),
      bodyKey: 'raw/filings/TX/2026-12-07/tx-finance/142900Z.csv',
    });
    expect(await bucket.getBytes('raw/filings/TX/2026-12-07/tx-finance/142900Z.csv')).toEqual(
      new Uint8Array(INDEX),
    );
    expect(bucket.keys()).toContain('raw/filings/TX/2026-12-07/tx-finance/142900Z.json');
  });

  it('an unchanged zip costs one request and an unchanged index writes nothing', async () => {
    const notModified = rangeFetcher(ZIP);
    const bucket = memoryBucket();
    expect(
      await fetchTxFinance(
        adapterContext(bucket, previousOf('"fixture-zip-1"', 'e'.repeat(64))),
        notModified.fetcher,
      ),
    ).toBeNull();
    expect(notModified.served).toHaveLength(1);
    const sameIndex = rangeFetcher(ZIP);
    expect(
      await fetchTxFinance(
        adapterContext(bucket, previousOf('"fixture-zip-0"', bodySha256(INDEX))),
        sameIndex.fetcher,
      ),
    ).toBeNull();
    expect(bucket.keys()).toEqual([]);
  });

  it('a server that ignores Range, or a zip that changes between reads, is a fetch error', async () => {
    const ignoring = rangeFetcher(ZIP, { ignoreRange: true });
    await expect(readFilerIndex(ignoring.fetcher, undefined)).rejects.toBeInstanceOf(
      FilingFetchError,
    );
    expect(ignoring.served).toHaveLength(1);
    const changing = rangeFetcher(ZIP, { etags: ['"fixture-zip-1"', '"fixture-zip-2"'] });
    await expect(readFilerIndex(changing.fetcher, undefined)).rejects.toBeInstanceOf(
      FilingFetchError,
    );
  });

  it('a zip without the index, or a member that fails its CRC, is a format error', async () => {
    const without = rangeFetcher(deflatedZip([filler('contribs_01.csv', 80_000)]));
    await expect(readFilerIndex(without.fetcher, undefined)).rejects.toBeInstanceOf(
      FilingFormatError,
    );
    const corrupt = rangeFetcher(
      deflatedZip(
        [filler('contribs_01.csv', 80_000), { name: 'filers.csv', data: INDEX }],
        'filers.csv',
      ),
    );
    await expect(readFilerIndex(corrupt.fetcher, undefined)).rejects.toBeInstanceOf(
      FilingFormatError,
    );
  });

  it('finds a member in a central directory', () => {
    const zip = deflatedZip([filler('a.csv', 10), { name: 'filers.csv', data: INDEX }]);
    const directoryOffset = zip.readUInt32LE(zip.length - 6);
    const entry = findMember(zip.subarray(directoryOffset, zip.length - 22), 'filers.csv');
    expect(entry).toMatchObject({ method: 8, size: INDEX.length, crc: crc32(INDEX) });
    expect(findMember(zip.subarray(directoryOffset, zip.length - 22), 'cover.csv')).toBeNull();
  });
});
