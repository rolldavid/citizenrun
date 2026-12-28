// MAP-controller: turns the map's props into the layer module's MapLayerState and owns every timer
// of the map: the level crossfade, the pulse, today, the viewport throttle and the hover delay. A pure core that the hook wraps, so the timers are tested without rendering a map.
// Camera values are kept in memory for the life of the map only and leave it through the callback.
// MAP-first-open-sequence is a pure reducer here, driven by the core's two timers and the surface's
// events as OfficeMap passes them on.
import { mapToday, outlineToGeoJson } from '@citizenrun/shared';
import type { MapArea, TileFilterKeys } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';

import type {
  LngLat,
  LngLatBounds,
  MapCamera,
  MapFeatureCollection,
  MapGeoJsonFeature,
  ScreenPoint,
} from '@/platform/map';
import { motion, useReducedMotion } from '@/ui/motion';
import { gesture } from '@/ui/tokens';

import { MAP_LEVELS, pictureOf } from './layer-ids';
import type { MapPicture } from './layer-ids';
import type { MapLayerState, MapLevel } from './layers';
import { buildMatchCount } from './match-count';
import type { MapFilter, MatchCount } from './match-count';
import type { MapSelection, MapViewport } from './office-map.types';

export const VIEWPORT_THROTTLE_MS = 250; // MAP-office-map: onViewportChange at most once every 250 ms
export const TODAY_TICK_MS = 60_000; // PC7B-15
export const SAME_CAMERA_ZOOM_EPSILON = 0.01; // MAP-first-open-sequence
export const SAME_CAMERA_DEGREE_EPSILON = 0.000001; // MAP-first-open-sequence

export type FirstOpenPhase = 'off' | 'waiting' | 'flying' | 'districts' | 'done';

export type FirstOpenState = {
  phase: FirstOpenPhase;
  start: MapCamera | null; // the camera read just before the sequence's own fitBounds; null otherwise
  replaced: boolean; // another camera move took the flight's place
  jumpOnReady: boolean; // the sequence ended before `ready`; jump to the home area when it comes
};

export type FirstOpenEvent =
  | { type: 'flightStarted'; start: MapCamera }
  | { type: 'otherMove' }
  | { type: 'idle'; camera: MapCamera }
  | { type: 'watchdog' }
  | { type: 'pinsDue' }
  | { type: 'finishNow' }
  | { type: 'jumped' };

/** What OfficeMap reads of the sequence and tells it. */
export type FirstOpenControls = {
  phase: FirstOpenPhase;
  jumpOnReady: boolean;
  /** Call after OfficeMap has read the camera and issued the sequence's fitBounds. */
  flightStarted(start: MapCamera): void;
  /** Call before any other camera move the map starts (requests, handle methods, Jump, zoom buttons, a bubble press, a selection fit). */
  otherMove(): void;
  /** Call from onCameraIdle before anything else; returns whether the idle counts as a viewport (false while waiting, and for the stale idle that flying ignores). */
  idle(camera: MapCamera): boolean;
  /** Call after the jump that jumpOnReady asked for. */
  jumped(): void;
};

/**
 * What is under the pointer. `count` is the offices that pass the filters; `level` the level whose
 * word starts the tooltip. `own`: a press lists more than `count`, which is the district's own offices.
 */
export type HoverTarget =
  | {
      kind: 'district';
      name: string | null;
      count: number | null;
      level: MapLevel | null;
      own: boolean;
    }
  // level: null where its offices are of more than one
  | { kind: 'place'; title: string | null; count: number; level: MapLevel | null }
  // A number that names no place: a cell of an older tile version.
  | { kind: 'bubble'; count: number };

export type ControllerInput = {
  filter: MapFilter; // what narrows the map: the level, the chosen issue and the filters a tile can answer
  filterKeys: TileFilterKeys | undefined; // MapMeta.filterKeys; absent for an older tile version
  selection: MapSelection | null;
  /** The chosen place while the camera is on its way to it. */
  openingDistrictId?: string | null;
  selectionLabel: { text: string; point: LngLat; below: boolean } | null;
  area: MapArea;
  zoom: number | null; // the last camera-idle zoom
  focused: boolean; // the screen is focused and the app is in the foreground
  reducedMotion: boolean;
  firstOpenSequence: boolean; // MAP-first-open-sequence: read once, when the core is created
  homeBounds: LngLatBounds | null; // MAP-first-open: read once, with firstOpenSequence
  clusterBelowZoom: number;
};

export type ControllerSnapshot = {
  layerState: MapLayerState;
  overlay: MapFeatureCollection; // MAP-layers: the cr-overlay features
  surfaceKey: 'motion' | 'reduced';
  /** `clear`: how far the tooltip keeps from the point, so it never stands on the number it is about. */
  tooltip: { target: HoverTarget; point: ScreenPoint; clear: number } | null;
  firstOpen: { phase: FirstOpenPhase; jumpOnReady: boolean }; // MAP-first-open-sequence
};

export type ControllerClock = {
  now(): Date;
  nextFrame(callback: () => void): void;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(callback: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
};

export type MapControllerCore = {
  update(input: ControllerInput): void;
  getSnapshot(): ControllerSnapshot; // the same object until something changes
  subscribe(listener: () => void): () => void;
  cameraIdle(viewport: MapViewport, report: (viewport: MapViewport) => void): void;
  /** Reports a view that is still held back: what comes next is told after it. */
  reportViewport(): void;
  /**
   * The camera has been sent to `viewport`, and is there after `durationMs`: reported at once, in the place
   * of any view not reported yet. Where a press stops it on the way, the map still says where it was going.
   */
  cameraSent(
    viewport: MapViewport,
    report: (viewport: MapViewport) => void,
    durationMs: number,
  ): void;
  hover(target: HoverTarget | null, point: ScreenPoint | null, clear?: number): void;
  // MAP-first-open-sequence: what the surface did, as FirstOpenControls words it.
  flightStarted(start: MapCamera): void;
  otherMove(): void;
  idle(camera: MapCamera): boolean;
  jumped(): void;
  dispose(): void;
};

type LevelState = { visible: boolean; shown: boolean };
type Handle = ReturnType<typeof globalThis.setTimeout>;

/** A level switch in flight, before (frame) or after (fade) its next frame. */
type LevelRun = { from: MapPicture; to: MapPicture; stage: 'frame' | 'fade'; timer: unknown };

const PICTURES: readonly MapPicture[] = ['all', ...MAP_LEVELS];

const defaultClock: ControllerClock = {
  now: () => new Date(),
  nextFrame: (callback) => {
    requestAnimationFrame(() => {
      callback();
    });
  },
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle as Handle);
  },
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => {
    clearInterval(handle as Handle);
  },
};

/** True when two cameras are the same place: zoom within 0.01 and centre within 1e-6 degrees. */
export function sameCamera(a: MapCamera, b: MapCamera): boolean {
  return (
    Math.abs(a.zoom - b.zoom) <= SAME_CAMERA_ZOOM_EPSILON &&
    Math.abs(a.center[0] - b.center[0]) <= SAME_CAMERA_DEGREE_EPSILON &&
    Math.abs(a.center[1] - b.center[1]) <= SAME_CAMERA_DEGREE_EPSILON
  );
}

/** Phase 'waiting' when the sequence runs for this mount, else 'off'. */
export function firstOpenStart(runs: boolean): FirstOpenState {
  return { phase: runs ? 'waiting' : 'off', start: null, replaced: false, jumpOnReady: false };
}

/** The one transition function of MAP-first-open-sequence. A pair it does not name leaves the state as it is. */
export function firstOpenReduce(state: FirstOpenState, event: FirstOpenEvent): FirstOpenState {
  const { phase } = state;
  if (phase === 'waiting') {
    if (event.type === 'flightStarted') {
      return { ...state, phase: 'flying', start: event.start, replaced: false };
    }
    // The sequence makes no fitBounds of its own afterwards.
    if (event.type === 'otherMove') {
      return { ...state, phase: 'flying', start: null, replaced: true };
    }
    if (event.type === 'finishNow') return { ...state, phase: 'done', jumpOnReady: true };
    return state;
  }
  if (phase === 'flying') {
    if (event.type === 'idle') {
      // An idle at the starting camera is the stale idle of the initial camera.
      const ends = state.replaced || state.start === null || !sameCamera(event.camera, state.start);
      return ends ? { ...state, phase: 'districts', start: null } : state;
    }
    if (event.type === 'watchdog') return { ...state, phase: 'districts', start: null };
    if (event.type === 'otherMove') return state.replaced ? state : { ...state, replaced: true };
    if (event.type === 'finishNow') return { ...state, phase: 'done', start: null };
    return state;
  }
  if (phase === 'districts') {
    return event.type === 'pinsDue' || event.type === 'finishNow'
      ? { ...state, phase: 'done' }
      : state;
  }
  if (phase === 'done') {
    return event.type === 'jumped' && state.jumpOnReady ? { ...state, jumpOnReady: false } : state;
  }
  return state;
}

/** What the layer state shows in a phase. */
export function firstOpenShows(phase: FirstOpenPhase): { level: boolean; pins: boolean } {
  switch (phase) {
    case 'waiting':
    case 'flying':
      return { level: false, pins: false };
    case 'districts':
      return { level: true, pins: false };
    case 'done':
    case 'off':
      return { level: true, pins: true };
  }
}

/** Structural equality of plain data: primitives, arrays and plain objects. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => same(item, b[i]));
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && same(left[key], right[key]))
  );
}

/** The picture visible and, unless the first open holds it back, shown; no other visible. */
function startLevels(level: MapPicture, shown: boolean): Record<MapPicture, LevelState> {
  const levels = {} as Record<MapPicture, LevelState>;
  for (const each of PICTURES) {
    levels[each] = { visible: each === level, shown: shown && each === level };
  }
  return levels;
}

/**
 * MAP-selection: the selected district drawn from its tile feature, whatever level is chosen: a
 * precinct from the precinct tiles, any other district from its level's.
 */
function selectedDistrictOf(selection: MapSelection | null): MapLayerState['selectedDistrict'] {
  if (selection?.kind !== 'district' || selection.outline !== null) return null;
  return {
    source: selection.districtKind === 'precinct' ? 'precinct' : selection.level,
    districtId: selection.districtId,
    state: selection.state ?? null,
  };
}

function pointFeature(
  point: LngLat,
  properties: MapGeoJsonFeature['properties'],
): MapGeoJsonFeature {
  return { type: 'Feature', id: null, geometry: { type: 'Point', coordinates: point }, properties };
}

/** MAP-layers' cr-overlay: the selection's outline, when no tile draws it, and its name. */
function buildOverlay(input: ControllerInput): MapFeatureCollection {
  const features: MapGeoJsonFeature[] = [];
  const { selection, selectionLabel } = input;
  if (selection?.kind === 'district' && selection.outline !== null) {
    const lines = outlineToGeoJson(selection.outline);
    if (lines !== null) {
      features.push({
        type: 'Feature',
        id: null,
        geometry: lines,
        properties: { kind: 'outline' },
      });
    }
  }
  if (selectionLabel !== null) {
    features.push(
      pointFeature(selectionLabel.point, {
        kind: 'label',
        label: selectionLabel.text,
        below: selectionLabel.below,
      }),
    );
  }
  return { type: 'FeatureCollection', features };
}

/** A camera this near the end of its way has arrived. */
const ARRIVING_MS = 50;

export function createMapControllerCore(
  initial: ControllerInput,
  clock?: Partial<ControllerClock>,
): MapControllerCore {
  const time: ControllerClock = { ...defaultClock, ...clock };
  let input = initial;
  // Whether the core runs its timers: false after dispose, until the next update.
  let running = true;
  // MAP-first-open-sequence: decided once, here. A later change of firstOpenSequence is ignored,
  // because it turns false right after the first open and must not cancel a running sequence.
  const runs = initial.firstOpenSequence && initial.homeBounds !== null && !initial.reducedMotion;
  let firstOpen = firstOpenStart(runs);
  let watchdogTimer: unknown = null;
  let pinsTimer: unknown = null;
  // What is drawn: the picture of the filters' level, the borders of places with All.
  let level = pictureOf(initial.filter.level);
  let levels = startLevels(level, !runs);
  let levelRun: LevelRun | null = null;
  let today = mapToday(initial.area, time.now());
  let pulse: MapLayerState['pulse'] = 'high';
  let pulseTimer: unknown = null;
  let tickTimer: unknown = null;
  let tooltip: ControllerSnapshot['tooltip'] = null;
  let tooltipTimer: unknown = null;
  let viewportTimer: unknown = null;
  /** Runs while the camera is on a way that was reported. */
  let onTheWay: unknown = null;
  let pendingViewport: { viewport: MapViewport; report: (viewport: MapViewport) => void } | null =
    null;
  let overlayInputs: readonly unknown[] = [];
  let overlay: MapFeatureCollection = { type: 'FeatureCollection', features: [] };
  const listeners = new Set<() => void>();

  function crossfadeMs(): number {
    return input.reducedMotion ? motion.duration.fade : motion.duration.levelCrossfade;
  }

  let matchInputs: readonly unknown[] = [];
  let match: MatchCount = buildMatchCount(initial.filter, initial.filterKeys, today);

  /** The filters' count, rebuilt only when a filter, the tile version's keys or the day changes. */
  function currentMatch(): MatchCount {
    const inputs = [input.filter, input.filterKeys, today];
    if (inputs.some((each, index) => each !== matchInputs[index])) {
      matchInputs = inputs;
      const next = buildMatchCount(input.filter, input.filterKeys, today);
      if (!same(next, match)) match = next;
    }
    return match;
  }

  function currentOverlay(): MapFeatureCollection {
    const inputs = [input.selection, input.selectionLabel];
    if (!same(inputs, overlayInputs)) {
      const next = buildOverlay(input);
      overlayInputs = inputs;
      if (!same(next, overlay)) overlay = next;
    }
    return overlay;
  }

  function build(): ControllerSnapshot {
    const shows = firstOpenShows(firstOpen.phase);
    const layerState: MapLayerState = {
      levels: {
        all: { ...levels.all },
        federal: { ...levels.federal },
        state: { ...levels.state },
        county: { ...levels.county },
        local: { ...levels.local },
        special: { ...levels.special },
      },
      chosen: level === 'all' ? null : level,
      match: currentMatch(),
      issueId: input.filter.issueId,
      selectedDistrict: selectedDistrictOf(input.selection),
      outlined: input.selection?.kind === 'district' && input.selection.outline !== null,
      selectedPlaceTileId: input.selection?.kind === 'place' ? input.selection.tileId : null,
      openingDistrictId: input.openingDistrictId ?? null,
      today,
      pinsShown: shows.pins,
      pulse,
      reducedMotion: input.reducedMotion,
    };
    return {
      layerState,
      overlay: currentOverlay(),
      surfaceKey: input.reducedMotion ? 'reduced' : 'motion',
      tooltip,
      firstOpen: { phase: firstOpen.phase, jumpOnReady: firstOpen.jumpOnReady },
    };
  }

  let snapshot = build();

  /** Publishes a new snapshot when anything in it changed; the old object otherwise. */
  function publish(): void {
    const next = build();
    if (same(next, snapshot)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  }

  function stopTimeout(handle: unknown): null {
    if (handle !== null) time.clearTimeout(handle);
    return null;
  }

  function stopInterval(handle: unknown): null {
    if (handle !== null) time.clearInterval(handle);
    return null;
  }

  /**
   * MAP-first-open-sequence: one event through the reducer, with what a new phase brings. The
   * watchdog runs from the start of the flight to the districts; the pins follow one crossfade
   * after them. The caller publishes.
   */
  function applyFirstOpen(event: FirstOpenEvent): void {
    const before = firstOpen;
    firstOpen = firstOpenReduce(before, event);
    if (firstOpen.phase === before.phase) return;
    watchdogTimer = stopTimeout(watchdogTimer);
    pinsTimer = stopTimeout(pinsTimer);
    // The districts fade in under the level's own crossfade.
    if (!firstOpenShows(before.phase).level && firstOpenShows(firstOpen.phase).level) {
      levels = { ...levels, [level]: { visible: true, shown: true } };
    }
    if (firstOpen.phase === 'flying') {
      watchdogTimer = time.setTimeout(() => {
        watchdogTimer = null;
        applyFirstOpen({ type: 'watchdog' });
        publish();
      }, motion.duration.cameraFly + motion.duration.levelCrossfade);
    } else if (firstOpen.phase === 'districts') {
      pinsTimer = time.setTimeout(() => {
        pinsTimer = null;
        applyFirstOpen({ type: 'pinsDue' });
        publish();
      }, motion.duration.levelCrossfade);
    }
  }

  // MAP-first-open-sequence: a level change before the districts are drawn swaps the visible level
  // with no crossfade; the sequence then shows the new one.
  function swapLevel(to: MapPicture): void {
    levels = {
      ...levels,
      [level]: { visible: false, shown: false },
      [to]: { visible: true, shown: false },
    };
    level = to;
  }

  // MAP-level-switch, step 3 at once: the outgoing level stops drawing and loading.
  function finishLevelRun(): void {
    if (levelRun === null) return;
    const { from, to, stage, timer } = levelRun;
    stopTimeout(timer);
    if (stage === 'frame') levels = { ...levels, [to]: { visible: true, shown: true } };
    levels = { ...levels, [from]: { visible: false, shown: false } };
    levelRun = null;
  }

  // MAP-level-switch: (1) the new level visible at opacity 0; (2) next frame, the two cross;
  // (3) after the crossfade, the old level is not visible.
  function switchLevel(to: MapPicture): void {
    if (levelRun !== null) {
      // A switch before step 3 runs step 3 for the outgoing level at once and starts again.
      const { from } = levelRun;
      stopTimeout(levelRun.timer);
      levels = { ...levels, [from]: { visible: false, shown: false } };
      levelRun = null;
    }
    const from = level;
    level = to;
    if (!input.focused || !running) {
      levels = {
        ...levels,
        [from]: { visible: false, shown: false },
        [to]: { visible: true, shown: true },
      };
      return;
    }
    levels = { ...levels, [to]: { visible: true, shown: false } };
    const run: LevelRun = { from, to, stage: 'frame', timer: null };
    levelRun = run;
    // A run that ended early is no longer the current one, so its frame does nothing.
    time.nextFrame(() => {
      if (levelRun !== run) return;
      levels = {
        ...levels,
        [to]: { visible: true, shown: true },
        [from]: { visible: levels[from].visible, shown: false },
      };
      run.stage = 'fade';
      run.timer = time.setTimeout(() => {
        if (levelRun !== run) return;
        levelRun = null;
        levels = { ...levels, [from]: { visible: false, shown: false } };
        publish();
      }, crossfadeMs());
      publish();
    });
  }

  function refreshToday(): void {
    today = mapToday(input.area, time.now());
  }

  // MAP-pulse and MAP-today: the two intervals, each running only under its conditions.
  function syncIntervals(): void {
    const awake = running && input.focused;
    const pulsing =
      awake && !input.reducedMotion && input.zoom !== null && input.zoom >= input.clusterBelowZoom;
    if (pulsing && pulseTimer === null) {
      pulseTimer = time.setInterval(() => {
        pulse = pulse === 'high' ? 'low' : 'high';
        publish();
      }, motion.duration.mapPulse);
    } else if (!pulsing) {
      pulseTimer = stopInterval(pulseTimer);
      pulse = 'high';
    }
    if (awake && tickTimer === null) {
      tickTimer = time.setInterval(() => {
        refreshToday();
        publish();
      }, TODAY_TICK_MS);
    } else if (!awake) {
      tickTimer = stopInterval(tickTimer);
    }
  }

  function flushViewport(): void {
    viewportTimer = stopTimeout(viewportTimer);
    const pending = pendingViewport;
    pendingViewport = null;
    if (pending !== null) pending.report(pending.viewport);
  }

  /** The background: running crossfades end at once, and every timer and interval is cleared. */
  function sleep(): void {
    finishLevelRun();
    flushViewport();
    onTheWay = stopTimeout(onTheWay);
    tooltipTimer = stopTimeout(tooltipTimer);
    watchdogTimer = stopTimeout(watchdogTimer);
    pinsTimer = stopTimeout(pinsTimer);
    pulseTimer = stopInterval(pulseTimer);
    tickTimer = stopInterval(tickTimer);
    pulse = 'high';
  }

  // A core made focused starts its intervals at once (the hook makes its core unfocused).
  syncIntervals();

  return {
    update(next) {
      const wasAwake = running && input.focused;
      const previous = input;
      input = next;
      running = true;
      if (wasAwake && !next.focused) {
        sleep();
        // Nobody returns to a half-run sequence.
        applyFirstOpen({ type: 'finishNow' });
      }
      if (next.reducedMotion) applyFirstOpen({ type: 'finishNow' });
      const picture = pictureOf(next.filter.level);
      if (picture !== level) {
        if (firstOpenShows(firstOpen.phase).level) switchLevel(picture);
        else swapLevel(picture);
      }
      if (next.area !== previous.area || (next.focused && !wasAwake)) refreshToday();
      syncIntervals();
      publish();
    },
    getSnapshot() {
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    cameraIdle(viewport, report) {
      if (onTheWay !== null) {
        onTheWay = stopTimeout(onTheWay);
        return;
      }
      // A trailing throttle: the newest viewport, once, VIEWPORT_THROTTLE_MS after the first unreported one.
      pendingViewport = { viewport, report };
      viewportTimer ??= time.setTimeout(flushViewport, VIEWPORT_THROTTLE_MS);
    },
    reportViewport: flushViewport,
    cameraSent(viewport, report, durationMs) {
      viewportTimer = stopTimeout(viewportTimer);
      pendingViewport = null;
      onTheWay = stopTimeout(onTheWay);
      if (durationMs > ARRIVING_MS) {
        onTheWay = time.setTimeout(() => {
          onTheWay = null;
        }, durationMs - ARRIVING_MS);
      }
      report(viewport);
    },
    hover(target, point, clear = 0) {
      if (target === null && tooltip === null && tooltipTimer === null) return;
      tooltipTimer = stopTimeout(tooltipTimer);
      tooltip = null;
      if (target !== null && point !== null) {
        tooltipTimer = time.setTimeout(() => {
          tooltipTimer = null;
          tooltip = { target, point, clear };
          publish();
        }, gesture.tooltipHoverDelayMs);
      }
      publish();
    },
    flightStarted(start) {
      applyFirstOpen({ type: 'flightStarted', start });
      publish();
    },
    otherMove() {
      applyFirstOpen({ type: 'otherMove' });
      publish();
    },
    idle(camera) {
      // Before the flight, and before the jump that takes its place, the map still stands on the
      // region's box: that view is never the session's.
      const before = firstOpen;
      if (before.phase === 'waiting' || before.jumpOnReady) return false;
      if (before.phase !== 'flying') return true;
      applyFirstOpen({ type: 'idle', camera });
      publish();
      // The reducer hands back the same state for the stale idle of the opening camera.
      return firstOpen !== before;
    },
    jumped() {
      applyFirstOpen({ type: 'jumped' });
      publish();
    },
    dispose() {
      sleep();
      running = false;
      publish();
    },
  };
}

/** What the hook hands OfficeMap: the snapshot, the core, and the sequence with its four calls. */
export type MapController = Omit<ControllerSnapshot, 'firstOpen'> & {
  core: MapControllerCore;
  firstOpen: FirstOpenControls;
};

/** MAP-controller as a hook: the map's one read of reduced motion (MAP-reduced-motion). */
export function useMapController(input: Omit<ControllerInput, 'reducedMotion'>): MapController {
  const reducedMotion = useReducedMotion();
  // Created once and unfocused, so no timer starts during render; the first effect brings it in.
  const [core] = useState(() =>
    createMapControllerCore({ ...input, reducedMotion, focused: false }),
  );
  const {
    filter,
    filterKeys,
    selection,
    openingDistrictId,
    selectionLabel,
    area,
    zoom,
    focused,
    clusterBelowZoom,
    firstOpenSequence,
    homeBounds,
  } = input;
  useEffect(() => {
    core.update({
      filter,
      filterKeys,
      selection,
      openingDistrictId: openingDistrictId ?? null,
      selectionLabel,
      area,
      zoom,
      focused,
      reducedMotion,
      clusterBelowZoom,
      firstOpenSequence,
      homeBounds,
    });
  }, [
    core,
    filter,
    filterKeys,
    selection,
    openingDistrictId,
    selectionLabel,
    area,
    zoom,
    focused,
    reducedMotion,
    clusterBelowZoom,
    firstOpenSequence,
    homeBounds,
  ]);
  useEffect(
    () => () => {
      core.dispose();
    },
    [core],
  );
  const subscribe = useCallback((listener: () => void) => core.subscribe(listener), [core]);
  const getSnapshot = useCallback(() => core.getSnapshot(), [core]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const { phase, jumpOnReady } = snapshot.firstOpen;
  const firstOpen = useMemo<FirstOpenControls>(
    () => ({
      phase,
      jumpOnReady,
      flightStarted: (start) => {
        core.flightStarted(start);
      },
      otherMove: () => {
        core.otherMove();
      },
      idle: (camera) => core.idle(camera),
      jumped: () => {
        core.jumped();
      },
    }),
    [core, phase, jumpOnReady],
  );
  return { ...snapshot, core, firstOpen };
}
