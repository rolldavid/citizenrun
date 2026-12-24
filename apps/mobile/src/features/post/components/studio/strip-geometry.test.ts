import { describe, expect, it } from 'vitest';

import { cellAt, EDGE_SPEED, edgeSpeed, GAP, movedTo, placeNear, widthOf } from './strip-geometry';

const CELL = { width: 44, height: 55 };
const STEP = CELL.width + GAP;

describe('the strip of slides', () => {
  it('stands in rows, and the place nearest to a point is found in each', () => {
    expect(cellAt(6, 5, CELL)).toEqual({ x: STEP, y: CELL.height + GAP });
    for (const place of [0, 4, 5, 9]) {
      const at = cellAt(place, 5, CELL);
      expect(placeNear({ x: at.x + 20, y: at.y + 30 }, 10, 5, CELL)).toBe(place);
    }
  });

  it('a point past either end is at the first or the last slide', () => {
    expect(placeNear({ x: -80, y: 0 }, 4, 11, CELL)).toBe(0);
    expect(placeNear({ x: 9000, y: 0 }, 4, 11, CELL)).toBe(3);
  });

  it('one slide is moved and the others keep their order', () => {
    expect(movedTo(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(movedTo(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
  });

  it('is as wide as its fullest row', () => {
    expect(widthOf(3, 5, CELL)).toBe(3 * STEP - GAP);
    expect(widthOf(8, 5, CELL)).toBe(5 * STEP - GAP);
  });
});

describe('edgeSpeed', () => {
  it('rests in the middle of the row and grows towards each end', () => {
    expect(edgeSpeed(180, 360)).toBe(0);
    expect(edgeSpeed(350, 360)).toBeGreaterThan(edgeSpeed(330, 360));
    expect(edgeSpeed(330, 360)).toBeGreaterThan(0);
    expect(edgeSpeed(10, 360)).toBeLessThan(edgeSpeed(30, 360));
    expect(edgeSpeed(30, 360)).toBeLessThan(0);
  });

  it('goes no faster past an end, and nowhere before the row is measured', () => {
    expect(edgeSpeed(500, 360)).toBe(EDGE_SPEED);
    expect(edgeSpeed(-40, 360)).toBe(-EDGE_SPEED);
    expect(edgeSpeed(20, 0)).toBe(0);
  });
});
