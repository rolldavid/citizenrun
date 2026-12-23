// MAP-office-map: the map of districts and offices on the platform surface, with its controls,
// states, keyboard ring, selected-pin marker and hover tooltip. It fetches nothing and never asks
// which platform it is on: it reads what the surface supports. Camera values and the viewport stay
// in memory and leave only through the callbacks (MAP-privacy).
import { OFFICE_ART_IDS } from '@citizenrun/cards';
import {
  MAP_WEB_CSS,
  REGIONS,
  countKey,
  mapThemeTokens,
  mapWebCssVariables,
  mercatorBoundsToLngLat,
  typeRoles,
} from '@citizenrun/shared';
import type { MapArea } from '@citizenrun/shared';
import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useAppFocused } from '@/lib/app-activity';
import { appVariant } from '@/lib/i18n';
import { useScreenFocused } from '@/lib/navigation';
import { head } from '@/platform/head';
import { map } from '@/platform/map';
import type {
  FeatureTarget,
  LngLat,
  LngLatBounds,
  MapCamera,
  MapFeature,
  MapHandle,
  MapHit,
  MapStatus,
  MapSurfaceProps,
} from '@/platform/map';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { playHaptic } from '@/ui/haptic';
import { motion } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, rule, space } from '@/ui/tokens';

import {
  boundsCentre,
  cameraPadding,
  decideCameraRequest,
  durationOf,
  legendLift,
  regionAtOpen,
  regionMaxBounds,
  selectionMove,
} from './camera';
import type { RequestDecision } from './camera';
import { AttributionButton } from './controls/attribution-button';
import { CentreMark } from './controls/centre-mark';
import { HoverTooltip } from './controls/hover-tooltip';
import { JumpControl } from './controls/jump-control';
import { Legend } from './controls/legend';
import { LevelSwitch } from './controls/level-switch';
import { MapLoading } from './controls/map-loading';
import { MapNotice, noticeKindFor } from './controls/map-notice';
import { NearMeButton } from './controls/near-me-button';
import { SelectedPinMarker, useSelectedPinMotion } from './controls/selected-pin-marker';
import { ZoomButtons } from './controls/zoom-buttons';
import { firstOpenFlight, openingView } from './home-bounds';
import type { OpeningView } from './home-bounds';
import { SOURCE_ORDER, buildLayers, interactiveLayerIds } from './layers';
import type { MapColorMode, MapLayerDeps, MapLevel } from './layers';
import { ATTRIBUTION_FULL_FROM, MAX_ZOOM, MIN_ZOOM } from './map-constants';
import type { MapSelection, MapViewport, OfficeMapProps } from './office-map.types';
import {
  buildNeighbourRing,
  districtSelectionFrom,
  featureCentre,
  placeSelectionFrom,
  resolvePress,
  stepRing,
} from './selection';
import type { NeighbourRing } from './selection';
import { colorModeFor, firstOpenShows, useMapController } from './use-map-controller';
import type { HoverTarget } from './use-map-controller';

type Status =
  | { kind: 'loading' }
  | { kind: 'ready'; styleErrors: number }
  | { kind: 'error' }
  | { kind: 'unsupported' };

type SelectionCause = 'press' | 'neighbor' | 'key';
type RegionTarget = Extract<RequestDecision, { kind: 'change-region' }>['target'];

const PIN_HIT_LAYER = 'cr-pins-hit';
const BUBBLE_HIT_LAYER = 'cr-bubbles-hit';
const DISTRICTS_SOURCE_LAYER = 'districts';
const HOVER_STATE = 'hover';
const MAP_RENDER_MODE: MapSurfaceProps['renderMode'] = 'default'; // D-203
/** The sprite's names: one per pin glyph, plus the dot and the You tag's box. */
const SPRITE_NAMES: readonly string[] = [...OFFICE_ART_IDS, 'map-dot', 'map-box'];

const ROOT: ViewStyle = { flex: 1, overflow: 'hidden' };
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// Read by a screen reader right after the map, and never drawn.
const UNSEEN: ViewStyle = { width: 0, height: 0, overflow: 'hidden' };
const FREE_AREA: ViewStyle = {
  position: 'absolute',
  alignItems: 'center',
  justifyContent: 'center',
};
const TOP_ROW: ViewStyle = {
  position: 'absolute',
  top: mapStyle.controlInset,
  right: mapStyle.controlInset,
  left: mapStyle.controlInset,
  flexDirection: 'row',
  // A map narrower than both groups (the expanded map pane beside the filter panel) puts the right
  // group under the level switch, at the right, instead of over it.
  flexWrap: 'wrap',
  alignItems: 'flex-start',
  justifyContent: 'space-between',
  gap: space.x2,
};
const TOP_LEFT: ViewStyle = { flexShrink: 1, alignItems: 'flex-start', gap: space.x1 };
// No wider than the row, so on a narrow map the level switch gives up the room at its cells' sides
// instead of running past the map's edge.
const SWITCH_BOX: ViewStyle = { maxWidth: '100%' };
const TOP_RIGHT: ViewStyle = {
  flexShrink: 0,
  marginLeft: 'auto',
  alignItems: 'flex-end',
  gap: space.x2,
};
// Below this much free height the scale moves into the metric menu.
const INLINE_SCALE_HEIGHT = 440;
const LEGEND_STACK: ViewStyle = { maxWidth: '100%', alignItems: 'flex-start', gap: space.x2 };
const LEGEND_CORNER: ViewStyle = {
  position: 'absolute',
  left: mapStyle.controlInset,
  right: mapStyle.controlInset,
  alignItems: 'flex-start',
};
// MAP-attribution: the credit keeps the corner the library's own control has on the web.
const CREDIT_CORNER: ViewStyle = { position: 'absolute', right: mapStyle.controlInset };
const STATUS_LINE: ViewStyle = {
  paddingVertical: space.pip,
  paddingHorizontal: space.x2,
  borderRadius: radius.small,
};

function districtTarget(level: MapLevel, id: number): FeatureTarget {
  return { sourceId: `cr-districts-${level}`, sourceLayer: DISTRICTS_SOURCE_LAYER, id };
}

function fillLayerOf(level: MapLevel, slot: 'a' | 'b'): string {
  return `cr-${level}-fill-${slot}`;
}

function numberOf(feature: MapFeature, key: string): number | null {
  const value = feature.properties[key];
  return typeof value === 'number' ? value : null;
}

function stringOf(feature: MapFeature, key: string): string | null {
  const value = feature.properties[key];
  return typeof value === 'string' ? value : null;
}

/** MAP-hover: what the tooltip names. A pin or a bubble under the pointer wins over the district it stands in. */
function hoverTargetOf(hit: MapHit, fillLayer: string, mode: MapColorMode): HoverTarget | null {
  for (const feature of hit.features) {
    if (feature.layerId === BUBBLE_HIT_LAYER) {
      // The number the bubble shows: the issue's offices in issue mode, every office otherwise.
      const count = numberOf(feature, mode.kind === 'issue' ? countKey(mode.issueId) : 'count');
      return count === null ? null : { kind: 'bubble', count };
    }
    if (feature.layerId === PIN_HIT_LAYER) {
      const count = numberOf(feature, 'count');
      return count === null ? null : { kind: 'place', title: stringOf(feature, 'title'), count };
    }
  }
  const district = hit.features.find((feature) => feature.layerId === fillLayer);
  return district === undefined
    ? null
    : { kind: 'district', name: stringOf(district, 'name'), count: numberOf(district, 'n') };
}

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function OfficeMap(props: OfficeMapProps): JSX.Element {
  const {
    ref,
    meta,
    coverage,
    issues,
    officeTypes,
    viewerIssueIds,
    viewerDistricts,
    homeBounds: home,
    sessionViewport,
    level,
    colorBy,
    selection,
    highlight,
    cameraRequest,
    insets,
    isOffline,
    firstOpenSequence,
    testID,
    onLevelChange,
    onMetricChange,
    onSelectionChange,
    onNearMe,
    onViewportChange,
    onCameraRequestEnd,
    onStateChange,
    onRetry,
  } = props;
  const theme = useTheme();
  const { breakpoint } = useBreakpoint();
  const { t } = useTranslation(['explore']);
  const screenFocused = useScreenFocused();
  const appFocused = useAppFocused();

  const surface = useRef<MapHandle>(null);
  const ring = useRef<NeighbourRing | null>(null);
  // The districts that carry the hover state now, so each is removed before another is set.
  const applied = useRef<{ level: MapLevel; ids: readonly number[] }>({ level, ids: [] });
  const hovered = useRef<number | null>(null);
  const lastSeq = useRef<number | null>(null);
  // The camera request in flight: acted on, and no camera move has ended since.
  const openRequest = useRef<number | null>(null);
  const pendingJump = useRef<{ area: MapArea; target: RegionTarget } | null>(null);
  const seen = useRef({ level, selection });
  // How many camera moves have ended: a view read before a move ended is not put over that move's.
  const moves = useRef(0);
  // MAP-states: the view-model hears of every mount, once.
  const announced = useRef(false);

  const [area, setArea] = useState<MapArea>(() =>
    regionAtOpen(home, coverage.areas, sessionViewport),
  );
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [topRowHeight, setTopRowHeight] = useState(0);
  const [legend, setLegend] = useState({ width: 0, height: 0 });
  const [camera, setCamera] = useState<{ zoom: number; bounds: LngLatBounds } | null>(null);
  // MAP-first-open-sequence: where the last camera move that counted ended. A surface mounted again
  // opens there.
  const [settled, setSettled] = useState<{ zoom: number; bounds: LngLatBounds } | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'loading' });
  // The surface that has shown a style: camera moves wait for it, because a map that is still
  // loading its library takes none.
  const [liveKey, setLiveKey] = useState<string | null>(null);
  const [focus, setFocus] = useState({ focused: false, keyboard: false });
  const [retries, setRetries] = useState(0);
  // MAP-selection: the centre the camera move used, which is where a district's name is set.
  const [labelPoint, setLabelPoint] = useState<{ districtId: string; point: LngLat } | null>(null);

  const slot = useMemo(
    () => ({ mode: colorModeFor(colorBy, viewerIssueIds), metric: colorBy.metric }),
    [colorBy, viewerIssueIds],
  );
  const selectionLabel = useMemo(() => {
    if (selection?.kind !== 'district' || selection.name === null) return null;
    const recorded =
      labelPoint !== null && labelPoint.districtId === selection.districtId
        ? labelPoint.point
        : null;
    const point =
      recorded ??
      (selection.outline === null
        ? null
        : boundsCentre(mercatorBoundsToLngLat(selection.outline.bbox)));
    return point === null ? null : { text: selection.name, point, below: false };
  }, [selection, labelPoint]);

  const { core, firstOpen, ...snapshot } = useMapController({
    level,
    slot,
    selection,
    selectionLabel,
    viewerDistricts,
    area,
    zoom: camera?.zoom ?? null,
    focused: screenFocused && appFocused,
    clusterBelowZoom: meta.clusterBelowZoom,
    youLabel: t('explore:map.youTag'),
    firstOpenSequence,
    homeBounds: home,
  });
  // MAP-first-open-sequence: false until the sequence draws the districts; always true without it.
  const levelDrawn = firstOpenShows(firstOpen.phase).level;
  const reduced = snapshot.layerState.reducedMotion;
  const activeSlot = snapshot.layerState.slots.active;
  const mode = snapshot.activeSlot.mode;
  const surfaceKey = `${snapshot.surfaceKey}-${String(retries)}`;
  const live = liveKey === surfaceKey;

  const root = useRef<ViewInstance>(null);
  const obscured = size !== null && size.height > 0 && insets.bottom >= size.height;
  const compact = breakpoint === 'compact';
  const zoomButtonsShown = map.hoverSupported && !compact;
  // On a narrow map the legend stands above the credit, and the camera keeps clear of both.
  const lift = size === null ? 0 : legendLift(size.width, legend.width);
  const legendHeight = legend.height + lift;
  const padding = useMemo(
    () => cameraPadding({ insets, topRowHeight, legendHeight, zoomButtonsShown }),
    [insets, topRowHeight, legendHeight, zoomButtonsShown],
  );
  const tokens = useMemo(() => mapThemeTokens(theme.name), [theme.name]);
  const thousandSuffix = t('explore:map.thousandSuffix');
  const deps = useMemo<MapLayerDeps>(
    () => ({
      tokens,
      legend: meta.legend,
      clusterBelowZoom: meta.clusterBelowZoom,
      officeTypes,
      spriteNames: SPRITE_NAMES,
      strings: { thousandSuffix },
      hover: map.hoverSupported,
    }),
    [tokens, meta.legend, meta.clusterBelowZoom, officeTypes, thousandSuffix],
  );
  const layers = useMemo(() => buildLayers(snapshot.layerState, deps), [snapshot.layerState, deps]);
  const sources = useMemo(
    () =>
      SOURCE_ORDER.flatMap((id) => {
        const source = meta.sources.find((each) => each.id === id);
        return source === undefined
          ? []
          : [
              {
                id: source.id,
                tiles: [source.tiles],
                minzoom: source.minzoom,
                maxzoom: source.maxzoom,
              },
            ];
      }),
    [meta.sources],
  );
  const geojsonSources = useMemo(
    () => [{ id: 'cr-overlay', data: snapshot.overlay }],
    [snapshot.overlay],
  );
  const attributionShort = t('explore:map.attributionShort');
  const webStyle = useMemo(
    () => ({
      css: MAP_WEB_CSS,
      cssVariables: mapWebCssVariables(theme.color, typeRoles.meta, attributionShort),
    }),
    [theme.color, attributionShort],
  );
  const interactive = useMemo(() => interactiveLayerIds(level), [level]);

  const place = selection?.kind === 'place' ? selection : null;
  const pinMotion = useSelectedPinMotion(place, reduced);

  /** MAP-hover: the hover state on exactly the hovered and the highlighted district. `fresh` after a style reload, which cleared them. */
  const syncFeatureStates = (shownLevel: MapLevel, fresh: boolean): void => {
    const handle = surface.current;
    // No outline stands over a level the first open has not drawn yet.
    if (handle === null || !map.hoverSupported || !levelDrawn) return;
    const wanted: number[] = [];
    if (hovered.current !== null) wanted.push(hovered.current);
    if (
      highlight !== null &&
      highlight.level === shownLevel &&
      !wanted.includes(highlight.tileId)
    ) {
      wanted.push(highlight.tileId);
    }
    const before = fresh ? { level: shownLevel, ids: [] } : applied.current;
    const sameLevel = before.level === shownLevel;
    for (const id of before.ids) {
      if (!sameLevel || !wanted.includes(id)) {
        handle.removeFeatureState(districtTarget(before.level, id), HOVER_STATE);
      }
    }
    for (const id of wanted) {
      if (!sameLevel || !before.ids.includes(id)) {
        handle.setFeatureState(districtTarget(shownLevel, id), { [HOVER_STATE]: true });
      }
    }
    applied.current = { level: shownLevel, ids: wanted };
  };

  const clearSelection = (): void => {
    if (selection !== null) onSelectionChange(null, 'clear');
  };

  /** The surface for a camera move of the map's own. MAP-first-open-sequence: any such move takes the flight's place. */
  const mover = (): MapHandle | null => {
    const handle = surface.current;
    if (handle !== null) firstOpen.otherMove();
    return handle;
  };

  /** MAP-selection: the camera settles with the sheet, then the selection is reported. */
  const select = async (
    next: MapSelection,
    feature: MapFeature,
    pressed: LngLat,
    cause: SelectionCause,
    rebuildRing: boolean,
  ): Promise<void> => {
    const handle = surface.current;
    if (handle === null) return;
    const view = await handle.getCamera();
    const move = selectionMove({
      kind: next.kind,
      point: feature.point,
      featureBounds: feature.bounds,
      pressed,
      view: view.bounds,
      zoom: view.zoom,
    });
    const opts = { durationMs: durationOf(motion.duration.sheet, reduced), padding };
    firstOpen.otherMove();
    if (move.kind === 'fly') {
      handle.flyTo({ center: move.center, zoom: move.zoom }, opts);
    } else {
      handle.fitBounds(move.bounds, { ...opts, maxZoom: move.maxZoom });
    }
    if (next.kind === 'district') {
      setLabelPoint({
        districtId: next.districtId,
        point: move.kind === 'fit' ? boundsCentre(move.bounds) : move.center,
      });
    }
    playHaptic('selection');
    onSelectionChange(next, cause);
    if (!rebuildRing) return;
    // PC7B-23: the ring is the features of the same kind in view, one layer per query.
    const layer = next.kind === 'place' ? PIN_HIT_LAYER : fillLayerOf(level, activeSlot);
    const inView = await handle.queryRenderedFeatures('viewport', [layer]);
    ring.current = buildNeighbourRing(feature, inView, next.kind);
  };

  const press = (hit: MapHit, cause: SelectionCause): void => {
    const outcome = resolvePress(hit, { level, activeSlot, selection, mode });
    switch (outcome.kind) {
      case 'none':
        return;
      case 'expand':
        mover()?.flyTo(
          { center: outcome.point, zoom: outcome.zoom },
          { durationMs: durationOf(motion.duration.levelCrossfade, reduced), padding },
        );
        return;
      case 'select':
        void select(outcome.selection, outcome.feature, hit.lngLat, cause, true);
        return;
      case 'clear':
        clearSelection();
        return;
    }
  };

  const onKeyCommand = async (command: 'select' | 'clear'): Promise<void> => {
    if (command === 'clear') {
      clearSelection();
      return;
    }
    const handle = surface.current;
    if (handle === null || size === null) return;
    const features = await handle.queryRenderedFeatures('center', interactive);
    const view = await handle.getCamera();
    press(
      { point: { x: size.width / 2, y: size.height / 2 }, lngLat: view.center, features },
      'key',
    );
  };

  const onHover = (hit: MapHit | null): void => {
    // MAP-first-open-sequence: hover waits for the districts and resumes with the next pointer move.
    if (!map.hoverSupported || !levelDrawn) return;
    const fillLayer = fillLayerOf(level, activeSlot);
    const district = hit?.features.find((feature) => feature.layerId === fillLayer) ?? null;
    hovered.current = district?.id ?? null;
    syncFeatureStates(level, false);
    const target = hit === null ? null : hoverTargetOf(hit, fillLayer, mode);
    core.hover(target, hit !== null && target !== null ? hit.point : null);
  };

  /**
   * MAP-states: the surface reports its camera only when a move ends, so the view it opened on is
   * read once. Without it a map opened below the level's first zoom would say nothing until moved.
   */
  const readOpeningCamera = async (): Promise<void> => {
    const handle = surface.current;
    if (handle === null) return;
    const before = moves.current;
    try {
      const view = await handle.getCamera();
      if (moves.current === before) setCamera({ zoom: view.zoom, bounds: view.bounds });
    } catch {
      // A surface that cannot answer says so through its status.
    }
  };

  /**
   * MAP-first-open-sequence: the flight to the home area, or the jump that takes its place
   * when the sequence ended before the surface was ready. The camera is read just before the flight
   * as its start. INV-48: both fit the home area's bounds and stop at AUTO_MAX_ZOOM.
   */
  const openOnHome = async (): Promise<void> => {
    const handle = surface.current;
    if (handle === null) return;
    const flight = home === null ? null : firstOpenFlight(home, padding);
    if (firstOpen.phase === 'done' && firstOpen.jumpOnReady) {
      if (flight !== null) handle.fitBounds(flight.bounds, { ...flight.opts, durationMs: 0 });
      firstOpen.jumped();
      return;
    }
    if (firstOpen.phase !== 'waiting') return;
    if (flight === null) {
      // The home area went away after the map was made: nothing to fly to, and the sequence ends by its watchdog.
      firstOpen.otherMove();
      return;
    }
    let start: MapCamera | null = null;
    try {
      start = await handle.getCamera();
    } catch {
      // A surface that cannot say where it stands still flies; any idle then ends the flight.
    }
    // The map may have been taken down, or another move may have started, while the camera was read.
    if (surface.current !== handle || core.getSnapshot().firstOpen.phase !== 'waiting') return;
    handle.fitBounds(flight.bounds, flight.opts);
    if (start === null) firstOpen.otherMove();
    else firstOpen.flightStarted(start);
  };

  const onStatus = (next: MapStatus): void => {
    switch (next.kind) {
      case 'loading':
        setStatus({ kind: 'loading' });
        onStateChange('loading');
        return;
      case 'ready':
        setStatus({ kind: 'ready', styleErrors: next.styleErrors });
        setLiveKey(surfaceKey);
        // A style reload clears every feature state: the hover and the highlight are set again.
        syncFeatureStates(level, true);
        onStateChange('ready');
        void readOpeningCamera();
        void openOnHome();
        return;
      case 'error':
        if (next.code === 'map.webgl_unavailable') {
          setStatus({ kind: 'unsupported' });
          onStateChange('unsupported');
        } else {
          setStatus({ kind: 'error' });
          onStateChange('error');
        }
        return;
    }
  };

  /** A request whose move has ended is over: a map mounted later opens where it was left instead. */
  const endCameraRequest = (): void => {
    const seq = openRequest.current;
    if (seq === null) return;
    openRequest.current = null;
    onCameraRequestEnd(seq);
  };

  const onCameraIdle = (next: MapCamera): void => {
    // MAP-first-open-sequence: an idle before the flight, or the stale one of the opening camera,
    // is not a viewport.
    if (!firstOpen.idle(next)) return;
    moves.current += 1;
    setCamera({ zoom: next.zoom, bounds: next.bounds });
    setSettled({ zoom: next.zoom, bounds: next.bounds });
    endCameraRequest();
    core.cameraIdle({ bounds: next.bounds, zoom: next.zoom, area }, onViewportChange);
  };

  /** The name of the current district selection goes where a camera request put the camera. */
  const recordLabel = (point: LngLat): void => {
    if (selection?.kind === 'district') {
      setLabelPoint({ districtId: selection.districtId, point });
    }
  };

  /** MAP-office-map: camera requests. A target in the region in view flies; one in another covered region is a cut. */
  const runDecision = (decision: RequestDecision): void => {
    const fly = durationOf(motion.duration.cameraFly, reduced);
    switch (decision.kind) {
      case 'ignore':
        return;
      case 'fly-point':
        mover()?.flyTo(
          { center: decision.point, zoom: decision.zoom },
          { durationMs: fly, padding },
        );
        return;
      case 'fly-bounds':
        mover()?.fitBounds(decision.bounds, {
          durationMs: fly,
          padding,
          maxZoom: decision.maxZoom,
        });
        recordLabel(boundsCentre(decision.bounds));
        return;
      case 'change-region': {
        const { target } = decision;
        ring.current = null;
        // The jump waits for the render that applies the new region's box: issued now, it would be
        // clamped to the old one.
        pendingJump.current = { area: decision.area, target };
        setArea(decision.area);
        if (target !== null && 'bounds' in target) {
          // A district the map is being opened on comes with the request and stays selected.
          recordLabel(boundsCentre(target.bounds));
        } else {
          clearSelection();
        }
        return;
      }
    }
  };

  const zoomMap = async (step: 1 | -1 | { minimum: number }): Promise<void> => {
    const handle = surface.current;
    if (handle === null) return;
    const view = await handle.getCamera();
    if (surface.current !== handle) return;
    const zoom = typeof step === 'number' ? view.zoom + step : Math.max(view.zoom, step.minimum);
    firstOpen.otherMove();
    handle.flyTo(
      { center: view.center, zoom: clampZoom(zoom) },
      { durationMs: durationOf(motion.duration.rise, reduced), padding },
    );
  };

  useImperativeHandle(ref, () => ({
    selectNeighbor: (direction) => {
      const current = ring.current;
      const step = current === null ? null : stepRing(current, direction);
      if (current === null || step === null) return false;
      const next =
        current.kind === 'place'
          ? placeSelectionFrom(step.feature, mode)
          : districtSelectionFrom(step.feature, level);
      const centre = featureCentre(step.feature);
      if (next === null || centre === null) return false;
      ring.current = step.ring;
      void select(next, step.feature, centre, 'neighbor', false);
      return true;
    },
    focusCanvas: () => surface.current?.focusCanvas?.(),
    clearSelection,
    flyToBounds: (bounds, maxZoom) => {
      runDecision(
        decideCameraRequest({ seq: 0, kind: 'bounds', bounds, maxZoom }, area, coverage.areas),
      );
    },
    flyToPoint: (point, zoom) => {
      runDecision(
        decideCameraRequest({ seq: 0, kind: 'point', point, zoom }, area, coverage.areas),
      );
    },
    jumpToRegion: (next) => {
      runDecision(
        decideCameraRequest({ seq: 0, kind: 'region', area: next }, area, coverage.areas),
      );
    },
    getViewport: async (): Promise<MapViewport | null> => {
      const handle = surface.current;
      if (handle === null) return null;
      const view = await handle.getCamera();
      return { bounds: view.bounds, zoom: view.zoom, area };
    },
  }));

  // MAP-level-switch: a new level drops the hover, the ring and the selection. A selection
  // that arrives with the level (the map opened on an office's district) belongs to it and stays.
  useEffect(() => {
    const before = seen.current;
    seen.current = { level, selection };
    if (before.level === level) return;
    ring.current = null;
    hovered.current = null;
    core.hover(null, null);
    if (selection !== null && selection === before.selection) onSelectionChange(null, 'clear');
  }, [level, selection, core, onSelectionChange]);

  // The highlight of a hovered list row, and the hover a level change dropped.
  useEffect(() => {
    syncFeatureStates(level, false);
  });

  // A camera request is acted on once, when its seq changes and the surface can move.
  useEffect(() => {
    if (cameraRequest === null || !live || cameraRequest.seq === lastSeq.current) return;
    lastSeq.current = cameraRequest.seq;
    openRequest.current = cameraRequest.seq;
    runDecision(decideCameraRequest(cameraRequest, area, coverage.areas));
  });

  // The cut to another region, after the render that gave the surface that region's box.
  useEffect(() => {
    const jump = pendingJump.current;
    const handle = surface.current;
    if (jump === null || jump.area !== area || handle === null) return;
    pendingJump.current = null;
    firstOpen.otherMove();
    const { target } = jump;
    if (target === null) {
      handle.fitBounds(REGIONS[area].fit, { durationMs: 0, padding, maxZoom: MAX_ZOOM });
    } else if ('point' in target) {
      handle.jumpTo({ center: target.point, zoom: target.zoom });
    } else {
      handle.fitBounds(target.bounds, { durationMs: 0, padding, maxZoom: target.maxZoom });
    }
  }, [area, padding, firstOpen]);

  // The view-model learns of every mount, whether or not the surface reports a status of its own then.
  useEffect(() => {
    if (announced.current) return;
    announced.current = true;
    onStateChange('loading');
  }, [onStateChange]);

  // MAP-states: without WebGL2 the map draws nothing at all; the screen shows its lists alone.
  if (status.kind === 'unsupported') return <></>;

  const loading = status.kind !== 'ready';
  const firstZoom =
    meta.sources.find((source) => source.layer === 'districts' && source.level === level)
      ?.minzoom ?? null;
  const notice = noticeKindFor({
    isOffline,
    status: status.kind,
    // The zoom-in sentence reads the shown level, which the first open has not drawn yet.
    zoom: levelDrawn ? (camera?.zoom ?? null) : null,
    firstZoom,
  });
  const keyboardShown = focus.focused && focus.keyboard;
  const hint = map.keyboardSupported ? t('explore:map.keyboardHint') : t('explore:map.touchHint');
  const covered = coverage.areas;
  const statusLine = `${status.kind} ${String(status.kind === 'ready' ? status.styleErrors : 0)}`;

  /**
   * MAP-first-open: where a surface is created. With the sequence, on the region's box until the
   * flight. Otherwise on the view the map was left at, by this map or by the one before it in the
   * session, else on the home area, never on the region's box again.
   */
  const opening = (mapSize: { width: number; height: number }): OpeningView =>
    firstOpen.phase === 'waiting'
      ? { bounds: REGIONS[area].fit, padding }
      : openingView({ last: settled ?? sessionViewport, home, area, size: mapSize, padding });
  const opened = size === null ? null : opening(size);

  return (
    <View
      ref={root}
      accessibilityElementsHidden={obscured}
      importantForAccessibility={obscured ? 'no-hide-descendants' : 'auto'}
      style={ROOT}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((before) =>
          before !== null && before.width === width && before.height === height
            ? before
            : { width, height },
        );
      }}
    >
      {obscured ? <head.CoveredView target={root} /> : null}
      <View style={COVER} accessibilityHint={hint}>
        {size === null || opened === null ? null : (
          <map.Surface
            key={surfaceKey}
            styleUrl={`${meta.styles[theme.name]}?v=${meta.tileVersion}`}
            sources={sources}
            geojsonSources={geojsonSources}
            layers={layers}
            initialBounds={opened.bounds}
            initialPadding={opened.padding}
            maxBounds={regionMaxBounds(area)}
            minZoom={MIN_ZOOM}
            maxZoom={MAX_ZOOM}
            interactiveLayerIds={interactive}
            attributionPosition="bottom-right"
            attributionCompact={size.width < ATTRIBUTION_FULL_FROM}
            focusable={true}
            attributionButton={!map.ownAttribution}
            webStyle={webStyle}
            renderMode={MAP_RENDER_MODE}
            accessibilityLabel={t('explore:map.label')}
            testID={testID}
            handleRef={surface}
            onStatus={onStatus}
            onFocusChange={setFocus}
            onPress={(hit) => {
              press(hit, 'press');
            }}
            onHover={onHover}
            onCameraIdle={onCameraIdle}
            onKeyCommand={(command) => {
              void onKeyCommand(command);
            }}
          >
            {place === null ? null : (
              <map.Marker
                coordinate={place.point}
                anchor="center"
                testID="explore.map-selected-pin"
              >
                <SelectedPinMarker selection={place} tokens={tokens} motionStyle={pinMotion} />
              </map.Marker>
            )}
          </map.Surface>
        )}
      </View>
      <View style={UNSEEN}>
        <Text role="caption">{hint}</Text>
      </View>
      {loading ? <MapLoading pulsing={status.kind === 'loading' && !isOffline} /> : null}
      {keyboardShown ? (
        <>
          <View
            testID="explore.map-focus-ring"
            pointerEvents="none"
            style={[COVER, { borderWidth: rule.focus, borderColor: theme.color.focusRing }]}
          />
          <CentreMark />
        </>
      ) : null}
      <View style={[FREE_AREA, padding]} pointerEvents="box-none">
        {notice === null || notice === 'zoomIn' ? null : (
          <MapNotice
            kind={notice}
            onRetry={() => {
              onRetry();
              setStatus({ kind: 'loading' });
              setRetries((count) => count + 1);
            }}
          />
        )}
      </View>
      <View style={TOP_ROW} pointerEvents="box-none">
        <View style={TOP_LEFT} pointerEvents="box-none">
          <View
            style={SWITCH_BOX}
            onLayout={(event) => {
              setTopRowHeight(event.nativeEvent.layout.height);
            }}
          >
            <LevelSwitch level={level} onLevelChange={onLevelChange} />
          </View>
          {appVariant() === 'development' ? (
            <View style={[STATUS_LINE, { backgroundColor: theme.color.surface }]}>
              <Text role="caption" testID="explore.map-status">
                {statusLine}
              </Text>
            </View>
          ) : null}
        </View>
        <View style={TOP_RIGHT} pointerEvents="box-none">
          <NearMeButton compact={compact} disabled={loading} onPress={onNearMe} />
          {covered.length < 2 ? null : (
            <JumpControl
              area={area}
              covered={covered}
              disabled={loading}
              onJump={(next) => {
                runDecision(
                  decideCameraRequest({ seq: 0, kind: 'region', area: next }, area, covered),
                );
              }}
            />
          )}
          {zoomButtonsShown ? (
            <ZoomButtons
              disabled={loading}
              onZoom={(step) => {
                void zoomMap(step);
              }}
            />
          ) : null}
        </View>
      </View>
      <View
        style={[LEGEND_CORNER, { bottom: insets.bottom + mapStyle.controlInset + lift }]}
        pointerEvents="box-none"
      >
        <View
          style={LEGEND_STACK}
          pointerEvents="box-none"
          onLayout={(event) => {
            const { width, height } = event.nativeEvent.layout;
            setLegend((before) =>
              before.width === width && before.height === height ? before : { width, height },
            );
          }}
        >
          {notice === 'zoomIn' && firstZoom !== null && selection === null ? (
            <Button
              variant="secondary"
              size="sm"
              icon="plus"
              label={t('explore:map.zoomToOffices')}
              testID="explore.map-notice"
              onPress={() => {
                void zoomMap({ minimum: firstZoom });
              }}
            />
          ) : null}
          <Legend
            compact={size !== null && size.height - insets.bottom < INLINE_SCALE_HEIGHT}
            slot={snapshot.activeSlot}
            issues={issues}
            legend={meta.legend}
            tokens={tokens}
            disabled={loading}
            onMetricChange={onMetricChange}
          />
        </View>
      </View>
      {map.ownAttribution ? (
        <View style={[CREDIT_CORNER, { bottom: insets.bottom + mapStyle.controlInset }]}>
          <AttributionButton />
        </View>
      ) : null}
      {snapshot.tooltip === null || size === null ? null : (
        <HoverTooltip
          target={snapshot.tooltip.target}
          point={snapshot.tooltip.point}
          mapWidth={size.width}
        />
      )}
    </View>
  );
}
