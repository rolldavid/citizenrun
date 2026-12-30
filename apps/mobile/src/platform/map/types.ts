import type { ComponentType, ReactNode, Ref } from 'react';

export type LngLat = readonly [lng: number, lat: number];
export type LngLatBounds = readonly [west: number, south: number, east: number, north: number];
export type ScreenPoint = { x: number; y: number }; // points from the surface's top-left corner
/** Screen points kept clear around a camera target: the sheet, the controls. */
export type MapPadding = { top: number; right: number; bottom: number; left: number };

/** A MapLibre expression as JSON (D-201). */
export type StyleExpression = readonly unknown[];
export type StyleTransition = { duration: number; delay: number };
export type StyleValue =
  | string
  | number
  | boolean
  | StyleExpression
  | StyleTransition
  | readonly number[]
  | readonly string[];

/** One data layer, built only by the map's layer module (MAP-layers, D-201), the same on both platforms. */
export type MapLayerSpec = {
  id: string;
  type: 'fill' | 'line' | 'circle' | 'symbol';
  source: string; // a source of the style, or of `geojsonSources`
  sourceLayer: string | null; // the MVT layer; null for a GeoJSON source
  before: string; // the style's anchor layer it is inserted directly before (the MapAnchorId values)
  minzoom: number | null;
  maxzoom: number | null;
  filter: StyleExpression | null;
  layout: Readonly<Record<string, StyleValue>>; // style-spec keys, kebab-case
  paint: Readonly<Record<string, StyleValue>>; // style-spec keys, kebab-case, including `*-transition`
  webOnly: boolean; // phones skip the layer (the hover layers)
};

/** One vector source, built from one MapMeta.sources entry as { id, tiles: [entry.tiles], minzoom, maxzoom }. */
export type MapVectorSource = {
  id: string;
  tiles: readonly string[];
  minzoom: number;
  maxzoom: number;
};

/** A GeoJSON source the client fills (the `cr-overlay` source). */
export type MapGeoJsonGeometry =
  | { type: 'Point'; coordinates: LngLat }
  | { type: 'LineString'; coordinates: readonly LngLat[] }
  | { type: 'Polygon'; coordinates: readonly (readonly LngLat[])[] }
  | { type: 'MultiLineString'; coordinates: readonly (readonly LngLat[])[] };
export type MapGeoJsonFeature = {
  type: 'Feature';
  id: number | null; // omitted from what the library receives when null
  geometry: MapGeoJsonGeometry;
  properties: Readonly<Record<string, string | number | boolean | null>>;
};
export type MapFeatureCollection = {
  type: 'FeatureCollection';
  features: readonly MapGeoJsonFeature[];
};
export type MapGeoJsonSource = {
  id: string;
  data: MapFeatureCollection;
  /** Drawn under the tiles: a phone draws the layers of one source together, in the order of the sources. */
  under?: boolean;
};

export type MapErrorCode = 'map.webgl_unavailable' | 'map.style_failed' | 'map.load_failed';

export type MapStatus =
  | { kind: 'loading' }
  // styleErrors: error events since the style loaded, those of the base map too. missing: how many parts of
  // the caller's own layers the view lacks now; one that comes after all, or that the camera leaves behind,
  // is no longer counted. Both are 0 on phones, which report no failure.
  | { kind: 'ready'; styleErrors: number; missing: number }
  | { kind: 'error'; code: MapErrorCode };

/** A rendered feature. `id` is the tile feature id (districts.tile_id, the cluster id, D-052, D-205) or null. */
export type MapFeature = {
  layerId: string;
  sourceId: string;
  id: number | null;
  properties: Readonly<Record<string, string | number | boolean | null>>;
  /** The feature's own coordinates when its geometry is a point; null otherwise. */
  point: LngLat | null;
  /** The bounds of this rendered piece's geometry when it is not a point; null for a point or no geometry. */
  bounds: LngLatBounds | null;
};
export type MapHit = { point: ScreenPoint; lngLat: LngLat; features: readonly MapFeature[] };
export type MapCamera = { center: LngLat; zoom: number; bounds: LngLatBounds };
export type FeatureTarget = { sourceId: string; sourceLayer: string; id: number };

export type MapSurfaceProps = {
  // PM-map: the base surface
  /** MapMeta.styles.light or .dark (E-TILE-05). A new value reloads the style. */
  styleUrl: string;
  sources: readonly MapVectorSource[];
  /** Replaced when `data` changes. */
  geojsonSources: readonly MapGeoJsonSource[];
  /** In draw order, bottom first, within each anchor; ids unique. */
  layers: readonly MapLayerSpec[];
  initialBounds: LngLatBounds;
  initialPadding: MapPadding;
  /** The region's `max` box (MAP-regions); a new value is applied at once. */
  maxBounds: LngLatBounds | null;
  minZoom: number; // passed by the caller; a new value is applied at once
  maxZoom: number; // 16 (D-201), passed by the caller
  attributionPosition: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  /** Web: the attribution control starts collapsed. Phones ignore it. */
  attributionCompact: boolean;
  /** A passive preview is inside a labelled button and adds no keyboard stop. */
  focusable: boolean;
  /** False when the caller draws the credit outside the map. */
  attributionButton: boolean;
  /** Web only; never called on phones. Called when the map canvas gains or loses focus. `keyboard` is true when
   *  the focus came from the keyboard: the canvas is `:focus-visible` at the focus event, and the root element's
   *  `data-focus` does not say that a pointer moved the focus last. */
  onFocusChange?: (focus: { focused: boolean; keyboard: boolean }) => void;
  /** Web: CSS for the library's controls, injected once per page, and the CSS custom properties set on the map's
   *  container (`MAP_WEB_CSS` and `mapWebCssVariables(...)`). null adds nothing.
   *  Phones ignore it. */
  webStyle: { css: string; cssVariables: Readonly<Record<string, string>> } | null;
  onStatus(status: MapStatus): void;
  handleRef: Ref<MapHandle>;
  accessibilityLabel: string;
  testID: string;
  /** Marker elements only. */
  children?: ReactNode;
  // PM-map: camera, input, composited drawing
  /** Layers whose features onPress and onHover report; others are ignored. */
  interactiveLayerIds: readonly string[];
  /** 'composited' when the map sits inside an animated container (a sheet, a tab transition): Android draws through
   *  a texture view (D-203: `androidView="texture"`); iOS and the web ignore it. */
  renderMode: 'default' | 'composited';
  /** One press, once: the second of a double press is none. After a press that hit something a double press
   *  does not zoom on the web, so it cannot cut the caller's own move short; on phones a double tap zooms
   *  and is no press at all. */
  onPress?: (hit: MapHit) => void;
  /** Web only (hoverSupported); never called on phones. null when the pointer leaves every interactive feature,
   *  and when the camera starts to move: what was under the pointer is not any more. */
  onHover?: (hit: MapHit | null) => void;
  /**
   * A gesture or an animated move begins, once for each. Not said of a change that is over at once, as a
   * jump or another size of the map: `onCameraIdle` alone reports it.
   */
  onMoveStart?: () => void;
  /**
   * The person's hand is on the map, said as it comes: a finger, a button of the pointer, the wheel, or
   * a key other than Tab. Never of a move the caller makes.
   */
  onTouched?: () => void;
  /**
   * One finger, or the pointer, drags the map: how far it has gone since the drag began, in points,
   * first with 0 and 0. Said also where the map holds the camera and does not follow. Not of a pinch.
   */
  onDrag?: (by: ScreenPoint) => void;
  /** After any camera move ends: a gesture, a handle call, or a flight the person interrupted by touching the map. */
  onCameraIdle?: (camera: MapCamera) => void;
  /**
   * Every tile of the view has arrived, or was refused, and is drawn, and the camera is at rest: what
   * is then rendered is all there is. Said once after each change: a new style, the end of a camera
   * move, layers that draw something else. An opacity alone is no change.
   */
  onSettled?: () => void;
  /**
   * Phones only: while true, later frames say `onSettled` again, at most once a second. A caller sets it
   * while it shows a view as empty, because the library does not say that a tile came after all, or
   * that a paused map is drawn again. Default false.
   */
  settleAgain?: boolean;
  /** Web only (keyboardSupported): Enter and Escape while the map has keyboard focus. */
  onKeyCommand?: (command: 'select' | 'clear') => void;
  /** Web only (keyboardSupported): plus (1) or minus (-1) while the map has keyboard focus; `isRepeat` while the
   *  key is held down. True: the caller has answered the key itself, and the library does not zoom. */
  onZoomKey?: (step: 1 | -1, isRepeat: boolean) => boolean;
};

export interface MapHandle {
  focusCanvas?(): void;
  // PM-map: the base surface
  setFeatureState(target: FeatureTarget, state: Readonly<Record<string, boolean | number>>): void;
  removeFeatureState(target: FeatureTarget, key?: string): void;
  /** Rendered features of these layers, topmost first (list `layerIds` topmost first): at a point or the
   *  centre (within `radius` points, default 0), or anywhere in the visible area ('viewport'; `radius` is then
   *  ignored). null when the read failed: nothing is then known of what is there. */
  queryRenderedFeatures(
    at: ScreenPoint | 'center' | 'viewport',
    layerIds: readonly string[],
    radius?: number,
  ): Promise<readonly MapFeature[] | null>;
  /**
   * The parts of the view the base map has no ground for, because its tiles failed: each as the bounds
   * of one tile. Read it at `onSettled`. Always empty on phones, which report no failure.
   */
  bareGround(): readonly LngLatBounds[];
  // PM-map: camera moves
  /** durationMs 0 jumps (reduced motion, D-201). */
  flyTo(
    target: { center: LngLat; zoom: number },
    opts: { durationMs: number; padding: MapPadding },
  ): void;
  fitBounds(
    bounds: LngLatBounds,
    opts: { durationMs: number; padding: MapPadding; maxZoom: number },
  ): void;
  jumpTo(target: { center: LngLat; zoom: number }): void;
  getCamera(): Promise<MapCamera>;
}

export type MapMarkerProps = {
  coordinate: LngLat;
  anchor: 'center' | 'bottom';
  /** The marker's own view; its look and motion are the caller's (D-203: the selected pin lifts). */
  children: ReactNode;
  testID: string;
};

export interface MapModule {
  // PM-map: the base surface
  Surface: ComponentType<MapSurfaceProps>;
  Marker: ComponentType<MapMarkerProps>;
  // PM-map: capabilities and loading
  /** True on the web. */
  readonly hoverSupported: boolean;
  /** True on the web (arrow keys pan, plus and minus zoom, Enter and Escape reported). */
  readonly keyboardSupported: boolean;
  /** True on phones: the library's attribution button cannot take a token color, so a map that shows the
   *  district ramp turns it off (`attributionButton`) and draws the credit itself (D-936). */
  readonly ownAttribution: boolean;
  /** Whether an empty read of a settled view means that the view holds nothing. True on the web. False on
   *  phones, where it means only that nothing is showing: their library reports no failed tile, and on
   *  Android a map that is paused or off the window answers an empty list. */
  readonly knowsEmptyViews: boolean;
  /** Web: loads MapLibre GL JS, its worker and its stylesheet ahead of a map opening; in a window too narrow to
   *  hold a map beside a list only once the page is quiet, and only where the browser says that the connection is
   *  fast. Phones: resolves at once. */
  preload(): Promise<void>;
}
