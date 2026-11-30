// MAP-controller: turns the map's props into the layer module's MapLayerState and owns every timer
// of the map: the level crossfade, the slot flips, the pulse, today, the viewport throttle and the
// hover delay. A pure core that the hook wraps, so the timers are tested without rendering a map.
// Camera values are kept in memory for the life of the map only and leave it through the callback.
import {
  mapToday,
  mercatorBoundsToLngLat,
  outlineBoxArea,
  outlineToGeoJson,
} from '@citizenrun/shared';
import type { MapArea } from '@citizenrun/shared';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import type { LngLat, MapFeatureCollection, MapGeoJsonFeature, ScreenPoint } from '@/platform/map';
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
  clusterBelowZoom: number;
  youLabel: string; // explore:map.youTag
};

export type ControllerSnapshot = {
  layerState: MapLayerState;
  overlay: MapFeatureCollection; // MAP-layers: the cr-overlay features
  activeSlot: ColorSlot; // what the fills show now: the legend's colors
  surfaceKey: 'motion' | 'reduced';
  tooltip: { target: HoverTarget; point: ScreenPoint } | null;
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

function startLevels(level: MapLevel): Record<MapLevel, LevelState> {
  const levels = {} as Record<MapLevel, LevelState>;
  for (const each of MAP_LEVELS) levels[each] = { visible: each === level, shown: each === level };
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

/** MAP-layers' cr-overlay: the selection's outline and label, and one You tag on the smallest of the viewer's districts (PC7B-25). */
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
  // The smallest outline's box wins; a tie keeps the earlier in the list.
  let smallest: { labelPoint: LngLat | null; outline: OutlineInput; area: number } | null = null;
  for (const district of viewerDistrictsOf(input.viewerDistricts, input.level)) {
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
  let level = initial.level;
  let levels = startLevels(initial.level);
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

  function currentOverlay(): MapFeatureCollection {
    const inputs = [
      input.selection,
      input.selectionLabel,
      input.viewerDistricts,
      input.level,
      input.youLabel,
    ];
    if (!same(inputs, overlayInputs)) {
      const next = buildOverlay(input);
      overlayInputs = inputs;
      if (!same(next, overlay)) overlay = next;
    }
    return overlay;
  }

  function build(): ControllerSnapshot {
    const selectedDistrict = selectedDistrictOf(input.selection, input.level);
    const own = viewerDistrictsOf(input.viewerDistricts, input.level).map(
      (district) => district.tileId,
    );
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
      pinsShown: true,
      pulse,
      reducedMotion: input.reducedMotion,
    };
    return {
      layerState,
      overlay: currentOverlay(),
      activeSlot: slots[slots.active],
      surfaceKey: input.reducedMotion ? 'reduced' : 'motion',
      tooltip,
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
      if (wasAwake && !next.focused) sleep();
      if (next.level !== level) switchLevel(next.level);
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
    dispose() {
      sleep();
      running = false;
      publish();
    },
  };
}

/** MAP-controller as a hook: the map's one read of reduced motion (MAP-reduced-motion). */
export function useMapController(
  input: Omit<ControllerInput, 'reducedMotion'>,
): ControllerSnapshot & { core: MapControllerCore } {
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
  return { ...snapshot, core };
}
