import { outlineViewBox, parseOutline } from '@citizenrun/shared';
import type { Outline } from '@citizenrun/shared';
import { validOutline } from './district-shape.tsx';
import { STATE_BOXES } from './state-boxes.ts';

// CARD-place-locator: where a district lies in its state. A district's outline and a state's are in
// the same projection, so the one is laid in the other by their boxes alone, with no fitting. What
// cannot be placed for certain is not placed.

/** A place in its state, in the state's own units: its longer side is 1,000. */
export type LocatedPlace = { state: string; width: number; height: number } & (
  | /** The whole state. */
    { kind: 'whole' }
    /** A part of it large enough to be seen: its path, with where its box starts and its scale. */
  | { kind: 'area'; svg: string; x: number; y: number; scale: number }
  /** A part too small to be seen: a point in its largest piece. */
  | { kind: 'point'; x: number; y: number }
);

/** The longer side of an outline's box, in its own units. */
const BOX = 1000;
/** A district that covers this share of its state is the state: islands and bends are lost in both. */
const WHOLE_SHARE = 0.95;
/**
 * A district is marked, not drawn, when a square as large as its largest piece has a side under this
 * share of the state's longer side: in the smallest picture, 64 points, it would be a speck.
 */
const SMALL_SHARE = 0.13;
/** How far a district may stand out of its state's box, as a share of its longer side. */
const EDGE = 0.03;
/** Square metres in the unit a state's area is written in. */
const SQUARE_KM = 1e6;

type Point = readonly [x: number, y: number];
type Measured = {
  area: number;
  /** The area of the largest piece, and a point in it: its middle, or as near as a bent piece has one. */
  largest: number;
  x: number;
  y: number;
};

/** The middle of the widest stretch of a piece at the height of `y`; `x` when that is in one. */
function insideAt(ring: readonly Point[], x: number, y: number): number {
  const edges: number[] = [];
  let from = ring.at(-1) ?? [0, 0];
  for (const to of ring) {
    if (from[1] > y !== to[1] > y) {
      edges.push(from[0] + ((y - from[1]) * (to[0] - from[0])) / (to[1] - from[1]));
    }
    from = to;
  }
  edges.sort((a, b) => a - b);
  let widest = 0;
  let middle = x;
  for (let i = 0; i + 1 < edges.length; i += 2) {
    const [left = x, right = x] = edges.slice(i, i + 2);
    if (left <= x && x <= right) return x;
    if (right - left > widest) {
      widest = right - left;
      middle = (left + right) / 2;
    }
  }
  return middle;
}

/** What an outline's pieces measure, in its own units; null when it cannot be read. */
function measure(svg: string): Measured | null {
  let area = 0;
  let largest = 0;
  let middle: { x: number; y: number } | null = null;
  for (const ring of parseOutline(svg) ?? []) {
    let [twice, x, y] = [0, 0, 0];
    let from = ring.at(-1) ?? [0, 0];
    for (const to of ring) {
      const cross = from[0] * to[1] - to[0] * from[1];
      twice += cross;
      x += (from[0] + to[0]) * cross;
      y += (from[1] + to[1]) * cross;
      from = to;
    }
    area += twice;
    if (Math.abs(twice) > largest) {
      largest = Math.abs(twice);
      const height = y / (3 * twice);
      middle = { x: insideAt(ring, x / (3 * twice), height), y: height };
    }
  }
  return middle === null ? null : { area: Math.abs(area) / 2, largest: largest / 2, ...middle };
}

const longerSide = ([minX, minY, maxX, maxY]: Outline['bbox']): number =>
  Math.max(maxX - minX, maxY - minY);

/**
 * Where a district lies in its state. Null when it has no outline that can be read, when the state
 * is not one of the table's, or when the district does not lie in that state's box: across its edge,
 * or somewhere else.
 */
export function locatePlace(state: string, outline: Outline | null): LocatedPlace | null {
  const home = Object.hasOwn(STATE_BOXES, state) ? STATE_BOXES[state] : undefined;
  if (home === undefined || outline === null || !validOutline(outline.svg)) return null;
  const measured = measure(outline.svg);
  const [west, south, east, north] = home.bbox;
  const [minX, minY, maxX, maxY] = outline.bbox;
  const side = longerSide(home.bbox);
  const slack = side * EDGE;
  if (
    measured === null ||
    minX < west - slack ||
    minY < south - slack ||
    maxX > east + slack ||
    maxY > north + slack
  ) {
    return null;
  }
  const unit = side / BOX;
  const own = longerSide(outline.bbox) / BOX;
  const frame = { state, ...outlineViewBox(home.bbox) };
  if ((measured.area * own * own) / SQUARE_KM >= home.area * WHOLE_SHARE) {
    return { ...frame, kind: 'whole' };
  }
  const x = (minX - west) / unit;
  const y = (north - maxY) / unit;
  const scale = own / unit;
  return Math.sqrt(measured.largest) * scale < BOX * SMALL_SHARE
    ? { ...frame, kind: 'point', x: x + measured.x * scale, y: y + measured.y * scale }
    : { ...frame, kind: 'area', svg: outline.svg, x, y, scale };
}
