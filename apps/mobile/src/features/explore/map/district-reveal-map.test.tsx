import {
  MAP_WEB_CSS,
  mapThemeTokens,
  mercatorBoundsToLngLat,
  outlineToGeoJson,
} from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { map } from '@/platform/map';
import type {
  LngLatBounds,
  MapFeatureCollection,
  MapPadding,
  MapSurfaceProps,
} from '@/platform/map';
import { mapFake } from '@/test/platform/map';
import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { size, rule, space } from '@/ui/tokens';

import {
  FIXTURE_REVEAL_CITY,
  FIXTURE_REVEAL_ORDER,
  FIXTURE_REVEAL_SCHOOL_DISTRICT,
} from './__fixtures__/district-reveal.fixtures';
import { FIXTURE_MAP_META } from './__fixtures__/office-map.fixtures';
import { unionBounds } from './camera';
import { DistrictRevealMap } from './district-reveal-map';
import type { DistrictRevealMapProps } from './district-reveal-map';
import { boundsAtMaxZoom } from './home-bounds';
import { buildRevealLayers } from './layers';
import { mapLevelTokens } from './level-tokens';
import type { MapViewerDistrict } from './office-map.types';
import { REVEAL_PADDING, revealBounds } from './use-district-reveal';

vi.mock('expo-router', async () => {
  const { routerModule } = await import('@/test/router-mock');
  const { TestLink, useTestIsFocused } = await import('@/test/router');
  return { ...routerModule, Link: TestLink, useIsFocused: useTestIsFocused };
});
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('the map loads no asset');
  },
}));

const TEST_ID = 'onboarding.reveal-map';
const PHONE = [390, 488] as const;
const X6: MapPadding = { top: space.x6, right: space.x6, bottom: space.x6, left: space.x6 };
const SOURCES = FIXTURE_MAP_META.sources.map((source) => ({
  id: source.id,
  tiles: [source.tiles],
  minzoom: source.minzoom,
  maxzoom: source.maxzoom,
}));

/** The bounds of these districts' outlines together. */
function unionOf(districts: readonly MapViewerDistrict[]): LngLatBounds {
  const union = unionBounds(
    districts.flatMap((district) =>
      district.outline === null ? [] : [mercatorBoundsToLngLat(district.outline.bbox)],
    ),
  );
  if (union === null) throw new Error('the fixture districts have no outline');
  return union;
}

function revealProps(overrides: Partial<DistrictRevealMapProps> = {}): DistrictRevealMapProps {
  return {
    styleUrl: `${FIXTURE_MAP_META.styles.light}?v=${FIXTURE_MAP_META.tileVersion}`,
    sources: SOURCES,
    districts: FIXTURE_REVEAL_ORDER,
    shown: FIXTURE_REVEAL_ORDER.length,
    stepMs: 0,
    // As the hook answers it, for districts of which none covers a whole state.
    settled: (overrides.shown ?? 3) >= (overrides.districts ?? FIXTURE_REVEAL_ORDER).length,
    testID: TEST_ID,
    onStateChange: () => undefined,
    ...overrides,
  };
}

/**
 * Tells the box its size, as the first layout does. jsdom lays nothing out, so the handler the page
 * keeps on the element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(container: HTMLElement, [width, height]: readonly [number, number]): void {
  const root = [...container.querySelectorAll('*')].find(
    (element) => typeof Reflect.get(element, '__reactLayoutHandler') === 'function',
  );
  if (root === undefined) throw new Error('the map listens for no layout');
  const handler: unknown = Reflect.get(root, '__reactLayoutHandler');
  act(() => {
    Reflect.apply(handler as () => void, root, [
      { nativeEvent: { layout: { x: 0, y: 0, width, height } } },
    ]);
  });
}

type Drawn = {
  container: HTMLElement;
  redraw: (next: Partial<DistrictRevealMapProps>) => void;
};

function draw(
  overrides: Partial<DistrictRevealMapProps> = {},
  options: RenderWithProvidersOptions & { size?: readonly [number, number] | null } = {},
): Drawn {
  const { size: box = PHONE, ...providers } = options;
  const props = revealProps(overrides);
  const view = renderWithProviders(<DistrictRevealMap {...props} />, providers);
  if (box !== null) layOut(view.container, box);
  return {
    container: view.container,
    redraw: (next) => {
      view.rerender(<DistrictRevealMap {...props} {...next} />);
    },
  };
}

function ready(): void {
  act(() => {
    mapFake.emitStatus({ kind: 'ready', styleErrors: 0, missing: 0 });
  });
}

function fits(): Extract<(typeof mapFake.calls)[number], { op: 'fitBounds' }>[] {
  return mapFake.calls.flatMap((call) => (call.op === 'fitBounds' ? [call] : []));
}

/** The fake's surface, which keeps the callbacks it is given to itself. */
const FakeSurface = map.Surface;
/** Every prop the surface was rendered with, its callbacks included. */
let rendered: MapSurfaceProps[] = [];

function RecordingSurface(props: MapSurfaceProps): JSX.Element {
  rendered.push(props);
  return <FakeSurface {...props} />;
}

function allDrawn(): MapFeatureCollection['features'] {
  return mapFake.lastProps()?.geojson['cr-overlay']?.features ?? [];
}

/** The outlines, without the polygons of their fills. */
function linesDrawn(): MapFeatureCollection['features'] {
  return allDrawn().filter((feature) => feature.properties['kind'] === 'reveal');
}

function layersAt(shown: number, theme: 'light' | 'dark'): MapSurfaceProps['layers'] {
  return buildRevealLayers(shown, mapThemeTokens(theme), mapLevelTokens(theme));
}

describe('DistrictRevealMap', () => {
  beforeEach(() => {
    mapFake.reset();
    rendered = [];
    map.Surface = RecordingSurface;
  });

  afterEach(() => {
    map.Surface = FakeSurface;
  });

  it('outlines in order', () => {
    draw();
    const features = linesDrawn();
    expect(features).toEqual(
      FIXTURE_REVEAL_ORDER.map((district, index) => ({
        type: 'Feature',
        id: null,
        geometry: district.outline === null ? null : outlineToGeoJson(district.outline),
        properties: { kind: 'reveal', level: district.level, order: index + 1 },
      })),
    );
    expect(features.map((feature) => feature.properties['order'])).toEqual([1, 2, 3]);
    expect(features.every((feature) => feature.geometry.type === 'MultiLineString')).toBe(true);
    expect(Object.keys(mapFake.lastProps()?.geojson ?? {})).toEqual(['cr-overlay']);
    // Each has its fill beside it, as a polygon of the same ring.
    const fills = allDrawn().filter((feature) => feature.properties['kind'] === 'reveal-fill');
    expect(fills.map((feature) => feature.properties)).toEqual(
      features.map((feature) => ({ ...feature.properties, kind: 'reveal-fill' })),
    );
    expect(fills.map((feature) => feature.geometry)).toEqual(
      features.map((feature) => ({
        type: 'Polygon',
        coordinates: feature.geometry.coordinates,
      })),
    );
  });

  it('an outline that does not parse draws nothing and keeps its place', () => {
    const broken: MapViewerDistrict = {
      ...FIXTURE_REVEAL_SCHOOL_DISTRICT,
      outline: {
        svg: 'M0 0 C10 10 20 20 30 30 Z',
        bbox: FIXTURE_REVEAL_SCHOOL_DISTRICT.outline?.bbox ?? [0, 0, 1, 1],
      },
    };
    draw({ districts: [FIXTURE_REVEAL_CITY, broken, FIXTURE_REVEAL_ORDER[2] ?? broken] });
    expect(linesDrawn().map((feature) => feature.properties['order'])).toEqual([1, 3]);
    expect(JSON.stringify(allDrawn())).not.toContain('C10');
  });

  it('layers', () => {
    draw();
    expect(mapFake.lastProps()?.layers).toEqual(layersAt(3, 'light'));
    mapFake.reset();
    draw({ shown: 2 }, { theme: 'dark' });
    expect(mapFake.lastProps()?.layers).toEqual(layersAt(2, 'dark'));
    expect(mapFake.lastProps()?.layers).not.toEqual(layersAt(2, 'light'));
  });

  it('the surface is given the base style, the sources and the zoom range', () => {
    const props = revealProps();
    draw();
    expect(mapFake.lastSurfaceProps()).toMatchObject({
      styleUrl: props.styleUrl,
      sources: SOURCES,
      maxBounds: null,
      minZoom: 3,
      maxZoom: 16,
      renderMode: 'default',
      accessibilityLabel: 'Map of districts and offices',
      testID: TEST_ID,
    });
  });

  it('the reveal map passes the render mode the container check chose', () => {
    draw();
    expect(rendered.at(-1)?.renderMode).toBe('default');
  });

  it('no gestures', () => {
    draw();
    expect(mapFake.lastProps()?.interactiveLayerIds).toEqual([]);
    const last = rendered.at(-1);
    expect(last).toBeDefined();
    expect(last?.onPress).toBeUndefined();
    expect(last?.onHover).toBeUndefined();
    expect(last?.onKeyCommand).toBeUndefined();
    expect(last?.onCameraIdle).toBeUndefined();

    const top = screen.getByTestId(`${TEST_ID}-cover-top`);
    const bottom = screen.getByTestId(`${TEST_ID}-cover-bottom`);
    const target = `${String(size.target)}px`;
    // The first covers all but a strip one target high along the bottom.
    expect(top.style.position).toBe('absolute');
    expect([top.style.top, top.style.right, top.style.left]).toEqual(['0px', '0px', '0px']);
    expect(top.style.bottom).toBe(target);
    // The second covers that strip but its last square, where the credit is.
    expect(bottom.style.position).toBe('absolute');
    expect([bottom.style.bottom, bottom.style.left]).toEqual(['0px', '0px']);
    expect(bottom.style.height).toBe(target);
    expect(bottom.style.right).toBe(target);
    // Both take the pointer, lie over the map, not inside it, and are nothing to a screen reader.
    const surface = screen.getByTestId(TEST_ID);
    for (const cover of [top, bottom]) {
      expect(getComputedStyle(cover).pointerEvents).not.toBe('none');
      expect(surface.contains(cover)).toBe(false);
      expect(
        surface.compareDocumentPosition(cover) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(cover.getAttribute('role')).toBeNull();
      expect(cover.getAttribute('tabindex')).toBeNull();
      expect(cover.textContent).toBe('');
    }
  });

  it('the camera fits at most zoom 12', () => {
    const union = unionOf(FIXTURE_REVEAL_ORDER);
    draw();
    expect(mapFake.lastProps()?.initialBounds).toEqual(
      boundsAtMaxZoom(union, { width: 390, height: 488 }, X6, 12),
    );
    expect(mapFake.lastProps()?.initialPadding).toEqual(X6);
    // Nothing moves before the map is ready.
    expect(fits()).toEqual([]);
    // Nor when it is: the camera was created on that fit.
    ready();
    expect(fits()).toEqual([]);
  });

  it('waits for its size where it is laid out hidden', () => {
    const { container } = draw({}, { size: [0, 0] });
    expect(mapFake.mountCount()).toBe(0);
    layOut(container, PHONE);
    expect(mapFake.lastProps()?.initialBounds).toEqual(
      boundsAtMaxZoom(unionOf(FIXTURE_REVEAL_ORDER), { width: 390, height: 488 }, X6, 12),
    );
  });

  it('one small district does not pull the camera past zoom 12', () => {
    // A box 400 metres square: fitted as it is, it would fill the map at street level.
    const ward: MapViewerDistrict = {
      ...FIXTURE_REVEAL_CITY,
      outline: {
        svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
        bbox: [-8_900_200, 4_234_800, -8_899_800, 4_235_200],
      },
    };
    const own = unionOf([ward]);
    draw({ districts: [ward], shown: 1 });
    const opened = mapFake.lastProps()?.initialBounds;
    expect(opened).toEqual(boundsAtMaxZoom(own, { width: 390, height: 488 }, X6, 12));
    // Wider than the district on every side, about the same centre.
    expect(opened?.[0]).toBeLessThan(own[0]);
    expect(opened?.[1]).toBeLessThan(own[1]);
    expect(opened?.[2]).toBeGreaterThan(own[2]);
    expect(opened?.[3]).toBeGreaterThan(own[3]);
    // The camera stays where it was created: nothing asks it to come closer.
    ready();
    expect(fits()).toEqual([]);
    // And the move to a second, larger district still stops at zoom 12.
    mapFake.reset();
    const stepped = draw({
      districts: [ward, FIXTURE_REVEAL_SCHOOL_DISTRICT],
      shown: 1,
      stepMs: 240,
    });
    ready();
    stepped.redraw({ shown: 2 });
    expect(fits()).toHaveLength(1);
    expect(fits()[0]?.opts.maxZoom).toBe(12);
  });

  it('in the sequence the map opens on the first district', () => {
    const first = revealBounds(FIXTURE_REVEAL_ORDER, 1);
    if (first === null) throw new Error('the first fixture district has no outline');
    expect(first).toEqual(unionOf([FIXTURE_REVEAL_CITY]));
    const drawn = draw({ shown: 0, stepMs: 240 });
    const opened = boundsAtMaxZoom(first, { width: 390, height: 488 }, REVEAL_PADDING, 12);
    expect(mapFake.lastProps()?.initialBounds).toEqual(opened);
    expect(mapFake.lastProps()?.initialPadding).toEqual(REVEAL_PADDING);
    expect(REVEAL_PADDING).toEqual(X6);
    // None is drawn yet, and a map that is ready with none drawn does not move.
    expect(mapFake.lastProps()?.layers).toEqual(layersAt(0, 'light'));
    ready();
    expect(fits()).toEqual([]);
    // Where the surface was created does not follow the steps.
    drawn.redraw({ shown: 3, stepMs: 240 });
    expect(mapFake.lastProps()?.initialBounds).toEqual(opened);
    expect(mapFake.mountCount()).toBe(1);
  });

  it('each step fits the districts drawn so far', () => {
    const drawn = draw({ shown: 0, stepMs: 240 });
    ready();
    // The first district is where the map opened: drawing it needs no move.
    drawn.redraw({ shown: 1, stepMs: 240 });
    expect(fits()).toEqual([]);
    drawn.redraw({ shown: 2, stepMs: 240 });
    expect(fits()).toEqual([
      {
        op: 'fitBounds',
        bounds: unionOf(FIXTURE_REVEAL_ORDER.slice(0, 2)),
        opts: { durationMs: 240, maxZoom: 12, padding: REVEAL_PADDING },
      },
    ]);
    expect(fits()[0]?.bounds).toEqual(revealBounds(FIXTURE_REVEAL_ORDER, 2));
    // A render that draws nothing new moves nothing.
    drawn.redraw({ shown: 2, stepMs: 240 });
    expect(fits()).toHaveLength(1);
    drawn.redraw({ shown: 3, stepMs: 240 });
    expect(fits()).toHaveLength(2);
    expect(fits()[1]).toEqual({
      op: 'fitBounds',
      bounds: unionOf(FIXTURE_REVEAL_ORDER),
      opts: { durationMs: 240, maxZoom: 12, padding: REVEAL_PADDING },
    });
    // Every move is a fit of bounds: the camera is never flown or jumped to a point.
    expect(mapFake.calls.filter((call) => call.op === 'flyTo' || call.op === 'jumpTo')).toEqual([]);
    // The surface was never remounted.
    expect(mapFake.mountCount()).toBe(1);
  });

  it('the outlines follow shown', () => {
    const drawn = draw({ shown: 0, stepMs: 240 });
    const lineFilter = (): unknown =>
      mapFake.lastProps()?.layers.find((layer) => layer.id === 'cr-reveal-county-line')?.filter;
    const casingFilter = (): unknown =>
      mapFake.lastProps()?.layers.find((layer) => layer.id === 'cr-reveal-county-casing')?.filter;
    for (const shown of [0, 1, 2, 3]) {
      drawn.redraw({ shown, stepMs: 240 });
      const expected = [
        'all',
        ['==', ['get', 'kind'], 'reveal'],
        ['==', ['get', 'level'], 'county'],
        ['<=', ['get', 'order'], shown],
      ];
      expect(lineFilter(), String(shown)).toEqual(expected);
      expect(casingFilter(), String(shown)).toEqual(expected);
    }
    // Every district is in the source from the start, numbered in reveal order; only the filter moves.
    expect(linesDrawn().map((feature) => feature.properties)).toEqual([
      { kind: 'reveal', level: 'local', order: 1 },
      { kind: 'reveal', level: 'special', order: 2 },
      { kind: 'reveal', level: 'county', order: 3 },
    ]);
  });

  it('steps out to the whole state, then settles on the districts that do not cover it', () => {
    const state: MapViewerDistrict = {
      ...FIXTURE_REVEAL_CITY,
      districtId: 'd_fixture_reveal_state',
      name: 'Fixture State',
      level: 'state',
      outline: {
        svg: 'M0 0 L1000 0 L1000 500 L0 500 Z',
        bbox: [-9_300_000, 4_000_000, -8_300_000, 4_500_000],
      },
    };
    const districts = [...FIXTURE_REVEAL_ORDER, state];
    const drawn = draw({ districts, shown: 3, settled: false, stepMs: 180 });
    ready();
    drawn.redraw({ shown: 4, settled: false, stepMs: 180 });
    drawn.redraw({ shown: 4, settled: true, stepMs: 240 });
    expect(fits().map((fit) => [fit.bounds, fit.opts.durationMs])).toEqual([
      [unionOf(districts), 180],
      [unionOf(FIXTURE_REVEAL_ORDER), 240],
    ]);
    expect(fits()[1]?.opts.padding).toEqual(REVEAL_PADDING);
    // The state is a line alone.
    expect(allDrawn().filter((feature) => feature.properties['order'] === 4)).toEqual([
      expect.objectContaining({ properties: { kind: 'reveal', level: 'statewide', order: 4 } }),
    ]);

    // Drawn at once, as under reduced motion, the map opens on the last frame and never moves.
    cleanup();
    mapFake.reset();
    draw({ districts, shown: 4, settled: true, stepMs: 0 });
    expect(mapFake.lastProps()?.initialBounds).toEqual(
      boundsAtMaxZoom(unionOf(FIXTURE_REVEAL_ORDER), { width: 390, height: 488 }, X6, 12),
    );
    ready();
    expect(fits()).toEqual([]);
  });

  it('without the sequence the camera is fitted to all districts and never moves', () => {
    const all = revealBounds(FIXTURE_REVEAL_ORDER, 3);
    if (all === null) throw new Error('the fixture districts have no outline');
    const drawn = draw({ shown: 3, stepMs: 0 });
    expect(mapFake.lastProps()?.initialBounds).toEqual(
      boundsAtMaxZoom(all, { width: 390, height: 488 }, REVEAL_PADDING, 12),
    );
    expect(all).toEqual(unionOf(FIXTURE_REVEAL_ORDER));
    ready();
    drawn.redraw({ shown: 3, stepMs: 0 });
    expect(mapFake.calls.filter((call) => call.op !== 'marker')).toEqual([]);
  });

  it('a final form reached before the map is ready jumps there once', () => {
    const drawn = draw({ shown: 0, stepMs: 240 });
    // The wait for the map ran out: everything is drawn, with no step.
    drawn.redraw({ shown: 3, stepMs: 0 });
    expect(fits()).toEqual([]);
    ready();
    expect(fits()).toEqual([
      {
        op: 'fitBounds',
        bounds: unionOf(FIXTURE_REVEAL_ORDER),
        opts: { durationMs: 0, maxZoom: 12, padding: REVEAL_PADDING },
      },
    ]);
    drawn.redraw({ shown: 3, stepMs: 0 });
    expect(fits()).toHaveLength(1);
  });

  it('districts drawn while the map loaded are jumped to, and the next step moves', () => {
    const drawn = draw({ shown: 0, stepMs: 240 });
    drawn.redraw({ shown: 2, stepMs: 240 });
    ready();
    expect(fits()).toEqual([
      {
        op: 'fitBounds',
        bounds: unionOf(FIXTURE_REVEAL_ORDER.slice(0, 2)),
        opts: { durationMs: 0, maxZoom: 12, padding: REVEAL_PADDING },
      },
    ]);
    drawn.redraw({ shown: 3, stepMs: 240 });
    expect(fits()[1]?.opts.durationMs).toBe(240);
  });

  it('a sequence that falls back midway jumps to every district', () => {
    const drawn = draw({ shown: 0, stepMs: 240 });
    ready();
    drawn.redraw({ shown: 2, stepMs: 240 });
    drawn.redraw({ shown: 3, stepMs: 0 });
    expect(fits().map((fit) => fit.opts.durationMs)).toEqual([240, 0]);
    expect(fits()[1]?.bounds).toEqual(unionOf(FIXTURE_REVEAL_ORDER));
  });

  it('states', () => {
    const onStateChange = vi.fn();
    const drawn = draw({ onStateChange }, { size: null });
    // The box shows its block before it has a size, and mounts no map until it has one.
    expect(screen.queryByTestId(`${TEST_ID}-loading`)).not.toBeNull();
    expect(mapFake.mountCount()).toBe(0);
    layOut(drawn.container, PHONE);
    expect(mapFake.mountCount()).toBe(1);
    act(() => {
      mapFake.emitStatus({ kind: 'loading' });
    });
    expect(onStateChange.mock.calls).toEqual([['loading']]);
    const block = screen.getByTestId(`${TEST_ID}-loading`);
    expect(block.style.position).toBe('absolute');
    expect(block.style.backgroundColor).not.toBe('');

    ready();
    expect(onStateChange).toHaveBeenLastCalledWith('ready');
    expect(screen.queryByTestId(`${TEST_ID}-loading`)).toBeNull();
    expect(screen.queryByTestId(TEST_ID)).not.toBeNull();

    act(() => {
      mapFake.emitStatus({ kind: 'error', code: 'map.style_failed' });
    });
    expect(onStateChange).toHaveBeenLastCalledWith('error');
    expect(screen.queryByTestId(TEST_ID)).toBeNull();
    expect(screen.queryByTestId(`${TEST_ID}-loading`)).toBeNull();
    expect(screen.queryByTestId(`${TEST_ID}-cover-top`)).toBeNull();
    expect(onStateChange.mock.calls).toEqual([['loading'], ['ready'], ['error']]);
  });

  it('a failed load and a browser without WebGL2 are told apart', () => {
    for (const [code, state] of [
      ['map.load_failed', 'error'],
      ['map.webgl_unavailable', 'unsupported'],
    ] as const) {
      mapFake.reset();
      const onStateChange = vi.fn();
      const drawn = draw({ onStateChange });
      act(() => {
        mapFake.emitStatus({ kind: 'error', code });
      });
      expect(onStateChange.mock.calls, code).toEqual([[state]]);
      expect(screen.queryByTestId(TEST_ID), code).toBeNull();
      expect(drawn.container.querySelector('[data-testid]'), code).toBeNull();
    }
  });

  it('the block stands still under reduced motion', () => {
    draw({}, { reducedMotion: true });
    const block = screen.getByTestId(`${TEST_ID}-loading`);
    expect(block.style.animationName).toBe('');
    expect(['', '1']).toContain(block.style.opacity);
  });

  it('the keyboard ring is drawn inside the box, for the keyboard only', () => {
    draw();
    ready();
    const ringId = `${TEST_ID}-focus-ring`;
    expect(screen.queryByTestId(ringId)).toBeNull();
    act(() => {
      mapFake.emitFocus({ focused: true, keyboard: true });
    });
    expect(screen.getByTestId(ringId).style.borderTopWidth).toBe(`${String(rule.focus)}px`);
    act(() => {
      mapFake.emitFocus({ focused: true, keyboard: false });
    });
    expect(screen.queryByTestId(ringId)).toBeNull();
    act(() => {
      mapFake.emitFocus({ focused: false, keyboard: false });
    });
    expect(screen.queryByTestId(ringId)).toBeNull();
  });

  it('attribution', () => {
    draw();
    expect(mapFake.lastProps()?.attributionPosition).toBe('bottom-right');
    expect(mapFake.lastProps()?.attributionCompact).toBe(true);
    expect(mapFake.lastProps()?.webStyle?.css).toBe(MAP_WEB_CSS);
    expect(mapFake.lastProps()?.webStyle?.cssVariables['--cr-map-attrib-label']).toBe('"Map data"');
    mapFake.reset();
    draw({}, { size: [700, 875] });
    expect(mapFake.lastProps()?.attributionCompact).toBe(false);
    mapFake.reset();
    draw({}, { size: [600, 750] });
    expect(mapFake.lastProps()?.attributionCompact).toBe(false);
  });

  it("keeps the library's credit where the library's can take the tokens", () => {
    draw();
    expect(mapFake.lastSurfaceProps()?.attributionButton).toBe(true);
    expect(screen.queryByTestId('explore.map-attribution')).toBeNull();
  });

  it("draws its own credit button, clear of the rounded corner, where the library's cannot", () => {
    mapFake.setSupport({ hover: false, keyboard: false, ownAttribution: true });
    draw();
    expect(mapFake.lastSurfaceProps()?.attributionButton).toBe(false);
    fireEvent.click(screen.getByTestId('explore.map-attribution'));
    expect(screen.getByTestId('explore.map-credit-openstreetmap')).toBeTruthy();
  });

  it('nothing to draw', () => {
    const onStateChange = vi.fn();
    const view = renderWithProviders(
      <DistrictRevealMap {...revealProps({ districts: [], shown: 0, onStateChange })} />,
    );
    expect(screen.queryByTestId(TEST_ID)).toBeNull();
    expect(view.container.querySelector('[data-testid]')).toBeNull();
    expect(
      [...view.container.querySelectorAll('*')].some(
        (element) => typeof Reflect.get(element, '__reactLayoutHandler') === 'function',
      ),
    ).toBe(false);
    expect(mapFake.mountCount()).toBe(0);
    expect(rendered).toEqual([]);
    expect(onStateChange).not.toHaveBeenCalled();
  });

  it('fills the box it is put in where asked, and is 4:5 otherwise', () => {
    const boxOf = (fills: boolean): HTMLElement => {
      const view = renderWithProviders(<DistrictRevealMap {...revealProps({ fills })} />);
      const box = screen.getByTestId(`${TEST_ID}-cover-top`).parentElement as HTMLElement;
      const style = box.cloneNode() as HTMLElement;
      view.unmount();
      return style;
    };
    expect(boxOf(false).style.aspectRatio).not.toBe('');
    expect(boxOf(true).style.aspectRatio).toBe('');
    expect(boxOf(true).style.height).toBe('100%');
  });
});
