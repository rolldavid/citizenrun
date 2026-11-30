import { TILE_PLACE_MIN_ZOOM } from '@citizenrun/db';
import { MAP_LEGEND } from '@citizenrun/shared';
import type { MapMeta } from '@citizenrun/shared';
import { mapSources } from './style.ts';

/**
 * E-TILE-05's body: the tile version, the two style URLs, the six sources of L-map-style, the zoom
 * below which offices are clustered (D-051) and the legend thresholds of L-map-legend (D-204 rule 3).
 */
export function buildMapMeta(origin: string, version: string): MapMeta {
  return {
    tileVersion: version,
    styles: { light: `${origin}/map/style-light.json`, dark: `${origin}/map/style-dark.json` },
    sources: mapSources(origin, version),
    clusterBelowZoom: TILE_PLACE_MIN_ZOOM,
    // Mutable copies: MapMeta's tuples are mutable and MAP_LEGEND's readonly.
    legend: {
      opportunity: [...MAP_LEGEND.opportunity],
      ease: [...MAP_LEGEND.ease],
      payBandsCents: [...MAP_LEGEND.payBandsCents],
      deadlineDays: [...MAP_LEGEND.deadlineDays],
    },
  };
}
