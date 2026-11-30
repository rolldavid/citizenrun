import { Readable } from 'node:stream';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  DumpBlockInvalid,
  DumpColumnMissing,
  DumpRowInvalid,
  decodeCopyField,
  decodeTableData,
  parseTextArray,
} from './tables.ts';
import type { DumpRow } from './tables.ts';
import { buildDataBlock, buildDataBlockFromText, copyText } from './testing-dump.ts';
import type { FixtureRow } from './testing-dump.ts';

const COLUMNS = ['id', 'name', 'note', 'search_vector'];
const ROWS: FixtureRow[] = [
  ['1', 'Fixture\twith tab', null, "'fixture':1"],
  ['2', 'Fixture back\\slash', 'line\nbreak', "'two':1"],
  ['3', 'Fixture plain', '', "'three':1"],
];

function body(bytes: Uint8Array, piece = 7): Readable {
  const pieces: Uint8Array[] = [];
  for (let at = 0; at < bytes.byteLength; at += piece) {
    pieces.push(bytes.subarray(at, at + piece));
  }
  return Readable.from(pieces, { objectMode: false });
}

async function decode(
  block: Uint8Array,
  opts: { dumpId?: number; wanted?: string[]; stopAt?: number } = {},
): Promise<{ rows: DumpRow[]; result: { rows: number; stopped: boolean } }> {
  const rows: DumpRow[] = [];
  const result = await decodeTableData(
    body(block),
    opts.dumpId ?? 6323,
    COLUMNS,
    opts.wanted ?? ['id', 'name', 'note'],
    (row) => {
      rows.push(row);
      return rows.length === opts.stopAt ? 'stop' : undefined;
    },
  );
  return { rows, result };
}

describe('table data decoding', () => {
  it('a synthetic COPY block decodes', async () => {
    const compressed = deflateSync(Buffer.from(copyText(ROWS))).byteLength;
    const chunk = Math.ceil(compressed / 3);
    const block = buildDataBlock(6323, ROWS, chunk);
    // Three chunks: 1 type byte, 5 id bytes, three (5 + chunk) parts and the 5-byte zero length.
    expect(block.byteLength).toBe(1 + 5 + 3 * 5 + compressed + 5);
    const { rows, result } = await decode(block);
    expect(result).toEqual({ rows: 3, stopped: false });
    expect(rows).toEqual([
      { id: '1', name: 'Fixture\twith tab', note: null },
      { id: '2', name: 'Fixture back\\slash', note: 'line\nbreak' },
      { id: '3', name: 'Fixture plain', note: '' },
    ]);
    // A column not asked for is never kept.
    expect(rows.some((row) => 'search_vector' in row)).toBe(false);
  });

  it('the end marker stops the data', async () => {
    const text = `${copyText(ROWS.slice(0, 2), false)}\\.\nnot\ta\trow\n`;
    const { rows, result } = await decode(buildDataBlockFromText(6323, text, 16));
    expect(result.rows).toBe(2);
    expect(rows.map((row) => row['id'])).toEqual(['1', '2']);
  });

  it('data with no end marker ends with the stream', async () => {
    const { result } = await decode(buildDataBlock(6323, ROWS, 5, { endMarker: false }));
    expect(result.rows).toBe(3);
  });

  it('onRow can stop the read', async () => {
    const { rows, result } = await decode(buildDataBlock(6323, ROWS, 9), { stopAt: 2 });
    expect(rows).toHaveLength(2);
    expect(result).toEqual({ rows: 2, stopped: true });
  });

  it('a wrong dumpId fails', async () => {
    await expect(decode(buildDataBlock(6324, ROWS, 64))).rejects.toThrow(DumpBlockInvalid);
    const notData = new Uint8Array(buildDataBlock(6323, ROWS, 64));
    notData[0] = 3;
    await expect(decode(notData)).rejects.toThrow(DumpBlockInvalid);
  });

  it('a block cut short fails', async () => {
    const block = buildDataBlock(6323, ROWS, 64);
    await expect(decode(block.subarray(0, block.byteLength - 8))).rejects.toThrow(DumpBlockInvalid);
  });

  it('a row with another field count fails with its number', async () => {
    const text = `${copyText(ROWS.slice(0, 1), false)}2\tonly two\n`;
    await expect(decode(buildDataBlockFromText(6323, text, 64))).rejects.toThrow(DumpRowInvalid);
    await expect(decode(buildDataBlockFromText(6323, text, 64))).rejects.toMatchObject({ row: 2 });
  });

  it('a missing wanted column fails before any row', async () => {
    let read = false;
    const untouched = new Readable({
      read() {
        read = true;
        this.push(null);
      },
    });
    const seen: DumpRow[] = [];
    await expect(
      decodeTableData(untouched, 6323, COLUMNS, ['id', 'raw_text'], (row) => {
        seen.push(row);
      }),
    ).rejects.toThrow(DumpColumnMissing);
    expect(seen).toEqual([]);
    expect(read).toBe(false);
  });

  it('COPY escapes decode', () => {
    expect(decodeCopyField('\\N')).toBeNull();
    expect(decodeCopyField('a\\\\b')).toBe('a\\b');
    expect(decodeCopyField('a\\tb\\nc\\rd\\be\\ff\\vg')).toBe('a\tb\nc\rd\be\ff\vg');
    expect(decodeCopyField('\\101\\x42\\7')).toBe('AB\u0007');
    expect(decodeCopyField('\\q\\N')).toBe('qN');
    expect(decodeCopyField('plain')).toBe('plain');
  });

  it('array literals parse', () => {
    expect(parseTextArray('{passage,"reading-3"}')).toEqual(['passage', 'reading-3']);
    expect(parseTextArray('{}')).toEqual([]);
    expect(parseTextArray('{"a \\"quoted\\" one","back\\\\slash",NULL,plain}')).toEqual([
      'a "quoted" one',
      'back\\slash',
      'plain',
    ]);
    expect(() => parseTextArray('passage')).toThrow(RangeError);
  });
});
