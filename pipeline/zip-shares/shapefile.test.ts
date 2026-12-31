import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { ShapefileError, readPolygons } from './shapefile.ts';
import { shapefile } from './shapefile.fixtures.ts';

const SQUARE = [
  [0, 0],
  [0, 2],
  [2, 2],
  [2, 0],
  [0, 0],
] as const;
const HOLE = [
  [1, 1],
  [1.5, 1],
  [1.5, 1.5],
  [1, 1],
] as const;

async function read(file: Buffer, size = file.length): Promise<(string | null)[]> {
  const chunks: Buffer[] = [];
  for (let at = 0; at < file.length; at += size) {
    chunks.push(file.subarray(at, at + size));
  }
  const out: (string | null)[] = [];
  for await (const shape of readPolygons(Readable.from(chunks))) {
    out.push(shape);
  }
  return out;
}

/** The points of each ring of a hex WKB MultiLineString. */
function ringsOf(hex: string | null | undefined): number[][][] {
  const wkb = Buffer.from(hex ?? '', 'hex');
  const lines: number[][][] = [];
  let at = 9;
  for (let line = 0; line < wkb.readUInt32LE(5); line += 1) {
    const count = wkb.readUInt32LE(at + 5);
    at += 9;
    const points: number[][] = [];
    for (let point = 0; point < count; point += 1) {
      points.push([wkb.readDoubleLE(at), wkb.readDoubleLE(at + 8)]);
      at += 16;
    }
    lines.push(points);
  }
  expect(at).toBe(wkb.length);
  return lines;
}

describe('readPolygons', () => {
  it('gives the rings of each record in the order of the file, and null for one without a shape', async () => {
    const shapes = await read(shapefile([[SQUARE, HOLE], null, [HOLE]]));
    expect(shapes).toHaveLength(3);
    expect(ringsOf(shapes[0])).toEqual([SQUARE, HOLE]);
    expect(shapes[1]).toBeNull();
    expect(ringsOf(shapes[2])).toEqual([HOLE]);
  });

  it.each([1, 7, 100, 113])('reads the same from pieces of %i bytes', async (size) => {
    const file = shapefile([[SQUARE, HOLE], null, [HOLE]]);
    expect(await read(file, size)).toEqual(await read(file));
  });

  it('refuses a file that ends inside a record and one of points', async () => {
    const file = shapefile([[SQUARE]]);
    await expect(read(file.subarray(0, file.length - 4))).rejects.toBeInstanceOf(ShapefileError);
    await expect(read(file.subarray(0, 50))).rejects.toBeInstanceOf(ShapefileError);
    const points = Buffer.from(file);
    points.writeUInt32LE(1, 108);
    await expect(read(points)).rejects.toBeInstanceOf(ShapefileError);
  });
});
