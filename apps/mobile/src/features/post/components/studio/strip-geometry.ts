import { size, space } from '@/ui/tokens';

/** The room between two thumbnails. */
export const GAP = space.x2;
/** How near an end of the row a carried slide makes it scroll, and the points a second it reaches. */
const EDGE = size.target;
export const EDGE_SPEED = 600;

/** The points a second a row `width` wide scrolls for a finger `x` across it: faster nearer an end. */
export function edgeSpeed(x: number, width: number): number {
  'worklet';
  // On a narrow row the two ends leave a middle between them.
  const zone = Math.min(EDGE, width / 3);
  if (zone <= 0) return 0;
  const before = Math.min(Math.max(zone - x, 0), zone);
  const after = Math.min(Math.max(x - (width - zone), 0), zone);
  return ((after - before) / zone) * EDGE_SPEED;
}

export type Cell = { width: number; height: number };

/** Where the thumbnail in a place stands. */
export function cellAt(place: number, perRow: number, cell: Cell): { x: number; y: number } {
  return {
    x: (place % perRow) * (cell.width + GAP),
    y: Math.floor(place / perRow) * (cell.height + GAP),
  };
}

/** How wide `count` thumbnails stand. */
export function widthOf(count: number, perRow: number, cell: Cell): number {
  const across = Math.min(count, perRow);
  return across * cell.width + (across - 1) * GAP;
}

/** The place nearest to a point of the strip, among `count`. */
export function placeNear(
  point: { x: number; y: number },
  count: number,
  perRow: number,
  cell: Cell,
): number {
  let nearest = 0;
  let least = Number.POSITIVE_INFINITY;
  for (let place = 0; place < count; place += 1) {
    const at = cellAt(place, perRow, cell);
    const away = Math.hypot(point.x - (at.x + cell.width / 2), point.y - (at.y + cell.height / 2));
    if (away < least) {
      least = away;
      nearest = place;
    }
  }
  return nearest;
}

/** The order with one item moved to another place. */
export function movedTo<Item>(items: readonly Item[], from: number, to: number): Item[] {
  const rest = items.filter((_, index) => index !== from);
  const item = items[from];
  return item === undefined ? rest : [...rest.slice(0, to), item, ...rest.slice(to)];
}
