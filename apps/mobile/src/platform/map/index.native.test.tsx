import { act, cleanup, render } from '@testing-library/react';
import { createElement, createRef, useImperativeHandle } from 'react';
import type { ComponentType, ReactElement, ReactNode, Ref } from 'react';
import type { ViewProps } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';

import { cameraForBounds } from './camera-ops';
import type * as NativeIndex from './index.native';
import type { MapHandle, MapHit, MapLayerSpec, MapPadding, MapSurfaceProps } from './types';

// MapLibre React Native as components that record their props, and refs whose methods record calls (PM-test-seam).
const lib = vi.hoisted(() => {
  type Props = Record<string, unknown>;
  type Feature = { type: 'Feature'; id?: unknown; geometry: unknown; properties: Props | null };
  return {
    platform: { OS: 'android' },
    map: null as Props | null,
    camera: null as Props | null,
    layers: [] as Props[],
    /** Every render of a source, in the order of rendering. */
    sources: [] as Props[],
    /** The root View's props per testID, so a test can run its layout callback. */
    views: new Map<string, Props>(),
    /** The features a query of one layer answers, by layer id. */
    answers: new Map<string, Feature[]>(),
    /** Whether every query is refused, as by a view that is gone. */
    refuses: false,
    queries: [] as { geometry: unknown; options: unknown }[],
    cameraCalls: [] as { method: string; options: unknown }[],
    viewState: {
      center: [-78.64, 35.78] as [number, number],
      zoom: 9,
      bounds: [-79.5, 35.2, -77.8, 36.3] as [number, number, number, number],
    },
  };
});

vi.mock('@maplibre/maplibre-react-native', () => {
  type Props = Record<string, unknown> & { children?: ReactNode; ref?: Ref<unknown> };
  function Map(props: Props): ReactElement {
    lib.map = props;
    useImperativeHandle(
      props.ref,
      () => ({
        queryRenderedFeatures: (geometry: unknown, options: { layers: string[] }) => {
          lib.queries.push({ geometry, options });
          if (lib.refuses) return Promise.reject(new Error('no view'));
          return Promise.resolve(lib.answers.get(options.layers[0] ?? '') ?? []);
        },
        getCenter: () => Promise.resolve(lib.viewState.center),
        getZoom: () => Promise.resolve(lib.viewState.zoom),
        getBounds: () => Promise.resolve(lib.viewState.bounds),
      }),
      [],
    );
    return createElement('div', null, props.children);
  }
  function Camera(props: Props): null {
    lib.camera = props;
    useImperativeHandle(
      props.ref,
      () => ({
        jumpTo: (options: unknown) => {
          lib.cameraCalls.push({ method: 'jumpTo', options });
        },
        flyTo: (options: unknown) => {
          lib.cameraCalls.push({ method: 'flyTo', options });
        },
        fitBounds: (bounds: unknown, options: unknown) => {
          lib.cameraCalls.push({ method: 'fitBounds', options: { bounds, options } });
        },
      }),
      [],
    );
    return null;
  }
  function Container(props: Props): ReactElement {
    lib.sources.push(props);
    return createElement('div', null, props.children);
  }
  function Layer(props: Props): null {
    lib.layers.push(props);
    return null;
  }
  return {
    Map,
    Camera,
    VectorSource: Container,
    GeoJSONSource: Container,
    Marker: Container,
    Layer,
    LogManager: { onLog: () => undefined },
  };
});

vi.mock('expo', () => ({
  requireNativeView: (name: string) => (props: ViewProps) => {
    if (typeof props.testID === 'string') lib.views.set(props.testID, { ...props, native: name });
    return createElement('div', { 'data-testid': props.testID }, props.children);
  },
}));

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<{ View: ComponentType<ViewProps> }>();
  return {
    ...actual,
    Platform: lib.platform,
    View: (props: ViewProps): ReactElement => {
      if (typeof props.testID === 'string') lib.views.set(props.testID, { ...props });
      return createElement(actual.View, props);
    },
  };
});

const TEST_ID = 'fixture.map';
const PADDING: MapPadding = { top: 80, right: 16, bottom: 300, left: 16 };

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
  layer('cr-local-hover', { type: 'line', webOnly: true }),
  layer('cr-pins-hit', {
    type: 'circle',
    source: 'cr-places',
    sourceLayer: 'places',
    before: 'anchor-top',
  }),
];

function surfaceProps(overrides: Partial<MapSurfaceProps> = {}): MapSurfaceProps {
  return {
    styleUrl: 'https://api.example.test/map/style-light.json?v=7',
    sources: [
      {
        id: 'cr-districts-local',
        tiles: ['https://api.example.test/tiles/7/local/{z}/{x}/{y}.pbf'],
        minzoom: 3,
        maxzoom: 12,
      },
      {
        id: 'cr-places',
        tiles: ['https://api.example.test/tiles/7/places/{z}/{x}/{y}.pbf'],
        minzoom: 3,
        maxzoom: 14,
      },
    ],
    geojsonSources: [],
    layers: LAYERS,
    initialBounds: [-124.9, 24.4, -66.9, 49.4],
    initialPadding: { top: 0, right: 0, bottom: 0, left: 0 },
    maxBounds: [-131, 20.5, -60.5, 52.5],
    minZoom: 3,
    maxZoom: 16,
    attributionPosition: 'bottom-right',
    attributionCompact: false,
    focusable: true,
    attributionButton: true,
    webStyle: null,
    onStatus: () => undefined,
    handleRef: null,
    accessibilityLabel: 'Fixture map',
    testID: TEST_ID,
    interactiveLayerIds: ['cr-pins-hit', 'cr-local-fill-a'],
    renderMode: 'default',
    ...overrides,
  };
}

async function load(): Promise<typeof NativeIndex.map> {
  return (await vi.importActual<typeof NativeIndex>('./index.native')).map;
}

function mapProp(name: string): unknown {
  const props = lib.map;
  if (props === null) throw new Error('the map was not rendered');
  return props[name];
}

/** Where the map is, as its region events carry it. */
const REGION = { center: [-78.64, 35.78], zoom: 9.5, bounds: [-79.5, 35.2, -77.8, 36.3] };

/** One of the map's event callbacks, as the library would call it. */
function mapEvent(name: string): (event?: unknown) => void {
  const callback = mapProp(name);
  if (typeof callback !== 'function') throw new Error(`the map has no ${name}`);
  return callback as (event?: unknown) => void;
}

function layOut(width: number, height: number): void {
  const onLayout = lib.views.get(TEST_ID)?.onLayout as
    ((event: { nativeEvent: { layout: Record<string, number> } }) => void) | undefined;
  if (onLayout === undefined) throw new Error('the surface has no layout callback');
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width, height } } });
  });
}

beforeEach(() => {
  lib.platform.OS = 'android';
  lib.map = null;
  lib.camera = null;
  lib.layers = [];
  lib.views.clear();
  lib.answers.clear();
  lib.queries = [];
  lib.refuses = false;
  lib.cameraCalls = [];
});

afterEach(() => {
  cleanup();
});

describe('the phone map surface', () => {
  it('the map is flat and north up', async () => {
    const map = await load();
    render(<map.Surface {...surfaceProps()} />);
    expect(mapProp('touchRotate')).toBe(false);
    expect(mapProp('touchPitch')).toBe(false);
    expect(mapProp('logo')).toBe(false);
    expect(mapProp('compass')).toBe(false);
  });

  it('a composited surface draws through a texture view', async () => {
    const map = await load();
    const { unmount } = render(<map.Surface {...surfaceProps({ renderMode: 'composited' })} />);
    expect(mapProp('androidView')).toBe('texture');
    unmount();

    render(<map.Surface {...surfaceProps({ renderMode: 'default' })} />);
    expect(lib.map).not.toHaveProperty('androidView');
  });

  it('web-only layers are not rendered', async () => {
    const map = await load();
    render(<map.Surface {...surfaceProps()} />);
    const ids = lib.layers.map((props) => props.id);
    expect(ids).toContain('cr-local-fill-a');
    expect(ids).toContain('cr-pins-hit');
    expect(ids).not.toContain('cr-local-hover');
  });

  it('a source that lies under the tiles is declared before them, the others after', async () => {
    const map = await load();
    const point = { type: 'Point' as const, coordinates: [-78.64, 35.78] as const };
    const feature = {
      type: 'Feature' as const,
      id: null,
      geometry: point,
      properties: { st: 'NC' },
    };
    const under = { type: 'FeatureCollection' as const, features: [feature] };
    const over = { type: 'FeatureCollection' as const, features: [] };
    const geojsonSources = [
      { id: 'cr-under', data: under, under: true },
      { id: 'cr-over', data: over },
    ];
    lib.sources.length = 0;
    const { rerender } = render(<map.Surface {...surfaceProps({ geojsonSources })} />);
    const drawn = (): string[] => lib.sources.map(({ id }) => String(id));
    expect([...new Set(drawn())].map((id) => id.replace(/@.*$/, ''))).toEqual([
      'cr-under',
      expect.stringContaining('cr-districts-local'),
      expect.stringContaining('cr-places'),
      'cr-over',
    ]);
    const dataOf = (id: string): unknown => lib.sources.findLast((each) => each.id === id)?.data;
    const first = dataOf('cr-under');
    // The library reads a text as it is; an id that is not there is left out of it.
    expect(JSON.parse(first as string)).toEqual({
      type: 'FeatureCollection',
      features: [{ type: 'Feature', geometry: point, properties: { st: 'NC' } }],
    });

    // The same collection is not written again with a change of the layers.
    const stringify = vi.spyOn(JSON, 'stringify');
    rerender(<map.Surface {...surfaceProps({ geojsonSources, layers: LAYERS.slice(1) })} />);
    expect(stringify.mock.calls.filter(([value]) => value !== null)).toEqual([]);
    stringify.mockRestore();
    expect(dataOf('cr-under')).toBe(first);
  });

  it('a press reports the features under it, tagged by layer, topmost first', async () => {
    const map = await load();
    const presses: MapHit[] = [];
    lib.answers.set('cr-local-fill-a', [
      {
        type: 'Feature',
        id: 7,
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-79, 35],
              [-78, 35],
              [-78, 36],
              [-79, 35],
            ],
          ],
        },
        properties: { n: 4 },
      },
    ]);
    lib.answers.set('cr-pins-hit', [
      {
        type: 'Feature',
        id: '12',
        geometry: { type: 'Point', coordinates: [-78.64, 35.78] },
        properties: { count: 1, cluster: false },
      },
    ]);
    render(
      <map.Surface
        {...surfaceProps({
          onPress: (hit) => {
            presses.push(hit);
          },
        })}
      />,
    );

    const onPress = mapEvent('onPress');
    act(() => {
      onPress({ nativeEvent: { point: [120, 240], lngLat: [-78.64, 35.78] } });
    });
    await vi.waitFor(() => {
      expect(presses).toHaveLength(1);
    });

    expect(lib.queries).toEqual([
      { geometry: [120, 240], options: { layers: ['cr-pins-hit'] } },
      { geometry: [120, 240], options: { layers: ['cr-local-fill-a'] } },
    ]);
    expect(presses[0]).toEqual({
      point: { x: 120, y: 240 },
      lngLat: [-78.64, 35.78],
      features: [
        {
          layerId: 'cr-pins-hit',
          sourceId: 'cr-places',
          id: 12,
          properties: { count: 1, cluster: false },
          point: [-78.64, 35.78],
          bounds: null,
        },
        {
          layerId: 'cr-local-fill-a',
          sourceId: 'cr-districts-local',
          id: 7,
          properties: { n: 4 },
          point: null,
          bounds: [-79, 35, -78, 36],
        },
      ],
    });
  });

  it('a press on nothing reports no features', async () => {
    const map = await load();
    const presses: MapHit[] = [];
    render(
      <map.Surface
        {...surfaceProps({
          onPress: (hit) => {
            presses.push(hit);
          },
        })}
      />,
    );
    act(() => {
      mapEvent('onPress')({
        nativeEvent: { point: [5, 6], lngLat: [-80, 36] },
      });
    });
    await vi.waitFor(() => {
      expect(presses).toEqual([{ point: { x: 5, y: 6 }, lngLat: [-80, 36], features: [] }]);
    });
  });

  it('a press with no interactive layers queries nothing', async () => {
    const map = await load();
    const presses: MapHit[] = [];
    render(
      <map.Surface
        {...surfaceProps({
          interactiveLayerIds: [],
          onPress: (hit) => {
            presses.push(hit);
          },
        })}
      />,
    );
    act(() => {
      mapEvent('onPress')({
        nativeEvent: { point: [5, 6], lngLat: [-80, 36] },
      });
    });
    await vi.waitFor(() => {
      expect(presses).toHaveLength(1);
    });
    expect(lib.queries).toEqual([]);
    expect(presses[0]?.features).toEqual([]);
  });

  it('the end of a camera move reports where the camera is', async () => {
    const map = await load();
    const onCameraIdle = vi.fn();
    render(<map.Surface {...surfaceProps({ onCameraIdle })} />);
    act(() => {
      mapEvent('onRegionDidChange')({
        nativeEvent: {
          center: [-78.64, 35.78],
          zoom: 9.5,
          bearing: 0,
          pitch: 0,
          bounds: [-79.5, 35.2, -77.8, 36.3],
          animated: false,
          userInteraction: true,
        },
      });
    });
    expect(onCameraIdle).toHaveBeenCalledWith({
      center: [-78.64, 35.78],
      zoom: 9.5,
      bounds: [-79.5, 35.2, -77.8, 36.3],
    });
  });

  it('says the view is settled once after a change, also while a layer goes on animating', async () => {
    const map = await load();
    const onSettled = vi.fn();
    vi.useFakeTimers();
    try {
      const drawn = render(<map.Surface {...surfaceProps({ onSettled })} />);
      const frame = (whole: boolean): void => {
        mapEvent(whole ? 'onDidFinishRenderingFrameFully' : 'onDidFinishRenderingFrame')();
      };
      const run = (ms: number): void => {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
      };
      // A frame that waits for tiles puts it off.
      frame(true);
      run(100);
      frame(false);
      run(1000);
      expect(onSettled).not.toHaveBeenCalled();
      // Whole frames that never stop do not.
      for (let ms = 0; ms < 2000; ms += 50) {
        frame(true);
        run(50);
      }
      expect(onSettled).toHaveBeenCalledTimes(1);
      // A move ends: once more.
      act(() => {
        mapEvent('onRegionDidChange')({
          nativeEvent: { center: [-78.64, 35.78], zoom: 9.5, bounds: [-79.5, 35.2, -77.8, 36.3] },
        });
      });
      frame(true);
      run(250);
      expect(onSettled).toHaveBeenCalledTimes(2);
      // Nothing is said once the map is gone.
      frame(false);
      frame(true);
      drawn.unmount();
      run(1000);
      expect(onSettled).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the start of a move is said for a finger and a flight, once, and not for a change that is over at once', async () => {
    const map = await load();
    const onMoveStart = vi.fn();
    render(<map.Surface {...surfaceProps({ onMoveStart })} />);
    const will = (animated: boolean, userInteraction: boolean): void => {
      act(() => {
        mapEvent('onRegionWillChange')({ nativeEvent: { ...REGION, animated, userInteraction } });
      });
    };
    const did = (): void => {
      act(() => {
        mapEvent('onRegionDidChange')({ nativeEvent: REGION });
      });
    };
    // The box of the map changed.
    will(false, false);
    did();
    expect(onMoveStart).not.toHaveBeenCalled();
    // Android reports a drag twice: the finger, then the camera.
    will(false, true);
    will(false, true);
    expect(onMoveStart).toHaveBeenCalledTimes(1);
    did();
    will(true, false);
    expect(onMoveStart).toHaveBeenCalledTimes(2);
  });

  it('a drag says how far the one finger has gone, and a pinch says nothing', async () => {
    const map = await load();
    const onDrag = vi.fn<NonNullable<MapSurfaceProps['onDrag']>>();
    render(<map.Surface {...surfaceProps({ onDrag })} />);
    const touch = (
      name: 'onTouchStart' | 'onTouchMove',
      at: [number, number],
      fingers = 1,
    ): void => {
      const callback = lib.views.get(TEST_ID)?.[name];
      if (typeof callback !== 'function') throw new Error(`the surface has no ${name}`);
      const touches = Array.from({ length: fingers }, () => ({}));
      Reflect.apply(callback, null, [{ nativeEvent: { pageX: at[0], pageY: at[1], touches } }]);
    };
    touch('onTouchStart', [100, 300]);
    touch('onTouchMove', [104, 260]);
    expect(onDrag.mock.calls.map(([by]) => by)).toEqual([
      { x: 0, y: 0 },
      { x: 4, y: -40 },
    ]);
    // A second finger makes it a pinch, until all have left the map.
    touch('onTouchMove', [104, 200], 2);
    touch('onTouchMove', [104, 160]);
    expect(onDrag).toHaveBeenCalledTimes(2);
  });

  it('a finger on the map is said as it comes, with no drag asked for', async () => {
    const map = await load();
    const onTouched = vi.fn();
    render(<map.Surface {...surfaceProps({ onTouched })} />);
    const callback = lib.views.get(TEST_ID)?.onTouchStart;
    if (typeof callback !== 'function') throw new Error('the surface hears no finger');
    Reflect.apply(callback, null, [{ nativeEvent: { pageX: 1, pageY: 1, touches: [{}] } }]);
    expect(onTouched).toHaveBeenCalledTimes(1);
  });

  it('says nothing is settled while the map moves', async () => {
    const map = await load();
    const onSettled = vi.fn();
    vi.useFakeTimers();
    try {
      render(<map.Surface {...surfaceProps({ onSettled, settleAgain: true })} />);
      const wait = (ms: number): void => {
        act(() => {
          vi.advanceTimersByTime(ms);
        });
      };
      const drag = { nativeEvent: { ...REGION, animated: false, userInteraction: true } };
      const frames = (): void => {
        mapEvent('onDidFinishRenderingFrame')();
        for (let ms = 0; ms < 2000; ms += 50) {
          mapEvent('onDidFinishRenderingFrameFully')();
          wait(50);
        }
      };
      // A wait under way ends with the start of the move.
      mapEvent('onDidFinishRenderingFrameFully')();
      wait(100);
      act(() => {
        mapEvent('onRegionWillChange')(drag);
      });
      wait(1000);
      frames();
      expect(onSettled).not.toHaveBeenCalled();
      act(() => {
        mapEvent('onRegionDidChange')(drag);
      });
      mapEvent('onDidFinishRenderingFrameFully')();
      wait(250);
      expect(onSettled).toHaveBeenCalledTimes(1);
      // iOS reports no end of a flight that a touch stopped; a press shows that it is over.
      act(() => {
        mapEvent('onRegionWillChange')({ nativeEvent: { ...REGION, animated: true } });
      });
      act(() => {
        mapEvent('onPress')({ nativeEvent: { point: [1, 1], lngLat: [-78.64, 35.78] } });
      });
      mapEvent('onDidFinishRenderingFrame')();
      mapEvent('onDidFinishRenderingFrameFully')();
      wait(250);
      expect(onSettled).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says it again with later frames, once a second, only while the caller asks', async () => {
    const map = await load();
    const onSettled = vi.fn();
    vi.useFakeTimers();
    try {
      const props = surfaceProps({ onSettled });
      const drawn = render(<map.Surface {...props} />);
      const frames = (ms: number): void => {
        for (let done = 0; done < ms; done += 50) {
          mapEvent('onDidFinishRenderingFrameFully')();
          act(() => {
            vi.advanceTimersByTime(50);
          });
        }
      };
      frames(3000);
      expect(onSettled).toHaveBeenCalledTimes(1);
      drawn.rerender(<map.Surface {...props} settleAgain={true} />);
      // No frame, nothing new to read.
      act(() => {
        vi.advanceTimersByTime(5000);
      });
      expect(onSettled).toHaveBeenCalledTimes(1);
      // A tile that came after all, or a map that is back on the screen, draws one.
      frames(1050);
      expect(onSettled).toHaveBeenCalledTimes(2);
      frames(3000);
      expect(onSettled.mock.calls.length).toBeGreaterThanOrEqual(4);
      expect(onSettled.mock.calls.length).toBeLessThanOrEqual(5);
      // Another level is chosen in the middle of the wait: what was there before it is drawn is not read.
      frames(500);
      const before = onSettled.mock.calls.length;
      const other = [layer('cr-other-fill', { filter: ['has', 'l:c'] })];
      drawn.rerender(<map.Surface {...props} settleAgain={true} layers={other} />);
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(onSettled).toHaveBeenCalledTimes(before);
      frames(300);
      expect(onSettled).toHaveBeenCalledTimes(before + 1);
      // The same for the end of a move.
      frames(500);
      act(() => {
        mapEvent('onRegionDidChange')({
          nativeEvent: { center: [-78.64, 35.78], zoom: 9.5, bounds: [-79.5, 35.2, -77.8, 36.3] },
        });
        vi.advanceTimersByTime(1000);
      });
      expect(onSettled).toHaveBeenCalledTimes(before + 1);
      frames(300);
      expect(onSettled).toHaveBeenCalledTimes(before + 2);
      frames(500);
      drawn.rerender(<map.Surface {...props} settleAgain={true} />);
      frames(300);
      // No longer asked for: a wait under way is dropped too.
      frames(500);
      drawn.rerender(<map.Surface {...props} settleAgain={false} />);
      const said = onSettled.mock.calls.length;
      frames(3000);
      expect(onSettled).toHaveBeenCalledTimes(said);
    } finally {
      vi.useRealTimers();
    }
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
    vi.useFakeTimers();
    try {
      const props = surfaceProps({ onSettled });
      const drawn = render(<map.Surface {...props} layers={layersAt(1, 0)} />);
      const rest = (): void => {
        mapEvent('onDidFinishRenderingFrameFully')();
        act(() => {
          vi.advanceTimersByTime(1400);
        });
      };
      rest();
      expect(onSettled).toHaveBeenCalledTimes(1);
      for (const opacity of [0.35, 1, 0.35]) {
        drawn.rerender(<map.Surface {...props} layers={layersAt(opacity, 0)} />);
        rest();
      }
      expect(onSettled).toHaveBeenCalledTimes(1);
      drawn.rerender(<map.Surface {...props} layers={layersAt(0.35, 7)} />);
      rest();
      expect(onSettled).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a read that fails gives null, and an empty view is not known here', async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    const drawn = render(<map.Surface {...surfaceProps({ handleRef })} />);
    const handle = handleRef.current;
    const read = (): Promise<unknown> | undefined =>
      handle?.queryRenderedFeatures('viewport', ['cr-pins-hit']);
    expect(await read()).toEqual([]);
    lib.refuses = true;
    expect(await read()).toBeNull();
    lib.refuses = false;
    drawn.unmount();
    expect(await read(), 'after the map is gone').toBeNull();
    // Failed tiles are not reported and Android answers an empty list while it is paused.
    expect(map.knowsEmptyViews).toBe(false);
  });

  it('flyTo with no duration jumps, with one it flies', async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    render(<map.Surface {...surfaceProps({ handleRef })} />);
    const target = { center: [-78.64, 35.78] as const, zoom: 11 };

    handleRef.current?.flyTo(target, { durationMs: 0, padding: PADDING });
    handleRef.current?.flyTo(target, { durationMs: 240, padding: PADDING });
    expect(lib.cameraCalls).toEqual([
      { method: 'jumpTo', options: { center: [-78.64, 35.78], zoom: 11, padding: PADDING } },
      {
        method: 'flyTo',
        options: { center: [-78.64, 35.78], zoom: 11, duration: 240, padding: PADDING },
      },
    ]);
  });

  it("fitBounds with no duration jumps to cameraForBounds's answer", async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    render(<map.Surface {...surfaceProps({ handleRef })} />);
    layOut(430, 932);
    const bounds = [-79.5, 35.2, -77.8, 36.3] as const;
    const fit = cameraForBounds(bounds, { width: 430, height: 932 }, PADDING, 14);
    expect(fit).not.toBeNull();

    handleRef.current?.fitBounds(bounds, { durationMs: 0, padding: PADDING, maxZoom: 14 });
    handleRef.current?.fitBounds(bounds, { durationMs: 240, padding: PADDING, maxZoom: 14 });
    const none = { top: 0, right: 0, bottom: 0, left: 0 };
    expect(lib.cameraCalls).toEqual([
      {
        method: 'jumpTo',
        options: { center: fit?.center, zoom: fit?.zoom, padding: none },
      },
      {
        method: 'flyTo',
        options: { center: fit?.center, zoom: fit?.zoom, duration: 240, padding: none },
      },
    ]);
  });

  it('fitBounds before the surface has a size moves nothing', async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    render(<map.Surface {...surfaceProps({ handleRef })} />);
    handleRef.current?.fitBounds([-79.5, 35.2, -77.8, 36.3], {
      durationMs: 0,
      padding: PADDING,
      maxZoom: 14,
    });
    expect(lib.cameraCalls).toEqual([]);
  });

  it('jumpTo jumps and getCamera reads the map', async () => {
    const map = await load();
    const handleRef = createRef<MapHandle>();
    render(<map.Surface {...surfaceProps({ handleRef })} />);
    handleRef.current?.jumpTo({ center: [-80.84, 35.23], zoom: 8 });
    expect(lib.cameraCalls).toEqual([
      { method: 'jumpTo', options: { center: [-80.84, 35.23], zoom: 8 } },
    ]);
    await expect(handleRef.current?.getCamera()).resolves.toEqual({
      center: [-78.64, 35.78],
      zoom: 9,
      bounds: [-79.5, 35.2, -77.8, 36.3],
    });
  });

  it('the phones have no hover and no keyboard, and preload resolves at once', async () => {
    const map = await load();
    expect(map.hoverSupported).toBe(false);
    expect(map.keyboardSupported).toBe(false);
    await expect(map.preload()).resolves.toBeUndefined();
  });

  it("the library's attribution button is drawn only for a caller that asks for it", async () => {
    const map = await load();
    expect(map.ownAttribution).toBe(true);
    const { unmount } = render(<map.Surface {...surfaceProps({ attributionButton: true })} />);
    expect(mapProp('attribution')).toBe(true);
    unmount();

    render(<map.Surface {...surfaceProps({ attributionButton: false })} />);
    expect(mapProp('attribution')).toBe(false);
  });

  it("a screen reader meets the app's map and never the library's own English words", async () => {
    const map = await load();
    const hidden = {
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    };
    const { unmount } = render(<map.Surface {...surfaceProps({ attributionButton: false })} />);
    expect(lib.map).toMatchObject(hidden);
    expect(lib.views.get(TEST_ID)).toMatchObject({
      accessible: true,
      accessibilityLabel: 'Fixture map',
    });
    unmount();

    // A preview inside a labelled button is no stop of its own.
    const preview = render(
      <map.Surface {...surfaceProps({ attributionButton: false, focusable: false })} />,
    );
    expect(lib.map).toMatchObject(hidden);
    expect(lib.views.get(TEST_ID)).not.toHaveProperty('accessible');
    preview.unmount();

    // The library's credit button is in its view, so that view stays in reach where it is drawn.
    render(<map.Surface {...surfaceProps({ attributionButton: true })} />);
    expect(lib.map).not.toHaveProperty('importantForAccessibility');
    expect(lib.map).not.toHaveProperty('accessibilityElementsHidden');
  });

  it('on Android a passive preview never takes the focus, and a map of its own can', async () => {
    const map = await load();
    const preview = render(<map.Surface {...surfaceProps({ focusable: false })} />);
    expect(lib.views.get(TEST_ID)).toMatchObject({ native: 'FocusBlock' });
    preview.unmount();
    render(<map.Surface {...surfaceProps({ focusable: true })} />);
    expect(lib.views.get(TEST_ID)).not.toHaveProperty('native');
  });

  it('on iOS a passive preview is drawn in a plain view', async () => {
    // The frame is chosen as the module loads, so the next test loads its own.
    vi.resetModules();
    onTestFinished(() => {
      vi.resetModules();
    });
    lib.platform.OS = 'ios';
    const map = await load();
    render(<map.Surface {...surfaceProps({ focusable: false })} />);
    expect(lib.views.get(TEST_ID)).toBeDefined();
    expect(lib.views.get(TEST_ID)).not.toHaveProperty('native');
  });

  describe('a cut and a new box', () => {
    const ALASKA: MapSurfaceProps['maxBounds'] = [-180, 50, -128, 72.5];
    const JUMP = { method: 'jumpTo', options: { center: [-150, 64], zoom: 4 } };
    let frames: (() => void)[] = [];
    /** Runs the frames asked for so far; one a frame asks for waits for the next call. */
    const runFrame = (): void => {
      const due = frames;
      frames = [];
      act(() => {
        for (const frame of due) frame();
      });
    };

    beforeEach(() => {
      frames = [];
      vi.stubGlobal('requestAnimationFrame', (frame: () => void): number => frames.push(frame));
      vi.stubGlobal('cancelAnimationFrame', (): void => {
        frames = [];
      });
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it('a cut issued in the render that changed the box is made again two frames on', async () => {
      const map = await load();
      const handleRef = createRef<MapHandle>();
      const { rerender } = render(<map.Surface {...surfaceProps({ handleRef })} />);
      rerender(<map.Surface {...surfaceProps({ handleRef, maxBounds: ALASKA })} />);

      handleRef.current?.jumpTo({ center: [-150, 64], zoom: 4 });
      expect(lib.cameraCalls).toEqual([JUMP]);
      runFrame();
      expect(lib.cameraCalls).toEqual([JUMP]);
      runFrame();
      expect(lib.cameraCalls).toEqual([JUMP, JUMP]);

      // The box has arrived: a later cut is made once.
      handleRef.current?.jumpTo({ center: [-150, 64], zoom: 4 });
      runFrame();
      runFrame();
      expect(lib.cameraCalls).toEqual([JUMP, JUMP, JUMP]);
    });

    it('a cut with the box unchanged is made once, also after a render that gave the same box', async () => {
      const map = await load();
      const handleRef = createRef<MapHandle>();
      const { rerender } = render(<map.Surface {...surfaceProps({ handleRef })} />);
      rerender(
        <map.Surface {...surfaceProps({ handleRef, maxBounds: [-131, 20.5, -60.5, 52.5] })} />,
      );

      handleRef.current?.jumpTo({ center: [-150, 64], zoom: 4 });
      runFrame();
      runFrame();
      expect(lib.cameraCalls).toEqual([JUMP]);
    });

    it('a surface taken down before the frames ran makes no second cut', async () => {
      const map = await load();
      const handleRef = createRef<MapHandle>();
      const { rerender, unmount } = render(<map.Surface {...surfaceProps({ handleRef })} />);
      rerender(<map.Surface {...surfaceProps({ handleRef, maxBounds: ALASKA })} />);
      handleRef.current?.jumpTo({ center: [-150, 64], zoom: 4 });
      unmount();
      runFrame();
      runFrame();
      expect(lib.cameraCalls).toEqual([JUMP]);
    });
  });

  it('the style load reports ready with no errors', async () => {
    const map = await load();
    const onStatus = vi.fn();
    render(<map.Surface {...surfaceProps({ onStatus })} />);
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'loading' });
    act(() => {
      mapEvent('onDidFinishLoadingStyle')();
    });
    expect(onStatus).toHaveBeenLastCalledWith({ kind: 'ready', styleErrors: 0, missing: 0 });
  });
});
