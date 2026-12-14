import type { MultiPolygonCoords } from './geometry.ts';

type Position = readonly [number, number];

/**
 * A made-up district whose ring runs out to a thin sliver and back: at its tip the outgoing and
 * the returning edge lie about 5e-8 degrees apart, less than the seven-place rounding step of
 * mapshaper's output, so rounding every vertex makes the returning edge cross the outgoing one.
 * The ring itself is valid.
 */
export const SLIVER_RING: readonly Position[] = [
  [-0.7818806352023, 0.2620942123792],
  [-0.7819856356233, 0.2620432126851],
  [-0.7820746361209, 0.2619882127914],
  [-0.7820746906184, 0.2619881701014],
  [-0.7820003988327, 0.2620340610346],
  [-0.7818953769935, 0.2620850458767],
  [-0.7, 0.2],
  [-0.6, 0.2],
  [-0.6, 0.35],
  [-0.78, 0.35],
  [-0.7818806352023, 0.2620942123792],
];

/** The sliver district as a one-feature GeoJSON layer with `GEOID` and `NAMELSAD`. */
export function sliverLayer(): object {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { GEOID: '99009', NAMELSAD: 'Fixture Sliver District' },
        geometry: { type: 'Polygon', coordinates: [SLIVER_RING] },
      },
    ],
  };
}

/** Each coordinate rounded to seven decimal places, with nothing else changed. */
export function roundedToSevenPlaces(coords: MultiPolygonCoords): MultiPolygonCoords {
  const round = (value: number) => Math.round(value * 1e7) / 1e7;
  return coords.map((polygon) =>
    polygon.map((ring) => ring.map(([lng, lat]): Position => [round(lng), round(lat)])),
  );
}
