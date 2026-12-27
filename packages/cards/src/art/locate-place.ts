import { outlineViewBox, parseOutline } from '@citizenrun/shared';
import type { OfficeSummary, Outline, OutlineInput } from '@citizenrun/shared';
import { validOutline } from './district-shape.tsx';
import { STATE_BOXES } from './state-boxes.ts';

// CARD-place-locator: where a district lies in its state. A district's outline and a state's are in
// the same projection, so the one is laid in the other by their boxes alone, with no fitting. What
// cannot be placed for certain is not placed.

/** A place in its state, in the state's own units: its longer side is 1,000. */
export type LocatedPlace = {
  state: string;
  width: number;
  height: number;
  /** How small the islands of a state of islands are drawn: they are lost without a line round them. */
  islands: 'small' | 'tiny' | null;
} & (
  | /** The whole state. */
    { kind: 'whole' }
    /** Some part of it, and which is not known. */
  | { kind: 'state' }
  /** A part of it large enough to be seen: its path, with where its box starts and its scale. */
  | { kind: 'area'; svg: string; x: number; y: number; scale: number }
  /** A part too small to be seen: a point in its largest piece. */
  | { kind: 'point'; x: number; y: number }
);

/** The longer side of an outline's box, in its own units. */
const BOX = 1000;
/**
 * A district that covers this share of its state is the state: islands and bends are lost in both.
 * One of several may cover nearly all of a state, as the second of Hawaii does, so it is the state
 * only when it lacks nothing.
 */
const WHOLE_SHARE = { alone: 0.95, numbered: 0.99 } as const;
/** The name of a district that is one of several: its number, in figures or spelled out. */
const NUMBERED =
  /\d|\b(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|[a-z]+teenth|[a-z]+tieth|one|two|three|four|five|six|seven|eight|nine|ten)\b/iu;
const AT_LARGE = /\bat[\s-]large\b/iu;
/** The land of a state of small islands, and of tiny ones, is under this share of the box they lie in. */
const ISLANDS_SHARE = { small: 0.15, tiny: 0.06 } as const;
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
type Ring = readonly Point[];

/** Twice the area inside a ring, signed by the way it turns, and its middle. */
function centered(ring: Ring): { twice: number; x: number; y: number } {
  let [twice, x, y] = [0, 0, 0];
  let from = ring.at(-1) ?? [0, 0];
  for (const to of ring) {
    const cross = from[0] * to[1] - to[0] * from[1];
    twice += cross;
    x += (from[0] + to[0]) * cross;
    y += (from[1] + to[1]) * cross;
    from = to;
  }
  return { twice, x: x / (3 * twice), y: y / (3 * twice) };
}

/** A point of the land at the height of `y`: `x` when that is on it, else the middle of its widest stretch. */
function onLand(rings: readonly Ring[], x: number, y: number): number {
  const edges: number[] = [];
  for (const ring of rings) {
    let from = ring.at(-1) ?? [0, 0];
    for (const to of ring) {
      if (from[1] > y !== to[1] > y) {
        edges.push(from[0] + ((y - from[1]) * (to[0] - from[0])) / (to[1] - from[1]));
      }
      from = to;
    }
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

type Home = (typeof STATE_BOXES)[string];

function frameOf(
  state: string,
  { bbox, area }: Home,
): Pick<LocatedPlace, 'state' | 'width' | 'height' | 'islands'> {
  const [west, south, east, north] = bbox;
  const box = ((east - west) * (north - south)) / SQUARE_KM;
  const land = area / box;
  const islands = land < ISLANDS_SHARE.tiny ? 'tiny' : land < ISLANDS_SHARE.small ? 'small' : null;
  return { state, ...outlineViewBox(bbox), islands };
}

const longerSide = ([minX, minY, maxX, maxY]: Outline['bbox']): number =>
  Math.max(maxX - minX, maxY - minY);

const pathOf = (rings: readonly Ring[]): string =>
  rings.map((ring) => `M${ring.map(([x, y]) => `${String(x)} ${String(y)}`).join('L')}Z`).join('');

/** Whether a seat is one of several of its state: not a seat of the U.S. Senate, nor one at large. */
function isNumbered(name: string, officeTypeId: string | undefined): boolean {
  return officeTypeId !== 'us-senate' && !AT_LARGE.test(name) && NUMBERED.test(name);
}

/** A state on its own, for a district whose place in it is not known; null for a code that is none. */
export function stateAlone(state: string): LocatedPlace | null {
  const home = Object.hasOwn(STATE_BOXES, state) ? STATE_BOXES[state] : undefined;
  return home === undefined ? null : { ...frameOf(state, home), kind: 'state' };
}

/**
 * Where an office's district lies in its state. Null when its own lines are not known or cannot be
 * read, when the state is not one of the table's, or when the largest piece of the district does not
 * lie in that state's box: across its edge, or somewhere else. Far islands that the table leaves out
 * are left out of the district too.
 */
export function locatePlace({
  state,
  district,
  outline,
  officeTypeId,
}: {
  state: string;
  /** The kind of seat, where it is known. */
  officeTypeId?: string;
  outline: OutlineInput | null;
  district: Pick<OfficeSummary['district'], 'name' | 'geometryQuality'>;
}): LocatedPlace | null {
  const home = Object.hasOwn(STATE_BOXES, state) ? STATE_BOXES[state] : undefined;
  if (home === undefined || outline === null || district.geometryQuality !== 'exact') return null;
  const rings = validOutline(outline.svg) ? (parseOutline(outline.svg) ?? []) : [];
  const [west, , , north] = home.bbox;
  const [minX, , , maxY] = outline.bbox;
  const side = longerSide(home.bbox);
  const unit = side / BOX;
  const scale = longerSide(outline.bbox) / side;
  const left = (minX - west) / unit;
  const top = (north - maxY) / unit;
  const { width, height } = outlineViewBox(home.bbox);
  const slack = BOX * EDGE;
  const inState = (ring: Ring): boolean =>
    ring.every(([px, py]) => {
      const [x, y] = [left + px * scale, top + py * scale];
      return x >= -slack && y >= -slack && x <= width + slack && y <= height + slack;
    });
  const pieces = rings.map((ring) => ({ ring, ...centered(ring) }));
  const [largest] = [...pieces].sort((a, b) => Math.abs(b.twice) - Math.abs(a.twice));
  if (largest === undefined || largest.twice === 0 || !inState(largest.ring)) return null;
  const kept = pieces.filter(({ ring }) => inState(ring));
  const land = kept.map(({ ring }) => ring);
  const metres = scale * unit;
  const area = (Math.abs(kept.reduce((sum, { twice }) => sum + twice, 0)) / 2) * metres * metres;
  const frame = frameOf(state, home);
  const share = area / SQUARE_KM / home.area;
  const numbered = isNumbered(district.name, officeTypeId);
  if (share >= (numbered ? WHOLE_SHARE.numbered : WHOLE_SHARE.alone)) {
    return { ...frame, kind: 'whole' };
  }
  return Math.sqrt(Math.abs(largest.twice) / 2) * scale < BOX * SMALL_SHARE
    ? {
        ...frame,
        kind: 'point',
        x: left + onLand(land, largest.x, largest.y) * scale,
        y: top + largest.y * scale,
      }
    : {
        ...frame,
        kind: 'area',
        svg: land.length === rings.length ? outline.svg : pathOf(land),
        x: left,
        y: top,
        scale,
      };
}
