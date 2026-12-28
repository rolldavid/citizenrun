// What lies over the map, as boxes the numbers and the names are placed clear of: the controls, the
// sheet and the map's own edges. A symbol keeps clear of every one placed before it, so a box that
// nobody sees is all it takes, on both map libraries. Pure.
import { lngLatToMercator, mercatorToLngLat } from '@citizenrun/shared';

import type { LngLatBounds, MapFeatureCollection, MapGeoJsonFeature } from '@/platform/map';
import { mapStyle } from '@/ui/tokens';

/** A part of the map's box, in points from its top left corner. */
export type CoverRect = { x: number; y: number; width: number; height: number };
type Size = { width: number; height: number };
type Box = { x: number; y: number; side: number };

/** The side of the sprite's square with the room round it, which is what the library keeps clear. */
const IMAGE_SIDE = 36;

/** Squares that fill a rectangle, each inside it. */
function filling({ x, y, width, height }: CoverRect): Box[] {
  const side = Math.min(width, height);
  if (side <= 0) return [];
  const along = Math.max(width, height);
  const count = Math.ceil(along / side);
  const step = count === 1 ? 0 : (along - side) / (count - 1);
  return Array.from({ length: count }, (_, at) => ({
    x: x + side / 2 + (width >= height ? at * step : 0),
    y: y + side / 2 + (width >= height ? 0 : at * step),
    side,
  }));
}

/** Squares on a line, nearer to one another than the smallest number is wide. */
function lining(from: number, to: number, at: (along: number) => { x: number; y: number }): Box[] {
  const length = to - from;
  if (length <= 0) return [];
  const count = Math.ceil(length / mapStyle.edgeStep) + 1;
  return Array.from({ length: count }, (_, index) => ({
    ...at(from + (length * index) / (count - 1)),
    side: mapStyle.edgeRoom,
  }));
}

/**
 * The boxes for a view: over each control, and along the frame, which is what of the map the sheet
 * and a phone's rows of controls leave to be seen.
 */
export function coverOf(
  view: LngLatBounds,
  size: Size,
  frame: { top: number; bottom: number },
  controls: readonly CoverRect[],
): MapFeatureCollection {
  const [west, south] = lngLatToMercator([view[0], view[1]]);
  // A view across the date line ends on the next turn of the globe.
  const [east, north] = lngLatToMercator([view[2] < view[0] ? view[2] + 360 : view[2], view[3]]);
  const top = Math.max(0, frame.top);
  const bottom = size.height - Math.max(0, frame.bottom);
  // A hair inside the map: a tile that is not in view is not placed.
  const last = { x: size.width - 1, y: Math.min(bottom, size.height - 1) };
  const boxes = [
    ...controls.flatMap(filling),
    ...lining(0, size.width, (x) => ({ x: Math.min(Math.max(x, 1), last.x), y: Math.max(top, 1) })),
    ...lining(0, size.width, (x) => ({ x: Math.min(Math.max(x, 1), last.x), y: last.y })),
    ...lining(top, bottom, (y) => ({ x: 1, y: Math.min(Math.max(y, 1), last.y) })),
    ...lining(top, bottom, (y) => ({ x: last.x, y: Math.min(Math.max(y, 1), last.y) })),
  ];
  const features = boxes.map(({ x, y, side }): MapGeoJsonFeature => ({
    type: 'Feature',
    id: null,
    geometry: {
      type: 'Point',
      coordinates: mercatorToLngLat([
        west + ((east - west) * x) / size.width,
        north - ((north - south) * y) / size.height,
      ]),
    },
    properties: { size: side / IMAGE_SIDE, opacity: 0 },
  }));
  return { type: 'FeatureCollection', features };
}
