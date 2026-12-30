// The list's data block holds every district's outline, more than half of the page's weight, and a
// card draws it as a small part of its state. The block gets each outline with as few points as that
// picture needs: nothing in it moves by more than a two-thousandth of the state's longer side.
import { locatePlace } from '@citizenrun/cards';
import { parseOutline } from '@citizenrun/shared';
import type { OfficeSummary } from '@citizenrun/shared';
import type { ExploreFirstPage } from './explore-first.ts';

type Point = readonly [x: number, y: number];

/** How far a line may move in the picture of the state, whose longer side is 1,000 units. */
const MOVED = 0.5;
/** How far it may move in the outline's own units, the coarsest first. */
const TOLERANCES = [32, 16, 8, 4, 2] as const;

function distance([x, y]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const along =
    length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length));
  return Math.hypot(x - ax - along * dx, y - ay - along * dy);
}

/** The points of a line that no other point of it stands farther from than `tolerance`. */
function thinned(line: readonly Point[], tolerance: number): Point[] {
  const kept = new Set([0, line.length - 1]);
  const open: [number, number][] = [[0, line.length - 1]];
  for (let part = open.pop(); part !== undefined; part = open.pop()) {
    const [from, to] = part;
    const [start, end] = [line[from], line[to]];
    if (start === undefined || end === undefined) continue;
    let [farthest, at] = [tolerance, -1];
    for (let index = from + 1; index < to; index += 1) {
      const away = distance(line[index] ?? start, start, end);
      if (away > farthest) [farthest, at] = [away, index];
    }
    if (at >= 0) {
      kept.add(at);
      open.push([from, at], [at, to]);
    }
  }
  return line.filter((_, index) => kept.has(index));
}

/** A ring with fewer points; itself where that would leave no area. */
function thinnedRing(ring: readonly Point[], tolerance: number): readonly Point[] {
  const [first] = ring;
  if (first === undefined) return ring;
  // The point farthest from the first splits the ring in two lines with ends of their own.
  let [half, farthest] = [0, 0];
  ring.forEach(([x, y], index) => {
    const away = Math.hypot(x - first[0], y - first[1]);
    if (away > farthest) [half, farthest] = [index, away];
  });
  const there = thinned(ring.slice(0, half + 1), tolerance);
  const back = thinned([...ring.slice(half), first], tolerance);
  const less = [...there, ...back.slice(1, -1)];
  return less.length < 3 ? ring : less;
}

/** Whether both are drawn alike: the same kind of picture, with nothing in it moved visibly. */
function isAlike(office: OfficeSummary, less: OfficeSummary, tolerance: number): boolean {
  const [before, after] = [locatePlace(office), locatePlace(less)];
  if (before === null || after === null) return before === after;
  if (before.kind === 'area') {
    return after.kind === 'area' && tolerance * before.scale <= MOVED;
  }
  if (before.kind === 'point') {
    return (
      after.kind === 'point' &&
      Math.abs(after.x - before.x) <= MOVED &&
      Math.abs(after.y - before.y) <= MOVED
    );
  }
  return after.kind === before.kind;
}

/**
 * The office with the lightest outline that its card draws alike. An outline the map itself draws,
 * because its tiles do not hold the district, stays as it is.
 */
export function withLightOutline(office: OfficeSummary): OfficeSummary {
  const { outline, district } = office;
  if (outline === null || district.geometryQuality !== 'exact' || district.level === 'special') {
    return office;
  }
  const rings = parseOutline(outline.svg);
  if (rings === null) return office;
  for (const tolerance of TOLERANCES) {
    const svg = rings
      .map((ring) => thinnedRing(ring, tolerance))
      .map((ring) => `M${ring.map(([x, y]) => `${String(x)} ${String(y)}`).join('L')}Z`)
      .join('');
    const less = { ...office, outline: { ...outline, svg } };
    if (isAlike(office, less, tolerance)) return less;
  }
  return office;
}

// The light copy of a kept list, made once and written into every page until the list is read again.
const kept = new WeakMap<ExploreFirstPage, ExploreFirstPage>();

/** The first page as the data block carries it. */
export function withLightOutlines(page: ExploreFirstPage): ExploreFirstPage {
  const before = kept.get(page);
  if (before !== undefined) return before;
  const light = {
    ...page,
    items: page.items.map((item) => ({ ...item, office: withLightOutline(item.office) })),
  };
  kept.set(page, light);
  return light;
}
