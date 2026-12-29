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
  drawnCentre,
  isSameView,
  durationOf,
  fittedZoom,
  isWholeIn,
  paddingOn,
  controlsRoom,
  regionAtOpen,
  regionMaxBounds,
  numbersZoom,
  peopleCentre,
  selectionMove,
  pointsBetween,
  unionBounds,
  viewAround,
  wholeBox,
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
      controlsHeight: 0,
    };
    expect(cameraPadding(layout)).toEqual({ top: 68, bottom: 404, left: 12, right: 12 });
    // The bar of controls and the legend share the bottom: the higher of the two counts.
    expect(cameraPadding({ ...layout, controlsHeight: 74 }).bottom).toBe(404);
    expect(cameraPadding({ ...layout, controlsHeight: 100 }).bottom).toBe(424);
  });

  it('adds the sheet to the right inset only through insets.right', () => {
    const padding = cameraPadding({
      insets: { top: 0, right: 20, bottom: 0, left: 0 },
      topRowHeight: 44,
      legendHeight: 80,
      controlsHeight: 0,
    });
    expect(padding.right).toBe(32);
    expect(padding.bottom).toBe(104);
  });

  it('keeps clear of a panel over the left of the map through insets.left', () => {
    const layout = {
      insets: { top: 0, right: 0, bottom: 0, left: 0 },
      topRowHeight: 44,
      legendHeight: 0,
      controlsHeight: 0,
    };
    expect(cameraPadding(layout).left).toBe(12);
    expect(cameraPadding({ ...layout, insets: { ...layout.insets, left: 372 } }).left).toBe(384);
  });
});

describe('legendLift', () => {
  const button = { width: 88, height: 44 };
  const chip = { width: 352, height: 24 };
  const bar = { width: 420, height: 42 };
  const line = { width: 184, height: 26 };

  it('keeps the legend in its corner where the credit has room beside it', () => {
    // 12 + 184 + 8 + 88 + 12: the legend, a gap and the credit's room between the insets.
    expect(legendLift(390, line, button)).toBe(0);
    expect(legendLift(304, line, button)).toBe(0);
  });

  it('stands the legend above the credit on a map too narrow for both', () => {
    expect(legendLift(303, line, button)).toBe(52);
    // The map pane beside the open filter panel.
    expect(legendLift(196, line, button)).toBe(52);
    expect(legendLift(390, { width: 280, height: 26 }, button)).toBe(52);
  });

  it('keeps one line under the bar of controls, beside the credit', () => {
    expect(legendLift(732, line, chip, bar)).toBe(0);
    // No room beside the credit, room beside the bar: over the credit alone.
    expect(legendLift(640, { width: 184, height: 26 }, { width: 460, height: 24 }, bar)).toBe(32);
  });

  it('stands a taller legend beside the bar, and over it where there is no room', () => {
    const block = { width: 280, height: 84 };
    expect(legendLift(740, block, chip, bar)).toBe(0);
    expect(legendLift(700, block, chip, bar)).toBe(82);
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
    // The one in view is shown whole again: no map is made anew for it.
    expect(
      decideCameraRequest({ seq: 6, kind: 'region', area: 'lower48' }, 'lower48', ['lower48']),
    ).toEqual({ kind: 'fly-region' });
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

describe('numbersZoom', () => {
  it('brings a state and a county to where what they hold has its numbers', () => {
    expect(numbersZoom('state', 3.4, 3)).toBe(5);
    expect(numbersZoom('state', 6.2, 3)).toBeNull();
    expect(numbersZoom('state', 9.5, 4)).toBe(7.9);
    expect(numbersZoom('county', 6.8, 5)).toBe(8);
    expect(numbersZoom('county', 9.5, 5)).toBeNull();
  });

  it('takes nobody further out for them, and leaves every other place at its box', () => {
    expect(numbersZoom('state', 10, 9)).toBe(9);
    expect(numbersZoom('state', 8.5, 9)).toBeNull();
    expect(numbersZoom('city', 3, 3)).toBeNull();
    expect(numbersZoom(null, 3, 3)).toBeNull();
    expect(numbersZoom('state', null, 3)).toBeNull();
  });
});

describe('peopleCentre', () => {
  const SIZE = { width: 336, height: 266 };
  const CALIFORNIA: LngLatBounds = [-124.41, 32.53, -114.13, 42.01];
  /** The view of a map of `SIZE` round a point at zoom 5. */
  const viewOf = (center: LngLat): LngLatBounds =>
    viewAround(center, 5, SIZE, { top: 0, right: 0, bottom: 0, left: 0 });

  it('is where the people are, along a side that does not fit', () => {
    const [lng, lat] = peopleCentre(CALIFORNIA, [-119.36, 35.49], 5, SIZE);
    expect(lng).toBeCloseTo(-119.36, 6);
    expect(lat).toBeCloseTo(35.49, 6);
  });

  it('shows no more beside the state than a little, and the middle of what fits', () => {
    // All its people in one corner.
    const view = viewOf(peopleCentre(CALIFORNIA, [-117, 32.6], 5, SIZE));
    const over = pointsBetween([0, 32.53], [0, view[1]], 5).y;
    expect(over).toBeCloseTo(16, 6);
    expect(pointsBetween([-114.13, 0], [view[2], 0], 5).x).toBeCloseTo(16, 6);
    const narrow: LngLatBounds = [-117, 32.53, -114.13, 42.01];
    expect(peopleCentre(narrow, [-114.2, 36], 5, SIZE)[0]).toBeCloseTo((-117 - 114.13) / 2, 6);
  });
});

describe('selectionMove', () => {
  const limit: LngLatBounds = [-130, 20, -60, 55];
  const base = {
    kind: 'district' as const,
    point: null,
    box: null,
    pressed: [-78.9, 35.9] as LngLat,
    view: [-80, 35, -78, 36.5] as LngLatBounds,
    zoom: 9,
    leastZoom: null,
    limit,
  };

  it('a pin keeps the zoom, and a district in view is fitted to its own box', () => {
    expect(selectionMove({ ...base, kind: 'place', point: RALEIGH })).toEqual({
      kind: 'fly',
      center: RALEIGH,
      zoom: 9,
    });
    const inside: LngLatBounds = [-79, 35.5, -78.5, 36];
    expect(selectionMove({ ...base, box: inside })).toEqual({
      kind: 'fit',
      bounds: inside,
      maxZoom: 14,
    });
  });

  it('a district that fills the view keeps the zoom', () => {
    expect(selectionMove({ ...base, box: [-82, 34, -76, 37] })).toEqual({
      kind: 'fly',
      center: base.pressed,
      zoom: 9,
    });
  });

  it('one that runs out of view is fitted whole, as far as its own point tells', () => {
    const cut: LngLatBounds = [-80.2, 35.5, -79.5, 36];
    // Its point stands 0.4 from its east side, so its west side stands no nearer than that.
    expect(selectionMove({ ...base, box: cut, point: [-79.9, 35.7] })).toEqual({
      kind: 'fit',
      bounds: [expect.closeTo(-80.3, 10), 35.5, -79.5, 36],
      maxZoom: 14,
    });
    // With no point of its own what is drawn is all there is to go by.
    expect(selectionMove({ ...base, box: cut })).toMatchObject({ bounds: cut });
  });

  it('one that is not drawn is flown to, as close as its number says', () => {
    expect(selectionMove({ ...base, point: RALEIGH, leastZoom: 13 })).toEqual({
      kind: 'fly',
      center: RALEIGH,
      zoom: 13,
    });
    expect(selectionMove({ ...base, leastZoom: 5 })).toEqual({
      kind: 'fly',
      center: base.pressed,
      zoom: 9,
    });
  });
});

describe('wholeBox', () => {
  const view: LngLatBounds = [-80, 35, -78, 36.5];

  it('leaves a box that is in view, and one cut on both sides, as they are', () => {
    const limit: LngLatBounds = [-130, 20, -60, 55];
    const inside: LngLatBounds = [-79, 35.5, -78.5, 36];
    expect(wholeBox(inside, view, [-78.6, 35.9], limit)).toEqual(inside);
    const across: LngLatBounds = [-81, 35.5, -77, 36];
    expect(wholeBox(across, view, [-78, 35.9], limit)).toEqual(across);
  });

  it('completes the north and the south, and never leaves the box the camera is held in', () => {
    const northern: LngLatBounds = [-79, 36, -78.5, 36.6];
    const whole = wholeBox(northern, view, [-78.7, 36.5], [-130, 20, -60, 36.8]);
    expect(whole).toEqual([-79, 36, -78.5, 36.8]);
    const southern: LngLatBounds = [-79, 34.9, -78.5, 35.6];
    const down = wholeBox(southern, view, [-78.7, 35.1], [-130, 20, -60, 55]);
    expect(down[1]).toBeCloseTo(34.6, 10);
  });
});

describe('fittedZoom and pointsBetween', () => {
  it('measures on the screen what stands between two points', () => {
    const world = 512 * 2 ** 3;
    expect(pointsBetween([0, 0], [90, 0], 3).x).toBeCloseTo(world / 4, 6);
    expect(pointsBetween([0, 0], [0, 10], 3).y).toBeLessThan(0);
  });

  it('gives the zoom that fits a box into what the controls leave', () => {
    const none = { top: 0, right: 0, bottom: 0, left: 0 };
    // A quarter of the world across 512 points: two levels closer than the world across them.
    const quarter: LngLatBounds = [0, -1, 90, 1];
    expect(fittedZoom(quarter, { width: 512, height: 512 }, none, 14)).toBeCloseTo(2, 10);
    expect(
      fittedZoom(quarter, { width: 768, height: 512 }, { ...none, left: 256 }, 14),
    ).toBeCloseTo(2, 10);
    expect(fittedZoom(quarter, { width: 512, height: 512 }, none, 1)).toBe(1);
    expect(fittedZoom(quarter, { width: 512, height: 512 }, { ...none, top: 512 }, 14)).toBeNull();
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
      // A low map is inside the box as written, from north to south.
      const low = { width: 430, height: 200 };
      if (area !== 'lower48')
        expect(
          regionMaxBounds(area, low).filter((_, side) => side % 2 === 1),
          area,
        ).toEqual(regionMaxBounds(area).filter((_, side) => side % 2 === 1));
    }
  });

  it('the box of the lower 48 is as tall as the map at the least zoom, about the same middle', () => {
    const { max } = REGIONS.lower48;
    // A low map: the box as written is taller already.
    expect(regionMaxBounds('lower48', { width: 430, height: 460 })).toEqual(max);
    const world = 512 * 2 ** MIN_ZOOM;
    const y = (lat: number): number =>
      (lngLatToMercator([0, lat])[1] / WEB_MERCATOR_WORLD_M) * world;
    for (const height of [560, 780, 1100]) {
      const [west, south, east, north] = regionMaxBounds('lower48', { width: 430, height });
      expect([west, east], String(height)).toEqual([max[0], max[2]]);
      expect(y(north) - y(south), String(height)).toBeCloseTo(height, 6);
      expect(y(north) + y(south), String(height)).toBeCloseTo(y(max[3]) + y(max[1]), 6);
    }
  });
});

describe('the room a phone’s controls take', () => {
  it('the box of the lower 48 lets the country stand under them, and in the middle without them', () => {
    const padding = { top: 180, right: 12, bottom: 60, left: 12 };
    expect(controlsRoom(padding)).toEqual({ offCentre: 60, taken: 240 });
    // Under or over the middle alike: the room is needed on that side.
    expect(controlsRoom({ ...padding, bottom: 300 }).offCentre).toBe(60);
    // Less room taken later on does not make the box smaller.
    const most = controlsRoom(padding);
    expect(controlsRoom({ ...padding, top: 90 }, most)).toBe(most);
    const world = 512 * 2 ** MIN_ZOOM;
    const y = (lat: number): number =>
      (lngLatToMercator([0, lat])[1] / WEB_MERCATOR_WORLD_M) * world;
    const [, south, , north] = regionMaxBounds(
      'lower48',
      { width: 430, height: 640 },
      controlsRoom(padding),
    );
    expect(y(north) - y(south)).toBeCloseTo(760, 6);
  });

  it('every other region stands clear of them too, at the zoom it opens at', () => {
    const map = { width: 430, height: 836 };
    const padding = { top: 180, right: 12, bottom: 60, left: 12 };
    for (const area of REGION_ORDER) {
      if (area === 'lower48') continue;
      const opens = fittedZoom(REGIONS[area].fit, map, padding, 16) ?? Number.NaN;
      const zoom = Math.max(MIN_ZOOM, opens);
      const box = regionMaxBounds(area, map, controlsRoom(padding));
      const { max } = REGIONS[area];
      expect(box[0], area).toBeLessThanOrEqual(Math.max(max[0], -180));
      expect(box[2], area).toBeGreaterThanOrEqual(max[2]);
      const { y } = pointsBetween([box[0], box[3]], [box[0], box[1]], zoom);
      expect(y, area).toBeGreaterThanOrEqual(map.height + 2 * controlsRoom(padding).offCentre - 1);
    }
  });
});

describe('where a region opens and comes back to', () => {
  it('lies in the box the camera is held in, on every map, with the controls over and under it', () => {
    for (const map of [
      { width: 430, height: 836 },
      { width: 700, height: 400 },
      { width: 732, height: 780 },
      { width: 1220, height: 780 },
    ]) {
      for (const padding of [
        { top: 180, right: 12, bottom: 60, left: 12 },
        { top: 66, right: 12, bottom: 98, left: 12 },
      ]) {
        for (const area of REGION_ORDER) {
          if (area === 'lower48') continue;
          const { fit } = REGIONS[area];
          const zoom = Math.max(MIN_ZOOM, fittedZoom(fit, map, padding, 16) ?? Number.NaN);
          const view = viewAround(drawnCentre(fit), zoom, map, padding);
          const box = regionMaxBounds(area, map, controlsRoom(padding));
          const name = `${area} ${String(map.width)} ${String(padding.top)}`;
          // The date line stops the box at the west; it is then as wide as the map all the same.
          if (view[0] >= -180) expect(box[0], name).toBeLessThanOrEqual(view[0] + 1e-6);
          expect(box[2] - box[0], name).toBeGreaterThanOrEqual(view[2] - view[0] - 1e-6);
          expect(box[2], name).toBeGreaterThanOrEqual(view[2] - 1e-6);
          expect(box[1], name).toBeLessThanOrEqual(view[1] + 1e-6);
          expect(box[3], name).toBeGreaterThanOrEqual(view[3] - 1e-6);
        }
      }
    }
  });
});

describe('paddingOn', () => {
  it('keeps the controls clear, but not where they would leave a place no room at all', () => {
    const padding = { top: 180, right: 12, bottom: 60, left: 12 };
    expect(paddingOn(null, padding)).toBe(padding);
    expect(paddingOn(836, padding)).toBe(padding);
    expect(paddingOn(328, padding)).toBe(padding);
    expect(paddingOn(154, padding)).toEqual({ top: 12, right: 12, bottom: 12, left: 12 });
  });
});

describe('isWholeIn', () => {
  it('says whether all of a place is in view, so that its box can be kept', () => {
    const view: LngLatBounds = [-103, 36, -94, 41];
    expect(isWholeIn(view, [-102, 37, -95, 40])).toBe(true);
    expect(isWholeIn(view, [-103.1, 37, -95, 40])).toBe(false);
    expect(isWholeIn(view, [-102, 37, -95, 41.2])).toBe(false);
  });
});

describe('viewAround', () => {
  it('stands the center in the middle of what the padding leaves free', () => {
    const size = { width: 400, height: 800 };
    const padding = { top: 100, right: 20, bottom: 300, left: 60 };
    const view = viewAround([-98, 38], 6, size, padding);
    const from = pointsBetween([view[0], view[3]], [-98, 38], 6);
    expect(from.x).toBeCloseTo((60 + 380) / 2, 6);
    expect(from.y).toBeCloseTo((100 + 500) / 2, 6);
    const across = pointsBetween([view[0], view[3]], [view[2], view[1]], 6);
    expect([across.x, across.y].map(Math.round)).toEqual([400, 800]);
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
