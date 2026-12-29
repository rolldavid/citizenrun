import { REGIONS, lngLatToMercator, mercatorBoundsToLngLat } from '@citizenrun/shared';
import type { Level } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import type { LngLatBounds } from '@/platform/map';
import { motion } from '@/ui/motion';

import { boundsAtMaxZoom, firstOpenFlight, homeBounds, openingView, sameView } from './home-bounds';
import { AUTO_MAX_ZOOM } from './map-constants';
import type { MapViewerDistrict, OutlineInput } from './office-map.types';

// The motion entry loads Reanimated, which a test without a DOM cannot import. The helper reads only
// the duration tokens.
vi.mock('@/ui/motion', async () => {
  const { motion: tokens } = await import('@citizenrun/shared');
  return { motion: tokens };
});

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

    // The flight of the first open fits that box and nothing closer.
    const boxA: readonly [number, number, number, number] = [
      -8_910_000, 4_225_000, -8_890_000, 4_245_000,
    ];
    const boxB: readonly [number, number, number, number] = [
      -8_905_000, 4_230_000, -8_880_000, 4_236_000,
    ];
    const exactA: MapViewerDistrict = { ...LOCAL_A, outline: { svg: SQUARE, bbox: boxA } };
    const exactB: MapViewerDistrict = { ...LOCAL_B, outline: { svg: SQUARE, bbox: boxB } };
    const home = homeBounds([exactA, exactB, COUNTY], ME_BBOX);
    if (home === null) throw new Error('No home area.');
    const padding = { top: 68, right: 12, bottom: 200, left: 12 };
    const flight = firstOpenFlight(home, padding);
    const union = mercatorBoundsToLngLat([-8_910_000, 4_225_000, -8_880_000, 4_245_000]);
    flight.bounds.forEach((edge, index) => {
      expect(Math.abs(edge - (union[index] ?? Number.NaN))).toBeLessThan(1e-9);
    });
    expect(flight.opts.maxZoom).toBe(AUTO_MAX_ZOOM);
    expect(flight.opts.maxZoom).toBe(12);
    expect(flight.opts.durationMs).toBe(motion.duration.cameraFly);
    expect(flight.opts.durationMs).toBe(1200);
    expect(flight.opts.padding).toBe(padding);
  });

  it('first-open target falls back to the county, then to the location box', () => {
    const approximate = viewer(14, 'local', [-80, 34, -79.9, 34.1], false);
    const fromCounty = homeBounds([approximate, COUNTY], ME_BBOX);
    expect(fromCounty).toEqual(boxOf(COUNTY));
    if (fromCounty === null) throw new Error('No home area.');
    expect(firstOpenFlight(fromCounty, ZERO).bounds).toEqual(boxOf(COUNTY));

    const fromLocation = homeBounds([], ME_BBOX);
    expect(fromLocation).toBe(ME_BBOX);
    if (fromLocation === null) throw new Error('No home area.');
    expect(firstOpenFlight(fromLocation, ZERO).bounds).toBe(ME_BBOX);

    // With neither there is no home area, so no flight is built.
    expect(homeBounds([], null)).toBeNull();
  });

  it('an automatic flight never asks for a zoom above 12, even for a tiny district', () => {
    const [cx, cy] = lngLatToMercator([-78.64, 35.78]);
    // 50 metres square.
    const tiny: MapViewerDistrict = {
      ...LOCAL_A,
      outline: { svg: SQUARE, bbox: [cx - 25, cy - 25, cx + 25, cy + 25] },
    };
    const home = homeBounds([tiny], null);
    if (home === null) throw new Error('No home area.');
    expect(fittedZoom(home, PHONE)).toBeGreaterThan(12);
    const flight = firstOpenFlight(home, ZERO);
    // The library caps the zoom; the helper neither widens the box nor aims at a point.
    expect(flight.opts.maxZoom).toBe(12);
    expect(flight.bounds).toEqual(boxOf(tiny));
    expect(flight.bounds[0]).toBeLessThan(flight.bounds[2]);
    expect(flight.bounds[1]).toBeLessThan(flight.bounds[3]);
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

describe('openingView', () => {
  const PADDING = { top: 68, right: 12, bottom: 200, left: 12 };

  it('opens on the home area, else on the region, inside the padding', () => {
    const home = boxOf(LOCAL_A);
    const base = { last: null, area: 'lower48' as const, size: PHONE, padding: PADDING };
    expect(openingView({ ...base, home })).toEqual({
      bounds: boundsAtMaxZoom(home, PHONE, PADDING, 12),
      padding: PADDING,
    });
    const region = openingView({ ...base, home: null, area: 'hawaii' });
    expect(region.bounds).toBe(REGIONS.hawaii.fit);
    expect(region.padding).toBe(PADDING);
  });

  it('opens again on the same centre and zoom, whatever the controls cover', () => {
    // Zoom 9 in a map of 390 by 844, written out in EPSG:3857 metres.
    const metres = 40_075_016.68557849 / (512 * 2 ** 9);
    const [cx, cy] = lngLatToMercator([-78.64, 35.78]);
    const viewOf = (size: { width: number; height: number }): LngLatBounds =>
      mercatorBoundsToLngLat([
        cx - (size.width / 2) * metres,
        cy - (size.height / 2) * metres,
        cx + (size.width / 2) * metres,
        cy + (size.height / 2) * metres,
      ]);
    const last = { bounds: viewOf(PHONE), zoom: 9 };
    // A shorter map, as under a browser's address bar, and one turned on its side keep the zoom too.
    for (const size of [PHONE, { width: 390, height: 700 }, { width: 844, height: 390 }]) {
      const view = openingView({
        last,
        home: boxOf(LOCAL_A),
        area: 'lower48',
        size,
        padding: PADDING,
      });
      expect(view.padding).toEqual(ZERO);
      viewOf(size).forEach((edge, index) => {
        expect(view.bounds[index]).toBeCloseTo(edge, 9);
      });
      expect(fittedZoom(view.bounds, size)).toBeCloseTo(9, 9);
    }
    expect(sameView(last, { width: 0, height: 0 })).toEqual({ bounds: last.bounds, padding: ZERO });
  });

  it('opens again on the whole country, fitted anew where the map has another width', () => {
    const base = { home: boxOf(LOCAL_A), area: 'lower48' as const, padding: PADDING };
    const { bounds } = sameView({ bounds: REGIONS.lower48.fit, zoom: 2.15 }, PHONE);
    const last = { bounds, zoom: 2.15 };
    expect(openingView({ ...base, last, size: { ...PHONE, height: 700 } }).padding).toEqual(ZERO);
    const wide = { width: 1240, height: 700 };
    expect(openingView({ ...base, last, size: wide })).toEqual({
      bounds: REGIONS.lower48.fit,
      padding: PADDING,
    });
    // From the first zoom of the tiles on, a view is where it was, on every map.
    const closer = { ...last, zoom: 3 };
    expect(openingView({ ...base, last: closer, size: wide })).toEqual(sameView(closer, wide));
  });

  it('opens again on the whole country where a map too low for it had to cut it', () => {
    const base = { home: null, area: 'lower48' as const, padding: PADDING };
    const low = { width: 740, height: 360 };
    const last = { ...sameView({ bounds: REGIONS.lower48.fit, zoom: 3 }, low), zoom: 3 };
    const tall = { width: 360, height: 740 };
    expect(openingView({ ...base, last: { ...last, country: true }, size: tall })).toEqual({
      bounds: REGIONS.lower48.fit,
      padding: PADDING,
    });
    expect(openingView({ ...base, last, size: tall }).padding).toEqual(ZERO);
    // On the same map it is where it was.
    expect(openingView({ ...base, last: { ...last, country: true }, size: low }).padding).toEqual(
      ZERO,
    );
  });

  it('keeps a view across the antimeridian in one piece', () => {
    const view = sameView({ bounds: [170, 50, -170, 60], zoom: 5 }, PHONE);
    expect((view.bounds[0] + view.bounds[2]) / 2).toBeCloseTo(180, 9);
    expect(view.bounds[0]).toBeLessThan(view.bounds[2]);
    expect(fittedZoom(view.bounds, PHONE)).toBeCloseTo(5, 9);
  });
});
