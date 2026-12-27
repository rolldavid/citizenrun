// MAP-selection: the way a person came down to a place, so that one press takes them back up. Pure.
// Views are kept in memory with the visit and are sent nowhere (MAP-privacy).
import type { MapSelection, MapViewport } from './office-map.types';

/** What was chosen, and what the map showed, when a smaller place was chosen; a null selection is the map with nothing chosen. */
export type TrailStep = {
  selection: MapSelection | null;
  /** Null for a place that was left before the map had shown it. */
  view: MapViewport | null;
  /** The filters its number on the map was counted under; null where no number said anything. */
  toldUnder: string | null;
};
export type Trail = readonly TrailStep[];

export const NO_TRAIL: Trail = [];

/** The kinds of place that lie in one another, by size; anything else is smaller than all of them. */
const RANKS: Readonly<Record<string, number>> = { state: 3, county: 2, city: 1, township: 1 };

function rankOf(selection: MapSelection): number {
  if (selection.kind !== 'district' || selection.districtKind === null) return 0;
  return RANKS[selection.districtKind] ?? 0;
}

/**
 * The trail once `next` is chosen. A smaller place adds a step back to the larger one it was chosen
 * from; a place of the same size or larger takes the last one's place, and the way back stays as it was.
 */
export function trailAfter(trail: Trail, now: TrailStep, next: MapSelection): Trail {
  const { selection } = now;
  if (selection === null) return [now];
  if (selection.districtId === next.districtId) return trail;
  if (rankOf(selection) > rankOf(next)) return [...trail, now];
  const kept = trail.findLastIndex(
    (step) => step.selection === null || rankOf(step.selection) > rankOf(next),
  );
  return trail.slice(0, kept + 1);
}

/** The name of the place one step back; null where that step is the map with nothing chosen. */
export function backTo(trail: Trail): string | null {
  const step = trail.at(-1)?.selection ?? null;
  return step?.kind === 'district' ? step.name : null;
}
