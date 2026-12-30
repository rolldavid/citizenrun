import { useEffect, useImperativeHandle, useState } from 'react';
import type { ReactElement } from 'react';
import { View } from 'react-native';

import type {
  FeatureTarget,
  LngLat,
  LngLatBounds,
  MapCamera,
  MapFeature,
  MapFeatureCollection,
  MapHandle,
  MapHit,
  MapLayerSpec,
  MapMarkerProps,
  MapModule,
  MapPadding,
  MapStatus,
  MapSurfaceProps,
  ScreenPoint,
} from '@/platform/map/types';

/** Every call made through the module, the surface's handle and its markers, with its arguments. */
export type MapFakeCall =
  | {
      op: 'setFeatureState';
      target: FeatureTarget;
      state: Readonly<Record<string, boolean | number>>;
    }
  | { op: 'removeFeatureState'; target: FeatureTarget; key: string | null }
  | {
      op: 'queryRenderedFeatures';
      at: ScreenPoint | 'center' | 'viewport';
      layerIds: readonly string[];
      radius: number | null;
    }
  | {
      op: 'flyTo';
      target: { center: LngLat; zoom: number };
      opts: { durationMs: number; padding: MapPadding };
    }
  | {
      op: 'fitBounds';
      bounds: LngLatBounds;
      opts: { durationMs: number; padding: MapPadding; maxZoom: number };
    }
  | { op: 'jumpTo'; target: { center: LngLat; zoom: number } }
  | { op: 'getCamera' }
  | { op: 'preload' }
  | { op: 'marker'; coordinate: LngLat; anchor: 'center' | 'bottom' };

/** What the last rendered surface was given. */
export type MapFakeProps = {
  styleUrl: string;
  layerIds: readonly string[];
  sourceIds: readonly string[];
  /** The GeoJSON data per source id. */
  geojson: Readonly<Record<string, MapFeatureCollection>>;
  maxBounds: LngLatBounds | null;
  attributionCompact: boolean;
  interactiveLayerIds: readonly string[];
  renderMode: MapSurfaceProps['renderMode'];
  /** The full layer list, in the order given. */
  layers: readonly MapLayerSpec[];
  initialBounds: LngLatBounds;
  initialPadding: MapPadding;
  minZoom: number;
  maxZoom: number;
  attributionPosition: MapSurfaceProps['attributionPosition'];
  webStyle: MapSurfaceProps['webStyle'];
  accessibilityLabel: string;
};

/** Every prop of a rendered surface except its callbacks, handleRef and children. */
export type MapFakeSurfaceProps = Omit<
  MapSurfaceProps,
  | 'onStatus'
  | 'onFocusChange'
  | 'onPress'
  | 'onHover'
  | 'onMoveStart'
  | 'onDrag'
  | 'onTouched'
  | 'onCameraIdle'
  | 'onSettled'
  | 'onKeyCommand'
  | 'onZoomKey'
  | 'handleRef'
  | 'children'
>;

/** A mounted marker as its props last described it. */
export type MapFakeMarker = { testID: string; coordinate: LngLat; anchor: 'center' | 'bottom' };

/** The camera `getCamera` answers until a test scripts another: a fixture view of the lower 48 states. */
const DEFAULT_CAMERA: MapCamera = {
  center: [-98.5, 39.5],
  zoom: 3,
  bounds: [-124.9, 24.4, -66.9, 49.4],
};

const calls: MapFakeCall[] = [];
/** The mounted markers' keys in mount order, and what each last rendered. */
const markerOrder: symbol[] = [];
const markerData = new Map<symbol, MapFakeMarker>();
const state: {
  features: readonly MapFeature[] | null;
  camera: MapCamera | null;
  hover: boolean;
  keyboard: boolean;
  ownAttribution: boolean;
  emptyViews: boolean;
  bareGround: readonly LngLatBounds[];
  lastProps: MapFakeProps | null;
  lastSurfaceProps: MapFakeSurfaceProps | null;
  mounted: MapSurfaceProps | null;
  mounts: number;
  stoppedAt: MapCamera | null;
} = {
  features: [],
  camera: DEFAULT_CAMERA,
  hover: true,
  keyboard: true,
  ownAttribution: false,
  emptyViews: true,
  bareGround: [],
  lastProps: null,
  lastSurfaceProps: null,
  mounted: null,
  mounts: 0,
  stoppedAt: null,
};

const handle: MapHandle = {
  setFeatureState: (target, featureState) => {
    calls.push({ op: 'setFeatureState', target, state: featureState });
  },
  removeFeatureState: (target, key) => {
    calls.push({ op: 'removeFeatureState', target, key: key ?? null });
  },
  queryRenderedFeatures: (at, layerIds, radius) => {
    calls.push({
      op: 'queryRenderedFeatures',
      at,
      layerIds: [...layerIds],
      radius: radius ?? null,
    });
    return Promise.resolve(state.features);
  },
  bareGround: () => state.bareGround,
  flyTo: (target, opts) => {
    calls.push({ op: 'flyTo', target, opts });
    const at = state.stoppedAt;
    state.stoppedAt = null;
    if (at !== null) state.mounted?.onCameraIdle?.(at);
  },
  fitBounds: (bounds, opts) => {
    calls.push({ op: 'fitBounds', bounds, opts });
  },
  jumpTo: (target) => {
    calls.push({ op: 'jumpTo', target });
  },
  getCamera: () => {
    calls.push({ op: 'getCamera' });
    if (state.camera === null) return Promise.reject(new Error('the camera cannot be read'));
    return Promise.resolve(state.camera);
  },
};

function describeProps(props: MapSurfaceProps): MapFakeProps {
  return {
    styleUrl: props.styleUrl,
    layerIds: props.layers.map((layer) => layer.id),
    sourceIds: props.sources.map((source) => source.id),
    geojson: Object.fromEntries(props.geojsonSources.map((source) => [source.id, source.data])),
    maxBounds: props.maxBounds,
    attributionCompact: props.attributionCompact,
    interactiveLayerIds: props.interactiveLayerIds,
    renderMode: props.renderMode,
    layers: props.layers,
    initialBounds: props.initialBounds,
    initialPadding: props.initialPadding,
    minZoom: props.minZoom,
    maxZoom: props.maxZoom,
    attributionPosition: props.attributionPosition,
    webStyle: props.webStyle,
    accessibilityLabel: props.accessibilityLabel,
  };
}

const CALLBACK_PROPS: ReadonlySet<string> = new Set([
  'onStatus',
  'onFocusChange',
  'onPress',
  'onHover',
  'onMoveStart',
  'onDrag',
  'onTouched',
  'onCameraIdle',
  'onSettled',
  'onKeyCommand',
  'onZoomKey',
  'handleRef',
  'children',
]);

function surfacePropsOf(props: MapSurfaceProps): MapFakeSurfaceProps {
  return Object.fromEntries(
    Object.entries(props).filter(([key]) => !CALLBACK_PROPS.has(key)),
  ) as MapFakeSurfaceProps;
}

function Surface(props: MapSurfaceProps): ReactElement {
  useImperativeHandle(props.handleRef, () => handle, []);
  useEffect(() => {
    state.mounts += 1;
  }, []);
  // Registered in an effect with a cleanup, so an unmounted surface is never called.
  useEffect(() => {
    state.lastProps = describeProps(props);
    state.lastSurfaceProps = surfacePropsOf(props);
    state.mounted = props;
    return () => {
      if (state.mounted === props) {
        state.mounted = null;
      }
    };
  });
  return <View testID={props.testID}>{props.children}</View>;
}

function Marker({ children, testID, coordinate, anchor }: MapMarkerProps): ReactElement {
  const [key] = useState(() => Symbol('marker'));
  const [lng, lat] = coordinate;
  useEffect(() => {
    markerData.set(key, { testID, coordinate, anchor });
  });
  // The coordinate is the one the test rendered (PM-test-seam rule 2).
  useEffect(() => {
    calls.push({ op: 'marker', coordinate: [lng, lat], anchor });
  }, [lng, lat, anchor]);
  useEffect(() => {
    markerOrder.push(key);
    return () => {
      const index = markerOrder.indexOf(key);
      if (index !== -1) markerOrder.splice(index, 1);
      markerData.delete(key);
    };
  }, [key]);
  return <View testID={testID}>{children}</View>;
}

export const map: MapModule = {
  Surface,
  Marker,
  get hoverSupported(): boolean {
    return state.hover;
  },
  get keyboardSupported(): boolean {
    return state.keyboard;
  },
  get ownAttribution(): boolean {
    return state.ownAttribution;
  },
  get knowsEmptyViews(): boolean {
    return state.emptyViews;
  },
  preload: (): Promise<void> => {
    calls.push({ op: 'preload' });
    return Promise.resolve();
  },
};

export const mapFake = {
  calls: calls as readonly MapFakeCall[],
  lastProps: (): MapFakeProps | null => state.lastProps,
  /** Every prop of the last rendered Surface except its callbacks, handleRef and children; null before any. */
  lastSurfaceProps: (): MapFakeSurfaceProps | null => state.lastSurfaceProps,
  /** How many times a Surface has mounted since the last reset (a remount by key counts). */
  mountCount: (): number => state.mounts,
  /** The mounted markers, in mount order. */
  markers: (): readonly MapFakeMarker[] =>
    markerOrder.flatMap((key) => {
      const marker = markerData.get(key);
      return marker === undefined ? [] : [{ ...marker }];
    }),
  /** Calls the mounted surface's onStatus; nothing when no surface is mounted. */
  emitStatus: (status: MapStatus): void => {
    state.mounted?.onStatus(status);
  },
  /** Calls the mounted surface's onFocusChange; nothing when no surface is mounted. */
  emitFocus: (focus: { focused: boolean; keyboard: boolean }): void => {
    state.mounted?.onFocusChange?.(focus);
  },
  /** Calls the mounted surface's onPress; nothing when no surface is mounted. */
  emitPress: (hit: MapHit): void => {
    state.mounted?.onPress?.(hit);
  },
  /** Calls the mounted surface's onHover; nothing when no surface is mounted. */
  emitHover: (hit: MapHit | null): void => {
    state.mounted?.onHover?.(hit);
  },
  /** Calls the mounted surface's onMoveStart; nothing when no surface is mounted. */
  emitMoveStart: (): void => {
    state.mounted?.onMoveStart?.();
  },
  /** Calls the mounted surface's onDrag; nothing when no surface is mounted. */
  emitDrag: (by: ScreenPoint): void => {
    state.mounted?.onDrag?.(by);
  },
  /** Calls the mounted surface's onTouched; nothing when no surface is mounted. */
  emitTouched(): void {
    state.mounted?.onTouched?.();
  },
  /** Calls the mounted surface's onCameraIdle; nothing when no surface is mounted. */
  emitCameraIdle: (camera: MapCamera): void => {
    state.mounted?.onCameraIdle?.(camera);
  },
  /** Calls the mounted surface's onSettled; nothing when no surface is mounted. */
  emitSettled: (): void => {
    state.mounted?.onSettled?.();
  },
  /** Calls the mounted surface's onKeyCommand; nothing when no surface is mounted. */
  emitKeyCommand: (command: 'select' | 'clear'): void => {
    state.mounted?.onKeyCommand?.(command);
  },
  /** Calls the mounted surface's onZoomKey: whether the caller zooms the map itself. */
  emitZoomKey: (step: 1 | -1, isRepeat = false): boolean =>
    state.mounted?.onZoomKey?.(step, isRepeat) ?? false,
  /** The answer of every queryRenderedFeatures call; null: every read fails. */
  scriptFeatures: (features: readonly MapFeature[] | null): void => {
    state.features = features;
  },
  /** The answer of every bareGround call: the tiles of the base map that failed in the view. */
  scriptBareGround: (bounds: readonly LngLatBounds[]): void => {
    state.bareGround = bounds;
  },
  /** The answer of every getCamera call; null: every read fails. */
  scriptCamera: (camera: MapCamera | null): void => {
    state.camera = camera;
  },
  /**
   * Where the next `flyTo` stops the flight before it: the surface reports that camera during the call,
   * as the web's library does.
   */
  scriptStoppedAt: (camera: MapCamera): void => {
    state.stoppedAt = camera;
  },
  /**
   * The module's `hoverSupported`, `keyboardSupported`, `ownAttribution` and `knowsEmptyViews` (true,
   * true, false and true by default: the web's values).
   */
  setSupport: (support: {
    hover: boolean;
    keyboard: boolean;
    ownAttribution?: boolean;
    emptyViews?: boolean;
  }): void => {
    state.hover = support.hover;
    state.keyboard = support.keyboard;
    state.ownAttribution = support.ownAttribution ?? false;
    state.emptyViews = support.emptyViews ?? true;
  },
  reset: (): void => {
    calls.length = 0;
    state.features = [];
    state.camera = DEFAULT_CAMERA;
    state.hover = true;
    state.keyboard = true;
    state.ownAttribution = false;
    state.emptyViews = true;
    state.bareGround = [];
    state.lastProps = null;
    state.lastSurfaceProps = null;
    state.mounted = null;
    state.mounts = 0;
    state.stoppedAt = null;
    markerOrder.length = 0;
    markerData.clear();
  },
};
