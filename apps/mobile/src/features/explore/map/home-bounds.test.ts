import { REGIONS, lngLatToMercator, mercatorBoundsToLngLat } from '@citizenrun/shared';
import type { Level } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import type { LngLatBounds } from '@/platform/map';

import { boundsAtMaxZoom, homeBounds, initialBounds } from './home-bounds';
import type { MapViewerDistrict, OutlineInput } from './office-map.types';

const SQUARE = 'M0 0 L1000 0 L1000 1000 L0 1000 Z';
const ZERO = { top: 0, right: 0, bottom: 0, left: 0 };
const PHONE = { width: 390, height: 844 };

/** An outline whose bbox is the given box in degrees, written in EPSG:3857 metres. */
function outlineOf([west, south, east, north]: LngLatBounds): OutlineInput {
  const [minX, minY] = lngLatToMercator([west, south]);
  const [maxX, maxY] = lngLatToMercator([east, north]);
  return { svg: SQUARE, bbox: [minX, minY, maxX, maxY] };
}

function viewer(
  tileId: number,
  level: Level,
  box: LngLatBounds | null,
  exact = true,
): MapViewerDistrict {
  return {
    districtId: `fixture-district-${String(tileId)}`,
    tileId,
    name: `Fixture district ${String(tileId)}`,
    level,
    exact,
    outline: box === null ? null : outlineOf(box),
    labelPoint: null,
  };
}

function boxOf(district: MapViewerDistrict): LngLatBounds {
  if (district.outline === null) throw new Error('No outline.');
  return mercatorBoundsToLngLat(district.outline.bbox);
}

/** The fitted zoom of MAP-first-open's formula, written out here. */
function fittedZoom(bounds: LngLatBounds, size: { width: number; height: number }): number {
  const [west, south, east, north] = bounds;
  const x = (lng: number) => (lng + 180) / 360;
  const y = (lat: number) =>
    (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2;
  const dx = x(east) - x(west);
  const dy = y(south) - y(north);
  return Math.min(Math.log2(size.width / (512 * dx)), Math.log2(size.height / (512 * dy)));
}

function mercatorCentre([west, south, east, north]: LngLatBounds): readonly [number, number] {
  const [x0, y0] = lngLatToMercator([west, south]);
  const [x1, y1] = lngLatToMercator([east, north]);
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}

const LOCAL_A = viewer(11, 'local', [-78.7, 35.75, -78.6, 35.82]);
const LOCAL_B = viewer(12, 'local', [-78.65, 35.7, -78.55, 35.8]);
const COUNTY = viewer(13, 'county', [-79.0, 35.5, -78.2, 36.1]);
const ME_BBOX: LngLatBounds = [-84.3, 33.8, -75.4, 36.6];

describe('homeBounds', () => {
  it('homeBounds', () => {
    expect(homeBounds([COUNTY, LOCAL_A], ME_BBOX)).toEqual(boxOf(LOCAL_A));
    expect(homeBounds([COUNTY], ME_BBOX)).toEqual(boxOf(COUNTY));
    expect(homeBounds([], ME_BBOX)).toEqual(ME_BBOX);
    expect(homeBounds([], null)).toBeNull();
    const approximate = viewer(14, 'local', [-80, 34, -79.9, 34.1], false);
    expect(homeBounds([approximate, COUNTY], null)).toEqual(boxOf(COUNTY));
    const noOutline = viewer(15, 'local', null);
    expect(homeBounds([noOutline, COUNTY], null)).toEqual(boxOf(COUNTY));
    expect(homeBounds([approximate, noOutline], null)).toBeNull();
  });

  it('first-open target is the districts’ bounding box', () => {
    const a = boxOf(LOCAL_A);
    const b = boxOf(LOCAL_B);
    expect(homeBounds([LOCAL_A, LOCAL_B, COUNTY], ME_BBOX)).toEqual([
      Math.min(a[0], b[0]),
      Math.min(a[1], b[1]),
      Math.max(a[2], b[2]),
      Math.max(a[3], b[3]),
    ]);
  });
});

describe('boundsAtMaxZoom', () => {
  it('automatic cameras stop at zoom 12', () => {
    const [cx, cy] = lngLatToMercator([-78.64, 35.78]);
    const tiny = mercatorBoundsToLngLat([cx - 100, cy - 100, cx + 100, cy + 100]);
    expect(fittedZoom(tiny, PHONE)).toBeGreaterThan(12);
    const widened = boundsAtMaxZoom(tiny, PHONE, ZERO, 12);
    expect(Math.abs(fittedZoom(widened, PHONE) - 12)).toBeLessThan(1e-9);
    const [wx, wy] = mercatorCentre(widened);
    expect(wx).toBeCloseTo(cx, 6);
    expect(wy).toBeCloseTo(cy, 6);

    expect(boundsAtMaxZoom(ME_BBOX, PHONE, ZERO, 12)).toBe(ME_BBOX);
    expect(boundsAtMaxZoom(tiny, { width: 0, height: 844 }, ZERO, 12)).toBe(tiny);
  });

  it('measures the free area inside the padding', () => {
    const padding = { top: 68, right: 12, bottom: 200, left: 12 };
    const [cx, cy] = lngLatToMercator([-78.64, 35.78]);
    const tiny = mercatorBoundsToLngLat([cx - 100, cy - 100, cx + 100, cy + 100]);
    const widened = boundsAtMaxZoom(tiny, PHONE, padding, 12);
    const free = { width: 390 - 24, height: 844 - 268 };
    expect(Math.abs(fittedZoom(widened, free) - 12)).toBeLessThan(1e-9);
    expect(boundsAtMaxZoom(tiny, PHONE, { ...padding, top: 700 }, 12)).toBe(tiny);
  });
});

describe('initialBounds', () => {
  it('initial bounds', () => {
    const home = boxOf(LOCAL_A);
    const session = { bounds: [-79, 35, -78, 36] as const, zoom: 9, area: 'lower48' as const };
    const base = { home, area: 'lower48' as const, size: PHONE, padding: ZERO };
    expect(initialBounds({ ...base, session })).toBe(session.bounds);
    expect(initialBounds({ ...base, session: null })).toEqual(
      boundsAtMaxZoom(home, PHONE, ZERO, 12),
    );
    expect(initialBounds({ ...base, session: null, home: null, area: 'hawaii' })).toBe(
      REGIONS.hawaii.fit,
    );
  });
});
