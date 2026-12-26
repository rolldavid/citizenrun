import type { JSX } from 'react';
import type { LevelId } from '@citizenrun/shared';
import { G, Path } from '@citizenrun/cards/primitives';
import { round1 } from '../canvas.ts';

// The mark of each level of government on a canvas, in one color on the issue icons' 24-unit grid:
// a dome, a pediment, four squares, three buildings and a hexagon, five outlines no two alike.

const GRID = 24;

/** A number of the path data, to a thousandth of a grid unit. */
function n(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** A rounded rectangle as path data. */
function box(x: number, y: number, w: number, h: number, r: number): string {
  const across = n(w - 2 * r);
  const down = n(h - 2 * r);
  const c = n(r);
  return (
    `M${n(x + r)} ${n(y)}h${across}a${c} ${c} 0 0 1 ${c} ${c}v${down}a${c} ${c} 0 0 1-${c} ${c}` +
    `h-${across}a${c} ${c} 0 0 1-${c}-${c}v-${down}a${c} ${c} 0 0 1 ${c}-${c}z`
  );
}

/** Each level's glyph; the map's sprite is made from the same paths. */
export const LEVEL_GLYPHS: Readonly<Record<LevelId, { d: string; rule: 'nonzero' | 'evenodd' }>> = {
  federal: {
    d:
      box(3, 18.4, 18, 2.8, 1.4) +
      box(6, 14.4, 12, 2.8, 0.8) +
      'M6.5 13.2a5.5 5.5 0 0 1 11 0z' +
      box(11.1, 3, 1.8, 4.6, 0.9),
    rule: 'nonzero',
  },
  state: {
    d:
      'M12 2.8 21.2 8.6a.5.5 0 0 1-.27.92H3.07a.5.5 0 0 1-.27-.92z' +
      box(5, 10.8, 2.6, 6.4, 0.6) +
      box(10.7, 10.8, 2.6, 6.4, 0.6) +
      box(16.4, 10.8, 2.6, 6.4, 0.6) +
      box(3, 18.4, 18, 2.8, 1.4),
    rule: 'nonzero',
  },
  county: {
    d:
      box(3.2, 3.2, 8, 8, 2.2) +
      box(12.8, 3.2, 8, 8, 2.2) +
      box(3.2, 12.8, 8, 8, 2.2) +
      box(12.8, 12.8, 8, 8, 2.2),
    rule: 'nonzero',
  },
  local: {
    d:
      box(2.8, 11, 5.6, 10.2, 1.2) + box(9.2, 3.6, 5.6, 17.6, 1.2) + box(15.6, 7.6, 5.6, 13.6, 1.2),
    rule: 'nonzero',
  },
  special: {
    d:
      'M12 2.3 20.4 7.15v9.7L12 21.7 3.6 16.85v-9.7z' +
      'M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 0 0 0-6.4z',
    rule: 'evenodd',
  },
};

export type LevelGlyphProps = {
  id: LevelId;
  x: number;
  y: number;
  /** The side of the glyph's square, in canvas units. */
  size: number;
  fill: string;
};

/** Inside a canvas: a level's glyph, whole, in a square `size` units wide at (x, y). */
export function LevelGlyph({ id, x, y, size, fill }: LevelGlyphProps): JSX.Element {
  const glyph = LEVEL_GLYPHS[id];
  const scale = Math.round((size / GRID) * 1000) / 1000;
  return (
    <G transform={`translate(${String(round1(x))} ${String(round1(y))}) scale(${String(scale)})`}>
      <Path d={glyph.d} fill={fill} fillRule={glyph.rule} />
    </G>
  );
}
