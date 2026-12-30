import {
  Camera,
  GeoJSONSource,
  Layer,
  LogManager,
  Map as MapView,
  Marker as MapMarker,
  VectorSource,
} from '@maplibre/maplibre-react-native';
import type {
  CameraRef,
  LayerProps,
  MapProps,
  MapRef,
  PressEvent,
  VectorSourceRef,
  ViewStateChangeEvent,
} from '@maplibre/maplibre-react-native';
import { requireNativeView } from 'expo';
import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ComponentType, JSX } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import type {
  GestureResponderEvent,
  LayoutChangeEvent,
  NativeSyntheticEvent,
  ViewProps,
} from 'react-native';

import { PlatformError } from '@/platform/shared';

import { cameraForBounds, isJump } from './camera-ops';
import { changesView, forPhones, pinTransitions, withPinnedTransitions } from './layer-diff';
import type { PinnedTransitions } from './layer-diff';
import { centrePoint, featureFacts, queryArea } from './query-geometry';
import type {
  LngLat,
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
  MapPadding,
  MapStatus,
  MapSurfaceProps,
  ScreenPoint,
} from './types';

// PM-map on phones: MapLibre React Native (D-200).

/**
 * Appended to each vector source's id on phones. '' attaches the source component to the style's source of the
 * same id; '.n' is the fallback that declares a separate copy, which every layer then reads (PM-map).
 */
const NATIVE_SOURCE_SUFFIX: '' | '.n' = '';

/**
 * Round a passive preview. The library's Android view takes the focus by itself when Android looks for a view to
 * give it to, and the page then opens scrolled down to its map.
 */
const PassiveFrame: ComponentType<ViewProps> =
  Platform.OS === 'android' ? requireNativeView<ViewProps>('FocusBlock') : View;

const NO_PINS: PinnedTransitions = new Map();

/** A fitted camera's centre already keeps the caller's padding clear, so the move carries no padding of its own. */
const NO_PADDING: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };

/** Library messages never reach a log (PM-map). */
function dropLibraryLog(): boolean {
  return true;
}

type OrnamentPosition = NonNullable<MapProps['attributionPosition']>;

function ornamentPosition(corner: MapSurfaceProps['attributionPosition']): OrnamentPosition {
  switch (corner) {
    case 'top-left':
      return { top: 0, left: 0 };
    case 'top-right':
      return { top: 0, right: 0 };
    case 'bottom-left':
      return { bottom: 0, left: 0 };
    case 'bottom-right':
      return { bottom: 0, right: 0 };
  }
}

/** Written once for each collection: the library writes an object anew with every change of a layer. */
const written = new WeakMap<MapFeatureCollection, string>();

function geoJsonData(collection: MapFeatureCollection): string {
  const before = written.get(collection);
  if (before !== undefined) return before;
  const data: GeoJSON.FeatureCollection = {
    type: 'FeatureCollection',
    features: collection.features.map((feature) => ({
      type: 'Feature',
      ...(feature.id === null ? {} : { id: feature.id }),
      // The library's GeoJSON types are mutable; the value is only read.
      geometry: feature.geometry as unknown as GeoJSON.Geometry,
      properties: { ...feature.properties },
    })),
  };
  const text = JSON.stringify(data);
  written.set(collection, text);
  return text;
}

/** The layer component of one spec; a change of type or source layer mounts a new one (PM-map). */
function renderLayer(spec: MapLayerSpec, pinned: PinnedTransitions, source?: string): JSX.Element {
  const layer = withPinnedTransitions(spec, pinned);
  // The spec's layout and paint are style-spec JSON, which the component takes as they are.
  const props = {
    id: layer.id,
    type: layer.type,
    ...(source === undefined ? {} : { source }),
    ...(layer.sourceLayer === null ? {} : { 'source-layer': layer.sourceLayer }),
    ...(layer.filter === null ? {} : { filter: layer.filter }),
    ...(layer.minzoom === null ? {} : { minzoom: layer.minzoom }),
    ...(layer.maxzoom === null ? {} : { maxzoom: layer.maxzoom }),
    layout: layer.layout,
    paint: layer.paint,
    beforeId: layer.before,
  } as unknown as LayerProps;
  return <Layer key={`${layer.id}|${layer.type}|${layer.sourceLayer ?? ''}`} {...props} />;
}

/** A numeric feature id, which the phone libraries may hand back as its decimal text. */
function numericId(id: unknown): number | null {
  if (typeof id === 'number') return Number.isFinite(id) ? id : null;
  if (typeof id === 'string' && /^-?\d+$/.test(id)) {
    const value = Number(id);
    return Number.isSafeInteger(value) ? value : null;
  }
  return null;
}

function toFeature(feature: GeoJSON.Feature, spec: MapLayerSpec): MapFeature {
  const properties: Record<string, string | number | boolean | null> = {};
  const given: Readonly<Record<string, unknown>> = feature.properties ?? {};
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
  return {
    layerId: spec.id,
    sourceId: spec.source,
    id: numericId(feature.id),
    properties,
    ...featureFacts(feature.geometry),
  };
}

function asPixel(point: ScreenPoint): [number, number] {
  return [point.x, point.y];
}

function lngLatOf(value: readonly number[]): LngLat {
  return [value[0] ?? 0, value[1] ?? 0];
}

function boundsOf(value: readonly number[]): LngLatBounds {
  return [value[0] ?? 0, value[1] ?? 0, value[2] ?? 0, value[3] ?? 0];
}

type BoxWatch = {
  /** The box of this render; a change starts the wait for it to arrive. */
  seen(key: string): void;
  /** Makes a cut, and makes it again two frames on while a new box is still on its way. */
  cut: (move: () => void) => void;
  /** Drops every frame still pending. */
  stop(): void;
};

/**
 * A new box reaches the library after a cut issued in the same render (Android runs a view's commands
 * before its new props), and that cut is held to the old box. Such a cut is made again once the box has
 * had two frames to arrive.
 */
function boxWatch(firstKey: string): BoxWatch {
  let key = firstKey;
  let fresh = false;
  const frames = new Set<number>();
  const afterTwoFrames = (then: () => void): void => {
    const first = requestAnimationFrame(() => {
      frames.delete(first);
      const second = requestAnimationFrame(() => {
        frames.delete(second);
        then();
      });
      frames.add(second);
    });
    frames.add(first);
  };
  return {
    seen(next) {
      if (next === key) return;
      key = next;
      fresh = true;
      afterTwoFrames(() => {
        fresh = false;
      });
    },
    cut(move) {
      quietly(move);
      if (!fresh) return;
      afterTwoFrames(() => {
        quietly(move);
      });
    },
    stop() {
      for (const frame of frames) cancelAnimationFrame(frame);
      frames.clear();
    },
  };
}

/** A library call whose failure, thrown or as a rejected promise, stays inside the module. */
function quietly(call: () => unknown): void {
  try {
    const result = call();
    if (result instanceof Promise) result.catch(() => undefined);
  } catch {
    // Library errors stay inside the module (PM-map).
  }
}

/**
 * Rendered features of the given layers, one query per id in the order given, so the joined list is topmost
 * first when `layerIds` is (rule 7). Each feature carries the queried id and that layer's source. null after
 * any failure.
 */
async function queryLayers(
  view: MapRef,
  size: { width: number; height: number },
  layers: readonly MapLayerSpec[],
  at: ScreenPoint | 'center' | 'viewport',
  layerIds: readonly string[],
  radius: number,
): Promise<MapFeature[] | null> {
  const specs = new Map(forPhones(layers).map((spec) => [spec.id, spec]));
  const found: MapFeature[] = [];
  try {
    for (const layerId of layerIds) {
      const spec = specs.get(layerId);
      if (spec === undefined) continue;
      const options = { layers: [layerId] };
      let features: GeoJSON.Feature[];
      if (at === 'viewport') {
        features = await view.queryRenderedFeatures(
          [
            [0, 0],
            [size.width, size.height],
          ],
          options,
        );
      } else {
        const area = queryArea(at === 'center' ? centrePoint(size) : at, radius);
        features =
          'x' in area
            ? await view.queryRenderedFeatures(asPixel(area), options)
            : await view.queryRenderedFeatures([asPixel(area[0]), asPixel(area[1])], options);
      }
      for (const feature of features) found.push(toFeature(feature, spec));
    }
  } catch {
    return null;
  }
  return found;
}

/** How long the view stays whole before it counts as settled: a change just handed over is drawn by then. */
const SETTLE_MS = 250;
/** How often a caller that shows the view as empty is told to look again, while frames are drawn. */
const LOOK_AGAIN_MS = 1000;

type Live = {
  onStatus: (status: MapStatus) => void;
  onPress: ((hit: MapHit) => void) | undefined;
  onMoveStart: (() => void) | undefined;
  onDrag: MapSurfaceProps['onDrag'];
  onCameraIdle: ((camera: MapCamera) => void) | undefined;
  /** Whether a gesture or an animated move is under way: no view is settled until it ends. */
  moving: boolean;
  onSettled: (() => void) | undefined;
  /** Whether something changed since the view was last reported as settled. */
  unsettled: boolean;
  settling: ReturnType<typeof setTimeout> | null;
  /** The caller shows the view as empty and wants it looked at again (`settleAgain`). */
  settleAgain: boolean;
  /** Whether the wait under way is only for that: a change ends it, or the view before it would be read. */
  lookingAgain: boolean;
  layers: readonly MapLayerSpec[];
  interactiveLayerIds: readonly string[];
  size: { width: number; height: number };
  styleLoaded: boolean;
  styleUrl: string;
};

function Surface(props: MapSurfaceProps): JSX.Element {
  const {
    styleUrl,
    sources,
    geojsonSources,
    layers,
    initialBounds,
    initialPadding,
    maxBounds,
    minZoom,
    maxZoom,
    attributionPosition,
    attributionButton,
    focusable,
    handleRef,
    accessibilityLabel,
    testID,
    children,
    interactiveLayerIds,
    renderMode,
  } = props;
  const onStatus = props.onStatus.bind(props);
  const mapRef = useRef<MapRef | null>(null);
  const cameraRef = useRef<CameraRef | null>(null);
  const [sourceRefs] = useState(() => new Map<string, VectorSourceRef>());
  const [size, setSize] = useState({ width: 0, height: 0 });
  const live = useRef<Live>({
    onStatus,
    onPress: props.onPress,
    onMoveStart: props.onMoveStart,
    onDrag: props.onDrag,
    onCameraIdle: props.onCameraIdle,
    moving: false,
    onSettled: props.onSettled,
    unsettled: true,
    settling: null,
    settleAgain: props.settleAgain ?? false,
    lookingAgain: false,
    layers,
    interactiveLayerIds,
    size,
    styleLoaded: false,
    styleUrl,
  });

  useEffect(() => {
    live.current.onStatus = onStatus;
    live.current.onPress = props.onPress;
    live.current.onMoveStart = props.onMoveStart;
    live.current.onDrag = props.onDrag;
    live.current.onCameraIdle = props.onCameraIdle;
    live.current.onSettled = props.onSettled;
    live.current.settleAgain = props.settleAgain ?? false;
    live.current.layers = layers;
    live.current.interactiveLayerIds = interactiveLayerIds;
    live.current.size = size;
  });

  // A transition is read from its layer's first appearance only (PM-map). Kept as state adjusted
  // during render, so the first render of a new layer already carries its pinned values.
  const [pinned, setPinned] = useState<PinnedTransitions>(NO_PINS);
  const nextPinned = pinTransitions(pinned, layers);
  if (nextPinned !== pinned) setPinned(nextPinned);

  useEffect(() => {
    LogManager.onLog(dropLibraryLog);
    live.current.onStatus({ kind: 'loading' });
  }, []);

  // A new style reloads; the style-loaded event reports `ready` again (PM-map).
  useEffect(() => {
    if (live.current.styleUrl === styleUrl) return;
    live.current.styleUrl = styleUrl;
    live.current.styleLoaded = false;
    live.current.onStatus({ kind: 'loading' });
  }, [styleUrl]);

  const boundsKey = maxBounds === null ? '' : maxBounds.join(',');
  const [box] = useState(() => boxWatch(boundsKey));
  useEffect(() => {
    box.seen(boundsKey);
  }, [box, boundsKey]);
  useEffect(
    () => () => {
      box.stop();
    },
    [box],
  );
  const cut = box.cut;

  useImperativeHandle(
    handleRef,
    (): MapHandle => ({
      setFeatureState(target, state) {
        const source = sourceRefs.get(target.sourceId);
        if (source === undefined) return;
        source
          .setFeatureState({ id: target.id, sourceLayer: target.sourceLayer }, { ...state })
          .catch(() => undefined);
      },
      removeFeatureState(target, key) {
        const source = sourceRefs.get(target.sourceId);
        if (source === undefined) return;
        source
          .removeFeatureState({ id: target.id, sourceLayer: target.sourceLayer }, key)
          .catch(() => undefined);
      },
      bareGround: () => [],
      async queryRenderedFeatures(at, layerIds, radius = 0) {
        const view = mapRef.current;
        if (view === null) return null;
        return queryLayers(view, live.current.size, live.current.layers, at, layerIds, radius);
      },
      flyTo(target, opts) {
        const camera = cameraRef.current;
        if (camera === null) return;
        const center: [number, number] = [target.center[0], target.center[1]];
        if (isJump(opts.durationMs)) {
          cut(() => {
            camera.jumpTo({ center, zoom: target.zoom, padding: opts.padding });
          });
          return;
        }
        quietly(() => {
          camera.flyTo({
            center,
            zoom: target.zoom,
            duration: opts.durationMs,
            padding: opts.padding,
          });
        });
      },
      fitBounds(bounds, opts) {
        const camera = cameraRef.current;
        if (camera === null) return;
        // MLRN 11.5's own fitBounds takes no maximum zoom, so both moves go to the fitted camera.
        const fit = cameraForBounds(bounds, live.current.size, opts.padding, opts.maxZoom);
        if (fit === null) return;
        const center: [number, number] = [fit.center[0], fit.center[1]];
        if (isJump(opts.durationMs)) {
          cut(() => {
            camera.jumpTo({ center, zoom: fit.zoom, padding: NO_PADDING });
          });
          return;
        }
        quietly(() => {
          camera.flyTo({ center, zoom: fit.zoom, duration: opts.durationMs, padding: NO_PADDING });
        });
      },
      jumpTo(target) {
        const camera = cameraRef.current;
        if (camera === null) return;
        cut(() => {
          camera.jumpTo({ center: [target.center[0], target.center[1]], zoom: target.zoom });
        });
      },
      async getCamera() {
        const view = mapRef.current;
        if (view === null) throw new PlatformError('map', 'map.load_failed');
        try {
          const [center, zoom, bounds] = await Promise.all([
            view.getCenter(),
            view.getZoom(),
            view.getBounds(),
          ]);
          return { center: lngLatOf(center), zoom, bounds: boundsOf(bounds) };
        } catch {
          throw new PlatformError('map', 'map.load_failed');
        }
      },
    }),
    [sourceRefs, cut],
  );

  const onLayout = (event: LayoutChangeEvent): void => {
    const { width, height } = event.nativeEvent.layout;
    setSize((current) =>
      current.width === width && current.height === height ? current : { width, height },
    );
  };

  const onStyleLoaded = (): void => {
    live.current.styleLoaded = true;
    live.current.onStatus({ kind: 'ready', styleErrors: 0, missing: 0 });
  };

  const onLoadFailed = (): void => {
    live.current.onStatus({
      kind: 'error',
      code: live.current.styleLoaded ? 'map.load_failed' : 'map.style_failed',
    });
  };

  // A press reports the interactive features under it, also none: an empty press clears the selection.
  const onMapPress = (event: NativeSyntheticEvent<PressEvent>): void => {
    // iOS reports no end of a flight that a touch stopped. A press comes only from a map at rest.
    live.current.moving = false;
    if (live.current.onPress === undefined) return;
    const point: ScreenPoint = { x: event.nativeEvent.point[0], y: event.nativeEvent.point[1] };
    const lngLat = lngLatOf(event.nativeEvent.lngLat);
    const view = mapRef.current;
    const layerIds = live.current.interactiveLayerIds;
    const features: Promise<readonly MapFeature[] | null> =
      view === null || layerIds.length === 0
        ? Promise.resolve([])
        : queryLayers(view, live.current.size, live.current.layers, point, layerIds, 0);
    void features.then((found) => {
      live.current.onPress?.({ point, lngLat, features: found ?? [] });
    });
  };

  // Read from the finger, not from the camera, which stands still where the map holds it.
  const dragFrom = useRef<ScreenPoint | null>(null);
  const onTouchStart = (event: GestureResponderEvent): void => {
    props.onTouched?.();
    if (props.onDrag === undefined) return;
    const { pageX, pageY, touches } = event.nativeEvent;
    dragFrom.current = touches.length > 1 ? null : { x: pageX, y: pageY };
    if (dragFrom.current !== null) live.current.onDrag?.({ x: 0, y: 0 });
  };
  const onTouchMove = (event: GestureResponderEvent): void => {
    const { pageX, pageY, touches } = event.nativeEvent;
    const from = dragFrom.current;
    if (from === null) return;
    if (touches.length > 1) dragFrom.current = null;
    else live.current.onDrag?.({ x: pageX - from.x, y: pageY - from.y });
  };

  const onRegionWillChange = (event: NativeSyntheticEvent<ViewStateChangeEvent>): void => {
    const { animated, userInteraction } = event.nativeEvent;
    // Neither: a jump or another size of the map, over at once. Android reports a drag twice.
    if (live.current.moving || !(animated || userInteraction)) return;
    live.current.moving = true;
    stopSettling();
    live.current.onMoveStart?.();
  };

  const onRegionDidChange = (event: NativeSyntheticEvent<ViewStateChangeEvent>): void => {
    const { center, zoom, bounds } = event.nativeEvent;
    live.current.moving = false;
    live.current.unsettled = true;
    if (live.current.lookingAgain) stopSettling();
    live.current.onCameraIdle?.({ center: lngLatOf(center), zoom, bounds: boundsOf(bounds) });
  };

  // A frame is whole when every tile it wants is drawn. Whole frames go on while a layer animates, as
  // the pulse does, so the first one after a change starts the wait and later ones do not put it off.
  const stopSettling = (): void => {
    const { current } = live;
    if (current.settling !== null) clearTimeout(current.settling);
    current.settling = null;
    current.lookingAgain = false;
  };
  const onPartFrame = (): void => {
    live.current.unsettled = true;
    stopSettling();
  };
  const onWholeFrame = (): void => {
    const { current } = live;
    if (current.moving || current.settling !== null) return;
    if (!current.unsettled && !current.settleAgain) return;
    current.lookingAgain = !current.unsettled;
    current.settling = setTimeout(
      () => {
        const wanted = !current.lookingAgain || current.settleAgain;
        current.settling = null;
        current.lookingAgain = false;
        if (!wanted) return;
        current.unsettled = false;
        current.onSettled?.();
      },
      current.lookingAgain ? LOOK_AGAIN_MS : SETTLE_MS,
    );
  };
  const drawnLayers = useRef(layers);
  useEffect(() => {
    if (changesView(drawnLayers.current, layers)) {
      live.current.unsettled = true;
      stopSettling();
    }
    drawnLayers.current = layers;
  }, [layers]);
  useEffect(() => stopSettling, []);

  // The library's own words are English whatever the app's language. They are hidden with everything
  // in its view, so not where that view holds the credit's button.
  const quiet = !attributionButton;
  const Frame = focusable ? View : PassiveFrame;
  const phoneLayers = forPhones(layers);
  const declared = new Set([
    ...sources.map((source) => source.id),
    ...geojsonSources.map((source) => source.id),
  ]);
  const registerSource = (id: string) => (source: VectorSourceRef | null) => {
    if (source === null) return;
    sourceRefs.set(id, source);
    return () => {
      if (sourceRefs.get(id) === source) sourceRefs.delete(id);
    };
  };

  const drawn = (source: MapGeoJsonSource): JSX.Element => (
    <GeoJSONSource key={source.id} id={source.id} data={geoJsonData(source.data)}>
      {phoneLayers
        .filter((spec) => spec.source === source.id)
        .map((spec) => renderLayer(spec, nextPinned))}
    </GeoJSONSource>
  );

  return (
    <Frame
      testID={testID}
      accessibilityLabel={accessibilityLabel}
      // With the library's view hidden, this one is the map for a screen reader. A preview inside a
      // labelled button is no stop of its own.
      {...(quiet && focusable ? { accessible: true } : {})}
      style={styles.root}
      onLayout={onLayout}
      {...(props.onDrag === undefined && props.onTouched === undefined
        ? {}
        : { onTouchStart, onTouchMove })}
    >
      <MapView
        mapStyle={styleUrl}
        touchRotate={false}
        touchPitch={false}
        attribution={attributionButton}
        attributionPosition={ornamentPosition(attributionPosition)}
        logo={false}
        compass={false}
        {...(quiet ? HIDDEN_FROM_READER : {})}
        {...(renderMode === 'composited' ? { androidView: 'texture' as const } : {})}
        onPress={onMapPress}
        onRegionWillChange={onRegionWillChange}
        onRegionDidChange={onRegionDidChange}
        onDidFinishRenderingFrame={onPartFrame}
        onDidFinishRenderingFrameFully={onWholeFrame}
        onDidFinishLoadingStyle={onStyleLoaded}
        onDidFailLoadingMap={onLoadFailed}
        ref={mapRef}
      >
        <Camera
          ref={cameraRef}
          initialViewState={{ bounds: [...initialBounds], padding: initialPadding }}
          {...(maxBounds === null ? {} : { maxBounds: [...maxBounds] })}
          minZoom={minZoom}
          maxZoom={maxZoom}
        />
        {geojsonSources.filter(({ under }) => under === true).map(drawn)}
        {sources.map((source) => (
          <VectorSource
            key={source.id}
            id={source.id + NATIVE_SOURCE_SUFFIX}
            tiles={[...source.tiles]}
            minzoom={source.minzoom}
            maxzoom={source.maxzoom}
            ref={registerSource(source.id)}
          >
            {phoneLayers
              .filter((spec) => spec.source === source.id)
              .map((spec) => renderLayer(spec, nextPinned))}
          </VectorSource>
        ))}
        {geojsonSources.filter(({ under }) => under !== true).map(drawn)}
        {phoneLayers
          .filter((spec) => !declared.has(spec.source))
          .map((spec) => renderLayer(spec, nextPinned, spec.source))}
        {children}
      </MapView>
    </Frame>
  );
}

function Marker({ coordinate, anchor, children, testID }: MapMarkerProps): JSX.Element {
  return (
    <MapMarker lngLat={[coordinate[0], coordinate[1]]} anchor={anchor}>
      <View testID={testID}>{children}</View>
    </MapMarker>
  );
}

const HIDDEN_FROM_READER = {
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

const styles = StyleSheet.create({
  root: { flex: 1 },
});

export const map: MapModule = {
  Surface,
  Marker,
  hoverSupported: false,
  knowsEmptyViews: false,
  keyboardSupported: false,
  ownAttribution: true,
  preload: () => Promise.resolve(),
};

export type * from './types';
