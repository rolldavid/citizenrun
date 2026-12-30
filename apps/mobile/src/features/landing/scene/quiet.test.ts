import { describe, expect, it } from 'vitest';

import { stageIn } from '../components/stage';

import { heroOf } from './layout';
import { quietOn, seenAt } from './quiet';

const LINE = { y: 247, width: 560, height: 72 };

describe('the quiet place behind the small line', () => {
  it.each([
    [1024, 768],
    [1440, 900],
    [2560, 1440],
  ])('takes the points from behind the line and leaves those far from it, in %i by %i', (w, h) => {
    const stage = stageIn(w, h);
    if (stage === null) throw new Error('no room for the stage');
    const { scale } = stage;
    const line = { y: LINE.y * scale, width: LINE.width * scale, height: LINE.height * scale };
    const [left, top] = [stage.left + 100 * scale, stage.top + (168 + LINE.y) * scale];
    const quiet = quietOn(stage, line);
    const [right, foot] = [left + line.width, top + line.height];
    const middle = (top + foot) / 2;
    // The lines come out about as long as each other, so the letters end before the room does.
    const lettersEnd = right - 35 * scale;
    expect(seenAt(quiet, left, middle)).toBeCloseTo(0, 9);
    expect(seenAt(quiet, right - 60 * scale, middle)).toBeCloseTo(0, 9);
    for (const y of [top, middle, foot]) {
      expect(seenAt(quiet, left, y)).toBeLessThan(0.06);
      expect(seenAt(quiet, lettersEnd, y)).toBeLessThan(0.15);
    }
    expect(seenAt(quiet, right + 80 * scale, middle)).toBe(1);
    expect(seenAt(quiet, right, foot + 86 * scale)).toBe(1);
    expect(seenAt(quiet, right, top - 86 * scale)).toBe(1);
  });

  it('comes back without an edge', () => {
    const stage = stageIn(1440, 900);
    if (stage === null) throw new Error('no room for the stage');
    const quiet = quietOn(stage, LINE);
    const seen = Array.from({ length: 151 }, (_, by) => seenAt(quiet, 600 + by, 451));
    seen.slice(1).forEach((share, index) => {
      expect(share - (seen[index] ?? 0)).toBeGreaterThanOrEqual(0);
      expect(share - (seen[index] ?? 0)).toBeLessThan(0.025);
    });
    expect(seen.at(-1)).toBe(1);
  });

  it('is on the still map where the line stands, and only in a wide window', () => {
    const { first, quiet } = heroOf({ width: 1440, height: 900, heroEnd: 700 }, LINE);
    if (quiet === null) throw new Error('no quiet place');
    // Home is where the map's place in the window is measured from (map.tsx).
    expect(first.x + (quiet.x - 940) * first.zoom).toBeCloseTo(350);
    expect(first.y - (quiet.y - 1935) * first.zoom).toBeCloseTo(451);
    expect(quiet.halfWidth * first.zoom).toBeCloseTo(250);
    expect(heroOf({ width: 820, height: 1180, heroEnd: 486 }, LINE).quiet).toBeNull();
    expect(heroOf({ width: 1440, height: 900, heroEnd: 700 }).quiet).toBeNull();
  });
});
