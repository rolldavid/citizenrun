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

/**
 * A made-up district whose edge has a notch narrower than the rounding step: the vertex before the
 * notch's tip and the one after it lie less than 1e-7 degrees apart, on either side of one grid
 * point, so rounding every vertex sends both to that point and the notch becomes a spike of zero
 * width that runs out and back along one segment. No two segments cross, so mapshaper's
 * `fix-geometry` leaves the spike. The ring itself is valid.
 */
export const NOTCH_RING: readonly Position[] = [
  [-0.7, 0.2],
  [-0.6, 0.2],
  [-0.6, 0.35],
  [-0.78, 0.35],
  [-0.779999997, 0.299999997],
  [-0.77999987, 0.29999993],
  [-0.780000003, 0.299999996],
  [-0.7, 0.2],
];

/**
 * A made-up district of two parts whose facing edges lie 4e-8 degrees apart: rounding every vertex
 * moves both edges onto one grid line, so the parts share an edge. No two segments cross, so
 * `fix-geometry` leaves them. The shape itself is valid.
 */
export const SPLIT_PARTS: MultiPolygonCoords = [
  [
    [
      [-0.7, 0.5],
      [-0.65, 0.5],
      [-0.65, 0.6],
      [-0.7, 0.6],
      [-0.7, 0.5],
    ],
  ],
  [
    [
      [-0.64999996, 0.5],
      [-0.6, 0.5],
      [-0.6, 0.6],
      [-0.64999996, 0.6],
      [-0.64999996, 0.5],
    ],
  ],
];

/** The notch and split-parts districts as a two-feature GeoJSON layer with `GEOID` and `NAMELSAD`. */
export function roundingLayer(): object {
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { GEOID: '99011', NAMELSAD: 'Fixture Notch District' },
        geometry: { type: 'Polygon', coordinates: [NOTCH_RING] },
      },
      {
        type: 'Feature',
        properties: { GEOID: '99012', NAMELSAD: 'Fixture Split District' },
        geometry: { type: 'MultiPolygon', coordinates: SPLIT_PARTS },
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
