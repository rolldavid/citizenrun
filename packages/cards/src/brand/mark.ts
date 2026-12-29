import { createElement } from 'react';
import type { JSX } from 'react';
import { G, Path, Svg, svgRootProps } from '@citizenrun/cards/primitives';
import { LinearGradientDef, gradientLine, paintOf } from '../primitives/gradients.tsx';
import type { GradientStop } from '../primitives/gradients.tsx';

// CARD-mark (D-1094): the mark, three circles inside each other on one ground. Each drawing is one
// shape in a box of 64 units, filled by the even-odd rule: a disc, and in it two rings that part
// the next disc from the last. This file is the one place the outlines are written; the app, the
// canvases, the server and the image generators all draw from it.

/** The mark at 32 points and over: discs of radius 30, 19 and 8, parted by rings 3 wide. */
export const MARK = {
  d: 'M2 32a30 30 0 1 0 60 0a30 30 0 1 0 -60 0zM10 38a22 22 0 1 0 44 0a22 22 0 1 0 -44 0zM13 38a19 19 0 1 0 38 0a19 19 0 1 0 -38 0zM21 44a11 11 0 1 0 22 0a11 11 0 1 0 -22 0zM24 44a8 8 0 1 0 16 0a8 8 0 1 0 -16 0z',
  size: 64,
  /** The outer disc's diameter: the drawing keeps two units clear on every side. */
  disc: 60,
} as const;

/** The mark under 32 points: the disc fills the box, and the rings are wider so they stay open. */
export const MARK_SMALL = {
  d: 'M0 32a32 32 0 1 0 64 0a32 32 0 1 0 -64 0zM7 37a25 25 0 1 0 50 0a25 25 0 1 0 -50 0zM11 37a21 21 0 1 0 42 0a21 21 0 1 0 -42 0zM18 42a14 14 0 1 0 28 0a14 14 0 1 0 -28 0zM22 42a10 10 0 1 0 20 0a10 10 0 1 0 -20 0z',
  size: 64,
  disc: 64,
} as const;

/** The size, in points, under which the small drawing is the one to use. */
export const MARK_SMALL_UNDER = 32;

/**
 * The tile the mark stands on in an app icon, in the tile's own units: a rounded square with the
 * mark's box centred in it. The drawing's own corner radius is a third of its side.
 */
export const MARK_TILE = { size: 90, radius: 30, inset: 13 } as const;

/**
 * The mark beside the name, for each unit of the name's cap height: the side of its box, and the
 * room between it and the name. Both are centred on the same line.
 */
export const MARK_BESIDE_NAME = { side: 1.5, gap: 0.4 } as const;

export type MarkOutline = typeof MARK | typeof MARK_SMALL;

/** The drawing for a mark whose box is `size` points wide. */
export function markFor(size: number): MarkOutline {
  return size < MARK_SMALL_UNDER ? MARK_SMALL : MARK;
}

/** How wide the mark's box is on a tile `tileSize` wide. */
export function markSizeOnTile(tileSize: number): number {
  return (tileSize * MARK.size) / MARK_TILE.size;
}

/** A linear gradient across the mark's box, under an id no other drawing on the page has. */
export type MarkGradient = { id: string; angle: number; stops: readonly GradientStop[] };

export type MarkSvgProps = {
  /** The side of the mark's box, in points. It also chooses the drawing. */
  size: number;
  /** One color, or a gradient across the mark. */
  fill: string | MarkGradient;
};

/** The mark as a drawing of its own, `size` wide and high, in one color or one gradient. */
export function MarkSvg(props: MarkSvgProps): JSX.Element {
  const outline = markFor(props.size);
  const { fill } = props;
  const box = { x: 0, y: 0, width: outline.size, height: outline.size };
  return createElement(
    Svg,
    {
      width: props.size,
      height: props.size,
      viewBox: `0 0 ${String(outline.size)} ${String(outline.size)}`,
      ...svgRootProps(),
    },
    typeof fill === 'string'
      ? null
      : createElement(LinearGradientDef, {
          id: fill.id,
          line: gradientLine(fill.angle, box),
          stops: fill.stops,
        }),
    createElement(Path, {
      d: outline.d,
      fill: typeof fill === 'string' ? fill : paintOf(fill.id),
      fillRule: 'evenodd',
    }),
  );
}

export type MarkOnProps = {
  /** Which drawing: a canvas is shown at many sizes, so its template says which one reads there. */
  outline: MarkOutline;
  /** The top left corner of the mark's box and its side, in the canvas's units. */
  x: number;
  y: number;
  size: number;
  fill: string;
};

/** The digits a scale is written with, so the app and the server write the same markup. */
const SCALE_DECIMALS = 100000;

/** The mark placed on a canvas, in one color. */
export function MarkOn(props: MarkOnProps): JSX.Element {
  const scale = Math.round((props.size / props.outline.size) * SCALE_DECIMALS) / SCALE_DECIMALS;
  return createElement(
    G,
    { transform: `translate(${String(props.x)} ${String(props.y)}) scale(${String(scale)})` },
    createElement(Path, { d: props.outline.d, fill: props.fill, fillRule: 'evenodd' }),
  );
}
