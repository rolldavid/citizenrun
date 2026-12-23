// MAP-controller: turns the map's props into the layer module's MapLayerState and owns every timer
// of the map: the level crossfade, the slot flips, the pulse, today, the viewport throttle and the
// hover delay. A pure core that the hook wraps, so the timers are tested without rendering a map.
// Camera values are kept in memory for the life of the map only and leave it through the callback.
// MAP-first-open-sequence is a pure reducer here, driven by the core's two timers and the surface's
// events as OfficeMap passes them on.
import {
  mapToday,
  mercatorBoundsToLngLat,
  outlineBoxArea,
  outlineToGeoJson,
} from '@citizenrun/shared';
import type { MapArea } from '@citizenrun/shared';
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

import { boundsCentre } from './camera';
import { MAP_LEVELS } from './layers';
import type { ColorSlot, MapColorMode, MapLayerState, MapLevel, MapMetric } from './layers';
import type {
  MapSelection,
  MapViewerDistrict,
  MapViewport,
  OutlineInput,
} from './office-map.types';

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

export type HoverTarget =
  | { kind: 'district'; name: string | null; count: number | null }
  | { kind: 'place'; title: string | null; count: number }
  | { kind: 'bubble'; count: number };

export type ControllerInput = {
  level: MapLevel;
  slot: ColorSlot; // the requested colors: { mode: colorModeFor(...), metric }
  selection: MapSelection | null;
  selectionLabel: { text: string; point: LngLat; below: boolean } | null;
  viewerDistricts: readonly MapViewerDistrict[];
  area: MapArea;
  zoom: number | null; // the last camera-idle zoom
  focused: boolean; // the screen is focused and the app is in the foreground
  reducedMotion: boolean;
  firstOpenSequence: boolean; // MAP-first-open-sequence: read once, when the core is created
  homeBounds: LngLatBounds | null; // MAP-first-open: read once, with firstOpenSequence
  clusterBelowZoom: number;
  youLabel: string; // explore:map.youTag
};

export type ControllerSnapshot = {
  layerState: MapLayerState;
  overlay: MapFeatureCollection; // MAP-layers: the cr-overlay features
  activeSlot: ColorSlot; // what the fills show now: the legend's colors
  surfaceKey: 'motion' | 'reduced';
  tooltip: { target: HoverTarget; point: ScreenPoint } | null;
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
  hover(target: HoverTarget | null, point: ScreenPoint | null): void;
  // MAP-first-open-sequence: what the surface did, as FirstOpenControls words it.
  flightStarted(start: MapCamera): void;
  otherMove(): void;
  idle(camera: MapCamera): boolean;
  jumped(): void;
  dispose(): void;
};

type Slot = 'a' | 'b';
type LevelState = { visible: boolean; shown: boolean };
type Handle = ReturnType<typeof globalThis.setTimeout>;

/** A crossfade in flight: a level switch or a slot flip, before (frame) or after (fade) its next frame. */
type LevelRun = { from: MapLevel; to: MapLevel; stage: 'frame' | 'fade'; timer: unknown };
type SlotRun = { target: Slot; stage: 'frame' | 'fade'; timer: unknown };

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

/** MAP-office-map's color mode: one issue chip, else "My issues", which is 'all' for a viewer with none. */
export function colorModeFor(
  colorBy: { issueId: string | null; metric: MapMetric },
  viewerIssueIds: readonly string[],
): MapColorMode {
  if (colorBy.issueId !== null) return { kind: 'issue', issueId: colorBy.issueId };
  if (viewerIssueIds.length > 0) return { kind: 'mine', issueIds: viewerIssueIds };
  return { kind: 'all' };
}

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
export function firstOpenShows(phase: FirstOpenPhase): {
  level: boolean;
  pins: boolean;
  viewer: boolean;
} {
  switch (phase) {
    case 'waiting':
    case 'flying':
      return { level: false, pins: false, viewer: false };
    case 'districts':
      return { level: true, pins: false, viewer: true };
    case 'done':
    case 'off':
      return { level: true, pins: true, viewer: true };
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

function otherSlot(slot: Slot): Slot {
  return slot === 'a' ? 'b' : 'a';
}

/** The level visible and, unless the first open holds it back, shown; no other level visible. */
function startLevels(level: MapLevel, shown: boolean): Record<MapLevel, LevelState> {
  const levels = {} as Record<MapLevel, LevelState>;
  for (const each of MAP_LEVELS) {
    levels[each] = { visible: each === level, shown: shown && each === level };
  }
  return levels;
}

/** MAP-selection: the selected district drawn from its tile feature, when it is of the shown level. */
function selectedDistrictOf(
  selection: MapSelection | null,
  level: MapLevel,
): MapLayerState['selectedDistrict'] {
  if (selection?.kind !== 'district' || selection.outline !== null) return null;
  return selection.level === level ? { level, tileId: selection.tileId } : null;
}

/** MAP-your-districts: the shown level's exact districts. */
function viewerDistrictsOf(
  districts: readonly MapViewerDistrict[],
  level: MapLevel,
): MapViewerDistrict[] {
  return districts.filter((district) => district.exact && district.level === level);
}

function pointFeature(
  point: LngLat,
  properties: MapGeoJsonFeature['properties'],
): MapGeoJsonFeature {
  return { type: 'Feature', id: null, geometry: { type: 'Point', coordinates: point }, properties };
}

/**
 * MAP-layers' cr-overlay: the selection's outline and label, and one You tag on the smallest of the
 * viewer's districts (PC7B-25). `you` is false until the first open draws the viewer's districts.
 */
function buildOverlay(input: ControllerInput, you: boolean): MapFeatureCollection {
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
  // The smallest outline's box wins; a tie keeps the earlier in the list.
  let smallest: { labelPoint: LngLat | null; outline: OutlineInput; area: number } | null = null;
  for (const district of you ? viewerDistrictsOf(input.viewerDistricts, input.level) : []) {
    if (district.outline === null) continue;
    const area = outlineBoxArea(district.outline.bbox);
    if (smallest === null || area < smallest.area) {
      smallest = { labelPoint: district.labelPoint, outline: district.outline, area };
    }
  }
  if (smallest !== null) {
    const point =
      smallest.labelPoint ?? boundsCentre(mercatorBoundsToLngLat(smallest.outline.bbox));
    features.push(pointFeature(point, { kind: 'you', label: input.youLabel }));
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
  let level = initial.level;
  let levels = startLevels(initial.level, !runs);
  let slots: { a: ColorSlot; b: ColorSlot; active: Slot } = {
    a: initial.slot,
    b: initial.slot,
    active: 'a',
  };
  let pendingSlot: ColorSlot | null = null;
  let levelRun: LevelRun | null = null;
  let slotRun: SlotRun | null = null;
  let today = mapToday(initial.area, time.now());
  let pulse: MapLayerState['pulse'] = 'high';
  let pulseTimer: unknown = null;
  let tickTimer: unknown = null;
  let tooltip: ControllerSnapshot['tooltip'] = null;
  let tooltipTimer: unknown = null;
  let viewportTimer: unknown = null;
  let pendingViewport: { viewport: MapViewport; report: (viewport: MapViewport) => void } | null =
    null;
  let overlayInputs: readonly unknown[] = [];
  let overlay: MapFeatureCollection = { type: 'FeatureCollection', features: [] };
  const listeners = new Set<() => void>();

  function crossfadeMs(): number {
    return input.reducedMotion ? motion.duration.fade : motion.duration.levelCrossfade;
  }

  function currentOverlay(you: boolean): MapFeatureCollection {
    const inputs = [
      input.selection,
      input.selectionLabel,
      input.viewerDistricts,
      input.level,
      input.youLabel,
      you,
    ];
    if (!same(inputs, overlayInputs)) {
      const next = buildOverlay(input, you);
      overlayInputs = inputs;
      if (!same(next, overlay)) overlay = next;
    }
    return overlay;
  }

  function build(): ControllerSnapshot {
    const shows = firstOpenShows(firstOpen.phase);
    const selectedDistrict = selectedDistrictOf(input.selection, input.level);
    const own = shows.viewer
      ? viewerDistrictsOf(input.viewerDistricts, input.level).map((district) => district.tileId)
      : [];
    const viewerTileIds = {} as Record<MapLevel, readonly number[]>;
    for (const each of MAP_LEVELS) viewerTileIds[each] = each === input.level ? own : [];
    const layerState: MapLayerState = {
      levels: {
        federal: { ...levels.federal },
        state: { ...levels.state },
        local: { ...levels.local },
        county: { ...levels.county },
      },
      slots: { ...slots },
      dimmed: selectedDistrict !== null,
      selectedDistrict,
      selectedPlaceTileId: input.selection?.kind === 'place' ? input.selection.tileId : null,
      viewerTileIds,
      today,
      pinsShown: shows.pins,
      pulse,
      reducedMotion: input.reducedMotion,
    };
    return {
      layerState,
      overlay: currentOverlay(shows.viewer),
      activeSlot: slots[slots.active],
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
    // The districts fade in under the level's own crossfade; the You outline and tag cut in with them.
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
  function swapLevel(to: MapLevel): void {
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
  function switchLevel(to: MapLevel): void {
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

  // MAP-issue-metric's recolor, done at once: the hidden slot takes the colors and becomes active.
  function flipAtOnce(slot: ColorSlot): void {
    const hidden = otherSlot(slots.active);
    slots = { ...slots, [hidden]: slot, active: hidden };
  }

  function finishSlotRun(): void {
    if (slotRun === null) return;
    stopTimeout(slotRun.timer);
    if (slotRun.stage === 'frame') slots = { ...slots, active: slotRun.target };
    slotRun = null;
    const pending = pendingSlot;
    pendingSlot = null;
    if (pending !== null && !same(pending, slots[slots.active])) flipAtOnce(pending);
  }

  // MAP-issue-metric: the new colors go into the hidden slot; next frame the slots cross; a request
  // during the crossfade waits as the one pending request and runs when it ends.
  function recolour(slot: ColorSlot): void {
    if (!input.focused || !running) {
      flipAtOnce(slot);
      return;
    }
    const target = otherSlot(slots.active);
    slots = { ...slots, [target]: slot };
    const run: SlotRun = { target, stage: 'frame', timer: null };
    slotRun = run;
    time.nextFrame(() => {
      if (slotRun !== run) return;
      slots = { ...slots, active: target };
      run.stage = 'fade';
      run.timer = time.setTimeout(() => {
        if (slotRun !== run) return;
        slotRun = null;
        const pending = pendingSlot;
        pendingSlot = null;
        if (pending !== null && !same(pending, slots[slots.active])) recolour(pending);
        publish();
      }, crossfadeMs());
      publish();
    });
  }

  function requestSlot(slot: ColorSlot): void {
    if (slotRun !== null) {
      pendingSlot = same(slot, slots[slotRun.target]) ? null : slot;
      return;
    }
    if (!same(slot, slots[slots.active])) recolour(slot);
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
    finishSlotRun();
    flushViewport();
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
      if (next.level !== level) {
        if (firstOpenShows(firstOpen.phase).level) switchLevel(next.level);
        else swapLevel(next.level);
      }
      requestSlot(next.slot);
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
      // A trailing throttle: the newest viewport, once, VIEWPORT_THROTTLE_MS after the first unreported one.
      pendingViewport = { viewport, report };
      viewportTimer ??= time.setTimeout(flushViewport, VIEWPORT_THROTTLE_MS);
    },
    hover(target, point) {
      tooltipTimer = stopTimeout(tooltipTimer);
      tooltip = null;
      if (target !== null && point !== null) {
        tooltipTimer = time.setTimeout(() => {
          tooltipTimer = null;
          tooltip = { target, point };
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
    level,
    slot,
    selection,
    selectionLabel,
    viewerDistricts,
    area,
    zoom,
    focused,
    clusterBelowZoom,
    youLabel,
    firstOpenSequence,
    homeBounds,
  } = input;
  useEffect(() => {
    core.update({
      level,
      slot,
      selection,
      selectionLabel,
      viewerDistricts,
      area,
      zoom,
      focused,
      reducedMotion,
      clusterBelowZoom,
      youLabel,
      firstOpenSequence,
      homeBounds,
    });
  }, [
    core,
    level,
    slot,
    selection,
    selectionLabel,
    viewerDistricts,
    area,
    zoom,
    focused,
    reducedMotion,
    clusterBelowZoom,
    youLabel,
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
