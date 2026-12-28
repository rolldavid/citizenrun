import { describe, expect, it } from 'vitest';

import { carried, fingersOf, spreadOf, turnedBy, turnOf } from './two-fingers';

describe('two fingers', () => {
  const down = fingersOf({ x: 100, y: 200 }, { x: 200, y: 200 });

  it('twice as far apart is twice as large, from the first point they move', () => {
    expect(spreadOf(down, fingersOf({ x: 50, y: 200 }, { x: 250, y: 200 })).scale).toBe(2);
    expect(spreadOf(down, fingersOf({ x: 99, y: 200 }, { x: 200, y: 200 })).scale).toBe(1.01);
    expect(spreadOf(down, down).scale).toBe(1);
  });

  it('a turn is the shorter way round, over the half turn too', () => {
    expect(turnedBy(down, fingersOf({ x: 150, y: 150 }, { x: 150, y: 250 }))).toBeCloseTo(90);
    const near = fingersOf({ x: 100, y: 0 }, { x: 0, y: 1 });
    const past = fingersOf({ x: 100, y: 1 }, { x: 0, y: 0 });
    expect(Math.abs(turnedBy(near, past))).toBeLessThan(2);
  });

  it('each finger keeps the place on the box that it came down on', () => {
    const centre = { x: 160, y: 210 };
    const now = fingersOf({ x: 80, y: 120 }, { x: 80, y: 320 });
    const by = spreadOf(down, now);
    const degrees = turnedBy(down, now);
    const at = carried(centre, by, by.scale, degrees, true);
    // The first finger was 60 to the left of the centre and 10 above it: scaled by 2 and turned by 90.
    expect(at.x - 80).toBeCloseTo(2 * -10);
    expect(at.y - 120).toBeCloseTo(2 * 60);
  });

  it('fingers beside the box scale it where it stands, and move it as they move', () => {
    const by = spreadOf(down, fingersOf({ x: 60, y: 230 }, { x: 260, y: 230 }));
    expect(carried({ x: 160, y: 500 }, by, by.scale, 0, false)).toEqual({ x: 170, y: 530 });
  });
});

describe('turnOf', () => {
  it('a box that stands upright stays so while it is only scaled', () => {
    expect(turnOf(0, 1.5, false)).toEqual({ rotation: 0, snapped: false, swung: false });
  });

  it('a turned box follows from the first degree', () => {
    expect(turnOf(3, 0.5, false).rotation).toBe(3.5);
    expect(turnOf(-20, 1, false).rotation).toBe(-19);
  });

  it('is held on a line and let go without a jump', () => {
    expect(turnOf(0, 44, true)).toEqual({ rotation: 45, snapped: true, swung: true });
    let before = turnOf(0, 0.1, true).rotation;
    for (let twisted = 0.2; twisted < 90; twisted += 0.1) {
      const { rotation } = turnOf(0, twisted, true);
      expect(Math.abs(rotation - before)).toBeLessThan(0.2);
      before = rotation;
    }
  });
});
