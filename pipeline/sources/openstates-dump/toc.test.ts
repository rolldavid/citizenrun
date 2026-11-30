import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  DumpFormatChanged,
  DumpTableMissing,
  DumpTruncated,
  copyColumns,
  dataRange,
  parseToc,
  tableDataEntries,
} from './toc.ts';
import { DUMP_TABLE_COLUMNS, SPIKE_DUMP_TABLES, dumpFieldLines } from './washington.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'openstates-dump');
const SAMPLE = '2026-11-public.pgdump.bytes-0-65535.bin';
/** The 2026-11 dump's size, from the Content-Range of the answer the sample was saved from. */
const DUMP_SIZE_2026_11 = 10_815_768_767;

async function header(): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, SAMPLE))).bytes;
}

const millions = (n: number) => Math.round(n / 100_000) / 10;

describe('the dump table of contents', () => {
  it('every saved sample has its sidecar and matches it', async () => {
    const names = (await readdir(DIR)).filter((name) => !name.endsWith('.meta.json'));
    expect(names).toEqual([SAMPLE]);
    const { meta, bytes } = await readSavedSample(join(DIR, SAMPLE));
    expect(meta.url).toBe('https://data.openstates.org/postgres/monthly/2026-11-public.pgdump');
    expect(bytes.byteLength).toBe(65_536);
  });

  it('the saved header parses', async () => {
    const toc = parseToc(await header());
    expect(toc.version).toBe('1.14');
    expect(toc.intSize).toBe(4);
    expect(toc.offSize).toBe(8);
    expect(toc.format).toBe(1);
    expect(toc.entries).toHaveLength(49);
    expect(toc.headerBytes).toBe(13_375);
    const data = tableDataEntries(toc);
    for (const table of SPIKE_DUMP_TABLES) {
      expect(data.get(table)?.dataState).toBe('set');
      expect(data.get(table)?.namespace).toBe('public');
    }
    const span = (tag: string) => {
      const range = dataRange(toc, tag, DUMP_SIZE_2026_11);
      return millions(range.endExclusive - range.start);
    };
    expect(span('opencivicdata_bill')).toBe(223.9);
    expect(span('opencivicdata_billabstract')).toBe(108.5);
    expect(span('opencivicdata_voteevent')).toBe(98.0);
    expect(span('opencivicdata_votecount')).toBe(126.6);
    // The first data block starts right after the header.
    expect(Math.min(...[...data.values()].map((entry) => entry.dataOffset ?? Infinity))).toBe(
      toc.headerBytes,
    );
  });

  it("the kept columns are in the saved dump's COPY statements", async () => {
    const data = tableDataEntries(parseToc(await header()));
    for (const table of SPIKE_DUMP_TABLES) {
      const columns = copyColumns(data.get(table)?.copyStmt ?? '');
      for (const column of DUMP_TABLE_COLUMNS[table]) {
        expect(columns).toContain(column);
      }
    }
    const entry = (await loadSources()).find((source) => source.id === 'openstates-dump');
    expect(entry?.fields).toEqual(dumpFieldLines());
  });

  it('a truncated header throws DumpTruncated with the bytes needed', async () => {
    const bytes = await header();
    const toc = parseToc(bytes);
    let thrown: unknown = null;
    try {
      parseToc(bytes.subarray(0, toc.headerBytes - 1));
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DumpTruncated);
    expect((thrown as DumpTruncated).needBytes).toBe(1);
    expect(() => parseToc(bytes.subarray(0, 1_000))).toThrow(DumpTruncated);
    expect(() => parseToc(bytes.subarray(0, 3))).toThrow(DumpTruncated);
  });

  it('another archive version throws DumpFormatChanged', async () => {
    const bytes = new Uint8Array(await header());
    bytes[6] = 16;
    let thrown: unknown = null;
    try {
      parseToc(bytes);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(DumpFormatChanged);
    expect((thrown as DumpFormatChanged).found).toBe('1.16');
    expect((thrown as DumpFormatChanged).code).toBe('dump_format_changed');
    const directory = new Uint8Array(await header());
    directory[10] = 3;
    expect(() => parseToc(directory)).toThrow(DumpFormatChanged);
  });

  it('copyColumns reads a COPY statement', () => {
    expect(
      copyColumns(
        'COPY public.opencivicdata_billaction (id, description, date, classification, "order", bill_id, organization_id) FROM stdin;\n',
      ),
    ).toEqual([
      'id',
      'description',
      'date',
      'classification',
      'order',
      'bill_id',
      'organization_id',
    ]);
    expect(() => copyColumns('SELECT 1;')).toThrow();
  });

  it('dataRange ends the last table at the file size and refuses an unknown table', async () => {
    const toc = parseToc(await header());
    const last = [...tableDataEntries(toc).values()].reduce((a, b) =>
      (a.dataOffset ?? 0) > (b.dataOffset ?? 0) ? a : b,
    );
    expect(dataRange(toc, last.tag, DUMP_SIZE_2026_11).endExclusive).toBe(DUMP_SIZE_2026_11);
    expect(() => dataRange(toc, 'opencivicdata_nothing', DUMP_SIZE_2026_11)).toThrow(
      DumpTableMissing,
    );
  });
});
