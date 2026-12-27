import { describe, expect, it } from 'vitest';
import { readPolygons, simplify, stateOutline } from './gen-state-outlines.ts';

type Point = readonly [number, number];

/** A shapefile of polygon records, each a list of rings without their closing point. */
function shapefile(records: readonly (readonly (readonly Point[])[])[]): Buffer {
  const bodies = records.map((rings, index) => {
    const closed = rings.map((ring) => [...ring, ring[0] as Point]);
    const points = closed.flat();
    const body = Buffer.alloc(44 + rings.length * 4 + points.length * 16);
    body.writeInt32LE(5, 0);
    body.writeInt32LE(rings.length, 36);
    body.writeInt32LE(points.length, 40);
    let first = 0;
    closed.forEach((ring, i) => {
      body.writeInt32LE(first, 44 + i * 4);
      first += ring.length;
    });
    points.forEach(([x, y], i) => {
      body.writeDoubleLE(x, 44 + rings.length * 4 + i * 16);
      body.writeDoubleLE(y, 52 + rings.length * 4 + i * 16);
    });
    const head = Buffer.alloc(8);
    head.writeInt32BE(index + 1, 0);
    head.writeInt32BE(body.length / 2, 4);
    return Buffer.concat([head, body]);
  });
  return Buffer.concat([Buffer.alloc(100), ...bodies]);
}

const square = (west: number, south: number, side: number): Point[] => [
  [west, south],
  [west, south + side],
  [west + side, south + side],
  [west + side, south],
];

describe('gen-state-outlines', () => {
  it('reads the rings of each record', () => {
    const records = [[square(-100, 40, 2), square(-95, 40, 1)], [square(-80, 30, 3)]];
    expect(readPolygons(shapefile(records))).toEqual(records);
    const broken = shapefile(records);
    broken.writeInt32LE(1, 108);
    expect(() => readPolygons(broken)).toThrow('record 1 is not a polygon');
  });

  it('leaves out the smallest bends first and never a corner of a triangle', () => {
    const ring: Point[] = [
      [0, 0],
      [50, 1],
      [100, 0],
      [100, 100],
      [0, 100],
    ];
    expect(simplify(ring, 60)).toEqual([
      [0, 0],
      [100, 0],
      [100, 100],
      [0, 100],
    ]);
    expect(simplify(ring, 1e9)).toHaveLength(3);
  });

  it('draws a state in Web Mercator, the longer side 1,000 units and north up', () => {
    const { svg, bbox, area } = stateOutline([square(-90, 0, 9)]);
    expect(bbox).toEqual([-10018754, 0, -9016879, 1006021]);
    // One degree of longitude is 111.32 km, and the box is its own area.
    expect(area).toBe(1007908);
    expect(svg).toBe('M0 1000l0-1000 996 0 0 1000z');
  });

  it('leaves out specks, and what lies across the date line from a western state', () => {
    const home = square(-170, 0, 10);
    const alone = stateOutline([home]);
    expect(stateOutline([home, square(-155, 0, 0.1)])).toEqual(alone);
    expect(stateOutline([home, square(172, 0, 5)])).toEqual(alone);
    expect(stateOutline([square(144, 13, 1)]).bbox[0]).toBeGreaterThan(0);
  });
});
