import { lngLatToMercator } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LngLatBounds, MapCamera } from '@/platform/map';

import type { ColorSlot, MapLevel } from './layers';
import type { MapViewerDistrict, MapViewport, OutlineInput } from './office-map.types';
import {
  SAME_CAMERA_DEGREE_EPSILON,
  SAME_CAMERA_ZOOM_EPSILON,
  TODAY_TICK_MS,
  VIEWPORT_THROTTLE_MS,
  colorModeFor,
  createMapControllerCore,
  firstOpenReduce,
  firstOpenShows,
  firstOpenStart,
  sameCamera,
} from './use-map-controller';
import type {
  ControllerInput,
  ControllerSnapshot,
  FirstOpenEvent,
  FirstOpenPhase,
  FirstOpenState,
  MapControllerCore,
} from './use-map-controller';

// The motion entry loads Reanimated, which a test without a DOM cannot import. The core reads only
// the duration tokens; the hook is not rendered here.
vi.mock('@/ui/motion', async () => {
  const { motion: tokens } = await import('@citizenrun/shared');
  return { motion: tokens };
});

const RENT: ColorSlot = { mode: { kind: 'issue', issueId: 'rent-housing' }, metric: 'opportunity' };
const EASE: ColorSlot = { mode: { kind: 'issue', issueId: 'rent-housing' }, metric: 'ease' };
const PAY: ColorSlot = { mode: { kind: 'issue', issueId: 'rent-housing' }, metric: 'pay' };
const CLIMATE: ColorSlot = { mode: { kind: 'issue', issueId: 'climate' }, metric: 'opportunity' };
const SLOTS: readonly ColorSlot[] = [
  EASE,
  PAY,
  { mode: { kind: 'all' }, metric: 'opportunity' },
  { mode: { kind: 'mine', issueIds: ['climate', 'schools'] }, metric: 'deadline' },
  CLIMATE,
];

/** The clock of these tests: frames are zero-delay timeouts and now reads the fake time. */
const clock = {
  now: () => new Date(),
  nextFrame: (callback: () => void) => {
    setTimeout(callback, 0);
  },
};

function input(change: Partial<ControllerInput> = {}): ControllerInput {
  return {
    level: 'federal',
    slot: RENT,
    selection: null,
    selectionLabel: null,
    viewerDistricts: [],
    area: 'lower48',
    zoom: null,
    focused: true,
    reducedMotion: false,
    clusterBelowZoom: 13,
    youLabel: 'You',
    firstOpenSequence: false,
    homeBounds: null,
    ...change,
  };
}

function levelsOf(core: MapControllerCore) {
  return core.getSnapshot().layerState.levels;
}

function visibleLevels(core: MapControllerCore): MapLevel[] {
  const levels = levelsOf(core);
  return (Object.keys(levels) as MapLevel[]).filter((level) => levels[level].visible);
}

/** Every snapshot the core publishes, in order. */
function record(core: MapControllerCore): ControllerSnapshot[] {
  const seen: ControllerSnapshot[] = [];
  core.subscribe(() => {
    seen.push(core.getSnapshot());
  });
  return seen;
}

function outlineOf([west, south, east, north]: LngLatBounds): OutlineInput {
  const [minX, minY] = lngLatToMercator([west, south]);
  const [maxX, maxY] = lngLatToMercator([east, north]);
  return { svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z', bbox: [minX, minY, maxX, maxY] };
}

function viewer(
  tileId: number,
  level: MapLevel,
  box: LngLatBounds,
  exact: boolean,
  labelPoint: readonly [number, number] | null = null,
): MapViewerDistrict {
  return {
    districtId: `fixture-district-${String(tileId)}`,
    tileId,
    name: `Fixture district ${String(tileId)}`,
    level,
    exact,
    outline: outlineOf(box),
    labelPoint,
  };
}

let cores: MapControllerCore[] = [];

function make(change: Partial<ControllerInput> = {}): MapControllerCore {
  const core = createMapControllerCore(input(change), clock);
  cores.push(core);
  return core;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2027-03-05T15:00:00Z'));
});

afterEach(() => {
  for (const core of cores) core.dispose();
  cores = [];
  vi.useRealTimers();
});

describe('colorModeFor', () => {
  it('turns colorBy into a mode', () => {
    expect(colorModeFor({ issueId: 'climate', metric: 'pay' }, ['schools'])).toEqual({
      kind: 'issue',
      issueId: 'climate',
    });
    expect(colorModeFor({ issueId: null, metric: 'pay' }, ['schools'])).toEqual({
      kind: 'mine',
      issueIds: ['schools'],
    });
    expect(colorModeFor({ issueId: null, metric: 'pay' }, [])).toEqual({ kind: 'all' });
  });
});

describe('MAP-controller', () => {
  it('start', () => {
    const core = make();
    const { layerState, activeSlot, surfaceKey, tooltip, overlay } = core.getSnapshot();
    expect(layerState.levels).toEqual({
      federal: { visible: true, shown: true },
      state: { visible: false, shown: false },
      local: { visible: false, shown: false },
      county: { visible: false, shown: false },
    });
    expect(layerState.slots).toEqual({ a: RENT, b: RENT, active: 'a' });
    expect(activeSlot).toEqual(RENT);
    expect(layerState.pinsShown).toBe(true);
    expect(layerState.pulse).toBe('high');
    expect(layerState.today).toBe(20882);
    expect(layerState.dimmed).toBe(false);
    expect(surfaceKey).toBe('motion');
    expect(tooltip).toBeNull();
    expect(overlay.features).toEqual([]);
  });

  it('keeps the same snapshot until something changes', () => {
    const core = make();
    const first = core.getSnapshot();
    core.update(input({ slot: { ...RENT }, viewerDistricts: [] }));
    expect(core.getSnapshot()).toBe(first);
  });

  it('a level switch passes through three states', () => {
    const core = make();
    core.update(input({ level: 'state' }));
    expect(levelsOf(core).state).toEqual({ visible: true, shown: false });
    expect(levelsOf(core).federal).toEqual({ visible: true, shown: true });
    vi.advanceTimersByTime(0);
    expect(levelsOf(core).state).toEqual({ visible: true, shown: true });
    expect(levelsOf(core).federal).toEqual({ visible: true, shown: false });
    vi.advanceTimersByTime(299);
    expect(levelsOf(core).federal.visible).toBe(true);
    vi.advanceTimersByTime(1);
    expect(levelsOf(core).federal).toEqual({ visible: false, shown: false });
    expect(visibleLevels(core)).toEqual(['state']);
  });

  it('commits the new level before it is shown', () => {
    const core = make();
    const seen = record(core);
    core.update(input({ level: 'local' }));
    vi.advanceTimersByTime(1000);
    expect(seen.map((s) => s.layerState.levels.local)).toEqual([
      { visible: true, shown: false },
      { visible: true, shown: true },
      { visible: true, shown: true },
    ]);
  });

  it('two switches 100 ms apart', () => {
    const core = make();
    core.update(input({ level: 'state' }));
    vi.advanceTimersByTime(100);
    core.update(input({ level: 'local' }));
    expect(levelsOf(core).federal.visible).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(visibleLevels(core)).toEqual(['local']);
    expect(levelsOf(core).local).toEqual({ visible: true, shown: true });
  });

  it('a switch before the next frame still ends on the last level', () => {
    const core = make();
    core.update(input({ level: 'state' }));
    core.update(input({ level: 'county' }));
    vi.advanceTimersByTime(1000);
    expect(visibleLevels(core)).toEqual(['county']);
    expect(levelsOf(core).county.shown).toBe(true);
  });

  it('a color change during a crossfade is applied after it', () => {
    const core = make();
    const [first, second] = [EASE, PAY];
    core.update(input({ slot: first }));
    expect(core.getSnapshot().activeSlot).toEqual(RENT);
    vi.advanceTimersByTime(0);
    expect(core.getSnapshot().activeSlot).toEqual(first);
    vi.advanceTimersByTime(50);
    const seen = record(core);
    core.update(input({ slot: second }));
    vi.advanceTimersByTime(249);
    expect(core.getSnapshot().activeSlot).toEqual(first);
    vi.advanceTimersByTime(1);
    // The first crossfade has ended: the second slot is in the hidden slot, waiting for a frame.
    const { slots } = core.getSnapshot().layerState;
    expect(slots[slots.active === 'a' ? 'b' : 'a']).toBe(second);
    expect(core.getSnapshot().activeSlot).toEqual(first);
    // One more frame (the fake clock runs a zero-delay timer set inside a timer one millisecond later).
    vi.advanceTimersToNextTimer();
    expect(core.getSnapshot().activeSlot).toEqual(second);
    const written = seen.findIndex(
      (s) => s.layerState.slots.a === second || s.layerState.slots.b === second,
    );
    expect(seen[written]?.activeSlot).toEqual(first);
    expect(seen[written + 1]?.activeSlot).toEqual(second);
  });

  it('five color changes in one crossfade apply only the last', () => {
    const core = make();
    const seen = record(core);
    for (const slot of SLOTS) {
      core.update(input({ slot }));
      vi.advanceTimersByTime(10);
    }
    vi.advanceTimersByTime(2000);
    const actives = seen
      .map((s) => s.activeSlot)
      .filter((slot, i, all) => i === 0 || slot !== all[i - 1]);
    expect(actives).toEqual([RENT, EASE, CLIMATE]);
    expect(core.getSnapshot().activeSlot).toEqual(CLIMATE);
  });

  it('the pulse', () => {
    const core = make({ zoom: 13 });
    expect(core.getSnapshot().layerState.pulse).toBe('high');
    vi.advanceTimersByTime(1399);
    expect(core.getSnapshot().layerState.pulse).toBe('high');
    vi.advanceTimersByTime(1);
    expect(core.getSnapshot().layerState.pulse).toBe('low');
    vi.advanceTimersByTime(1400);
    expect(core.getSnapshot().layerState.pulse).toBe('high');

    for (const change of [{ zoom: 13, reducedMotion: true }, { zoom: 12.9 }, { zoom: null }]) {
      const still = make(change);
      const seen = record(still);
      vi.advanceTimersByTime(5000);
      expect(seen).toEqual([]);
      expect(still.getSnapshot().layerState.pulse).toBe('high');
    }

    for (const each of cores) each.dispose();
    cores = [];
    make({ zoom: 13, focused: false });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('the pulse stops at high when the camera leaves the pin zooms', () => {
    const core = make({ zoom: 13 });
    vi.advanceTimersByTime(1400);
    expect(core.getSnapshot().layerState.pulse).toBe('low');
    core.update(input({ zoom: 12 }));
    expect(core.getSnapshot().layerState.pulse).toBe('high');
    vi.advanceTimersByTime(5000);
    expect(core.getSnapshot().layerState.pulse).toBe('high');
  });

  it('today at midnight in the region’s zone', () => {
    vi.setSystemTime(new Date('2027-03-05T04:59:00Z'));
    const core = make();
    expect(core.getSnapshot().layerState.today).toBe(20881);
    vi.advanceTimersByTime(TODAY_TICK_MS);
    expect(core.getSnapshot().layerState.today).toBe(20882);

    vi.setSystemTime(new Date('2027-03-05T04:59:00Z'));
    const other = make();
    expect(other.getSnapshot().layerState.today).toBe(20881);
    other.update(input({ area: 'guam' }));
    expect(other.getSnapshot().layerState.today).toBe(20882);
  });

  it('recomputes today when the map is focused again', () => {
    vi.setSystemTime(new Date('2027-03-05T04:59:00Z'));
    const core = make();
    core.update(input({ focused: false }));
    vi.setSystemTime(new Date('2027-03-05T05:30:00Z'));
    expect(core.getSnapshot().layerState.today).toBe(20881);
    core.update(input({ focused: true }));
    expect(core.getSnapshot().layerState.today).toBe(20882);
  });

  it('selection drives the layers', () => {
    const core = make({ level: 'local' });
    const district = {
      kind: 'district' as const,
      districtId: 'fixture-district-5',
      tileId: 5,
      level: 'local' as const,
      name: 'Fixture district 5',
      officeCount: 3,
      outline: null,
    };
    core.update(input({ level: 'local', selection: district }));
    let { layerState, overlay } = core.getSnapshot();
    expect(layerState.selectedDistrict).toEqual({ level: 'local', tileId: 5 });
    expect(layerState.dimmed).toBe(true);
    expect(overlay.features).toEqual([]);

    const outline = outlineOf([-78.7, 35.7, -78.5, 35.9]);
    core.update(input({ level: 'local', selection: { ...district, outline } }));
    ({ layerState, overlay } = core.getSnapshot());
    expect(layerState.selectedDistrict).toBeNull();
    expect(layerState.dimmed).toBe(false);
    expect(overlay.features.map((f) => [f.properties.kind, f.geometry.type])).toEqual([
      ['outline', 'MultiLineString'],
    ]);

    core.update(input({ level: 'local', selection: { ...district, level: 'county' } }));
    expect(core.getSnapshot().layerState.selectedDistrict).toBeNull();

    core.update(
      input({
        level: 'local',
        selection: {
          kind: 'place',
          districtId: 'fixture-district-6',
          tileId: 6,
          point: [-78.6, 35.8],
          officeCount: 2,
          issueOfficeCount: null,
          officeSlug: null,
          topType: 'mayor',
          sizeBucket: 'small',
        },
      }),
    );
    ({ layerState } = core.getSnapshot());
    expect(layerState.selectedPlaceTileId).toBe(6);
    expect(layerState.selectedDistrict).toBeNull();
    expect(layerState.dimmed).toBe(false);

    core.update(
      input({
        level: 'local',
        selection: district,
        selectionLabel: { text: 'Fixture district 5', point: [-78.6, 35.8], below: false },
      }),
    );
    expect(core.getSnapshot().overlay.features).toEqual([
      {
        type: 'Feature',
        id: null,
        geometry: { type: 'Point', coordinates: [-78.6, 35.8] },
        properties: { kind: 'label', label: 'Fixture district 5', below: false },
      },
    ]);
  });

  it('your districts', () => {
    const big = viewer(21, 'local', [-79.0, 35.5, -78.0, 36.5], true);
    const small = viewer(22, 'local', [-78.7, 35.7, -78.6, 35.8], true, [-78.65, 35.75]);
    const approximate = viewer(23, 'local', [-78.69, 35.71, -78.68, 35.72], false);
    const core = make({ level: 'local', viewerDistricts: [big, small, approximate] });
    const { layerState, overlay } = core.getSnapshot();
    expect(layerState.viewerTileIds).toEqual({
      local: [21, 22],
      county: [],
      state: [],
      federal: [],
    });
    expect(overlay.features).toEqual([
      {
        type: 'Feature',
        id: null,
        geometry: { type: 'Point', coordinates: [-78.65, 35.75] },
        properties: { kind: 'you', label: 'You' },
      },
    ]);

    core.update(input({ level: 'county', viewerDistricts: [big, small, approximate] }));
    const after = core.getSnapshot();
    expect(after.layerState.viewerTileIds).toEqual({
      local: [],
      county: [],
      state: [],
      federal: [],
    });
    expect(after.overlay.features).toEqual([]);
  });

  it('puts the You tag at the outline’s centre when there is no label point', () => {
    const only = viewer(24, 'county', [-80, 34, -78, 36], true);
    const core = make({ level: 'county', viewerDistricts: [only] });
    const [feature] = core.getSnapshot().overlay.features;
    if (feature?.geometry.type !== 'Point') throw new Error('Expected the You tag.');
    expect(feature.geometry.coordinates[0]).toBeCloseTo(-79, 9);
    expect(feature.geometry.coordinates[1]).toBeCloseTo(35, 9);
  });

  it('reduced motion', () => {
    const core = make();
    core.update(input({ reducedMotion: true }));
    expect(core.getSnapshot().surfaceKey).toBe('reduced');
    expect(core.getSnapshot().layerState.reducedMotion).toBe(true);
    core.update(input({ reducedMotion: true, level: 'state' }));
    vi.advanceTimersByTime(0);
    vi.advanceTimersByTime(119);
    expect(levelsOf(core).federal.visible).toBe(true);
    vi.advanceTimersByTime(1);
    expect(levelsOf(core).federal.visible).toBe(false);
  });

  it('background', () => {
    const core = make({ zoom: 13 });
    core.update(input({ zoom: 13, level: 'state', slot: EASE }));
    vi.advanceTimersByTime(100);
    core.update(input({ zoom: 13, level: 'state', slot: PAY, focused: false }));
    expect(visibleLevels(core)).toEqual(['state']);
    expect(levelsOf(core).state.shown).toBe(true);
    expect(core.getSnapshot().activeSlot).toEqual(PAY);
    expect(core.getSnapshot().layerState.pulse).toBe('high');
    expect(vi.getTimerCount()).toBe(0);

    core.update(input({ zoom: 13, level: 'local', slot: PAY, focused: false }));
    expect(visibleLevels(core)).toEqual(['local']);
    expect(vi.getTimerCount()).toBe(0);

    core.update(input({ zoom: 13, level: 'local', slot: PAY, focused: true }));
    expect(vi.getTimerCount()).toBe(2);
  });

  it('viewport throttle', () => {
    const core = make();
    const report = vi.fn<(viewport: MapViewport) => void>();
    const viewports = [1, 2, 3, 4, 5].map((zoom): MapViewport => ({
      bounds: [-80, 35, -78, 36],
      zoom,
      area: 'lower48',
    }));
    for (const viewport of viewports) {
      core.cameraIdle(viewport, report);
      vi.advanceTimersByTime(20);
    }
    vi.advanceTimersByTime(VIEWPORT_THROTTLE_MS - 100 - 1);
    expect(report).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(viewports[4]);
    vi.advanceTimersByTime(1000);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('tooltip delay', () => {
    const core = make();
    const target = { kind: 'district' as const, name: 'Fixture district 5', count: 3 };
    core.hover(target, { x: 10, y: 20 });
    vi.advanceTimersByTime(499);
    expect(core.getSnapshot().tooltip).toBeNull();
    vi.advanceTimersByTime(1);
    expect(core.getSnapshot().tooltip).toEqual({ target, point: { x: 10, y: 20 } });
    core.hover(null, null);
    expect(core.getSnapshot().tooltip).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(core.getSnapshot().tooltip).toBeNull();
  });

  it('dispose', () => {
    const core = make({ zoom: 13 });
    core.update(input({ zoom: 13, level: 'state' }));
    vi.advanceTimersByTime(0);
    core.hover({ kind: 'bubble', count: 4 }, { x: 1, y: 1 });
    core.cameraIdle({ bounds: [-80, 35, -78, 36], zoom: 13, area: 'lower48' }, () => undefined);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    core.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});

/** The camera a fixture map opens on: the whole region. */
const C0: MapCamera = { center: [-98.5, 39.5], zoom: 3, bounds: [-124.9, 24.4, -66.9, 49.4] };
/** A fixture camera over the fixture home area. */
const C1: MapCamera = { center: [-78.9, 35.97], zoom: 11, bounds: [-79.1, 35.8, -78.7, 36.1] };

describe('MAP-first-open-sequence, the reducer', () => {
  const waiting = firstOpenStart(true);
  const flying = firstOpenReduce(waiting, { type: 'flightStarted', start: C0 });
  const districts = firstOpenReduce(flying, { type: 'watchdog' });
  const EVENTS: readonly FirstOpenEvent[] = [
    { type: 'flightStarted', start: C0 },
    { type: 'otherMove' },
    { type: 'idle', camera: C1 },
    { type: 'watchdog' },
    { type: 'pinsDue' },
    { type: 'finishNow' },
    { type: 'jumped' },
  ];

  it('the sequence starts waiting only when it runs', () => {
    expect(firstOpenStart(true).phase).toBe('waiting');
    expect(firstOpenStart(false).phase).toBe('off');
    expect(firstOpenStart(true)).toEqual({
      phase: 'waiting',
      start: null,
      replaced: false,
      jumpOnReady: false,
    });
  });

  it('an idle before the flight changes nothing', () => {
    expect(firstOpenReduce(waiting, { type: 'idle', camera: C1 })).toBe(waiting);
    expect(firstOpenReduce(waiting, { type: 'watchdog' })).toBe(waiting);
    expect(firstOpenReduce(waiting, { type: 'pinsDue' })).toBe(waiting);
  });

  it('the flight starts when the sequence fits the home area', () => {
    expect(flying).toEqual({ phase: 'flying', start: C0, replaced: false, jumpOnReady: false });
  });

  it('an idle at the starting camera does not end the flight', () => {
    expect(sameCamera(C0, C0)).toBe(true);
    expect(SAME_CAMERA_ZOOM_EPSILON).toBe(0.01);
    expect(SAME_CAMERA_DEGREE_EPSILON).toBe(0.000001);
    const near: MapCamera = { ...C0, zoom: C0.zoom + 0.009 };
    expect(firstOpenReduce(flying, { type: 'idle', camera: near })).toBe(flying);
    expect(firstOpenReduce(flying, { type: 'idle', camera: C0 }).phase).toBe('flying');
  });

  it('an idle elsewhere ends the flight', () => {
    const zoomed: MapCamera = { ...C0, zoom: C0.zoom + 0.011 };
    expect(firstOpenReduce(flying, { type: 'idle', camera: zoomed }).phase).toBe('districts');
    const east: MapCamera = { ...C0, center: [C0.center[0] + 0.000002, C0.center[1]] };
    expect(firstOpenReduce(flying, { type: 'idle', camera: east }).phase).toBe('districts');
    const north: MapCamera = { ...C0, center: [C0.center[0], C0.center[1] + 0.000002] };
    expect(firstOpenReduce(flying, { type: 'idle', camera: north }).phase).toBe('districts');
  });

  it('the watchdog ends the flight', () => {
    expect(districts.phase).toBe('districts');
  });

  it('another camera move replaces the flight', () => {
    const replaced = firstOpenReduce(flying, { type: 'otherMove' });
    expect(replaced.phase).toBe('flying');
    expect(replaced.replaced).toBe(true);
    // The other move may end where the flight began: its idle counts all the same.
    expect(firstOpenReduce(replaced, { type: 'idle', camera: C0 }).phase).toBe('districts');
  });

  it('another camera move before ready leaves no flight of the sequence’s own', () => {
    const moved = firstOpenReduce(waiting, { type: 'otherMove' });
    expect(moved).toEqual({ phase: 'flying', start: null, replaced: true, jumpOnReady: false });
    expect(firstOpenReduce(moved, { type: 'flightStarted', start: C0 })).toBe(moved);
  });

  it('pins are due after the districts', () => {
    expect(firstOpenReduce(districts, { type: 'pinsDue' }).phase).toBe('done');
    expect(firstOpenReduce(flying, { type: 'pinsDue' })).toBe(flying);
  });

  it('finishing early always ends at done', () => {
    const fromWaiting = firstOpenReduce(waiting, { type: 'finishNow' });
    const fromFlying = firstOpenReduce(flying, { type: 'finishNow' });
    const fromDistricts = firstOpenReduce(districts, { type: 'finishNow' });
    expect([fromWaiting.phase, fromFlying.phase, fromDistricts.phase]).toEqual([
      'done',
      'done',
      'done',
    ]);
    expect(fromWaiting.jumpOnReady).toBe(true);
    expect(fromFlying.jumpOnReady).toBe(false);
    expect(fromDistricts.jumpOnReady).toBe(false);
    const jumped = firstOpenReduce(fromWaiting, { type: 'jumped' });
    expect(jumped.phase).toBe('done');
    expect(jumped.jumpOnReady).toBe(false);
  });

  it('off ignores every event', () => {
    const off = firstOpenStart(false);
    for (const event of EVENTS) expect(firstOpenReduce(off, event)).toBe(off);
  });

  it('done ignores everything but the jump it asked for', () => {
    const done: FirstOpenState = firstOpenReduce(districts, { type: 'pinsDue' });
    for (const event of EVENTS) expect(firstOpenReduce(done, event)).toBe(done);
  });

  it('what each phase shows', () => {
    const shows = (phase: FirstOpenPhase) => firstOpenShows(phase);
    expect(shows('waiting')).toEqual({ level: false, pins: false, viewer: false });
    expect(shows('flying')).toEqual({ level: false, pins: false, viewer: false });
    expect(shows('districts')).toEqual({ level: true, pins: false, viewer: true });
    expect(shows('done')).toEqual({ level: true, pins: true, viewer: true });
    expect(shows('off')).toEqual({ level: true, pins: true, viewer: true });
  });
});

describe('MAP-first-open-sequence, the core', () => {
  const HOME: LngLatBounds = [-79.0, 35.9, -78.8, 36.05];
  const VIEWER: readonly MapViewerDistrict[] = [
    viewer(101, 'local', [-79.0, 35.9, -78.8, 36.05], true),
    viewer(102, 'local', [-78.95, 35.95, -78.9, 36.0], true),
    viewer(103, 'local', [-79.2, 35.8, -78.7, 36.1], false),
    viewer(104, 'county', [-79.1, 35.85, -78.7, 36.25], true),
  ];

  /** The input of a map asked for its first open; a later update passes the same with a change. */
  function firstOpen(change: Partial<ControllerInput> = {}): ControllerInput {
    return input({
      level: 'local',
      viewerDistricts: VIEWER,
      firstOpenSequence: true,
      homeBounds: HOME,
      ...change,
    });
  }

  function open(change: Partial<ControllerInput> = {}): MapControllerCore {
    const core = createMapControllerCore(firstOpen(change), clock);
    cores.push(core);
    return core;
  }

  function stateOf(core: MapControllerCore) {
    return core.getSnapshot().layerState;
  }

  function phaseOf(core: MapControllerCore): FirstOpenPhase {
    return core.getSnapshot().firstOpen.phase;
  }

  function youFeatures(snapshot: ControllerSnapshot) {
    return snapshot.overlay.features.filter((feature) => feature.properties['kind'] === 'you');
  }

  it('first open: the layers start with nothing drawn', () => {
    const core = open();
    expect(phaseOf(core)).toBe('waiting');
    expect(levelsOf(core)).toEqual({
      federal: { visible: false, shown: false },
      state: { visible: false, shown: false },
      local: { visible: true, shown: false },
      county: { visible: false, shown: false },
    });
    expect(stateOf(core).pinsShown).toBe(false);
    expect(stateOf(core).viewerTileIds).toEqual({ federal: [], state: [], local: [], county: [] });
    expect(youFeatures(core.getSnapshot())).toEqual([]);
  });

  it('first open: districts at the idle, pins one crossfade later', () => {
    const core = open();
    core.flightStarted(C0);
    expect(phaseOf(core)).toBe('flying');
    expect(levelsOf(core).local.shown).toBe(false);
    const seen = record(core);

    expect(core.idle(C1)).toBe(true);
    // One publish shows the level and cuts the viewer's outline and tag in with it.
    expect(seen).toHaveLength(1);
    expect(seen[0]?.layerState.levels.local).toEqual({ visible: true, shown: true });
    expect(seen[0]?.layerState.viewerTileIds.local).toEqual([101, 102]);
    expect(seen[0] === undefined ? [] : youFeatures(seen[0])).toHaveLength(1);
    expect(seen[0]?.layerState.pinsShown).toBe(false);
    expect(seen[0]?.firstOpen.phase).toBe('districts');

    vi.advanceTimersByTime(299);
    expect(stateOf(core).pinsShown).toBe(false);
    vi.advanceTimersByTime(1);
    expect(stateOf(core).pinsShown).toBe(true);
    expect(phaseOf(core)).toBe('done');
    expect(levelsOf(core).local).toEqual({ visible: true, shown: true });
  });

  it('first open: idles count only once the flight has ended', () => {
    const core = open();
    // Before the flight the map stands on the region's box.
    expect(core.idle(C0)).toBe(false);
    expect(phaseOf(core)).toBe('waiting');
    core.flightStarted(C0);
    // The stale idle of the opening camera.
    expect(core.idle({ ...C0, zoom: C0.zoom + 0.009 })).toBe(false);
    expect(phaseOf(core)).toBe('flying');
    expect(core.idle(C1)).toBe(true);
    expect(core.idle(C0)).toBe(true);
  });

  it('first open: the watchdog runs the last steps when no idle comes', () => {
    const core = open();
    core.flightStarted(C0);
    vi.advanceTimersByTime(1499);
    expect(levelsOf(core).local.shown).toBe(false);
    vi.advanceTimersByTime(1);
    expect(levelsOf(core).local.shown).toBe(true);
    expect(stateOf(core).viewerTileIds.local).toEqual([101, 102]);
    expect(stateOf(core).pinsShown).toBe(false);
    vi.advanceTimersByTime(299);
    expect(stateOf(core).pinsShown).toBe(false);
    vi.advanceTimersByTime(1);
    expect(stateOf(core).pinsShown).toBe(true);
  });

  it('first open: an idle clears the watchdog', () => {
    const core = open();
    core.flightStarted(C0);
    vi.advanceTimersByTime(1000);
    core.idle(C1);
    vi.advanceTimersByTime(300);
    expect(phaseOf(core)).toBe('done');
    const seen = record(core);
    vi.advanceTimersByTime(1500);
    expect(seen).toEqual([]);
  });

  it('first open: a move before ready is also bounded by the watchdog', () => {
    const core = open();
    core.otherMove();
    expect(phaseOf(core)).toBe('flying');
    vi.advanceTimersByTime(1499);
    expect(levelsOf(core).local.shown).toBe(false);
    vi.advanceTimersByTime(1);
    expect(levelsOf(core).local.shown).toBe(true);
  });

  it('first open: a level switch during the flight swaps the visible level without a crossfade', () => {
    const core = open();
    core.flightStarted(C0);
    const timers = vi.getTimerCount();
    const seen = record(core);
    core.update(firstOpen({ level: 'county' }));
    expect(seen).toHaveLength(1);
    expect(levelsOf(core).local).toEqual({ visible: false, shown: false });
    expect(levelsOf(core).county).toEqual({ visible: true, shown: false });
    // No frame and no crossfade timer were started.
    expect(vi.getTimerCount()).toBe(timers);
    vi.advanceTimersByTime(400);
    expect(seen).toHaveLength(1);

    core.idle(C1);
    expect(levelsOf(core).county).toEqual({ visible: true, shown: true });
    expect(visibleLevels(core)).toEqual(['county']);
    expect(stateOf(core).viewerTileIds.county).toEqual([104]);
    expect(stateOf(core).viewerTileIds.local).toEqual([]);
  });

  it('first open: a level switch after the districts crossfades as usual', () => {
    const core = open();
    core.flightStarted(C0);
    core.idle(C1);
    core.update(firstOpen({ level: 'county' }));
    expect(levelsOf(core).county).toEqual({ visible: true, shown: false });
    expect(levelsOf(core).local).toEqual({ visible: true, shown: true });
    vi.advanceTimersByTime(0);
    expect(levelsOf(core).county.shown).toBe(true);
    expect(levelsOf(core).local).toEqual({ visible: true, shown: false });
    vi.advanceTimersByTime(300);
    expect(visibleLevels(core)).toEqual(['county']);
    expect(stateOf(core).pinsShown).toBe(true);
  });

  it('first open: losing focus finishes the sequence', () => {
    const core = open();
    core.flightStarted(C0);
    core.update(firstOpen({ focused: false }));
    expect(phaseOf(core)).toBe('done');
    expect(core.getSnapshot().firstOpen.jumpOnReady).toBe(false);
    expect(levelsOf(core).local).toEqual({ visible: true, shown: true });
    expect(stateOf(core).pinsShown).toBe(true);
    expect(stateOf(core).viewerTileIds.local).toEqual([101, 102]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('first open: losing focus before ready asks for a jump to the home area', () => {
    const core = open();
    core.update(firstOpen({ focused: false }));
    expect(core.getSnapshot().firstOpen).toEqual({ phase: 'done', jumpOnReady: true });
    expect(levelsOf(core).local.shown).toBe(true);
    // Until the jump the map still stands on the region's box.
    expect(core.idle(C0)).toBe(false);
    core.jumped();
    expect(core.getSnapshot().firstOpen).toEqual({ phase: 'done', jumpOnReady: false });
    expect(core.idle(C1)).toBe(true);
  });

  it('first open: reduced motion turned on finishes the sequence', () => {
    const core = open();
    core.flightStarted(C0);
    core.update(firstOpen({ reducedMotion: true }));
    expect(phaseOf(core)).toBe('done');
    expect(core.getSnapshot().surfaceKey).toBe('reduced');
    expect(levelsOf(core).local.shown).toBe(true);
    expect(stateOf(core).pinsShown).toBe(true);
  });

  it('first open does not run under reduced motion', () => {
    const core = open({ reducedMotion: true });
    expect(phaseOf(core)).toBe('off');
    expect(levelsOf(core).local).toEqual({ visible: true, shown: true });
    expect(stateOf(core).pinsShown).toBe(true);
    expect(stateOf(core).viewerTileIds.local).toEqual([101, 102]);
  });

  it('first open does not run without a home area', () => {
    const core = open({ homeBounds: null });
    expect(phaseOf(core)).toBe('off');
    expect(levelsOf(core).local.shown).toBe(true);
    expect(stateOf(core).pinsShown).toBe(true);
  });

  it('first open does not run when it is not asked for', () => {
    const core = open({ firstOpenSequence: false });
    expect(phaseOf(core)).toBe('off');
    expect(levelsOf(core).local.shown).toBe(true);
    expect(stateOf(core).pinsShown).toBe(true);
    // Without the sequence every idle is a viewport.
    expect(core.idle(C0)).toBe(true);
  });

  it('only the value at the first run counts', () => {
    const core = open();
    core.flightStarted(C0);
    core.update(firstOpen({ firstOpenSequence: false }));
    expect(phaseOf(core)).toBe('flying');
    expect(levelsOf(core).local.shown).toBe(false);
    core.idle(C1);
    expect(phaseOf(core)).toBe('districts');
    vi.advanceTimersByTime(300);
    expect(phaseOf(core)).toBe('done');

    // And a core made without it never starts one.
    const plain = open({ firstOpenSequence: false });
    plain.update(firstOpen());
    expect(phaseOf(plain)).toBe('off');
  });

  it('disposing clears the sequence’s timers', () => {
    const flying = open();
    flying.flightStarted(C0);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    flying.dispose();
    expect(vi.getTimerCount()).toBe(0);

    const drawn = open();
    drawn.flightStarted(C0);
    drawn.idle(C1);
    drawn.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
