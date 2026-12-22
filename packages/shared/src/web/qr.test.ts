import { describe, expect, it } from 'vitest';
import goRoot from './__fixtures__/qr/go-root.json' with { type: 'json' };
import long from './__fixtures__/qr/long.json' with { type: 'json' };
import office from './__fixtures__/qr/office.json' with { type: 'json' };
import { encodeQr } from './qr.ts';

type Fixture = { text: string; version: number; mask: number; rows: string[] };

/** Every file under __fixtures__/qr/: matrices a reference encoder made and a scanner read back. */
const FIXTURES: Readonly<Record<string, Fixture>> = {
  'go-root.json': goRoot,
  'long.json': long,
  'office.json': office,
};

function fixtures(): Fixture[] {
  return Object.values(FIXTURES);
}

function fixture(name: string): Fixture {
  const found = FIXTURES[name];
  if (found === undefined) {
    throw new Error(`no fixture ${name}`);
  }
  return found;
}

function asRows(matrix: boolean[][]): string[] {
  return matrix.map((row) => row.map((dark) => (dark ? '1' : '0')).join(''));
}

function fromRows(rows: readonly string[]): boolean[][] {
  return rows.map((row) => Array.from({ length: row.length }, (_, i) => row.charAt(i) === '1'));
}

function cell(matrix: boolean[][], row: number, column: number): boolean {
  const value = matrix[row]?.[column];
  if (value === undefined) {
    throw new Error(`no module at ${String(row)},${String(column)}`);
  }
  return value;
}

function versionOf(matrix: boolean[][]): number {
  return (matrix.length - 17) / 4;
}

/** The remainder of `value` divided by `generator` over GF(2). */
function bchRemainder(value: number, generator: number): number {
  const degree = Math.floor(Math.log2(generator));
  let rest = value;
  for (let bit = Math.floor(Math.log2(Math.max(rest, 1))); bit >= degree; bit -= 1) {
    if (((rest >>> bit) & 1) === 1) {
      rest ^= generator << (bit - degree);
    }
  }
  return rest;
}

function bitsToNumber(bits: readonly boolean[]): number {
  // bit i of the result is bits[i]
  return bits.reduce((value, dark, i) => (dark ? value | (1 << i) : value), 0);
}

/** The 15 format bits of the copy around the top-left finder, bit 0 first. */
function firstFormatCopy(m: boolean[][]): number {
  const bits: boolean[] = [];
  for (let i = 0; i <= 5; i += 1) {
    bits.push(cell(m, i, 8));
  }
  bits.push(cell(m, 7, 8), cell(m, 8, 8), cell(m, 8, 7));
  for (let i = 9; i < 15; i += 1) {
    bits.push(cell(m, 8, 14 - i));
  }
  return bitsToNumber(bits);
}

/** The 15 format bits of the copy split between the other two finders, bit 0 first. */
function secondFormatCopy(m: boolean[][]): number {
  const size = m.length;
  const bits: boolean[] = [];
  for (let i = 0; i < 8; i += 1) {
    bits.push(cell(m, 8, size - 1 - i));
  }
  for (let i = 8; i < 15; i += 1) {
    bits.push(cell(m, size - 15 + i, 8));
  }
  return bitsToNumber(bits);
}

/** The 18 version bits of the area above the bottom-left finder (`lower`) or left of the top-right one. */
function versionArea(m: boolean[][], lower: boolean): number {
  const size = m.length;
  const bits: boolean[] = [];
  for (let i = 0; i < 18; i += 1) {
    const a = size - 11 + (i % 3);
    const b = Math.floor(i / 3);
    bits.push(lower ? cell(m, a, b) : cell(m, b, a));
  }
  return bitsToNumber(bits);
}

function maskOf(m: boolean[][]): number {
  return ((firstFormatCopy(m) ^ 0x5412) >>> 10) & 0b111;
}

function expectFinder(m: boolean[][], top: number, left: number): void {
  for (let dy = 0; dy < 7; dy += 1) {
    for (let dx = 0; dx < 7; dx += 1) {
      const ring = dy === 0 || dy === 6 || dx === 0 || dx === 6;
      const core = dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
      expect(cell(m, top + dy, left + dx), `${String(top + dy)},${String(left + dx)}`).toBe(
        ring || core,
      );
    }
  }
}

// ---- A version 1 reader, written apart from the encoder, for the data and penalty cases ----

function isFunctionV1(row: number, column: number): boolean {
  const size = 21;
  if (row === 6 || column === 6) {
    return true;
  }
  const nearTop = row <= 8;
  const nearLeft = column <= 8;
  if (nearTop && nearLeft) {
    return true; // finder, separator and format area
  }
  if (nearTop && column >= size - 8) {
    return true;
  }
  return nearLeft && row >= size - 8;
}

const MASKS: readonly ((i: number, j: number) => boolean)[] = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
];

function maskFn(mask: number): (i: number, j: number) => boolean {
  const fn = MASKS[mask];
  if (fn === undefined) {
    throw new Error('no mask');
  }
  return fn;
}

/** A version 1 symbol with mask `mask` swapped for mask `next` on its data modules. */
function remask(m: boolean[][], mask: number, next: number): boolean[][] {
  const from = maskFn(mask);
  const to = maskFn(next);
  return m.map((row, i) =>
    row.map((dark, j) => (isFunctionV1(i, j) ? dark : (dark !== from(i, j)) !== to(i, j))),
  );
}

/** The codewords of a version 1 symbol, read in placement order with its mask removed. */
function readCodewordsV1(m: boolean[][]): number[] {
  const mask = maskFn(maskOf(m));
  const bits: number[] = [];
  let up = true;
  for (let right = 20; right >= 1; right -= 2) {
    const pair = right <= 6 ? right - 1 : right;
    for (let step = 0; step < 21; step += 1) {
      const row = up ? 20 - step : step;
      for (const column of [pair, pair - 1]) {
        if (!isFunctionV1(row, column)) {
          bits.push(cell(m, row, column) !== mask(row, column) ? 1 : 0);
        }
      }
    }
    up = !up;
  }
  const codewords: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    codewords.push(bits.slice(i, i + 8).reduce((byte, bit) => (byte << 1) | bit, 0));
  }
  return codewords;
}

/** The mode, count and bytes of a version 1 byte-mode symbol. */
function readBytesV1(m: boolean[][]): { mode: number; bytes: number[] } {
  const bits = readCodewordsV1(m)
    .map((byte) => byte.toString(2).padStart(8, '0'))
    .join('');
  const mode = Number.parseInt(bits.slice(0, 4), 2);
  const count = Number.parseInt(bits.slice(4, 12), 2);
  const bytes: number[] = [];
  for (let i = 0; i < count; i += 1) {
    bytes.push(Number.parseInt(bits.slice(12 + 8 * i, 20 + 8 * i), 2));
  }
  return { mode, bytes };
}

/** The four penalty rules over a matrix as text, each line read as a string. */
function scores(m: boolean[][]): [number, number, number, number] {
  const size = m.length;
  const rows = asRows(m);
  const columns = rows.map((_, j) => rows.map((row) => row[j]).join(''));
  let n1 = 0;
  let n3 = 0;
  for (const line of [...rows, ...columns]) {
    for (const run of line.match(/0+|1+/g) ?? []) {
      if (run.length >= 5) {
        n1 += run.length - 2;
      }
    }
    let from = 0;
    for (let idx = line.indexOf('1011101', from); idx !== -1; idx = line.indexOf('1011101', from)) {
      const before = line.slice(Math.max(idx - 4, 0), idx);
      const after = line.slice(idx + 7, idx + 11);
      if (!before.includes('1') || !after.includes('1')) {
        n3 += 40;
        from = idx + 7;
      } else {
        from = idx + 4;
      }
    }
  }
  let n2 = 0;
  for (let i = 0; i + 1 < size; i += 1) {
    for (let j = 0; j + 1 < size; j += 1) {
      const block = (rows[i] ?? '').slice(j, j + 2) + (rows[i + 1] ?? '').slice(j, j + 2);
      if (block === '0000' || block === '1111') {
        n2 += 3;
      }
    }
  }
  const dark = rows.join('').split('1').length - 1;
  const n4 = 10 * Math.trunc(Math.abs((dark / (size * size)) * 100 - 50) / 5);
  return [n1, n2, n3, n4];
}

/** The symbol as the mask is judged: format areas and the dark module light (version 1 has no version area). */
function withoutFormatV1(m: boolean[][]): boolean[][] {
  return m.map((row, i) =>
    row.map((dark, j) => {
      const format =
        (i === 8 && (j <= 8 || j >= 13) && j !== 6) || (j === 8 && (i <= 8 || i >= 13) && i !== 6);
      return format ? false : dark;
    }),
  );
}

describe('encodeQr', () => {
  it('encodes HELLO in version 1', () => {
    const m = encodeQr('HELLO');
    expect(m).toHaveLength(21);
    for (const row of m) {
      expect(row).toHaveLength(21);
    }
    expect(readBytesV1(m)).toEqual({ mode: 0b0100, bytes: [0x48, 0x45, 0x4c, 0x4c, 0x4f] });
  });

  it('places the function patterns', () => {
    for (const [text, version] of [
      ['HELLO', 1],
      ['x'.repeat(60), 4],
      ['x'.repeat(120), 7],
    ] as const) {
      const m = encodeQr(text);
      const size = 17 + 4 * version;
      expect(m).toHaveLength(size);
      expectFinder(m, 0, 0);
      expectFinder(m, 0, size - 7);
      expectFinder(m, size - 7, 0);
      for (let i = 0; i < 8; i += 1) {
        // the separators
        expect(cell(m, 7, i)).toBe(false);
        expect(cell(m, i, 7)).toBe(false);
        expect(cell(m, 7, size - 1 - i)).toBe(false);
        expect(cell(m, i, size - 8)).toBe(false);
        expect(cell(m, size - 8, i)).toBe(false);
        expect(cell(m, size - 1 - i, 7)).toBe(false);
      }
      for (let i = 8; i <= size - 9; i += 1) {
        expect(cell(m, 6, i), `timing row ${String(i)}`).toBe(i % 2 === 0);
        expect(cell(m, i, 6), `timing column ${String(i)}`).toBe(i % 2 === 0);
      }
      expect(cell(m, 4 * version + 9, 8)).toBe(true);
    }
  });

  it('writes level M format bits', () => {
    const all = fixtures();
    expect(all).toHaveLength(3);
    for (const fx of all) {
      const m = encodeQr(fx.text);
      const bits = firstFormatCopy(m);
      expect(bchRemainder(bits ^ 0x5412, 0x537)).toBe(0);
      const data = (bits ^ 0x5412) >>> 10;
      expect(data >>> 3).toBe(0b00);
      expect(data & 0b111).toBe(fx.mask);
    }
  });

  it('writes the same format bits twice', () => {
    for (const text of ['HELLO', ...fixtures().map((fx) => fx.text)]) {
      const m = encodeQr(text);
      expect(secondFormatCopy(m)).toBe(firstFormatCopy(m));
    }
  });

  it('writes version information from version 7', () => {
    const m = encodeQr(fixture('long.json').text);
    expect(versionOf(m)).toBe(7);
    for (const lower of [false, true]) {
      const bits = versionArea(m, lower);
      expect(bits >>> 12).toBe(7);
      expect(bchRemainder(bits, 0x1f25)).toBe(0);
    }
    const six = encodeQr('x'.repeat(100));
    expect(versionOf(six)).toBe(6);
    for (const lower of [false, true]) {
      const bits = versionArea(six, lower);
      expect(bits >>> 12 === 6 && bchRemainder(bits, 0x1f25) === 0).toBe(false);
    }
  });

  it('60 bytes give version 4', () => {
    const m = encodeQr('x'.repeat(60));
    expect(m).toHaveLength(33);
    expect(versionOf(m)).toBe(4);
  });

  it('chooses the smallest version that holds the bytes', () => {
    const capacity = [14, 26, 42, 62, 84, 106, 122, 152, 180, 213];
    capacity.forEach((bytes, i) => {
      expect(versionOf(encodeQr('y'.repeat(bytes)))).toBe(i + 1);
      if (i + 1 < capacity.length) {
        expect(versionOf(encodeQr('y'.repeat(bytes + 1)))).toBe(i + 2);
      }
    });
  });

  it('version 10 uses a 16-bit count', () => {
    const m = encodeQr('z'.repeat(213));
    expect(m).toHaveLength(57);
  });

  it('214 bytes throw', () => {
    expect(() => encodeQr('z'.repeat(214))).toThrow(RangeError);
    expect(() => encodeQr('é'.repeat(107))).toThrow(RangeError);
  });

  it('encodes UTF-8', () => {
    const nino = encodeQr('Niño');
    expect(versionOf(nino)).toBe(1);
    expect(readBytesV1(nino).bytes).toEqual([0x4e, 0x69, 0xc3, 0xb1, 0x6f]);
    expect(readBytesV1(encodeQr('\ud800')).bytes).toEqual([0xef, 0xbf, 0xbd]);
    expect(readBytesV1(encodeQr('€')).bytes).toEqual([0xe2, 0x82, 0xac]);
    expect(readBytesV1(encodeQr('\u{1F5F3}')).bytes).toEqual([0xf0, 0x9f, 0x97, 0xb3]);
    expect(readBytesV1(encodeQr('é')).bytes).toEqual([0xc3, 0xa9]);
  });

  it('equals the reference fixtures', () => {
    const all = fixtures();
    expect(all.map((fx) => fx.version).sort()).toEqual([2, 4, 7]);
    for (const fx of all) {
      const m = encodeQr(fx.text);
      expect(versionOf(m)).toBe(fx.version);
      expect(asRows(m)).toEqual(fx.rows);
      expect(fromRows(fx.rows)).toEqual(m);
    }
  });

  it('is deterministic', () => {
    const text = fixture('office.json').text;
    expect(encodeQr(text)).toEqual(encodeQr(text));
    expect(encodeQr(text)).not.toBe(encodeQr(text));
  });

  it('chooses the lowest penalty', () => {
    const m = encodeQr('HELLO');
    const chosen = maskOf(m);
    const totals = MASKS.map((_, mask) =>
      scores(withoutFormatV1(remask(m, chosen, mask))).reduce((sum, n) => sum + n, 0),
    );
    const lowest = Math.min(...totals);
    expect(totals[chosen]).toBe(lowest);
    expect(totals.indexOf(lowest)).toBe(chosen);
  });
});
