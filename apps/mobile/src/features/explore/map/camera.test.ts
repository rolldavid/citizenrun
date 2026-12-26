import { describe, expect, it, vi } from 'vitest';

import {
  ALASKA_MAX_CLAMPED,
  lngLatToMercator,
  REGIONS,
  REGION_ORDER,
  WEB_MERCATOR_WORLD_M,
} from '@citizenrun/shared';

import type { LngLat, LngLatBounds } from '@/platform/map';
import { motion } from '@/ui/motion';

import {
  boundsCentre,
  boundsInside,
  cameraPadding,
  legendLift,
  noticeRoom,
  decideCameraRequest,
  isSameView,
  durationOf,
  regionAtOpen,
  regionMaxBounds,
  selectionMove,
  unionBounds,
} from './camera';
import { MIN_ZOOM } from './map-constants';

// The motion entry loads Reanimated, which a test without a DOM cannot import; these modules read
// only its tokens, so the entry is replaced by them.
vi.mock('@/ui/motion', async () => {
  const { motion: tokens } = await import('@citizenrun/shared');
  return { motion: tokens };
});

const RALEIGH: LngLat = [-78.64, 35.78];
const HONOLULU: LngLat = [-157.86, 21.31];
const MID_ATLANTIC: LngLat = [-40, 30];
const ANCHORAGE_BOX: LngLatBounds = [-150.0, 61.1, -149.7, 61.3];

describe('cameraPadding', () => {
  it('padding keeps the controls clear', () => {
    const layout = {
      insets: { top: 0, right: 0, bottom: 300, left: 0 },
      topRowHeight: 44,
      legendHeight: 80,
      zoomButtonsShown: true,
    };
    expect(cameraPadding(layout)).toEqual({ top: 68, bottom: 404, left: 12, right: 68 });
    expect(cameraPadding({ ...layout, zoomButtonsShown: false }).right).toBe(12);
  });

  it('adds the sheet to the right inset only through insets.right', () => {
    const padding = cameraPadding({
      insets: { top: 0, right: 20, bottom: 0, left: 0 },
      topRowHeight: 44,
      legendHeight: 80,
      zoomButtonsShown: false,
    });
    expect(padding.right).toBe(32);
    expect(padding.bottom).toBe(104);
  });

  it('keeps clear of a panel over the left of the map through insets.left', () => {
    const layout = {
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
      topRowHeight: 44,
      legendHeight: 0,
      zoomButtonsShown: false,
    };
    expect(cameraPadding(layout).left).toBe(12);
    expect(cameraPadding({ ...layout, insets: { ...layout.insets, left: 372 } }).left).toBe(384);
  });
});

describe('legendLift', () => {
  it('keeps the legend in its corner where the credit has room beside it', () => {
    // 12 + 184 + 8 + 88 + 12: the legend, a gap and the credit's room between the insets.
    expect(legendLift(390, 184)).toBe(0);
    expect(legendLift(304, 184)).toBe(0);
  });

  it('stands the legend above the credit on a map too narrow for both', () => {
    expect(legendLift(303, 184)).toBe(52);
    // The map pane beside the open filter panel.
    expect(legendLift(196, 184)).toBe(52);
    expect(legendLift(390, 280)).toBe(52);
  });
});

describe('noticeRoom', () => {
  const padding = { top: 68, right: 12, bottom: 60, left: 12 };

  it('keeps a notice clear of the controls on a narrow map', () => {
    // 12 + 110 + 8: the inset, the widest control and a gap.
    expect(noticeRoom(padding, 320, 110)).toEqual({ ...padding, right: 130 });
    expect(noticeRoom(padding, 430, 110)).toEqual({ ...padding, right: 130 });
  });

  it('centres it in the free area where the widest notice stands between two such columns', () => {
    expect(noticeRoom(padding, 540, 110)).toBe(padding);
    // Nothing is measured yet.
    expect(noticeRoom(padding, 320, 0)).toBe(padding);
  });
});

describe('durationOf', () => {
  it('durations', () => {
    expect(durationOf(motion.duration.cameraFly, false)).toBe(1200);
    expect(durationOf(motion.duration.cameraFly, true)).toBe(0);
  });
});

describe('regionAtOpen', () => {
  it('region at open', () => {
    const session = { bounds: [-158, 21, -157, 22] as const, zoom: 9, area: 'hawaii' as const };
    expect(regionAtOpen(null, ['lower48'], session)).toBe('hawaii');
    expect(regionAtOpen(ANCHORAGE_BOX, ['lower48', 'alaska'], null)).toBe('alaska');
    expect(regionAtOpen(ANCHORAGE_BOX, ['lower48'], null)).toBe('lower48');
    expect(regionAtOpen(null, ['hawaii', 'lower48'], null)).toBe('lower48');
    expect(regionAtOpen(null, [], null)).toBe('lower48');
  });

  it('falls back to the first covered region when the home is outside every covered one', () => {
    expect(regionAtOpen(ANCHORAGE_BOX, ['hawaii', 'guam'], null)).toBe('hawaii');
  });
});

describe('isSameView', () => {
  const view = { zoom: 9, bounds: [-82, 34, -78, 38] as LngLatBounds };
  const at = (west: number, south: number, east: number, north: number, zoom = 9): boolean =>
    isSameView(view, { zoom, bounds: [west, south, east, north] });

  it('lets each edge shift by a sliver', () => {
    expect(at(-82, 34, -78, 38)).toBe(true);
    expect(at(-82.03, 34, -78, 38)).toBe(true);
    expect(at(-82, 34, -77.97, 38.03, 9.005)).toBe(true);
  });

  it('is another view once any edge or the zoom shifts by more', () => {
    expect(at(-82.05, 34, -78, 38)).toBe(false);
    expect(at(-82, 33.95, -78, 38)).toBe(false);
    expect(at(-82, 34, -77.95, 38)).toBe(false);
    expect(at(-82, 34, -78, 38.05)).toBe(false);
    expect(at(-82, 34, -78, 38, 9.1)).toBe(false);
  });
});

describe('decideCameraRequest', () => {
  it('camera requests', () => {
    expect(
      decideCameraRequest({ seq: 1, kind: 'point', point: RALEIGH, zoom: 11 }, 'lower48', [
        'lower48',
      ]),
    ).toEqual({ kind: 'fly-point', point: RALEIGH, zoom: 11 });
    expect(
      decideCameraRequest({ seq: 2, kind: 'point', point: HONOLULU, zoom: 10 }, 'lower48', [
        'lower48',
        'hawaii',
      ]),
    ).toEqual({ kind: 'change-region', area: 'hawaii', target: { point: HONOLULU, zoom: 10 } });
    expect(
      decideCameraRequest({ seq: 3, kind: 'point', point: HONOLULU, zoom: 10 }, 'lower48', [
        'lower48',
      ]),
    ).toEqual({ kind: 'ignore' });
    expect(
      decideCameraRequest({ seq: 4, kind: 'point', point: MID_ATLANTIC, zoom: 10 }, 'lower48', [
        'lower48',
      ]),
    ).toEqual({ kind: 'ignore' });
    expect(
      decideCameraRequest({ seq: 5, kind: 'region', area: 'hawaii' }, 'lower48', [
        'lower48',
        'hawaii',
      ]),
    ).toEqual({ kind: 'change-region', area: 'hawaii', target: null });
  });

  it('places a bounds request by its centre', () => {
    const bounds: LngLatBounds = [-78.7, 35.7, -78.5, 35.9];
    expect(
      decideCameraRequest({ seq: 1, kind: 'bounds', bounds, maxZoom: 14 }, 'lower48', ['lower48']),
    ).toEqual({ kind: 'fly-bounds', bounds, maxZoom: 14 });
    expect(
      decideCameraRequest({ seq: 2, kind: 'bounds', bounds, maxZoom: 14 }, 'hawaii', [
        'hawaii',
        'lower48',
      ]),
    ).toEqual({ kind: 'change-region', area: 'lower48', target: { bounds, maxZoom: 14 } });
    expect(
      decideCameraRequest({ seq: 3, kind: 'region', area: 'guam' }, 'lower48', ['lower48']),
    ).toEqual({ kind: 'ignore' });
  });
});

describe('selectionMove', () => {
  const view: LngLatBounds = [-80, 35, -78, 36.5];
  const pressed: LngLat = [-78.9, 35.9];

  it('selection moves', () => {
    expect(
      selectionMove({ kind: 'place', point: RALEIGH, featureBounds: null, pressed, view, zoom: 9 }),
    ).toEqual({ kind: 'fly', center: RALEIGH, zoom: 9 });
    const inside: LngLatBounds = [-79, 35.5, -78.5, 36];
    expect(
      selectionMove({
        kind: 'district',
        point: null,
        featureBounds: inside,
        pressed,
        view,
        zoom: 9,
      }),
    ).toEqual({ kind: 'fit', bounds: inside, maxZoom: 14 });
    expect(
      selectionMove({
        kind: 'district',
        point: null,
        featureBounds: [-82, 34, -76, 37],
        pressed,
        view,
        zoom: 9,
      }),
    ).toEqual({ kind: 'fly', center: pressed, zoom: 9 });
    expect(
      selectionMove({ kind: 'district', point: null, featureBounds: null, pressed, view, zoom: 9 }),
    ).toEqual({ kind: 'fly', center: pressed, zoom: 9 });
  });
});

describe('regionMaxBounds', () => {
  it('Alaska uses the clamped box', () => {
    expect(regionMaxBounds('alaska')).toEqual(ALASKA_MAX_CLAMPED);
    expect(regionMaxBounds('alaska')).toEqual([-180.0, 50.5, -128.0, 72.5]);
    // The box as written still crosses the antimeridian; only what the surface is given is cut.
    expect(REGIONS.alaska.max[0]).toBe(-188.0);
    for (const area of REGION_ORDER) {
      if (area !== 'alaska') expect(regionMaxBounds(area)).toEqual(REGIONS[area].max);
      // Only the lower 48 depend on the map's height.
      if (area !== 'lower48') expect(regionMaxBounds(area, 824)).toEqual(regionMaxBounds(area));
    }
  });

  it('the box of the lower 48 is as tall as the map at the least zoom, about the same middle', () => {
    const { max } = REGIONS.lower48;
    // A low map: the box as written is taller already.
    expect(regionMaxBounds('lower48', 460)).toEqual(max);
    const world = 512 * 2 ** MIN_ZOOM;
    const y = (lat: number): number =>
      (lngLatToMercator([0, lat])[1] / WEB_MERCATOR_WORLD_M) * world;
    for (const height of [560, 780, 1100]) {
      const [west, south, east, north] = regionMaxBounds('lower48', height);
      expect([west, east], String(height)).toEqual([max[0], max[2]]);
      expect(y(north) - y(south), String(height)).toBeCloseTo(height, 6);
      expect(y(north) + y(south), String(height)).toBeCloseTo(y(max[3]) + y(max[1]), 6);
    }
  });
});

describe('bounds helpers', () => {
  it('union across the antimeridian', () => {
    const aleutians: LngLatBounds = [-188.0, 50.5, -170.0, 55.0];
    const mainland: LngLatBounds = [-169.0, 53.5, -129.5, 71.5];
    expect(unionBounds([mainland, aleutians])).toEqual([-188.0, 50.5, -129.5, 71.5]);
    expect(unionBounds([])).toBeNull();
  });

  it('reads a box whose west edge is east of its east edge as crossing the antimeridian', () => {
    const crossing: LngLatBounds = [172.0, 51.0, -170.0, 53.0];
    expect(boundsCentre(crossing)).toEqual([181, 52]);
    expect(boundsInside([175, 51.5, 179, 52.5], crossing)).toBe(true);
    expect(boundsInside([-175, 51.5, -171, 52.5], crossing)).toBe(true);
    expect(boundsInside([-165, 51.5, -160, 52.5], crossing)).toBe(false);
  });

  it('keeps a box west of -180 as written', () => {
    const alaskaMax: LngLatBounds = [-188.0, 50.5, -128.0, 72.5];
    expect(boundsCentre(alaskaMax)).toEqual([-158, 61.5]);
    expect(boundsInside([-187, 51, -186, 52], alaskaMax)).toBe(true);
    expect(boundsInside([173, 51, 174, 52], alaskaMax)).toBe(true);
    expect(boundsInside([-127, 51, -126, 52], alaskaMax)).toBe(false);
  });
});
