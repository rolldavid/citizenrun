import { outlineToGeoJson } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { outlinePolygons } from './outline-polygons';

const bbox: [number, number, number, number] = [0, 0, 1000, 1000];
const box = (from: number, to: number): string =>
  `M${String(from)} ${String(from)} L${String(to)} ${String(from)} L${String(to)} ${String(to)} L${String(from)} ${String(to)} Z`;

describe('outlinePolygons', () => {
  it('a hole belongs to the ground around it, and ground in a hole is its own', () => {
    // An island in a lake in the ground, and a second piece of ground apart, in no order.
    const svg = [box(300, 400), box(0, 600), box(700, 1000), box(200, 500)].join(' ');
    const rings = outlineToGeoJson({ svg, bbox })?.coordinates ?? [];
    expect(outlinePolygons({ svg, bbox }).map((polygon) => polygon.coordinates)).toEqual([
      [rings[0]],
      [rings[1], rings[3]],
      [rings[2]],
    ]);
  });

  it('an outline that does not parse has none', () => {
    expect(outlinePolygons({ svg: 'M0 0 C1 1 2 2 3 3 Z', bbox })).toEqual([]);
  });
});
