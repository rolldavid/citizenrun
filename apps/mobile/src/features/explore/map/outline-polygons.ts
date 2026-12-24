// MAP-district-reveal: a district's outline as polygons, for its fill. An outline is a list of closed
// rings that does not say which of them are holes. Pure.
import { outlineToGeoJson } from '@citizenrun/shared';
import type { OutlineInput } from '@citizenrun/shared';

import type { LngLat, MapGeoJsonGeometry } from '@/platform/map';

type Ring = readonly LngLat[];
type Polygon = Extract<MapGeoJsonGeometry, { type: 'Polygon' }>;

/** Whether the point is inside the ring, by the even-odd rule. */
function inside([x, y]: LngLat, ring: Ring): boolean {
  let within = false;
  let from = ring.at(-1);
  for (const to of ring) {
    if (
      from !== undefined &&
      from[1] > y !== to[1] > y &&
      x < ((from[0] - to[0]) * (y - to[1])) / (from[1] - to[1]) + to[0]
    ) {
      within = !within;
    }
    from = to;
  }
  return within;
}

/**
 * One polygon for each ring that is ground, with the rings that are holes in it. A ring inside an odd
 * number of others is a hole, of the innermost ring of ground around it. Empty when the outline does
 * not parse.
 */
export function outlinePolygons(outline: OutlineInput): Polygon[] {
  const rings: readonly Ring[] = outlineToGeoJson(outline)?.coordinates ?? [];
  const around = rings.map((ring, index) => {
    const [point] = ring;
    return point === undefined
      ? []
      : rings.flatMap((other, at) => (at !== index && inside(point, other) ? [at] : []));
  });
  const depth = (index: number): number => around[index]?.length ?? 0;
  return rings.flatMap((ring, index) => {
    if (depth(index) % 2 === 1) return [];
    const holes = rings.filter(
      (_, at) => depth(at) === depth(index) + 1 && around[at]?.includes(index) === true,
    );
    return [{ type: 'Polygon' as const, coordinates: [ring, ...holes] }];
  });
}
