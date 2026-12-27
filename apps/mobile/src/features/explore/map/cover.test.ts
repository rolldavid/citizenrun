import { describe, expect, it, vi } from 'vitest';

import type { LngLatBounds } from '@/platform/map';

import { pointsBetween, viewAround } from './camera';
import { coverOf } from './cover';
import type { CoverRect } from './cover';

vi.mock('@/ui/motion', async () => {
  const { motion: tokens } = await import('@citizenrun/shared');
  return { motion: tokens };
});

const SIZE = { width: 700, height: 500 };
const ZOOM = 5;
const VIEW: LngLatBounds = viewAround([-98, 38], ZOOM, SIZE, {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
});
const WHOLE = { top: 0, bottom: 0 };

/** The boxes as they stand on the screen: the middle of each, and its side. */
function drawn(
  frame: { top: number; bottom: number },
  controls: readonly CoverRect[],
): { x: number; y: number; side: number }[] {
  return coverOf(VIEW, SIZE, frame, controls).features.map(({ geometry, properties }) => {
    if (geometry.type !== 'Point') throw new Error('a box stands on a point');
    const [lng, lat] = geometry.coordinates;
    const { x, y } = pointsBetween([VIEW[0], VIEW[3]], [lng, lat], ZOOM);
    return { x, y, side: Number(properties.size) * 36 };
  });
}

/** Whether a point of the map lies in one of the boxes. */
function isCovered(boxes: ReturnType<typeof drawn>, x: number, y: number): boolean {
  return boxes.some(
    (box) => Math.abs(box.x - x) <= box.side / 2 + 0.5 && Math.abs(box.y - y) <= box.side / 2 + 0.5,
  );
}

describe('coverOf', () => {
  it('covers the whole of a control and nothing beside it', () => {
    const bar = { x: 268, y: 400, width: 420, height: 42 };
    const boxes = drawn(WHOLE, [bar]);
    for (let x = bar.x; x <= bar.x + bar.width; x += 6) {
      for (const y of [bar.y, bar.y + 21, bar.y + bar.height]) {
        expect(isCovered(boxes, x, y), `${String(x)} ${String(y)}`).toBe(true);
      }
    }
    expect(isCovered(boxes, bar.x - 3, bar.y + 21)).toBe(false);
    expect(isCovered(boxes, bar.x + 200, bar.y - 3)).toBe(false);
  });

  it('stands along the edges of the map, closer together than a number is wide', () => {
    const boxes = drawn(WHOLE, []);
    for (const box of boxes) {
      const off = Math.min(box.x, box.y, SIZE.width - box.x, SIZE.height - box.y);
      expect(off).toBeGreaterThan(0);
      expect(off).toBeLessThan(2);
    }
    // The smallest number is 24 points wide: between two boxes there is no room for one.
    const top = boxes.filter((box) => box.y < 2).map((box) => box.x);
    top.sort((a, b) => a - b);
    for (const [at, x] of top.entries()) {
      if (at > 0) expect(x - (top[at - 1] ?? 0)).toBeLessThan(24 + 16);
    }
  });

  it("follows the edge of the sheet and of the rows over a phone's map", () => {
    const boxes = drawn({ top: 120, bottom: 200 }, []);
    const heights = boxes.map((box) => Math.round(box.y));
    expect(Math.min(...heights)).toBe(120);
    expect(Math.max(...heights)).toBe(SIZE.height - 200);
  });

  it('has nothing for a control that is not there, and none for a map that is covered whole', () => {
    const none = drawn(WHOLE, []).length;
    expect(drawn(WHOLE, [{ x: 12, y: 12, width: 0, height: 0 }])).toHaveLength(none);
    const sides = drawn({ top: 0, bottom: SIZE.height }, []).filter((box) => box.y > 2);
    expect(sides).toEqual([]);
  });

  it('stays in one piece across the date line', () => {
    const { features } = coverOf([170, 50, -170, 60], SIZE, WHOLE, []);
    const lngs = features.map(({ geometry }) =>
      geometry.type === 'Point' ? geometry.coordinates[0] : 0,
    );
    expect(Math.min(...lngs)).toBeGreaterThanOrEqual(170);
    expect(Math.max(...lngs)).toBeLessThanOrEqual(190);
  });
});
