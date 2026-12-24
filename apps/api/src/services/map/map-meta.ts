import { TILE_PLACE_MIN_ZOOM } from '@citizenrun/db';
import { MAP_LEGEND } from '@citizenrun/shared';
import type { MapMeta, TileFilterKeys } from '@citizenrun/shared';
import { mapSources } from './style.ts';

/**
 * E-TILE-05's body: the tile version, the style URLs, the sources of L-map-style, the zoom
 * below which offices are clustered (D-051) and the legend thresholds of L-map-legend (D-204 rule 3).
 */
export function buildMapMeta(
  origin: string,
  version: string,
  filterKeys: TileFilterKeys | null = null,
): MapMeta {
  return {
    tileVersion: version,
    styles: { light: `${origin}/map/style-light.json`, dark: `${origin}/map/style-dark.json` },
    // A version made before the labels existed keeps the base map's own place names.
    ...(filterKeys === null
      ? {}
      : {
          baseStyles: {
            light: `${origin}/map/base-light.json`,
            dark: `${origin}/map/base-dark.json`,
          },
          filterKeys,
        }),
    sources: mapSources(origin, version, filterKeys !== null),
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
