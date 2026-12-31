// SCR-onboarding-reveal: the reveal's view-model from the E-ME-13 answer held in memory and E-TILE-05.
// Pure: no React, no clock, no network.
import { outlineBoxArea } from '@citizenrun/shared';
import type { Level, LocationResult, MapMeta } from '@citizenrun/shared';

import { toMapViewerDistricts } from '@/features/explore';
import type { MapViewerDistrict } from '@/features/explore';

import type { DistrictRevealViewModel, RevealRow } from './reveal.types';

/** Where two districts of the same size fall: the level closest to home first (MAP-district-reveal). */
export const REVEAL_LEVEL_ORDER: readonly Level[] = [
  'local',
  'county',
  'special',
  'state',
  'federal',
];

/** Code-unit order, so the result is the same in every locale (MAP-district-reveal). */
function compareNames(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function compareLevelThenName(a: MapViewerDistrict, b: MapViewerDistrict): number {
  return (
    REVEAL_LEVEL_ORDER.indexOf(a.level) - REVEAL_LEVEL_ORDER.indexOf(b.level) ||
    compareNames(a.name, b.name)
  );
}

/** The exact districts the reveal draws: those with an outline. An approximate one is never drawn. */
function drawnDistricts(result: LocationResult): MapViewerDistrict[] {
  return toMapViewerDistricts(result.districts).filter(
    (district) => district.exact && district.outline !== null,
  );
}

function toRow(district: MapViewerDistrict): RevealRow {
  return { id: district.districtId, name: district.name, level: district.level };
}

/**
 * The reveal's rows: the outlined exact districts smallest box first, ties by level and then name;
 * then the exact districts without an outline, by level and then name. Approximate districts are not rows.
 */
export function revealRows(result: LocationResult): DistrictRevealViewModel['rows'] {
  const exact = toMapViewerDistricts(result.districts).filter((district) => district.exact);
  const outlined = exact
    .flatMap((district) =>
      district.outline === null ? [] : [{ district, area: outlineBoxArea(district.outline.bbox) }],
    )
    .sort((a, b) => a.area - b.area || compareLevelThenName(a.district, b.district))
    .map(({ district }) => district);
  const plain = exact.filter((district) => district.outline === null).sort(compareLevelThenName);
  return [...outlined, ...plain].map(toRow);
}

/** A style URL with the tile version, as the map loads it (MAP-office-map's style URL rule). */
function versioned(styleUrl: string, tileVersion: string): string {
  return `${styleUrl}?v=${tileVersion}`;
}

/** The map part of the reveal: the style of each theme with the tile version, null until MapMeta loads. */
export function revealMap(meta: {
  status: 'loading' | 'ready' | 'error';
  data: MapMeta | null;
}): DistrictRevealViewModel['map'] {
  const { data } = meta;
  return {
    status: meta.status,
    styleUrl: data === null ? null : versioned(data.styles.light, data.tileVersion),
    styleUrlDark: data === null ? null : versioned(data.styles.dark, data.tileVersion),
    sources: data === null ? [] : data.sources,
  };
}

/** SCR-onboarding-reveal's view-model. The counts are the answer's own; the map never computes one. */
export function buildDistrictReveal(
  result: LocationResult,
  meta: { status: 'loading' | 'ready' | 'error'; data: MapMeta | null },
  onDone: () => void,
): DistrictRevealViewModel {
  return {
    districts: drawnDistricts(result),
    rows: revealRows(result),
    exactDistrictCount: result.exactDistrictCount,
    officeCount: result.officeCount,
    mayInclude: toMapViewerDistricts(result.districts.filter((item) => item.approximate)).map(
      toRow,
    ),
    precision: result.me.location.precision === 'approx' ? 'approx' : 'exact',
    map: revealMap(meta),
    sequence: true,
    onDone,
  };
}
