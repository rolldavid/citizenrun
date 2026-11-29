import { describe, expect, it } from 'vitest';

import { officeReady } from './office.fixtures';

/** The points of an outline written with absolute M, L and Z commands. */
function pointsOf(svg: string): [number, number][] {
  return [...svg.matchAll(/[ML]\s*(-?\d+)\s+(-?\d+)/gu)].map((match) => [
    Number(match[1]),
    Number(match[2]),
  ]);
}

describe('the office fixtures', () => {
  it('the district outline is a shape that fills its box, not the box itself', () => {
    if (officeReady.status !== 'ready') {
      throw new Error('the officeReady fixture is ready');
    }
    const outline = officeReady.data.office.outline;
    expect(outline).not.toBeNull();
    const points = pointsOf(outline?.svg ?? '');
    expect(outline?.svg).toMatch(/^M[\d L]+Z$/u);
    expect(points.length).toBeGreaterThan(4);
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    // The bbox is square, so the shape spans the whole 1,000-unit box both ways.
    expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([
      0, 1000, 0, 1000,
    ]);
    const corners = points.filter(([x, y]) => (x === 0 || x === 1000) && (y === 0 || y === 1000));
    expect(corners).toEqual([]);
  });
});
