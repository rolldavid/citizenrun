import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import type { ComponentRef, JSX, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { StyleSheet, View } from 'react-native';
import type * as MapLibre from 'maplibre-gl';

import {
  WEB_MERCATOR_HALF_M,
  WEB_MERCATOR_WORLD_M,
  breakpoints,
  mercatorBoundsToLngLat,
} from '@citizenrun/shared';

import { links } from '@/platform/links';
import { PlatformError } from '@/platform/shared';

import { isJump } from './camera-ops';
import { applyCameraLimits } from './camera-limits';
import { hoverChanged, hoverKeyOf } from './hover-change';
import { keyCommandFor, zoomKeyFor } from './key-commands';
import { changesView, diffLayers, toStyleLayer } from './layer-diff';
import type { LayerOp } from './layer-diff';
import { centrePoint, featureFacts, queryArea } from './query-geometry';
import { attachDoublePress } from './double-press';
import type { DoublePress } from './double-press';
import { attachPinchZoom } from './pinch-zoom';
import { layersAttribute, statusAttributes } from './test-attributes';
import { createMissingParts } from './missing-parts';
import type { MissingParts, TileId } from './missing-parts';
import { createTileRetries } from './tile-retry';
import type { TileRetries } from './tile-retry';
import type {
  LngLatBounds,
  MapCamera,
  MapFeature,
  MapFeatureCollection,
  MapGeoJsonSource,
  MapHandle,
  MapHit,
  MapLayerSpec,
  MapMarkerProps,
  MapModule,
  MapStatus,
  MapSurfaceProps,
  ScreenPoint,
} from './types';

// PM-map on the web: MapLibre GL JS, loaded by a dynamic import when the first map is wanted (D-164, D-182,
// D-200).

// A type-only import, erased from the build: the library itself loads only through `loadGl` (D-164).
type Gl = typeof MapLibre;
type GlMap = MapLibre.Map;
// The spec's keys and values are style-spec JSON, which the library types as unions.
type PaintKey = Parameters<GlMap['setPaintProperty']>[1];
type PaintValue = Parameters<GlMap['setPaintProperty']>[2];
type LayoutKey = Parameters<GlMap['setLayoutProperty']>[1];
type LayoutValue = Parameters<GlMap['setLayoutProperty']>[2];
type Attribution = {
  control: MapLibre.AttributionControl;
  compact: boolean;
  position: string;
  /** Stops watching the control; called when it is removed. */
  release: () => void;
};
/**
 * Focus that the keyboard moved: the selector of KEYBOARD_FOCUS in `@/ui/focus`. After a click and any
 * key the browser alone calls a clicked canvas `:focus-visible`; the root's `data-focus` tells the two apart.
 */
const KEYBOARD_FOCUS = 'html:not([data-focus=pointer]) :focus-visible';
const COMPACT_CLASS = 'maplibregl-compact';
const SHOWN_CLASS = 'maplibregl-compact-show';

/** Where the pointer, or the one finger, of a drag is on the page; null for more fingers and for a key. */
function pointerAt(event: unknown): ScreenPoint | null {
  if (event instanceof MouseEvent) return { x: event.clientX, y: event.clientY };
  if (typeof TouchEvent === 'undefined' || !(event instanceof TouchEvent)) return null;
  const [finger] = event.touches;
  return finger === undefined || event.touches.length > 1
    ? null
    : { x: finger.clientX, y: finger.clientY };
}

/**
 * MAP-attribution: the credit control. A compact one starts closed, showing the info mark and the
 * short label, and opens the full line when pressed. The library opens it each time it turns compact
 * and closes it only on a drag, so that opening is undone; a press afterwards opens it as usual.
 */
function addAttribution(
  map: GlMap,
  gl: Gl,
  compact: boolean,
  position: MapSurfaceProps['attributionPosition'],
): Attribution {
  const control = new gl.AttributionControl({ compact });
  map.addControl(control, position);
  // The element the control put on the map; the library sets it when the control is added.
  const element = control._container as HTMLElement | undefined;
  if (!compact || element === undefined || typeof MutationObserver === 'undefined') {
    return { control, compact, position, release: () => undefined };
  }
  let wasCompact = false;
  const settle = (): void => {
    const nowCompact = element.classList.contains(COMPACT_CLASS);
    if (nowCompact && !wasCompact) element.classList.remove(SHOWN_CLASS);
    wasCompact = nowCompact;
  };
  settle();
  const observer = new MutationObserver(settle);
  observer.observe(element, { attributes: true, attributeFilter: ['class'] });
  return {
    control,
    compact,
    position,
    release: () => {
      observer.disconnect();
    },
  };
}

/** A created map and the library that made it. */
type Attached = { map: GlMap; gl: Gl };

/** True when the browser gives a WebGL2 context; the probe's context is released at once (D-200). */
function hasWebGl2(): boolean {
  try {
    const context = document.createElement('canvas').getContext('webgl2');
    if (context === null) return false;
    context.getExtension('WEBGL_lose_context')?.loseContext();
    return true;
  } catch {
    return false;
  }
}

function addStylesheet(version: string): Promise<void> {
  if (document.head.querySelector(`link[data-maplibre-css="${version}"]`) !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `/maplibre-gl-${version}.css`;
    link.dataset.maplibreCss = version;
    link.addEventListener(
      'load',
      () => {
        resolve();
      },
      { once: true },
    );
    link.addEventListener(
      'error',
      () => {
        link.remove();
        reject(new Error('map.load_failed'));
      },
      { once: true },
    );
    document.head.append(link);
  });
}

/** The one load of the page: the library, its worker URL before any map exists, and its stylesheet. */
let glPromise: Promise<Gl> | null = null;

/** Starts the page's load once; a failed load is forgotten, so a later surface or preload tries again. */
function loadGl(): Promise<Gl> {
  if (glPromise === null) {
    const attempt = (async (): Promise<Gl> => {
      const gl = await import('maplibre-gl');
      const version = gl.getVersion();
      gl.setWorkerUrl(`/maplibre-gl-worker-${version}.mjs`);
      await addStylesheet(version);
      return gl;
    })();
    glPromise = attempt;
    attempt.catch(() => {
      if (glPromise === attempt) glPromise = null;
    });
  }
  return glPromise;
}

const adoptedCss = new Set<string>();

/** The caller's control CSS, added once per page through the CSS object model (D-446). */
function adoptCss(css: string): void {
  if (adoptedCss.has(css)) return;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  adoptedCss.add(css);
}

function geoJsonData(collection: MapFeatureCollection): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: collection.features.map((feature) => ({
      type: 'Feature',
      ...(feature.id === null ? {} : { id: feature.id }),
      // The library's GeoJSON types are mutable; the value is only read.
      geometry: feature.geometry as unknown as GeoJSON.Geometry,
      properties: { ...feature.properties },
    })),
  };
}

function applyOp(map: GlMap, op: LayerOp): void {
  switch (op.op) {
    case 'remove':
      map.removeLayer(op.id);
      return;
    case 'paint':
      map.setPaintProperty(op.id, op.key as PaintKey, (op.value ?? undefined) as PaintValue);
      return;
    case 'layout':
      map.setLayoutProperty(op.id, op.key as LayoutKey, (op.value ?? undefined) as LayoutValue);
      return;
    case 'filter':
      map.setFilter(op.id, (op.filter ?? null) as MapLibre.FilterSpecification | null);
      return;
    case 'zoom':
      map.setLayerZoomRange(op.id, op.minzoom ?? 0, op.maxzoom ?? 24);
      return;
    case 'add':
      map.addLayer(toStyleLayer(op.spec) as unknown as MapLibre.AddLayerObject, op.before);
      return;
    case 'move':
      map.moveLayer(op.id, op.before);
      return;
  }
}

function toFeature(feature: MapLibre.MapGeoJSONFeature): MapFeature {
  const properties: Record<string, string | number | boolean | null> = {};
  const given: Readonly<Record<string, unknown>> = feature.properties;
  for (const [key, value] of Object.entries(given)) {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      properties[key] = value;
    }
  }
  const id = typeof feature.id === 'number' && Number.isFinite(feature.id) ? feature.id : null;
  return {
    layerId: feature.layer.id,
    sourceId: feature.source,
    id,
    properties,
    ...featureFacts(feature.geometry),
  };
}

function asPoint(point: ScreenPoint): [number, number] {
  return [point.x, point.y];
}

/** The ids the map holds now: querying an id the map lacks throws. */
function presentLayers(map: GlMap, layerIds: readonly string[]): string[] {
  return layerIds.filter((id) => map.getLayer(id) !== undefined);
}

/** Whether a click is the second or a later one of a double click: the browser counts them in `detail`. */
function isRepeatClick(event: { detail?: number } | undefined): boolean {
  return typeof event?.detail === 'number' && event.detail > 1;
}

/** A pointer event as a hit on the caller's interactive layers, topmost first. */
function hitOf(map: GlMap, event: MapLibre.MapMouseEvent, layerIds: readonly string[]): MapHit {
  const point: ScreenPoint = { x: event.point.x, y: event.point.y };
  let features: MapFeature[] = [];
  try {
    const layers = presentLayers(map, layerIds);
    if (layers.length > 0) {
      features = map.queryRenderedFeatures(asPoint(point), { layers }).map(toFeature);
    }
  } catch {
    features = [];
  }
  return { point, lngLat: [event.lngLat.lng, event.lngLat.lat], features };
}

function cameraOf(map: GlMap): MapCamera {
  const center = map.getCenter();
  const bounds = map.getBounds();
  return {
    center: [center.lng, center.lat],
    zoom: map.getZoom(),
    bounds: [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()],
  };
}

/** A View's DOM node: react-native-web gives the host element as the ref. */
function nodeOf(ref: RefObject<ComponentRef<typeof View> | null>): HTMLElement | null {
  return ref.current as unknown as HTMLElement | null;
}

const SurfaceContext = createContext<Attached | null>(null);

/** What the surface tracks between the library's events and React's renders. */
type Track = {
  surface: Attached | null;
  container: HTMLElement | null;
  ready: boolean;
  /** Errors reported as a failed load; the load step reports `ready` only when none arrives during it. */
  failedLoads: number;
  styleErrors: number;
  /** What failed and has not come since. */
  parts: MissingParts;
  /** The `missing` of the last `ready`. */
  missing: number;
  styleUrl: string;
  applied: readonly MapLayerSpec[];
  geojson: Map<string, string>;
  /** The collections drawn last: the same one again is no change and is not read through. */
  collections: Map<string, MapFeatureCollection>;
  attribution: Attribution | null;
  webStyleKey: string | null;
  /** `<layerId>:<id>` of the feature under the pointer, or null. */
  hoverKey: string | null;
  /** The tiles that will be asked for again; null before there is a map. */
  tileRetries: TileRetries | null;
  /** Whether something changed since the view was last reported as settled. */
  unsettled: boolean;
};

/** Something else may be in view from the next frame on, which is asked for in case nothing else does. */
function markChanged(track: Track, map: GlMap): void {
  track.unsettled = true;
  try {
    map.triggerRepaint();
  } catch {
    // Library errors stay inside the module (PM-map).
  }
}

/** A tile of the view, and how many turns of the world east of the first one it is drawn. */
type ViewTile = TileId & { wrap: number };

/** The tiles of a source the view is drawn from. */
function tilesInView(map: GlMap, sourceId: string): { tiles: ViewTile[]; maxzoom: number } {
  const source = map.getSource(sourceId) as Partial<MapLibre.VectorTileSource> | undefined;
  const { minzoom = 0, maxzoom = map.getMaxZoom(), tileSize = 512 } = source ?? {};
  const tiles = map.coveringTiles({ minzoom, maxzoom, tileSize });
  return {
    tiles: tiles.map(({ canonical: { z, x, y }, wrap }) => ({ z, x, y, wrap })),
    maxzoom,
  };
}

/** How many parts of the caller's own layers the view lacks; one where the library cannot be asked. */
function missingFrom(track: Track, map: GlMap, layers: readonly MapLayerSpec[]): number {
  try {
    return track.parts.count({
      zoom: map.getZoom(),
      layers,
      wanted: (sourceId) => tilesInView(map, sourceId),
    });
  } catch {
    return 1;
  }
}

function boundsOfTile({ z, x, y, wrap }: ViewTile): LngLatBounds {
  const side = WEB_MERCATOR_WORLD_M / 2 ** z;
  const west = x * side - WEB_MERCATOR_HALF_M + wrap * WEB_MERCATOR_WORLD_M;
  const north = WEB_MERCATOR_HALF_M - y * side;
  return mercatorBoundsToLngLat([west, north - side, west + side, north]);
}

/** Whether the camera is at rest and every tile of the view has arrived or was refused. */
function isWhole(map: GlMap): boolean {
  try {
    return !map.isMoving() && map.areTilesLoaded() && map.isStyleLoaded() === true;
  } catch {
    return false;
  }
}

function Surface(props: MapSurfaceProps): JSX.Element {
  const {
    styleUrl,
    layers,
    geojsonSources,
    maxBounds,
    minZoom,
    maxZoom,
    attributionCompact,
    attributionPosition,
    attributionButton,
    webStyle,
    accessibilityLabel,
    handleRef,
    testID,
    children,
  } = props;
  const rootRef = useRef<ComponentRef<typeof View>>(null);
  const containerRef = useRef<ComponentRef<typeof View>>(null);
  const latest = useRef(props);
  const track = useRef<Track>({
    surface: null,
    container: null,
    ready: false,
    failedLoads: 0,
    styleErrors: 0,
    parts: createMissingParts(),
    missing: 0,
    styleUrl,
    applied: [],
    geojson: new Map(),
    collections: new Map(),
    attribution: null,
    webStyleKey: null,
    hoverKey: null,
    tileRetries: null,
    unsettled: false,
  });
  const [surface, setSurface] = useState<Attached | null>(null);
  // Counts the caller's sources and layers being added on `style.load`; the change effects run again after it.
  const [loads, setLoads] = useState(0);

  useEffect(() => {
    latest.current = props;
  });

  /** Every status goes to the caller and to the test attributes of the container with the testID (TC-38). */
  const announce = useCallback((status: MapStatus): void => {
    const root = nodeOf(rootRef);
    if (root !== null) {
      const { state, styleErrors } = statusAttributes(status);
      root.setAttribute('data-map-state', state);
      root.setAttribute('data-map-style-errors', styleErrors);
    }
    latest.current.onStatus(status);
  }, []);

  /** Says `ready` again with what is missing now. */
  const announceReady = useCallback(
    (map: GlMap): void => {
      const t = track.current;
      t.missing = missingFrom(t, map, latest.current.layers);
      announce({ kind: 'ready', styleErrors: t.styleErrors, missing: t.missing });
    },
    [announce],
  );

  /** The caller's layers on the map, in the map's order (D-544). */
  const markLayers = useCallback((map: GlMap, applied: readonly MapLayerSpec[]): void => {
    const root = nodeOf(rootRef);
    if (root === null) return;
    try {
      root.setAttribute(
        'data-map-layers',
        layersAttribute(
          map.getLayersOrder(),
          applied.map((spec) => spec.id),
        ),
      );
    } catch {
      // Library errors stay inside the module (PM-map).
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let created: GlMap | null = null;
    let releasePinch: (() => void) | null = null;
    let doublePress: DoublePress | null = null;
    const t = track.current;
    const report = (status: MapStatus): void => {
      if (!cancelled) announce(status);
    };

    /** A failure: before the caller's layers are on the map it is a failed load; after, one more style error. */
    const fail = (code: 'map.style_failed' | 'map.load_failed', map: GlMap): void => {
      if (!t.ready) {
        t.failedLoads += 1;
        report({ kind: 'error', code });
        return;
      }
      t.styleErrors += 1;
      if (!cancelled) announceReady(map);
    };

    const run = async (): Promise<void> => {
      report({ kind: 'loading' });
      if (!hasWebGl2()) {
        report({ kind: 'error', code: 'map.webgl_unavailable' });
        return;
      }
      let gl: Gl;
      try {
        gl = await loadGl();
      } catch {
        report({ kind: 'error', code: 'map.load_failed' });
        return;
      }
      const container = nodeOf(containerRef);
      if (cancelled || container === null) return;

      const p = latest.current;
      let map: GlMap;
      try {
        map = new gl.Map({
          container,
          style: p.styleUrl,
          bounds: [...p.initialBounds] as [number, number, number, number],
          fitBoundsOptions: { padding: p.initialPadding },
          ...(p.maxBounds === null
            ? {}
            : { maxBounds: [...p.maxBounds] as [number, number, number, number] }),
          minZoom: p.minZoom,
          maxZoom: p.maxZoom,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          maxPitch: 0,
          attributionControl: false,
          keyboard: p.focusable,
          interactive: p.focusable,
        });
      } catch (error) {
        report({
          kind: 'error',
          code:
            error instanceof gl.GPUInitializationError
              ? 'map.webgl_unavailable'
              : 'map.load_failed',
        });
        return;
      }
      created = map;
      t.container = container;
      t.styleUrl = p.styleUrl;
      t.ready = false;
      t.applied = [];
      t.geojson = new Map();
      t.hoverKey = null;

      try {
        // North up (rule 1): no rotation by touch, and none by Shift with the arrow keys.
        map.touchZoomRotate.disableRotation();
        map.keyboard.disableRotation();
        if (p.attributionButton)
          t.attribution = addAttribution(map, gl, p.attributionCompact, p.attributionPosition);
      } catch {
        report({ kind: 'error', code: 'map.load_failed' });
        return;
      }

      // A trackpad pinch in Safari arrives as gesture events the library does not read: each step
      // is handed to the library as the wheel event another browser sends, and the page is not zoomed.
      if (p.focusable) releasePinch = attachPinchZoom(container, map.getCanvasContainer());

      const canvas = map.getCanvas();
      if (!p.focusable) {
        canvas.tabIndex = -1;
        canvas.setAttribute('aria-hidden', 'true');
      } else {
        canvas.addEventListener('focus', () => {
          latest.current.onFocusChange?.({
            focused: true,
            keyboard: canvas.matches(KEYBOARD_FOCUS),
          });
        });
        canvas.addEventListener('blur', () => {
          latest.current.onFocusChange?.({ focused: false, keyboard: false });
        });
      }
      // Enter presses the centre; Escape clears and is left to the page as well (no preventDefault).
      canvas.addEventListener('keydown', (event) => {
        if (event.key !== 'Tab') latest.current.onTouched?.();
        // A zoom the caller makes itself is not made by the library as well, which listens further out.
        const step = zoomKeyFor(event);
        if (step !== null && latest.current.onZoomKey?.(step, event.repeat) === true) {
          event.stopPropagation();
        }
        const command = keyCommandFor(event);
        if (command === null) return;
        if (command === 'select') event.preventDefault();
        latest.current.onKeyCommand?.(command);
      });

      const tileRetries = createTileRetries((sourceId, tile) => {
        try {
          map.refreshTiles(sourceId, [tile]);
        } catch {
          // Library errors stay inside the module (PM-map).
        }
      });
      t.tileRetries = tileRetries;

      map.on('error', (event: MapLibre.ErrorEvent) => {
        if (t.ready) {
          tileRetries.failed(event);
          t.parts.failed(event);
          // A refused tile asks for no frame, and a view that waits for it is settled by a frame.
          if (t.unsettled) markChanged(t, map);
        }
        const url = (event.error as { url?: unknown } | undefined)?.url;
        fail(url === t.styleUrl ? 'map.style_failed' : 'map.load_failed', map);
      });

      map.on('sourcedata', (event: MapLibre.MapSourceDataEvent) => {
        if (t.parts.came(event)) markChanged(t, map);
      });

      // The library fires no click for a press that moved (a drag), so a drag that ends on a pin
      // selects nothing. The second click of a double click is the library's zoom, not a press, and on
      // what the first one hit it is nothing at all.
      const presses = attachDoublePress(container);
      doublePress = presses;
      map.on('click', (event: MapLibre.MapMouseEvent) => {
        if (isRepeatClick(event.originalEvent) || presses.repeats()) return;
        const hit = hitOf(map, event, latest.current.interactiveLayerIds);
        if (hit.features.length > 0) presses.hit();
        latest.current.onPress?.(hit);
      });

      const leaveHover = (): void => {
        if (t.hoverKey === null) return;
        t.hoverKey = null;
        canvas.style.cursor = '';
        latest.current.onHover?.(null);
      };

      map.on('mousemove', (event: MapLibre.MapMouseEvent) => {
        // Under a moving camera nothing is pointed at: the next move of the pointer after it is read.
        if (map.isMoving()) return;
        const hit = hitOf(map, event, latest.current.interactiveLayerIds);
        const key = hoverKeyOf(hit.features);
        if (!hoverChanged(t.hoverKey, key)) return;
        t.hoverKey = key;
        canvas.style.cursor = key === null ? '' : 'pointer';
        latest.current.onHover?.(key === null ? null : hit);
      });

      map.on('mouseout', leaveHover);

      // Another size of the map fires the start and the end of a move in one go, with nothing moving.
      map.on('movestart', () => {
        if (!map.isMoving()) return;
        leaveHover();
        latest.current.onMoveStart?.();
      });

      // Counted from where the finger went down, as on a phone: the browser and the library let the
      // first points of a drag pass before they say that there is one.
      let downAt: ScreenPoint | null = null;
      let dragFrom: ScreenPoint | null = null;
      const pressed = (event: { originalEvent: unknown }): void => {
        downAt = pointerAt(event.originalEvent);
        latest.current.onTouched?.();
      };
      map.on('mousedown', pressed);
      map.on('touchstart', pressed);
      map.on('wheel', () => {
        latest.current.onTouched?.();
      });
      map.on('dragstart', (event) => {
        const at = pointerAt(event.originalEvent);
        dragFrom = at === null ? null : (downAt ?? at);
        if (dragFrom !== null) latest.current.onDrag?.({ x: 0, y: 0 });
      });
      map.on('drag', (event) => {
        const at = pointerAt(event.originalEvent);
        if (dragFrom === null || at === null) return;
        latest.current.onDrag?.({ x: at.x - dragFrom.x, y: at.y - dragFrom.y });
      });

      map.on('moveend', () => {
        markChanged(t, map);
        try {
          latest.current.onCameraIdle?.(cameraOf(map));
        } catch {
          // Library errors stay inside the module (PM-map).
        }
      });

      // Read after a frame, when the sources know which tiles the view wants. Not at `idle`, which
      // hardly ever comes while a layer fades without an end (MAP-pulse).
      map.on('render', () => {
        if (!t.ready || !t.unsettled || !isWhole(map)) return;
        t.unsettled = false;
        // The tile came, or the camera left it behind: said first, so the caller reads this view with it.
        if (missingFrom(t, map, latest.current.layers) !== t.missing) announceReady(map);
        latest.current.onSettled?.();
      });

      // The number of rendered interactive features, for the tests (TC-38).
      map.on('idle', () => {
        const root = nodeOf(rootRef);
        if (root === null) return;
        try {
          const present = presentLayers(map, latest.current.interactiveLayerIds);
          const count =
            present.length === 0 ? 0 : map.queryRenderedFeatures({ layers: present }).length;
          root.setAttribute('data-map-features', String(count));
        } catch {
          // Library errors stay inside the module (PM-map).
        }
      });

      map.on('style.load', () => {
        const current = latest.current;
        // The library reports some failures of the steps below as `error` events, not as throws.
        t.ready = false;
        const failedBefore = t.failedLoads;
        try {
          for (const source of current.sources) {
            if (map.getSource(source.id) === undefined) {
              map.addSource(source.id, {
                type: 'vector',
                tiles: [...source.tiles],
                minzoom: source.minzoom,
                maxzoom: source.maxzoom,
              });
            }
          }
          t.geojson = new Map();
          for (const source of current.geojsonSources) {
            addGeoJson(map, source);
            t.geojson.set(source.id, JSON.stringify(source.data));
            t.collections.set(source.id, source.data);
          }
          for (const op of diffLayers([], current.layers)) applyOp(map, op);
        } catch {
          fail('map.load_failed', map);
          return;
        }
        // An error event during the step is a failed load, never a `ready` over it (PM-map).
        if (t.failedLoads !== failedBefore) return;
        t.applied = current.layers;
        t.ready = true;
        t.styleErrors = 0;
        t.parts.clear();
        t.missing = 0;
        markLayers(map, current.layers);
        markChanged(t, map);
        report({ kind: 'ready', styleErrors: 0, missing: 0 });
        if (!cancelled) setLoads((n) => n + 1);
      });

      t.surface = { map, gl };
      setSurface(t.surface);
    };

    void run();

    return () => {
      cancelled = true;
      releasePinch?.();
      doublePress?.release();
      t.tileRetries?.clear();
      t.tileRetries = null;
      created?.remove();
      t.attribution?.release();
      t.surface = null;
      t.container = null;
      t.ready = false;
      t.attribution = null;
      t.webStyleKey = null;
      t.hoverKey = null;
    };
  }, [announce, announceReady, markLayers]);

  // A new style reloads everything; feature state is cleared and the caller re-applies it on `ready` (PM-map).
  useEffect(() => {
    const t = track.current;
    if (surface === null || t.styleUrl === styleUrl) return;
    t.styleUrl = styleUrl;
    t.ready = false;
    t.applied = [];
    t.tileRetries?.clear();
    announce({ kind: 'loading' });
    try {
      // A diffed style swap fires no `style.load` and drops the caller's layers.
      surface.map.setStyle(styleUrl, { diff: false });
    } catch {
      announce({ kind: 'error', code: 'map.style_failed' });
    }
  }, [surface, styleUrl, announce]);

  useEffect(() => {
    const t = track.current;
    if (surface === null || !t.ready) return;
    const ops = diffLayers(t.applied, layers);
    if (changesView(t.applied, layers)) markChanged(t, surface.map);
    t.applied = layers;
    for (const op of ops) {
      try {
        applyOp(surface.map, op);
      } catch {
        t.styleErrors += 1;
        t.parts.broke();
        announceReady(surface.map);
      }
    }
    markLayers(surface.map, layers);
  }, [surface, loads, layers, announceReady, markLayers]);

  useEffect(() => {
    const t = track.current;
    if (surface === null || !t.ready) return;
    for (const source of geojsonSources) {
      const drawn = surface.map.getSource(source.id) !== undefined;
      if (drawn && t.collections.get(source.id) === source.data) continue;
      const text = JSON.stringify(source.data);
      if (drawn && t.geojson.get(source.id) === text) {
        t.collections.set(source.id, source.data);
        continue;
      }
      try {
        addGeoJson(surface.map, source);
        t.geojson.set(source.id, text);
        t.collections.set(source.id, source.data);
      } catch {
        t.styleErrors += 1;
        t.parts.broke();
        announceReady(surface.map);
      }
    }
  }, [surface, loads, geojsonSources, announceReady]);

  const [west, south, east, north] = maxBounds ?? [];
  useEffect(() => {
    if (surface === null) return;
    const bounds: [number, number, number, number] | null =
      west === undefined || south === undefined || east === undefined || north === undefined
        ? null
        : [west, south, east, north];
    applyCameraLimits(surface.map, bounds, minZoom, maxZoom);
  }, [surface, west, south, east, north, minZoom, maxZoom]);

  // The library has no setter for either value, so the control is replaced and exactly one exists (D-544).
  useEffect(() => {
    const t = track.current;
    const current = t.attribution;
    if (surface === null) return;
    if (!attributionButton && current === null) return;
    if (
      attributionButton &&
      current?.compact === attributionCompact &&
      current.position === attributionPosition
    )
      return;
    try {
      if (current) {
        current.release();
        surface.map.removeControl(current.control);
        t.attribution = null;
      }
      if (!attributionButton) return;
      t.attribution = addAttribution(
        surface.map,
        surface.gl,
        attributionCompact,
        attributionPosition,
      );
    } catch {
      t.attribution = null;
    }
  }, [surface, attributionCompact, attributionPosition, attributionButton]);

  const webCss = webStyle?.css ?? null;
  const webVariables = webStyle === null ? null : JSON.stringify(webStyle.cssVariables);
  useEffect(() => {
    const t = track.current;
    const container = t.container;
    if (surface === null || container === null || webCss === null || webVariables === null) return;
    const key = `${webCss}\n${webVariables}`;
    if (t.webStyleKey === key) return;
    t.webStyleKey = key;
    adoptCss(webCss);
    const variables = JSON.parse(webVariables) as Record<string, string>;
    for (const [name, value] of Object.entries(variables)) {
      container.style.setProperty(name, value);
    }
  }, [surface, webCss, webVariables]);

  useEffect(() => {
    if (surface === null) return;
    surface.map.getCanvas().setAttribute('aria-label', accessibilityLabel);
  }, [surface, accessibilityLabel]);

  useImperativeHandle(
    handleRef,
    (): MapHandle => ({
      focusCanvas() {
        if (latest.current.focusable)
          track.current.surface?.map.getCanvas().focus({ preventScroll: true });
      },
      bareGround() {
        const { surface: at, parts } = track.current;
        if (at === null) return [];
        const { sources: own, geojsonSources: drawn } = latest.current;
        try {
          return parts
            .bare(new Set([...own, ...drawn].map(({ id }) => id)), (sourceId) =>
              tilesInView(at.map, sourceId),
            )
            .map(boundsOfTile);
        } catch {
          // Library errors stay inside the module (PM-map).
          return [];
        }
      },
      setFeatureState(target, state) {
        const t = track.current;
        if (t.surface === null || !t.ready) return;
        try {
          t.surface.map.setFeatureState(
            { source: target.sourceId, sourceLayer: target.sourceLayer, id: target.id },
            state,
          );
        } catch {
          // Library errors stay inside the module (PM-map).
        }
      },
      removeFeatureState(target, key) {
        const t = track.current;
        if (t.surface === null || !t.ready) return;
        try {
          t.surface.map.removeFeatureState(
            { source: target.sourceId, sourceLayer: target.sourceLayer, id: target.id },
            key,
          );
        } catch {
          // Library errors stay inside the module (PM-map).
        }
      },
      queryRenderedFeatures(at, layerIds, radius = 0) {
        const t = track.current;
        if (t.surface === null || !t.ready) return Promise.resolve(null);
        const { map } = t.surface;
        try {
          const known = presentLayers(map, layerIds);
          if (known.length === 0) return Promise.resolve([]);
          const options = { layers: known };
          let found: MapLibre.MapGeoJSONFeature[];
          if (at === 'viewport') {
            found = map.queryRenderedFeatures(options);
          } else {
            const container = t.container;
            const point =
              at === 'center'
                ? centrePoint({
                    width: container?.clientWidth ?? 0,
                    height: container?.clientHeight ?? 0,
                  })
                : at;
            const area = queryArea(point, radius);
            found =
              'x' in area
                ? map.queryRenderedFeatures(asPoint(area), options)
                : map.queryRenderedFeatures([asPoint(area[0]), asPoint(area[1])], options);
          }
          return Promise.resolve(found.map(toFeature));
        } catch {
          return Promise.resolve(null);
        }
      },
      // Every move passes its padding: the library keeps the last one for later moves.
      flyTo(target, opts) {
        const map = track.current.surface?.map;
        if (map === undefined) return;
        const center: [number, number] = [target.center[0], target.center[1]];
        try {
          if (isJump(opts.durationMs)) {
            map.jumpTo({ center, zoom: target.zoom, padding: opts.padding });
          } else {
            map.flyTo({
              center,
              zoom: target.zoom,
              duration: opts.durationMs,
              padding: opts.padding,
              essential: true,
            });
          }
        } catch {
          // Library errors stay inside the module (PM-map).
        }
      },
      fitBounds(bounds, opts) {
        const map = track.current.surface?.map;
        if (map === undefined) return;
        const box: [number, number, number, number] = [bounds[0], bounds[1], bounds[2], bounds[3]];
        try {
          // absolutePadding: the padding replaces the map's last padding instead of adding to it.
          if (isJump(opts.durationMs)) {
            const camera = map.cameraForBounds(box, {
              padding: opts.padding,
              maxZoom: opts.maxZoom,
              absolutePadding: true,
            });
            if (camera !== undefined) map.jumpTo(camera);
          } else {
            map.fitBounds(box, {
              padding: opts.padding,
              duration: opts.durationMs,
              maxZoom: opts.maxZoom,
              essential: true,
              absolutePadding: true,
            });
          }
        } catch {
          // Library errors stay inside the module (PM-map).
        }
      },
      jumpTo(target) {
        const map = track.current.surface?.map;
        if (map === undefined) return;
        try {
          map.jumpTo({ center: [target.center[0], target.center[1]], zoom: target.zoom });
        } catch {
          // Library errors stay inside the module (PM-map).
        }
      },
      getCamera() {
        const map = track.current.surface?.map;
        if (map === undefined) return Promise.reject(new PlatformError('map', 'map.load_failed'));
        try {
          return Promise.resolve(cameraOf(map));
        } catch {
          return Promise.reject(new PlatformError('map', 'map.load_failed'));
        }
      },
    }),
    [],
  );

  return (
    <View ref={rootRef} testID={testID} style={styles.root}>
      {/* The library's stylesheet makes its container `position: relative`, so it fills by flex. */}
      <View ref={containerRef} style={styles.root} />
      <SurfaceContext.Provider value={surface}>{children}</SurfaceContext.Provider>
    </View>
  );
}

function addGeoJson(map: GlMap, source: MapGeoJsonSource): void {
  const data = geoJsonData(source.data);
  const existing = map.getSource(source.id);
  if (existing === undefined) {
    map.addSource(source.id, { type: 'geojson', data });
    return;
  }
  // A failed update stays inside the module; the map keeps the last data (PM-map).
  void Promise.resolve((existing as MapLibre.GeoJSONSource).setData(data)).catch(() => undefined);
}

function Marker({ coordinate, anchor, children, testID }: MapMarkerProps): JSX.Element {
  const surface = useContext(SurfaceContext);
  const [element] = useState(() => document.createElement('div'));
  const marker = useRef<MapLibre.Marker | null>(null);
  const [lng, lat] = coordinate;
  const position = useRef<[number, number]>([lng, lat]);

  useEffect(() => {
    position.current = [lng, lat];
    marker.current?.setLngLat([lng, lat]);
  }, [lng, lat]);

  useEffect(() => {
    if (surface === null) return;
    const placed = new surface.gl.Marker({ element, anchor })
      .setLngLat(position.current)
      .addTo(surface.map);
    marker.current = placed;
    return () => {
      placed.remove();
      marker.current = null;
    };
  }, [surface, element, anchor]);

  return createPortal(<View testID={testID}>{children}</View>, element);
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});

export const map: MapModule = {
  Surface,
  Marker,
  hoverSupported: true,
  knowsEmptyViews: true,
  keyboardSupported: true,
  ownAttribution: false,
  // Never rejects: a failed load is the surface's to report. A window with room for the map has it on
  // the page already; in a narrower one it is a press away, and nothing waits for it.
  preload: () => {
    if (window.innerWidth >= breakpoints.medium) {
      return loadGl().then(
        () => undefined,
        () => undefined,
      );
    }
    links.whenQuiet(
      () => {
        loadGl().catch(() => undefined);
      },
      { onlyFast: true },
    );
    return Promise.resolve();
  },
};

export type * from './types';
