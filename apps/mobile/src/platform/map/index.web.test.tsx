import { act, cleanup, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { linksFake } from '@/test/platform/links';

import type * as WebIndex from './index.web';
import type {
  MapHandle,
  MapHit,
  MapLayerSpec,
  MapPadding,
  MapStatus,
  MapGeoJsonFeature,
  MapGeoJsonSource,
  MapSurfaceProps,
} from './types';

// MapLibre GL JS as a module whose Map records its options and calls and lets the test fire its events
// (PM-test-seam).
const gl = vi.hoisted(() => {
  type Listener = (event: unknown) => void;
  type Feature = {
    id?: unknown;
    layer: { id: string };
    source: string;
    properties: Record<string, unknown>;
    geometry: unknown;
  };

  class GPUInitializationError extends Error {}

  class FakeControl {
    readonly options: unknown;
    /** The element the library's control puts on the map. */
    readonly _container: HTMLElement = document.createElement('details');
    constructor(options: unknown) {
      this.options = options;
    }
  }

  class FakeMap {
    readonly options: Record<string, unknown>;
    readonly calls: [string, ...unknown[]][] = [];
    readonly listeners = new Map<string, Listener[]>();
    readonly canvas: HTMLCanvasElement;
    /** The element the library listens on for the wheel, with the canvas in it. */
    readonly canvasContainer: HTMLElement;
    /** The style's own layers: the three anchors. */
    readonly order: string[] = ['anchor-fill', 'anchor-line', 'anchor-top'];
    readonly sources = new Set<string>();
    readonly touchZoomRotate = { disableRotation: vi.fn() };
    readonly keyboard = { disableRotation: vi.fn() };
    /** What every rendered-feature query answers; null: the query throws. */
    answer: Feature[] | null = [];
    /** What `coveringTiles` answers. */
    wanted: { z: number; x: number; y: number }[] = [];
    moving = false;
    tilesLoaded = true;
    /** Whether the style's own parts have arrived: its sources, their tiles and its images. */
    styleLoaded = true;

    constructor(options: Record<string, unknown>) {
      if (state.constructorError !== null) throw state.constructorError;
      this.options = options;
      this.canvas = document.createElement('canvas');
      this.canvasContainer = document.createElement('div');
      this.canvasContainer.append(this.canvas);
      (options.container as HTMLElement).append(this.canvasContainer);
      state.maps.push(this);
    }

    on(type: string, listener: Listener): this {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
      return this;
    }

    fire(type: string, event: unknown = {}): void {
      for (const listener of this.listeners.get(type) ?? []) listener(event);
    }

    addControl(control: unknown, position: unknown): this {
      this.calls.push(['addControl', control, position]);
      if (control instanceof FakeControl) {
        (this.options.container as HTMLElement).append(control._container);
      }
      return this;
    }

    removeControl(control: unknown): this {
      this.calls.push(['removeControl', control]);
      return this;
    }

    getCanvas(): HTMLCanvasElement {
      return this.canvas;
    }

    getCanvasContainer(): HTMLElement {
      return this.canvasContainer;
    }

    getSource(id: string): unknown {
      return this.sources.has(id) ? { setData: () => undefined } : undefined;
    }

    addSource(id: string): void {
      this.sources.add(id);
    }

    addLayer(layer: { id: string }, before: string): void {
      const at = this.order.indexOf(before);
      this.order.splice(at === -1 ? this.order.length : at, 0, layer.id);
    }

    removeLayer(id: string): void {
      this.order.splice(this.order.indexOf(id), 1);
    }

    getLayer(id: string): unknown {
      return this.order.includes(id) ? { id } : undefined;
    }

    getLayersOrder(): string[] {
      return [...this.order];
    }

    queryRenderedFeatures(...args: unknown[]): Feature[] {
      this.calls.push(['queryRenderedFeatures', ...args]);
      if (this.answer === null) throw new Error('The style is not done loading');
      return this.answer;
    }

    /** The tiles of the view, whatever the source. */
    coveringTiles(): { canonical: unknown }[] {
      return this.wanted.map((canonical) => ({ canonical, wrap: 0 }));
    }

    isMoving(): boolean {
      return this.moving;
    }

    areTilesLoaded(): boolean {
      return this.tilesLoaded;
    }

    isStyleLoaded(): boolean {
      return this.styleLoaded;
    }

    triggerRepaint(): void {
      this.calls.push(['triggerRepaint']);
    }

    setPaintProperty(id: string, key: string, value: unknown): void {
      this.calls.push(['setPaintProperty', id, key, value]);
    }

    setFilter(id: string, filter: unknown): void {
      this.calls.push(['setFilter', id, filter]);
    }

    setMaxBounds(): void {}
    setMinZoom(): void {}
    setMaxZoom(): void {}

    refreshTiles(id: string, tiles: unknown): void {
      this.calls.push(['refreshTiles', id, tiles]);
    }

    jumpTo(options: unknown): void {
      this.calls.push(['jumpTo', options]);
    }

    flyTo(options: unknown): void {
      this.calls.push(['flyTo', options]);
    }

    fitBounds(bounds: unknown, options: unknown): void {
      this.calls.push(['fitBounds', bounds, options]);
    }

    cameraForBounds(bounds: unknown, options: { padding: unknown }): unknown {
      this.calls.push(['cameraForBounds', bounds, options]);
      return {
        center: { lng: -78.7, lat: 35.8 },
        zoom: 9.25,
        bearing: 0,
        padding: options.padding,
      };
    }

    getCenter(): { lng: number; lat: number } {
      return { lng: -78.64, lat: 35.78 };
    }

    getZoom(): number {
      return 9;
    }

    getMaxZoom(): number {
      return 16;
    }

    getBounds(): Record<string, () => number> {
      return {
        getWest: () => -79.5,
        getSouth: () => 35.2,
        getEast: () => -77.8,
        getNorth: () => 36.3,
      };
    }

    remove(): void {
      this.calls.push(['remove']);
    }
  }

  const state = {
    imports: 0,
    workerUrls: [] as { url: string; mapsBefore: number }[],
    maps: [] as FakeMap[],
    constructorError: null as Error | null,
    GPUInitializationError,
  };

  const module = {
    Map: FakeMap,
    AttributionControl: FakeControl,
    Marker: FakeControl,
    GPUInitializationError,
    getVersion: () => '6.18.0',
    setWorkerUrl: (url: string) => {
      state.workerUrls.push({ url, mapsBefore: state.maps.length });
    },
  };

  return { state, module };
});

/** The library as the module imports it; each call is one import. */
function importLibrary(): typeof gl.module {
  gl.state.imports += 1;
  return gl.module;
}

vi.mock('maplibre-gl', importLibrary);

type FakeMap = (typeof gl.state.maps)[number];

const TEST_ID = 'fixture.map';
const STYLE = 'https://api.example.test/map/style-light.json?v=7';
const PADDING: MapPadding = { top: 80, right: 16, bottom: 300, left: 16 };
const CSS = '.maplibregl-ctrl-attrib { color: var(--cr-map-attrib-text); }';

function layer(id: string, overrides: Partial<MapLayerSpec> = {}): MapLayerSpec {
  return {
    id,
    type: 'fill',
    source: 'cr-districts-local',
    sourceLayer: 'districts',
    before: 'anchor-fill',
    minzoom: null,
    maxzoom: null,
    filter: null,
    layout: {},
    paint: {},
    webOnly: false,
    ...overrides,
  };
}

const LAYERS: readonly MapLayerSpec[] = [
  layer('cr-local-fill-a'),
  layer('cr-pins-hit', {
    type: 'circle',
    source: 'cr-places',
    sourceLayer: 'places',
    before: 'anchor-top',
  }),
];

function surfaceProps(overrides: Partial<MapSurfaceProps> = {}): MapSurfaceProps {
  return {
    styleUrl: STYLE,
    sources: [
      {
        id: 'cr-districts-local',
        tiles: ['https://api.example.test/tiles/7/local/{z}/{x}/{y}.pbf'],
        minzoom: 3,
        maxzoom: 12,
      },
    ],
    geojsonSources: [],
    layers: LAYERS,
    initialBounds: [-124.9, 24.4, -66.9, 49.4],
    initialPadding: { top: 8, right: 8, bottom: 8, left: 8 },
    maxBounds: [-131, 20.5, -60.5, 52.5],
    minZoom: 3,
    maxZoom: 16,
    attributionPosition: 'bottom-right',
    attributionCompact: false,
    focusable: true,
    attributionButton: true,
    webStyle: { css: CSS, cssVariables: { '--cr-map-attrib-text': 'inherit' } },
    onStatus: () => undefined,
    handleRef: null,
    accessibilityLabel: 'Fixture map',
    testID: TEST_ID,
    interactiveLayerIds: ['cr-pins-hit', 'cr-absent', 'cr-local-fill-a'],
    renderMode: 'default',
    ...overrides,
  };
}

/** The real web file, with its once-per-page load forgotten. */
async function load(): Promise<typeof WebIndex.map> {
  vi.resetModules();
  // A reset leaves the mocked library cached: registered again, the fresh module imports it anew,
  // so the import count does not depend on which test ran first.
  vi.doMock('maplibre-gl', importLibrary);
  return (await vi.importActual<typeof WebIndex>('./index.web')).map;
}

function stylesheets(): HTMLLinkElement[] {
  return [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')];
}

/** Lets the page's stylesheet finish loading, as a browser would. */
async function finishStylesheet(): Promise<void> {
  await vi.waitFor(() => {
    expect(stylesheets()).toHaveLength(1);
  });
  stylesheets()[0]?.dispatchEvent(new Event('load'));
}

/** Renders a surface and waits for its map; the stylesheet loads when the page has none yet. */
async function mount(
  map: typeof WebIndex.map,
  props: MapSurfaceProps,
): Promise<{
  glMap: FakeMap;
  unmount: () => void;
  rerender: (next: MapSurfaceProps) => void;
}> {
  const before = gl.state.maps.length;
  const view = render(<map.Surface {...props} />);
  if (stylesheets().length === 0 || before === 0) await finishStylesheet();
  await vi.waitFor(() => {
    expect(gl.state.maps.length).toBe(before + 1);
  });
  const glMap = gl.state.maps[before];
  if (glMap === undefined) throw new Error('no map was made');
  return {
    glMap,
    unmount: view.unmount,
    rerender: (next) => {
      view.rerender(<map.Surface {...next} />);
    },
  };
}

function fire(glMap: FakeMap, type: string, event: unknown = {}): void {
  act(() => {
    glMap.fire(type, event);
  });
}

function root(): HTMLElement {
  return screen.getByTestId(TEST_ID);
}

beforeEach(() => {
  gl.state.imports = 0;
  gl.state.workerUrls = [];
  gl.state.maps = [];
  gl.state.constructorError = null;
  for (const link of stylesheets()) link.remove();
  document.adoptedStyleSheets = [];
  // jsdom has no WebGL; the probe only asks whether a context exists.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ({ getExtension: () => null }) as unknown as RenderingContext,
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('loading the library', () => {
  it('two preloads import once and add one stylesheet', async () => {
    const map = await load();
    const first = map.preload();
    const second = map.preload();
    await finishStylesheet();
    await expect(first).resolves.toBeUndefined();
    await expect(second).resolves.toBeUndefined();
    expect(gl.state.imports).toBe(1);
    expect(gl.state.workerUrls).toHaveLength(1);
    expect(stylesheets().map((link) => link.getAttribute('href'))).toEqual([
      '/maplibre-gl-6.18.0.css',
    ]);
  });

  it('a narrow window loads ahead only when the page is quiet and the connection fast', async () => {
    const map = await load();
    vi.stubGlobal('innerWidth', 390);
    try {
      await expect(map.preload()).resolves.toBeUndefined();
      expect(linksFake.beQuiet(false)).toBe(0);
      await expect(map.preload()).resolves.toBeUndefined();
      expect(gl.state.imports).toBe(0);
      expect(linksFake.beQuiet(true)).toBe(1);
      await finishStylesheet();
      expect(gl.state.imports).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('the worker URL is set before any map exists', async () => {
    const map = await load();
    await mount(map, surfaceProps());
    expect(gl.state.workerUrls).toEqual([{ url: '/maplibre-gl-worker-6.18.0.mjs', mapsBefore: 0 }]);
  });

  it('a failed stylesheet never rejects preload, and a later preload tries again', async () => {
    const map = await load();
    const first = map.preload();
    await vi.waitFor(() => {
      expect(stylesheets()).toHaveLength(1);
    });
    stylesheets()[0]?.dispatchEvent(new Event('error'));
    await expect(first).resolves.toBeUndefined();
    expect(stylesheets()).toHaveLength(0);

    const second = map.preload();
    await finishStylesheet();
    await expect(second).resolves.toBeUndefined();
    expect(gl.state.workerUrls).toHaveLength(2);
  });

  it('the web has hover and the keyboard', async () => {
    const map = await load();
    expect(map.hoverSupported).toBe(true);
    expect(map.keyboardSupported).toBe(true);
  });

  it('a passive preview leaves credit and focus to its host', async () => {
    const map = await load();
    expect(map.ownAttribution).toBe(false);
    const { glMap } = await mount(
      map,
      surfaceProps({ attributionButton: false, focusable: false }),
    );
    expect(glMap.calls.filter((call) => call[0] === 'addControl')).toHaveLength(0);
    expect(glMap.canvas.tabIndex).toBe(-1);
    expect(glMap.canvas.getAttribute('aria-hidden')).toBe('true');
  });
});

/** The attribution control's element, the one most recently added to the map. */
function attributionElement(glMap: FakeMap): HTMLElement {
  const added = glMap.calls.filter((call) => call[0] === 'addControl').at(-1)?.[1];
  if (!(added instanceof gl.module.AttributionControl)) throw new Error('no attribution control');
  return added._container;
}

/** What the library does to its control: it turns compact and opens, or the reader presses it. */
async function libraryClasses(element: HTMLElement, ...names: string[]): Promise<void> {
  element.classList.add(...names);
  // The surface hears of the change after the current task, as a page would.
  await act(async () => {
    await Promise.resolve();
  });
}

describe('the credit control', () => {
  it('a compact control starts closed when the library opens it on turning compact', async () => {
    const map = await load();
    const { glMap } = await mount(map, surfaceProps({ attributionCompact: true }));
    const element = attributionElement(glMap);
    await libraryClasses(
      element,
      'maplibregl-ctrl-attrib',
      'maplibregl-compact',
      'maplibregl-compact-show',
    );
    expect(element.classList.contains('maplibregl-compact')).toBe(true);
    expect(element.classList.contains('maplibregl-compact-show')).toBe(false);
  });

  it('a press opens the closed control and it stays open', async () => {
    const map = await load();
    const { glMap } = await mount(map, surfaceProps({ attributionCompact: true }));
    const element = attributionElement(glMap);
    await libraryClasses(element, 'maplibregl-compact', 'maplibregl-compact-show');
    await libraryClasses(element, 'maplibregl-compact-show');
    expect(element.classList.contains('maplibregl-compact-show')).toBe(true);
  });

  it('a control already compact when it is added starts closed', async () => {
    const map = await load();
    const { glMap, rerender } = await mount(map, surfaceProps({ attributionCompact: false }));
    // The replacement for a narrower map: the library opens it inside the add, the style being loaded.
    const add = glMap.addControl.bind(glMap);
    glMap.addControl = (control: unknown, position: unknown) => {
      if (control instanceof gl.module.AttributionControl) {
        control._container.classList.add('maplibregl-compact', 'maplibregl-compact-show');
      }
      return add(control, position);
    };
    rerender(surfaceProps({ attributionCompact: true }));
    await vi.waitFor(() => {
      expect(glMap.calls.filter((call) => call[0] === 'addControl')).toHaveLength(2);
    });
    expect(attributionElement(glMap).classList.contains('maplibregl-compact-show')).toBe(false);
  });

  it('a full control is left as the library draws it', async () => {
    const map = await load();
    const { glMap } = await mount(map, surfaceProps({ attributionCompact: false }));
    const element = attributionElement(glMap);
    await libraryClasses(element, 'maplibregl-compact', 'maplibregl-compact-show');
    expect(element.classList.contains('maplibregl-compact-show')).toBe(true);
  });

  it('a replaced control is no longer watched', async () => {
    const map = await load();
    const { glMap, rerender } = await mount(map, surfaceProps({ attributionCompact: true }));
    const first = attributionElement(glMap);
    rerender(surfaceProps({ attributionCompact: false }));
    await vi.waitFor(() => {
      expect(glMap.calls.filter((call) => call[0] === 'removeControl')).toHaveLength(1);
    });
    await libraryClasses(first, 'maplibregl-compact', 'maplibregl-compact-show');
    expect(first.classList.contains('maplibregl-compact-show')).toBe(true);
  });
});

describe('the web map surface', () => {
  it("the map is made with exactly the contract's options", async () => {
    const map = await load();
    const { glMap } = await mount(map, surfaceProps());
    expect(glMap.options).toEqual({
      container: expect.any(HTMLElement) as unknown,
      style: STYLE,
      bounds: [-124.9, 24.4, -66.9, 49.4],
      fitBoundsOptions: { padding: { top: 8, right: 8, bottom: 8, left: 8 } },
      maxBounds: [-131, 20.5, -60.5, 52.5],
      minZoom: 3,
      maxZoom: 16,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      maxPitch: 0,
      attributionControl: false,
      keyboard: true,
      interactive: true,
    });
    expect(glMap.options).not.toHaveProperty('transformRequest');
    expect(glMap.touchZoomRotate.disableRotation).toHaveBeenCalledTimes(1);
    expect(glMap.keyboard.disableRotation).toHaveBeenCalledTimes(1);
    expect(glMap.canvas.getAttribute('aria-label')).toBe('Fixture map');
  });

  it('a GPU failure in the constructor reports that WebGL is unavailable', async () => {
    const map = await load();
    const statuses: MapStatus[] = [];
    gl.state.constructorError = new gl.state.GPUInitializationError('no context');
    render(
      <map.Surface
        {...surfaceProps({
          onStatus: (status) => {
            statuses.push(status);
          },
        })}
      />,
    );
    await finishStylesheet();
    await vi.waitFor(() => {
      expect(statuses.at(-1)).toEqual({ kind: 'error', code: 'map.webgl_unavailable' });
    });
    expect(root().getAttribute('data-map-state')).toBe('error');
  });

  it("an error before the load step is the style's failure or a failed load", async () => {
    const map = await load();
    const onStatus = vi.fn();
    const { glMap } = await mount(map, surfaceProps({ onStatus }));
    fire(glMap, 'error', { error: { url: STYLE } });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'error', code: 'map.style_failed' });
    fire(glMap, 'error', { error: { url: 'https://tiles.example.test/planet' } });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'error', code: 'map.load_failed' });
    expect(root().getAttribute('data-map-state')).toBe('error');
    expect(root().getAttribute('data-map-style-errors')).toBe('0');
  });

  it('an error after the load step counts one more style error', async () => {
    const map = await load();
    const onStatus = vi.fn();
    const { glMap } = await mount(map, surfaceProps({ onStatus }));
    fire(glMap, 'style.load');
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 0, missing: 0 });
    fire(glMap, 'error', { error: { url: 'https://tiles.example.test/7/1/2.pbf' } });
    // Where the failure names no source, what it took away is not known: something is missing.
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 1, missing: 1 });
    expect(root().getAttribute('data-map-state')).toBe('ready');
    expect(root().getAttribute('data-map-style-errors')).toBe('1');
  });

  it('a tile the server could not answer is asked for again, until the map is gone', async () => {
    const map = await load();
    const { glMap, unmount } = await mount(map, surfaceProps());
    fire(glMap, 'style.load');
    const tile = { z: 7, x: 35, y: 50 };
    const error = {
      error: { status: 503, url: 'https://api.example.test/7/35/50' },
      sourceId: 'cr-offices',
      tile: { tileID: { canonical: tile } },
    };
    const asked = (): unknown[] => glMap.calls.filter(([name]) => name === 'refreshTiles');
    vi.useFakeTimers();
    try {
      fire(glMap, 'error', error);
      expect(asked()).toEqual([]);
      vi.advanceTimersByTime(3_000);
      expect(asked()).toEqual([['refreshTiles', 'cr-offices', [tile]]]);
      fire(glMap, 'error', error);
      unmount();
      vi.runAllTimers();
      expect(asked()).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failed tile is missing until it comes, or until the view no longer wants it', async () => {
    const map = await load();
    const said: string[] = [];
    const { glMap } = await mount(
      map,
      surfaceProps({
        onStatus: (status) => {
          said.push(status.kind === 'ready' ? `missing ${String(status.missing)}` : status.kind);
        },
        onSettled: () => {
          said.push('settled');
        },
      }),
    );
    const tile = { z: 9, x: 143, y: 200 };
    const beside = { z: 9, x: 144, y: 200 };
    const far = { z: 9, x: 20, y: 200 };
    const about = (id: typeof tile): object => ({
      sourceId: 'cr-districts-local',
      tile: { tileID: { canonical: id } },
    });
    const refuse = (id: typeof tile): void => {
      fire(glMap, 'error', { ...about(id), error: { status: 503 } });
    };
    const heard = (run: () => void): string[] => {
      said.length = 0;
      run();
      return [...said];
    };
    glMap.wanted = [tile, beside];
    fire(glMap, 'style.load');
    expect(
      heard(() => {
        refuse(tile);
      }),
    ).toEqual(['missing 1']);
    // Settled with a hole in it: the count stands.
    expect(
      heard(() => {
        fire(glMap, 'render');
      }),
    ).toEqual(['settled']);
    // Refused again, it is still the one tile.
    expect(
      heard(() => {
        refuse(tile);
      }),
    ).toEqual(['missing 1']);
    expect(
      heard(() => {
        refuse(beside);
      }),
    ).toEqual(['missing 2']);
    // Another tile's arrival says nothing of these.
    expect(
      heard(() => {
        fire(glMap, 'sourcedata', { ...about(far), dataType: 'source' });
        fire(glMap, 'sourcedata', { sourceId: 'cr-districts-local', dataType: 'source' });
        fire(glMap, 'render');
      }),
    ).toEqual([]);
    // Its own does: a frame is asked for, and that one says what is missing before it says settled.
    glMap.calls.length = 0;
    fire(glMap, 'sourcedata', { ...about(tile), dataType: 'source' });
    expect(glMap.calls).toContainEqual(['triggerRepaint']);
    expect(
      heard(() => {
        fire(glMap, 'render');
      }),
    ).toEqual(['missing 1', 'settled']);
    // The camera leaves the other one behind, and comes back to it.
    glMap.wanted = [far];
    expect(
      heard(() => {
        fire(glMap, 'moveend');
        fire(glMap, 'render');
      }),
    ).toEqual(['missing 0', 'settled']);
    glMap.wanted = [beside];
    expect(
      heard(() => {
        fire(glMap, 'moveend');
        fire(glMap, 'render');
      }),
    ).toEqual(['missing 1', 'settled']);
    // A new style starts anew.
    expect(
      heard(() => {
        fire(glMap, 'style.load');
        fire(glMap, 'render');
      }),
    ).toEqual(['missing 0', 'settled']);
  });

  it("a failure of a source none of the caller's layers draws is counted, and nothing of ours is missing", async () => {
    const map = await load();
    const onStatus = vi.fn();
    const { glMap } = await mount(map, surfaceProps({ onStatus }));
    const tile = { z: 9, x: 143, y: 200 };
    glMap.wanted = [tile];
    fire(glMap, 'style.load');
    fire(glMap, 'error', {
      sourceId: 'openmaptiles',
      tile: { tileID: { canonical: tile } },
      error: { status: 503 },
    });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 1, missing: 0 });
    fire(glMap, 'error', { sourceId: 'openmaptiles', error: { status: 500 } });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 2, missing: 0 });
    // A whole source of ours that failed stays missing: no tile of it can come.
    fire(glMap, 'error', { sourceId: 'cr-places', error: { status: 500 } });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 3, missing: 1 });
    fire(glMap, 'moveend');
    fire(glMap, 'render');
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 3, missing: 1 });
  });

  it('says where the base map has no ground, and draws a frame for a view that ends on a failure', async () => {
    const map = await load();
    const onSettled = vi.fn();
    const ref = createRef<MapHandle>();
    const { glMap } = await mount(map, surfaceProps({ onSettled, handleRef: ref }));
    glMap.wanted = [
      { z: 1, x: 0, y: 0 },
      { z: 1, x: 1, y: 0 },
    ];
    fire(glMap, 'style.load');
    expect(ref.current?.bareGround()).toEqual([]);
    glMap.calls.length = 0;
    fire(glMap, 'error', {
      sourceId: 'openmaptiles',
      tile: { tileID: { canonical: { z: 1, x: 1, y: 0 } } },
      error: { status: 404 },
    });
    expect(glMap.calls).toContainEqual(['triggerRepaint']);
    fire(glMap, 'render');
    expect(onSettled).toHaveBeenCalledTimes(1);
    const [bounds, ...others] = ref.current?.bareGround() ?? [];
    expect(others).toEqual([]);
    expect(bounds?.map((degrees) => Math.round(degrees))).toEqual([0, 0, 180, 85]);
  });

  it('something is missing where a layer or a source could not be put on the map, or nobody can say', async () => {
    const map = await load();
    const onStatus = vi.fn();
    const props = surfaceProps({ onStatus });
    const { glMap, rerender } = await mount(map, props);
    fire(glMap, 'style.load');
    const refuse = (): never => {
      throw new Error('fixture');
    };
    Object.assign(glMap, { addLayer: refuse });
    const layers = [...LAYERS, layer('cr-local-line', { type: 'line', before: 'anchor-line' })];
    rerender({ ...props, layers });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 1, missing: 1 });
    Object.assign(glMap, { addSource: refuse });
    const overlay = {
      id: 'cr-overlay',
      data: { type: 'FeatureCollection' as const, features: [] },
    };
    rerender({ ...props, layers, geojsonSources: [overlay] });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 2, missing: 2 });
    // The library cannot be asked which tiles the view wants: not known is not whole.
    Object.assign(glMap, { coveringTiles: refuse });
    fire(glMap, 'error', {
      sourceId: 'cr-places',
      tile: { tileID: { canonical: { z: 9, x: 143, y: 200 } } },
      error: { status: 503 },
    });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 3, missing: 1 });
  });

  it('a source is drawn again only with other data', async () => {
    const map = await load();
    const overlay = (features: MapGeoJsonFeature[]): MapGeoJsonSource => ({
      id: 'cr-overlay',
      data: { type: 'FeatureCollection', features },
    });
    const first = overlay([]);
    const props = surfaceProps({ geojsonSources: [first] });
    const { glMap, rerender } = await mount(map, props);
    fire(glMap, 'style.load');
    const setData = vi.fn();
    Object.assign(glMap, { getSource: () => ({ setData }) });
    // The very collection in another list, and one that says the same.
    rerender({ ...props, geojsonSources: [{ ...first }] });
    rerender({ ...props, geojsonSources: [overlay([])] });
    expect(setData).not.toHaveBeenCalled();
    const point = { type: 'Point' as const, coordinates: [-78.64, 35.78] as const };
    const feature = { type: 'Feature' as const, id: 1, geometry: point, properties: {} };
    const next = overlay([feature]);
    rerender({ ...props, geojsonSources: [next] });
    expect(setData).toHaveBeenCalledTimes(1);
    rerender({ ...props, geojsonSources: [first] });
    expect(setData).toHaveBeenCalledTimes(2);
  });

  it("after the load step the container carries the state and the caller's layers", async () => {
    const map = await load();
    const { glMap } = await mount(map, surfaceProps());
    expect(root().getAttribute('data-map-state')).toBe('loading');
    fire(glMap, 'style.load');
    expect(root().getAttribute('data-map-state')).toBe('ready');
    expect(root().getAttribute('data-map-style-errors')).toBe('0');
    expect(root().getAttribute('data-map-layers')).toBe('cr-local-fill-a,cr-pins-hit');
  });

  it('a later layer list rewrites the layers attribute', async () => {
    const map = await load();
    const { glMap, rerender } = await mount(map, surfaceProps());
    fire(glMap, 'style.load');
    const added = layer('cr-local-line', { type: 'line', before: 'anchor-line' });
    rerender(surfaceProps({ layers: [LAYERS[0] ?? added, added, ...LAYERS.slice(1)] }));
    expect(root().getAttribute('data-map-layers')).toBe(
      'cr-local-fill-a,cr-local-line,cr-pins-hit',
    );
    rerender(surfaceProps({ layers: LAYERS.slice(1) }));
    expect(root().getAttribute('data-map-layers')).toBe('cr-pins-hit');
  });

  it('an idle map counts the rendered interactive features', async () => {
    const map = await load();
    const { glMap } = await mount(map, surfaceProps());
    fire(glMap, 'style.load');
    glMap.answer = [
      {
        id: 1,
        layer: { id: 'cr-pins-hit' },
        source: 'cr-places',
        properties: {},
        geometry: { type: 'Point', coordinates: [-78.64, 35.78] },
      },
      {
        id: 2,
        layer: { id: 'cr-local-fill-a' },
        source: 'cr-districts-local',
        properties: {},
        geometry: null,
      },
    ];
    fire(glMap, 'idle');
    expect(root().getAttribute('data-map-features')).toBe('2');
    expect(glMap.calls.at(-1)).toEqual([
      'queryRenderedFeatures',
      { layers: ['cr-pins-hit', 'cr-local-fill-a'] },
    ]);
  });

  it('says the view is settled once per change, in the first frame with every tile and no move', async () => {
    const map = await load();
    const onSettled = vi.fn();
    const { glMap } = await mount(map, surfaceProps({ onSettled }));
    fire(glMap, 'render');
    expect(onSettled).not.toHaveBeenCalled();
    fire(glMap, 'style.load');
    glMap.tilesLoaded = false;
    fire(glMap, 'render');
    glMap.tilesLoaded = true;
    glMap.styleLoaded = false;
    fire(glMap, 'render');
    glMap.styleLoaded = true;
    glMap.moving = true;
    fire(glMap, 'render');
    expect(onSettled).not.toHaveBeenCalled();
    glMap.moving = false;
    // No idle is waited for: a layer that fades without an end keeps the library from it.
    fire(glMap, 'render');
    expect(onSettled).toHaveBeenCalledTimes(1);
    fire(glMap, 'render');
    fire(glMap, 'idle');
    expect(onSettled).toHaveBeenCalledTimes(1);

    // A move ends: a frame is asked for, and that one says it again.
    glMap.calls.length = 0;
    fire(glMap, 'moveend');
    expect(glMap.calls).toContainEqual(['triggerRepaint']);
    expect(onSettled).toHaveBeenCalledTimes(1);
    fire(glMap, 'render');
    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  it('a layer that fades in place is no change of the view, and another filter is', async () => {
    const map = await load();
    const onSettled = vi.fn();
    const layersAt = (opacity: number, day: number): MapLayerSpec[] => [
      layer('cr-ring-medium-line', {
        type: 'circle',
        filter: ['>', ['get', 'd'], day],
        paint: { 'circle-stroke-opacity': opacity },
      }),
    ];
    const props = surfaceProps({ onSettled, layers: layersAt(1, 0) });
    const { glMap, rerender } = await mount(map, props);
    fire(glMap, 'style.load');
    fire(glMap, 'render');
    expect(onSettled).toHaveBeenCalledTimes(1);
    for (const opacity of [0.35, 1, 0.35]) {
      rerender({ ...props, layers: layersAt(opacity, 0) });
      fire(glMap, 'render');
    }
    expect(glMap.calls.filter(([call]) => call === 'setPaintProperty')).toHaveLength(3);
    expect(onSettled).toHaveBeenCalledTimes(1);
    rerender({ ...props, layers: layersAt(0.35, 7) });
    fire(glMap, 'render');
    expect(onSettled).toHaveBeenCalledTimes(2);
  });

  it('a read that fails gives null, and a read that finds nothing an empty list', async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    const { glMap } = await mount(map, surfaceProps({ handleRef }));
    const read = (): Promise<unknown> | undefined =>
      handleRef.current?.queryRenderedFeatures('viewport', ['cr-pins-hit']);
    expect(await read(), 'before the style').toBeNull();
    fire(glMap, 'style.load');
    expect(await read()).toEqual([]);
    glMap.answer = null;
    expect(await read()).toBeNull();
    expect(map.knowsEmptyViews).toBe(true);
  });

  it('a click queries only the interactive layers on the map', async () => {
    const map = await load();
    const presses: MapHit[] = [];
    const { glMap } = await mount(
      map,
      surfaceProps({
        onPress: (hit) => {
          presses.push(hit);
        },
      }),
    );
    fire(glMap, 'style.load');
    glMap.answer = [
      {
        id: 12,
        layer: { id: 'cr-pins-hit' },
        source: 'cr-places',
        properties: { count: 1, nested: { no: true } },
        geometry: { type: 'Point', coordinates: [-78.64, 35.78] },
      },
    ];
    fire(glMap, 'click', { point: { x: 10, y: 20 }, lngLat: { lng: -78.6, lat: 35.7 } });
    expect(glMap.calls.at(-1)).toEqual([
      'queryRenderedFeatures',
      [10, 20],
      { layers: ['cr-pins-hit', 'cr-local-fill-a'] },
    ]);
    expect(presses).toEqual([
      {
        point: { x: 10, y: 20 },
        lngLat: [-78.6, 35.7],
        features: [
          {
            layerId: 'cr-pins-hit',
            sourceId: 'cr-places',
            id: 12,
            properties: { count: 1 },
            point: [-78.64, 35.78],
            bounds: null,
          },
        ],
      },
    ]);
  });

  it('the second click of a double click is the zoom and is not a press', async () => {
    const map = await load();
    const presses: MapHit[] = [];
    const { glMap } = await mount(
      map,
      surfaceProps({
        onPress: (hit) => {
          presses.push(hit);
        },
      }),
    );
    fire(glMap, 'style.load');
    const at = { point: { x: 10, y: 20 }, lngLat: { lng: -78.6, lat: 35.7 } };
    fire(glMap, 'click', { ...at, originalEvent: { detail: 1 } });
    fire(glMap, 'click', { ...at, originalEvent: { detail: 2 } });
    fire(glMap, 'click', { ...at, originalEvent: { detail: 3 } });
    expect(presses).toHaveLength(1);
  });

  it('a second press on what the first one hit is kept from the library, and one on nothing is not', async () => {
    const map = await load();
    const presses: MapHit[] = [];
    const { glMap } = await mount(
      map,
      surfaceProps({
        onPress: (hit) => {
          presses.push(hit);
        },
      }),
    );
    fire(glMap, 'style.load');
    const heard: string[] = [];
    const kinds = ['mousedown', 'touchstart', 'touchend', 'dblclick'];
    for (const kind of kinds) {
      glMap.canvas.addEventListener(kind, () => {
        heard.push(kind);
      });
    }
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    /** One press as the browser tells it: what reaches the library of it. */
    const press = (x: number, isPrimary = true): string[] => {
      heard.length = 0;
      const down = new MouseEvent('pointerdown', { bubbles: true, clientX: x, clientY: 20 });
      Object.defineProperty(down, 'isPrimary', { value: isPrimary });
      glMap.canvas.dispatchEvent(down);
      for (const kind of kinds) glMap.canvas.dispatchEvent(new Event(kind, { bubbles: true }));
      if (isPrimary) fire(glMap, 'click', { point: { x, y: 20 }, lngLat: { lng: -78, lat: 35 } });
      return [...heard];
    };

    // On nothing the second press is the library's, which zooms.
    expect(press(10)).toEqual(kinds);
    now += 200;
    expect(press(10)).toEqual(kinds);

    glMap.answer = [
      { id: 7, layer: { id: 'cr-local-fill-a' }, source: 's', properties: {}, geometry: null },
    ];
    now += 200;
    expect(press(10)).toEqual(kinds);
    expect(presses).toHaveLength(3);
    // It would stop the move that answers the first one.
    now += 300;
    expect(press(14)).toEqual([]);
    expect(presses).toHaveLength(3);
    // A second finger is a pinch, and another place is another press, however quick.
    expect(press(14, false)).toEqual(kinds);
    expect(press(90)).toEqual(kinds);
    expect(presses).toHaveLength(4);
    // Later it is a press again.
    now += 500;
    expect(press(90)).toEqual(kinds);
    expect(presses).toHaveLength(5);
  });

  it('hover is reported when the feature under the pointer changes, and the cursor follows', async () => {
    const map = await load();
    const hovers: (MapHit | null)[] = [];
    const { glMap } = await mount(
      map,
      surfaceProps({
        onHover: (hit) => {
          hovers.push(hit);
        },
      }),
    );
    fire(glMap, 'style.load');
    glMap.answer = [
      {
        id: 7,
        layer: { id: 'cr-local-fill-a' },
        source: 'cr-districts-local',
        properties: {},
        geometry: null,
      },
    ];
    const move = { point: { x: 40, y: 50 }, lngLat: { lng: -78, lat: 35 } };
    fire(glMap, 'mousemove', move);
    fire(glMap, 'mousemove', { ...move, point: { x: 41, y: 50 } });
    expect(hovers).toHaveLength(1);
    expect(hovers[0]?.features[0]?.id).toBe(7);
    expect(glMap.canvas.style.cursor).toBe('pointer');

    glMap.answer = [];
    fire(glMap, 'mousemove', move);
    fire(glMap, 'mousemove', move);
    expect(hovers).toHaveLength(2);
    expect(hovers[1]).toBeNull();
    expect(glMap.canvas.style.cursor).toBe('');

    fire(glMap, 'mouseout');
    expect(hovers).toHaveLength(2);
  });

  it('nothing is under the pointer while the camera moves', async () => {
    const map = await load();
    const said: string[] = [];
    const { glMap } = await mount(
      map,
      surfaceProps({
        onHover: (hit) => {
          said.push(String(hit?.features[0]?.id ?? 'none'));
        },
        onMoveStart: () => {
          said.push('move');
        },
      }),
    );
    fire(glMap, 'style.load');
    glMap.answer = [
      { id: 3, layer: { id: 'cr-pins-hit' }, source: 'cr-places', properties: {}, geometry: null },
    ];
    const pointer = { point: { x: 1, y: 2 }, lngLat: { lng: -78, lat: 35 } };
    fire(glMap, 'mousemove', pointer);
    glMap.moving = true;
    fire(glMap, 'movestart');
    fire(glMap, 'mousemove', pointer);
    expect(said).toEqual(['3', 'none', 'move']);
    expect(glMap.canvas.style.cursor).toBe('');
    // The first move of the pointer after it is read again.
    glMap.moving = false;
    fire(glMap, 'mousemove', pointer);
    expect(said).toEqual(['3', 'none', 'move', '3']);
  });

  it('a drag says how far the pointer or the one finger has gone, and a pinch says nothing', async () => {
    const map = await load();
    const onDrag = vi.fn<NonNullable<MapSurfaceProps['onDrag']>>();
    const { glMap } = await mount(map, surfaceProps({ onDrag }));
    const pointer = (clientX: number, clientY: number) => ({
      originalEvent: new MouseEvent('mousemove', { clientX, clientY }),
    });
    fire(glMap, 'dragstart', pointer(100, 300));
    fire(glMap, 'drag', pointer(104, 260));
    expect(onDrag.mock.calls.map(([by]) => by)).toEqual([
      { x: 0, y: 0 },
      { x: 4, y: -40 },
    ]);
    // A move with no pointer in it, as the end of a pinch gives one.
    fire(glMap, 'dragstart', { originalEvent: undefined });
    fire(glMap, 'drag', pointer(104, 200));
    expect(onDrag).toHaveBeenCalledTimes(2);
  });

  it('a drag is counted from where the finger went down, not from where the library saw it', async () => {
    const map = await load();
    const onDrag = vi.fn<NonNullable<MapSurfaceProps['onDrag']>>();
    const { glMap } = await mount(map, surfaceProps({ onDrag }));
    const pointer = (type: string, clientX: number, clientY: number) => ({
      originalEvent: new MouseEvent(type, { clientX, clientY }),
    });
    for (const [at, end] of [
      [300, 324],
      [500, 470],
    ] as const) {
      onDrag.mockClear();
      fire(glMap, 'mousedown', pointer('mousedown', 100, at));
      // The browser held the first points back.
      fire(glMap, 'dragstart', pointer('mousemove', 100, at + Math.sign(end - at) * 16));
      fire(glMap, 'drag', pointer('mousemove', 100, end));
      expect(onDrag.mock.calls.map(([by]) => by)).toEqual([
        { x: 0, y: 0 },
        { x: 0, y: end - at },
      ]);
    }
  });

  it("says when the person's hand is on the map, and not when the caller moves it", async () => {
    const map = await load();
    const onTouched = vi.fn();
    const { glMap } = await mount(map, surfaceProps({ onTouched }));
    fire(glMap, 'movestart', {});
    fire(glMap, 'moveend', {});
    expect(onTouched).not.toHaveBeenCalled();
    for (const type of ['mousedown', 'touchstart', 'wheel']) {
      onTouched.mockClear();
      fire(glMap, type, { originalEvent: undefined });
      expect(onTouched, type).toHaveBeenCalledTimes(1);
    }
    onTouched.mockClear();
    const canvas = glMap.getCanvas();
    // Tab only passes the map by.
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    expect(onTouched).not.toHaveBeenCalled();
    canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(onTouched).toHaveBeenCalledTimes(1);
  });

  it('the pointer leaving the map over a feature reports null once', async () => {
    const map = await load();
    const hovers: (MapHit | null)[] = [];
    const { glMap } = await mount(
      map,
      surfaceProps({
        onHover: (hit) => {
          hovers.push(hit);
        },
      }),
    );
    fire(glMap, 'style.load');
    glMap.answer = [
      { id: 3, layer: { id: 'cr-pins-hit' }, source: 'cr-places', properties: {}, geometry: null },
    ];
    fire(glMap, 'mousemove', { point: { x: 1, y: 2 }, lngLat: { lng: -78, lat: 35 } });
    fire(glMap, 'mouseout');
    fire(glMap, 'mouseout');
    expect(hovers.map((hit) => hit?.features[0]?.id ?? null)).toEqual([3, null]);
    expect(glMap.canvas.style.cursor).toBe('');
  });

  it('Enter selects and is consumed; Escape clears and is left to the page', async () => {
    const map = await load();
    const commands: string[] = [];
    const { glMap } = await mount(
      map,
      surfaceProps({
        onKeyCommand: (command) => {
          commands.push(command);
        },
      }),
    );
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true });
    act(() => {
      glMap.canvas.dispatchEvent(enter);
      glMap.canvas.dispatchEvent(escape);
      glMap.canvas.dispatchEvent(arrow);
    });
    expect(commands).toEqual(['select', 'clear']);
    expect(enter.defaultPrevented).toBe(true);
    expect(escape.defaultPrevented).toBe(false);
    expect(arrow.defaultPrevented).toBe(false);
  });

  it('a zoom key the caller takes does not reach the library; any other goes on to it', async () => {
    const map = await load();
    const steps: number[] = [];
    const repeats: boolean[] = [];
    let takes = true;
    const { glMap } = await mount(
      map,
      surfaceProps({
        onZoomKey: (step, isRepeat) => {
          steps.push(step);
          repeats.push(isRepeat);
          return takes;
        },
      }),
    );
    // The library listens on the element round the canvas.
    const reached: string[] = [];
    const around = document.createElement('div');
    around.append(glMap.canvas);
    around.addEventListener('keydown', (event) => {
      reached.push(event.key);
    });
    const press = (key: string, repeat = false): void => {
      act(() => {
        glMap.canvas.dispatchEvent(new KeyboardEvent('keydown', { key, repeat, bubbles: true }));
      });
    };
    press('=');
    press('-');
    press('-', true);
    press('ArrowUp');
    expect(steps).toEqual([1, -1, -1]);
    expect(repeats).toEqual([false, false, true]);
    expect(reached).toEqual(['ArrowUp']);
    takes = false;
    press('+');
    expect(steps).toEqual([1, -1, -1, 1]);
    expect(reached).toEqual(['ArrowUp', '+']);
  });

  it('focus from the keyboard is reported as such', async () => {
    const map = await load();
    const onFocusChange = vi.fn();
    const { glMap } = await mount(map, surfaceProps({ onFocusChange }));
    Object.defineProperty(glMap.canvas, 'matches', {
      // The browser's part alone: jsdom has no `:focus-visible` of its own, and the root's mark is read for real.
      value: (selector: string): boolean => {
        const root = selector.replace(/ :focus-visible$/, '');
        return root !== selector && document.documentElement.matches(root);
      },
    });
    act(() => {
      glMap.canvas.dispatchEvent(new FocusEvent('focus'));
    });
    expect(onFocusChange).toHaveBeenLastCalledWith({ focused: true, keyboard: true });
    act(() => {
      glMap.canvas.dispatchEvent(new FocusEvent('blur'));
    });
    expect(onFocusChange).toHaveBeenLastCalledWith({ focused: false, keyboard: false });

    // A click moved the focus last: the browser may still say `:focus-visible`, and the map draws no frame.
    document.documentElement.dataset.focus = 'pointer';
    try {
      act(() => {
        glMap.canvas.dispatchEvent(new FocusEvent('focus'));
      });
      expect(onFocusChange).toHaveBeenLastCalledWith({ focused: true, keyboard: false });
    } finally {
      delete document.documentElement.dataset.focus;
    }
  });

  it('the end of a move reports the camera', async () => {
    const map = await load();
    const onCameraIdle = vi.fn();
    const { glMap } = await mount(map, surfaceProps({ onCameraIdle }));
    fire(glMap, 'moveend');
    expect(onCameraIdle).toHaveBeenCalledWith({
      center: [-78.64, 35.78],
      zoom: 9,
      bounds: [-79.5, 35.2, -77.8, 36.3],
    });
  });

  it('the start of a move is said for a gesture and a flight, and not for a change that is over at once', async () => {
    const map = await load();
    const onMoveStart = vi.fn();
    const onCameraIdle = vi.fn();
    const { glMap } = await mount(map, surfaceProps({ onMoveStart, onCameraIdle }));
    fire(glMap, 'style.load');
    // A resize: the library fires the whole move at once and is not moving.
    fire(glMap, 'movestart');
    fire(glMap, 'moveend');
    expect(onMoveStart).not.toHaveBeenCalled();
    expect(onCameraIdle).toHaveBeenCalledTimes(1);
    // The pulse draws frames and moves nothing.
    fire(glMap, 'render');
    expect(onMoveStart).not.toHaveBeenCalled();
    glMap.moving = true;
    fire(glMap, 'movestart');
    expect(onMoveStart).toHaveBeenCalledTimes(1);
    expect(onCameraIdle).toHaveBeenCalledTimes(1);
  });

  it('flyTo with no duration jumps, with one it flies, always with its padding', async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    const { glMap } = await mount(map, surfaceProps({ handleRef }));
    handleRef.current?.flyTo(
      { center: [-78.64, 35.78], zoom: 11 },
      { durationMs: 0, padding: PADDING },
    );
    handleRef.current?.flyTo(
      { center: [-78.64, 35.78], zoom: 11 },
      { durationMs: 1200, padding: PADDING },
    );
    handleRef.current?.jumpTo({ center: [-80.84, 35.23], zoom: 8 });
    expect(glMap.calls.slice(-3)).toEqual([
      ['jumpTo', { center: [-78.64, 35.78], zoom: 11, padding: PADDING }],
      [
        'flyTo',
        { center: [-78.64, 35.78], zoom: 11, duration: 1200, padding: PADDING, essential: true },
      ],
      ['jumpTo', { center: [-80.84, 35.23], zoom: 8 }],
    ]);
  });

  it('fitBounds with no duration jumps to the fitted camera, with one it fits', async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    const { glMap } = await mount(map, surfaceProps({ handleRef }));
    const bounds = [-79.5, 35.2, -77.8, 36.3] as const;
    handleRef.current?.fitBounds(bounds, { durationMs: 0, padding: PADDING, maxZoom: 14 });
    handleRef.current?.fitBounds(bounds, { durationMs: 240, padding: PADDING, maxZoom: 14 });
    expect(glMap.calls.slice(-3)).toEqual([
      ['cameraForBounds', [...bounds], { padding: PADDING, maxZoom: 14, absolutePadding: true }],
      ['jumpTo', { center: { lng: -78.7, lat: 35.8 }, zoom: 9.25, bearing: 0, padding: PADDING }],
      [
        'fitBounds',
        [...bounds],
        { padding: PADDING, duration: 240, maxZoom: 14, essential: true, absolutePadding: true },
      ],
    ]);
  });

  it('getCamera reads the map', async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    await mount(map, surfaceProps({ handleRef }));
    await expect(handleRef.current?.getCamera()).resolves.toEqual({
      center: [-78.64, 35.78],
      zoom: 9,
      bounds: [-79.5, 35.2, -77.8, 36.3],
    });
  });

  it("a second surface adds webStyle's stylesheet once and sets its variables", async () => {
    const map = await load();
    const first = await mount(map, surfaceProps());
    await vi.waitFor(() => {
      expect(document.adoptedStyleSheets).toHaveLength(1);
    });
    first.unmount();
    await mount(map, surfaceProps());
    expect(document.adoptedStyleSheets).toHaveLength(1);
    expect(stylesheets()).toHaveLength(1);
    const container = gl.state.maps[1]?.options.container as HTMLElement;
    await vi.waitFor(() => {
      expect(container.style.getPropertyValue('--cr-map-attrib-text')).toBe('inherit');
    });
  });

  it('a trackpad pinch in Safari reaches the library as a wheel event with the control key, and the page keeps its zoom', async () => {
    const map = await load();
    const { glMap, unmount } = await mount(map, surfaceProps());
    const wheels: WheelEvent[] = [];
    glMap.canvasContainer.addEventListener('wheel', (event) => {
      wheels.push(event);
    });
    const pinch = (type: string, scale: number): Event => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { scale, clientX: 40, clientY: 30 });
      glMap.canvas.dispatchEvent(event);
      return event;
    };
    expect(pinch('gesturestart', 1).defaultPrevented).toBe(true);
    expect(pinch('gesturechange', 1.25).defaultPrevented).toBe(true);
    expect(wheels).toHaveLength(1);
    expect(wheels[0]?.ctrlKey).toBe(true);
    expect(wheels[0]?.deltaY).toBeLessThan(0);
    expect(wheels[0]?.clientX).toBe(40);
    expect(pinch('gestureend', 1.25).defaultPrevented).toBe(true);

    unmount();
    expect(pinch('gesturestart', 1).defaultPrevented).toBe(false);
  });

  it('a passive preview takes no pinch', async () => {
    const map = await load();
    const { glMap } = await mount(
      map,
      surfaceProps({ attributionButton: false, focusable: false }),
    );
    const event = new Event('gesturestart', { bubbles: true, cancelable: true });
    Object.assign(event, { scale: 1 });
    glMap.canvas.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('unmount removes the map', async () => {
    const map = await load();
    const { glMap, unmount } = await mount(map, surfaceProps());
    unmount();
    expect(glMap.calls.at(-1)).toEqual(['remove']);
  });
});
