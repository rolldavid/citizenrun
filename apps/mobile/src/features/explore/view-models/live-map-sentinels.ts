// SCR-explore: sentinel values a capture fixture carries in place of the running stack's map data.
// The dev wrapper sees a sentinel version and draws the stack's own MapMeta, Coverage and office
// types in its place. Neither version matches E-TILE-01's pattern (6 to 24 characters), so no real
// tile version is ever taken for one.
import { MAP_LEGEND } from '@citizenrun/shared';
import type { Coverage, MapMeta } from '@citizenrun/shared';

/** Draw the running stack's map. */
export const FIXTURE_LIVE_MAP_VERSION = 'live';

/** Draw the running stack's map with a style that does not exist, so the map reports an error. */
export const FIXTURE_BROKEN_MAP_VERSION = 'broken';

/** A style address that is never fetched: the dev wrapper replaces it before the map mounts. */
export { FIXTURE_LIVE_STYLE_URL } from '@/lib/view-models/__fixtures__/district-map';

function sentinelMeta(tileVersion: string): MapMeta {
  return {
    tileVersion,
    styles: { light: '', dark: '' },
    sources: [],
    clusterBelowZoom: 13,
    legend: {
      opportunity: [...MAP_LEGEND.opportunity],
      ease: [...MAP_LEGEND.ease],
      payBandsCents: [...MAP_LEGEND.payBandsCents],
      deadlineDays: [...MAP_LEGEND.deadlineDays],
    },
  };
}

export const FIXTURE_LIVE_MAP_META: MapMeta = sentinelMeta(FIXTURE_LIVE_MAP_VERSION);

export const FIXTURE_BROKEN_MAP_META: MapMeta = sentinelMeta(FIXTURE_BROKEN_MAP_VERSION);

export const FIXTURE_LIVE_COVERAGE: Coverage = { states: [], areas: ['lower48'] };
