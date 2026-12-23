import {
  ALASKA_MAX_CLAMPED,
  MAP_WEB_CSS,
  REGIONS,
  lngLatToMercator,
  mercatorBoundsToLngLat,
} from '@citizenrun/shared';
import { act, fireEvent, screen } from '@testing-library/react';
import { createRef, useState } from 'react';
import type { JSX } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LngLatBounds, MapCamera, MapFeature, MapHit, MapLayerSpec } from '@/platform/map';
import { hapticsFake } from '@/test/platform/haptics';
import { mapFake } from '@/test/platform/map';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';
import { ReducedMotionOverride } from '@/ui/motion';

import {
  FIXTURE_COVERAGE_TWO,
  FIXTURE_VIEWER_DISTRICTS,
  officeMapProps,
} from './__fixtures__/office-map.fixtures';
import { boundsAtMaxZoom } from './home-bounds';
import { dataLayerIds, interactiveLayerIds } from './layers';
import { OfficeMap } from './office-map';
import type { MapSelection, OfficeMapHandle, OfficeMapProps } from './office-map.types';

// The navigation module reads the router's focus effect; the components read its link and focus.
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

const PHONE = [390, 844] as const;
const DESKTOP = [1440, 900] as const;
/** The width of the Web Mercator world, and of the square it is drawn in at zoom 0. */
const WORLD_METRES = 40_075_016.68557849;
const TILE_POINTS = 512;
const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** A fixture camera over the fixture districts. */
const CAMERA: MapCamera = { center: [-80, 35.5], zoom: 9, bounds: [-82, 34, -78, 37] };

function pin(id: number, lng: number): MapFeature {
  return {
    layerId: 'cr-pins-hit',
    sourceId: 'cr-offices',
    id,
    properties: {
      cluster: false,
      count: 1,
      district_id: `d_fixture_place_${String(id)}`,
      top_type: 'city-council',
      slug: `fixture-office-${String(id)}`,
      title: `Fixture council seat ${String(id)}`,
      o: 3,
    },
    point: [lng, 35.5],
    bounds: null,
  };
}

const BUBBLE: MapFeature = {
  layerId: 'cr-bubbles-hit',
  sourceId: 'cr-offices',
  id: 9001,
  properties: { cluster: true, count: 40, expand_zoom: 9 },
  point: [-80.2, 35.4],
  bounds: null,
};

function district(id: number, name: string): MapFeature {
  return {
    layerId: 'cr-federal-fill-a',
    sourceId: 'cr-districts-federal',
    id,
    properties: { district_id: `d_fixture_district_${String(id)}`, name, n: 4 },
    point: null,
    bounds: [-80.5, 35.2, -79.5, 35.8],
  };
}

function hitOn(features: readonly MapFeature[], lngLat: readonly [number, number]): MapHit {
  return { point: { x: 120, y: 300 }, lngLat, features };
}

const PLACE: MapSelection = {
  kind: 'place',
  districtId: 'd_fixture_place_1030',
  tileId: 1030,
  point: [-80, 35.5],
  officeCount: 1,
  issueOfficeCount: null,
  officeSlug: 'fixture-office-1030',
  topType: 'city-council',
  sizeBucket: 'medium',
};

const DISTRICT: MapSelection = {
  kind: 'district',
  districtId: 'd_fixture_district_7',
  tileId: 7,
  level: 'federal',
  name: 'Fixture District 7',
  officeCount: 4,
  outline: null,
};

/**
 * Tells the map its size, as the first layout does. jsdom lays nothing out, so the handler the page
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
  props: OfficeMapProps;
  redraw: (next: Partial<OfficeMapProps>) => void;
};

function draw(
  overrides: Partial<OfficeMapProps> = {},
  options: RenderWithProvidersOptions & { size?: readonly [number, number] } = {},
): Drawn {
  const { size = PHONE, ...providers } = options;
  setViewport(size[0], size[1]);
  const props = officeMapProps(overrides);
  const view = renderWithProviders(<OfficeMap {...props} />, providers);
  layOut(view.container, size);
  return {
    props,
    redraw: (next) => {
      view.rerender(<OfficeMap {...props} {...next} />);
    },
  };
}

function ready(styleErrors = 0): void {
  act(() => {
    mapFake.emitStatus({ kind: 'ready', styleErrors });
  });
}

/** Lets the promises a press or a key waits on (the camera, the features in view) come back. */
async function settle(run: () => void): Promise<void> {
  await act(async () => {
    run();
    for (let turn = 0; turn < 8; turn += 1) {
      await Promise.resolve();
    }
  });
}

function lastProps(): NonNullable<ReturnType<typeof mapFake.lastProps>> {
  const props = mapFake.lastProps();
  if (props === null) throw new Error('no surface was rendered');
  return props;
}

function callsOf<Op extends (typeof mapFake.calls)[number]['op']>(
  op: Op,
): Extract<(typeof mapFake.calls)[number], { op: Op }>[] {
  return mapFake.calls.filter(
    (call): call is Extract<(typeof mapFake.calls)[number], { op: Op }> => call.op === op,
  );
}

/**
 * Where the library puts a new surface: its bounds fitted inside its padding (Web Mercator, 512-point
 * tiles), and the bounds of the whole map there, as the library reports them.
 */
function surfaceCamera([width, height]: readonly [number, number]): MapCamera {
  const { initialBounds, initialPadding: pad } = lastProps();
  const [x0, y0] = lngLatToMercator([initialBounds[0], initialBounds[1]]);
  const [x1, y1] = lngLatToMercator([initialBounds[2], initialBounds[3]]);
  const metresPerPoint = Math.max(
    (x1 - x0) / (width - pad.left - pad.right),
    (y1 - y0) / (height - pad.top - pad.bottom),
  );
  const cx = (x0 + x1) / 2 - ((pad.left - pad.right) / 2) * metresPerPoint;
  const cy = (y0 + y1) / 2 + ((pad.top - pad.bottom) / 2) * metresPerPoint;
  const bounds = mercatorBoundsToLngLat([
    cx - (width / 2) * metresPerPoint,
    cy - (height / 2) * metresPerPoint,
    cx + (width / 2) * metresPerPoint,
    cy + (height / 2) * metresPerPoint,
  ]);
  const [lng, lat] = mercatorBoundsToLngLat([cx, cy, cx, cy]);
  return {
    center: [lng, lat],
    zoom: Math.log2(WORLD_METRES / (TILE_POINTS * metresPerPoint)),
    bounds,
  };
}

beforeEach(() => {
  resetRouterMock();
});

describe('OfficeMap', () => {
  it('the surface receives its props', () => {
    draw();
    const props = lastProps();
    expect(props.styleUrl.endsWith('style-light.json?v=t0abcdef0001')).toBe(true);
    expect(props.sourceIds).toEqual([
      'cr-districts-federal',
      'cr-districts-state',
      'cr-districts-local',
      'cr-districts-county',
      'cr-mask',
      'cr-offices',
    ]);
    expect(Object.keys(props.geojson)).toEqual(['cr-overlay']);
    expect(props.layerIds).toEqual(dataLayerIds(true));
    expect(props.interactiveLayerIds).toEqual(interactiveLayerIds('federal'));
    expect(props.maxBounds).toEqual(REGIONS.lower48.max);
    expect(props.initialBounds).toEqual(REGIONS.lower48.fit);
    expect(props.minZoom).toBe(3);
    expect(props.maxZoom).toBe(16);
    expect(props.attributionPosition).toBe('bottom-right');
    expect(props.attributionCompact).toBe(true);
    expect(props.renderMode).toBe('default');
    expect(props.webStyle?.css).toBe(MAP_WEB_CSS);
    expect(props.webStyle?.cssVariables['--cr-map-attrib-label']).toBe('"Map data"');
    expect(props.accessibilityLabel).toBe('Map of districts and offices');
  });

  it('the Explore map passes the render mode the container check chose', () => {
    draw();
    expect(lastProps().renderMode).toBe('default');
  });

  it('builds no hover layer where the surface has no pointer', () => {
    mapFake.setSupport({ hover: false, keyboard: false });
    draw();
    expect(lastProps().layerIds).toEqual(dataLayerIds(false));
  });

  it('shows the full credit line from 600 wide', () => {
    draw({}, { size: DESKTOP });
    expect(lastProps().attributionCompact).toBe(false);
  });

  it("keeps the library's credit, and draws none of its own, where the library's can take the tokens", () => {
    draw();
    expect(mapFake.lastSurfaceProps()?.attributionButton).toBe(true);
    expect(screen.queryByTestId('explore.map-attribution')).toBeNull();
  });

  it("draws its own credit button where the library's cannot take the tokens, and opens the credits", () => {
    mapFake.setSupport({ hover: false, keyboard: false, ownAttribution: true });
    draw();
    expect(mapFake.lastSurfaceProps()?.attributionButton).toBe(false);
    const button = screen.getByTestId('explore.map-attribution');
    expect(button.getAttribute('aria-label')).toBe('Map data');
    expect(screen.queryByTestId('explore.map-credit-openfreemap')).toBeNull();

    fireEvent.click(button);
    const credits = ['openfreemap', 'openmaptiles', 'openstreetmap'].map((id) =>
      screen.getByTestId(`explore.map-credit-${id}`),
    );
    expect(credits.map((credit) => credit.textContent)).toEqual([
      'OpenFreeMap',
      '© OpenMapTiles',
      '© OpenStreetMap contributors',
    ]);
    expect(credits.map((credit) => credit.getAttribute('href'))).toEqual([
      'https://openfreemap.org/',
      'https://openmaptiles.org/',
      'https://www.openstreetmap.org/copyright',
    ]);
    const sheet = screen.getByTestId('explore.map-attribution-sheet');
    expect(sheet.textContent).toContain('Map data');
    expect(credits.every((credit) => sheet.contains(credit))).toBe(true);
  });

  it('the theme reloads the style', () => {
    draw({}, { theme: 'dark' });
    expect(lastProps().styleUrl.endsWith('style-dark.json?v=t0abcdef0001')).toBe(true);
  });

  it('a press on a pin selects the place', async () => {
    const onSelectionChange = vi.fn();
    draw({ onSelectionChange });
    ready();
    mapFake.scriptCamera(CAMERA);
    const pressed = pin(1030, -80);
    await settle(() => {
      mapFake.emitPress(hitOn([pressed, district(7, 'Fixture District 7')], [-80.01, 35.5]));
    });

    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'place',
        tileId: 1030,
        point: [-80, 35.5],
        officeCount: 1,
        officeSlug: 'fixture-office-1030',
        topType: 'city-council',
      }),
      'press',
    );
    const [fly] = callsOf('flyTo');
    expect(fly?.target).toEqual({ center: [-80, 35.5], zoom: 9 });
    expect(fly?.opts.durationMs).toBe(240);
    const queries = callsOf('queryRenderedFeatures');
    expect(queries.map((query) => [query.at, query.layerIds])).toEqual([
      ['viewport', ['cr-pins-hit']],
    ]);
    // The ring is asked for after the camera has been told to move.
    expect(mapFake.calls.findIndex((call) => call.op === 'queryRenderedFeatures')).toBeGreaterThan(
      mapFake.calls.findIndex((call) => call.op === 'flyTo'),
    );
    expect(hapticsFake.calls).toEqual([{ method: 'selection' }]);
  });

  it('a press on a bubble expands', async () => {
    const onSelectionChange = vi.fn();
    draw({ onSelectionChange });
    ready();
    await settle(() => {
      mapFake.emitPress(hitOn([BUBBLE], [-80.2, 35.4]));
    });
    const [fly] = callsOf('flyTo');
    expect(fly?.target).toEqual({ center: [-80.2, 35.4], zoom: 9 });
    expect(fly?.opts.durationMs).toBe(300);
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('a press on nothing clears', async () => {
    const onSelectionChange = vi.fn();
    const drawn = draw({ onSelectionChange });
    ready();
    await settle(() => {
      mapFake.emitPress(hitOn([], [-80, 35]));
    });
    expect(onSelectionChange).not.toHaveBeenCalled();

    drawn.redraw({ selection: DISTRICT });
    await settle(() => {
      mapFake.emitPress(hitOn([], [-80, 35]));
    });
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenCalledWith(null, 'clear');
  });

  it('a press on a district fits it and sets its name where the camera went', async () => {
    const onSelectionChange = vi.fn();
    const drawn = draw({ onSelectionChange });
    ready();
    mapFake.scriptCamera(CAMERA);
    await settle(() => {
      mapFake.emitPress(hitOn([district(7, 'Fixture District 7')], [-80.1, 35.3]));
    });
    const [fit] = callsOf('fitBounds');
    expect(fit?.bounds).toEqual([-80.5, 35.2, -79.5, 35.8]);
    expect(fit?.opts.maxZoom).toBe(14);
    expect(fit?.opts.durationMs).toBe(240);
    expect(onSelectionChange).toHaveBeenCalledWith(DISTRICT, 'press');
    expect(callsOf('queryRenderedFeatures').at(-1)?.layerIds).toEqual(['cr-federal-fill-a']);

    drawn.redraw({ selection: DISTRICT });
    const label = lastProps().geojson['cr-overlay']?.features.find(
      (feature) => feature.properties['kind'] === 'label',
    );
    expect(label?.properties['label']).toBe('Fixture District 7');
    expect(label?.geometry).toEqual({ type: 'Point', coordinates: [-80, 35.5] });
  });

  it('the marker', () => {
    draw({ selection: PLACE });
    expect(mapFake.markers()).toEqual([
      { testID: 'explore.map-selected-pin', coordinate: [-80, 35.5], anchor: 'center' },
    ]);
    const marker = screen.getByTestId('explore.map-selected-pin');
    expect(screen.getByTestId('explore.map').contains(marker)).toBe(true);
    // One size up from a medium pin, with its ring: the drawing, and the office glyph over it.
    expect(marker.querySelectorAll('svg')).toHaveLength(2);
    expect(marker.querySelector('svg')?.getAttribute('width')).toBe('48.5');
  });

  it('keyboard', async () => {
    const onSelectionChange = vi.fn();
    const drawn = draw({ onSelectionChange });
    ready();
    expect(screen.queryByTestId('explore.map-centre')).toBeNull();

    act(() => {
      mapFake.emitFocus({ focused: true, keyboard: true });
    });
    expect(screen.queryByTestId('explore.map-centre')).not.toBeNull();
    expect(screen.queryByTestId('explore.map-focus-ring')).not.toBeNull();

    act(() => {
      mapFake.emitFocus({ focused: true, keyboard: false });
    });
    expect(screen.queryByTestId('explore.map-centre')).toBeNull();
    expect(screen.queryByTestId('explore.map-focus-ring')).toBeNull();

    mapFake.scriptCamera(CAMERA);
    mapFake.scriptFeatures([district(7, 'Fixture District 7')]);
    await settle(() => {
      mapFake.emitKeyCommand('select');
    });
    const [query] = callsOf('queryRenderedFeatures');
    expect(query?.at).toBe('center');
    expect(query?.layerIds).toEqual(interactiveLayerIds('federal'));
    expect(onSelectionChange).toHaveBeenCalledWith(DISTRICT, 'key');

    onSelectionChange.mockClear();
    act(() => {
      mapFake.emitKeyCommand('clear');
    });
    expect(onSelectionChange).not.toHaveBeenCalled();
    drawn.redraw({ selection: DISTRICT });
    act(() => {
      mapFake.emitKeyCommand('clear');
    });
    expect(onSelectionChange).toHaveBeenCalledWith(null, 'clear');
  });

  it('hover and highlight', () => {
    vi.useFakeTimers();
    try {
      const drawn = draw();
      ready();
      const target = (id: number): object => ({
        sourceId: 'cr-districts-federal',
        sourceLayer: 'districts',
        id,
      });

      act(() => {
        mapFake.emitHover(hitOn([district(7, 'Fixture District 7')], [-80, 35.5]));
      });
      expect(callsOf('setFeatureState')).toEqual([
        { op: 'setFeatureState', target: target(7), state: { hover: true } },
      ]);
      expect(screen.queryByTestId('explore.map-tooltip')).toBeNull();
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(screen.getByTestId('explore.map-tooltip').textContent).toBe(
        'Fixture District 7, 4 offices',
      );

      act(() => {
        mapFake.emitHover(hitOn([district(8, 'Fixture District 8')], [-80, 35.5]));
      });
      expect(callsOf('removeFeatureState')).toEqual([
        { op: 'removeFeatureState', target: target(7), key: 'hover' },
      ]);
      expect(callsOf('setFeatureState').at(-1)?.target).toEqual(target(8));
      expect(screen.queryByTestId('explore.map-tooltip')).toBeNull();

      act(() => {
        mapFake.emitHover(null);
      });
      expect(callsOf('removeFeatureState').at(-1)?.target).toEqual(target(8));
      expect(callsOf('setFeatureState')).toHaveLength(2);

      // A list row's district of another level is not on the map; one of the shown level is.
      drawn.redraw({ highlight: { tileId: 21, level: 'state' } });
      expect(callsOf('setFeatureState')).toHaveLength(2);
      drawn.redraw({ highlight: { tileId: 22, level: 'federal' } });
      expect(callsOf('setFeatureState').at(-1)?.target).toEqual(target(22));
      expect(callsOf('setFeatureState')).toHaveLength(3);

      // A style reload clears every feature state: the highlight is set again.
      ready();
      expect(callsOf('setFeatureState')).toHaveLength(4);
      expect(callsOf('setFeatureState').at(-1)?.target).toEqual(target(22));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a pin under the pointer is named by its office, and several by their count', () => {
    vi.useFakeTimers();
    try {
      draw();
      ready();
      act(() => {
        mapFake.emitHover(hitOn([pin(1030, -80)], [-80, 35.5]));
        vi.advanceTimersByTime(500);
      });
      expect(screen.getByTestId('explore.map-tooltip').textContent).toBe(
        'Fixture council seat 1030',
      );
      act(() => {
        mapFake.emitHover(hitOn([BUBBLE], [-80.2, 35.4]));
        vi.advanceTimersByTime(500);
      });
      expect(screen.getByTestId('explore.map-tooltip').textContent).toBe('40 offices');
    } finally {
      vi.useRealTimers();
    }
  });

  it('states', () => {
    const onStateChange = vi.fn();
    const onRetry = vi.fn();
    const drawn = draw({ onStateChange, onRetry, coverage: FIXTURE_COVERAGE_TWO });
    const disabled = (testID: string): string | null =>
      screen.getByTestId(testID).getAttribute('aria-disabled');

    expect(screen.queryByTestId('explore.map-loading')).not.toBeNull();
    expect(disabled('explore.map-near-me')).toBe('true');
    expect(disabled('explore.map-jump')).toBe('true');
    expect(disabled('explore.map-legend-title')).toBe('true');
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();

    ready();
    expect(onStateChange).toHaveBeenLastCalledWith('ready');
    expect(screen.queryByTestId('explore.map-loading')).toBeNull();
    expect(disabled('explore.map-near-me')).not.toBe('true');
    expect(disabled('explore.map-jump')).not.toBe('true');
    expect(disabled('explore.map-legend-title')).not.toBe('true');

    act(() => {
      mapFake.emitStatus({ kind: 'error', code: 'map.style_failed' });
    });
    expect(onStateChange).toHaveBeenLastCalledWith('error');
    expect(screen.queryByTestId('explore.map-loading')).not.toBeNull();
    expect(screen.getByTestId('explore.map-notice').textContent).toContain("The map didn't load.");
    const mounts = mapFake.mountCount();
    fireEvent.click(screen.getByTestId('explore.map-retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(mapFake.mountCount()).toBe(mounts + 1);
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();

    drawn.redraw({ onStateChange, onRetry, coverage: FIXTURE_COVERAGE_TWO, isOffline: true });
    expect(screen.getByTestId('explore.map-notice').textContent).toBe(
      'No connection. The map loads when you are back online.',
    );
    expect(screen.queryByTestId('explore.map-retry')).toBeNull();
  });

  it('draws nothing without WebGL2 and says so', () => {
    const onStateChange = vi.fn();
    draw({ onStateChange });
    act(() => {
      mapFake.emitStatus({ kind: 'error', code: 'map.webgl_unavailable' });
    });
    expect(onStateChange).toHaveBeenLastCalledWith('unsupported');
    expect(screen.queryByTestId('explore.map')).toBeNull();
    expect(screen.queryByTestId('explore.level')).toBeNull();
    expect(screen.queryByTestId('explore.map-legend')).toBeNull();
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();
  });

  it('asks for a closer view below the level’s first zoom', async () => {
    mapFake.scriptCamera({ ...CAMERA, zoom: 9 });
    draw({ level: 'local' });
    await settle(ready);
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 4 });
    });
    expect(screen.getByTestId('explore.map-notice').getAttribute('aria-label')).toBe(
      'Zoom to offices',
    );
    mapFake.scriptCamera({ ...CAMERA, zoom: 4 });
    await settle(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Zoom to offices' }));
    });
    expect(callsOf('flyTo').at(-1)?.target).toEqual({ center: CAMERA.center, zoom: 8 });
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 8 });
    });
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();
  });

  it('asks for a closer view of the view it opened on, before any move', async () => {
    // The surface reports its camera only when a move ends: the opening view is read once.
    mapFake.scriptCamera({ ...CAMERA, zoom: 4 });
    draw({ level: 'local' });
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();
    await settle(ready);
    expect(screen.getByTestId('explore.map-notice').getAttribute('aria-label')).toBe(
      'Zoom to offices',
    );
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 8 });
    });
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();
  });

  it('keeps the zoom of a move that ended while the opening view was being read', async () => {
    mapFake.scriptCamera({ ...CAMERA, zoom: 4 });
    draw({ level: 'local' });
    await settle(() => {
      mapFake.emitStatus({ kind: 'ready', styleErrors: 0 });
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 9 });
    });
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();
  });

  it('reports the viewport at camera idle, at most once every 250 ms', () => {
    vi.useFakeTimers();
    try {
      const onViewportChange = vi.fn();
      draw({ onViewportChange });
      ready();
      act(() => {
        mapFake.emitCameraIdle({ ...CAMERA, zoom: 8 });
        mapFake.emitCameraIdle(CAMERA);
        vi.advanceTimersByTime(250);
      });
      expect(onViewportChange).toHaveBeenCalledTimes(1);
      expect(onViewportChange).toHaveBeenCalledWith({
        bounds: CAMERA.bounds,
        zoom: 9,
        area: 'lower48',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('controls', () => {
    const onLevelChange = vi.fn();
    const onNearMe = vi.fn();
    const drawn = draw({ onLevelChange, onNearMe });
    ready();

    fireEvent.click(screen.getByTestId('explore.level-county'));
    expect(onLevelChange).toHaveBeenCalledWith('county');
    fireEvent.click(screen.getByTestId('explore.map-near-me'));
    expect(onNearMe).toHaveBeenCalledTimes(1);

    // One covered region is not a choice; a phone has no zoom buttons.
    expect(screen.queryByTestId('explore.map-jump')).toBeNull();
    expect(screen.queryByTestId('explore.map-zoom-in')).toBeNull();

    drawn.redraw({ onLevelChange, onNearMe, coverage: FIXTURE_COVERAGE_TWO });
    fireEvent.click(screen.getByTestId('explore.map-jump'));
    expect(screen.getByTestId('explore.map-jump-lower48').textContent).toBe('Lower 48');
    fireEvent.click(screen.getByTestId('explore.map-jump-hawaii'));
    expect(lastProps().maxBounds).toEqual(REGIONS.hawaii.max);
    const [fit] = callsOf('fitBounds');
    expect(fit?.bounds).toEqual(REGIONS.hawaii.fit);
    expect(fit?.opts.durationMs).toBe(0);
    // The cut comes after the surface was given the new region's box.
    expect(screen.getByTestId('explore.map-jump').textContent).toBe('Hawaii');
  });

  it('gives the surface the clamped box in Alaska', () => {
    draw({ coverage: { states: ['ZZ'], areas: ['lower48', 'alaska'] } });
    ready();
    fireEvent.click(screen.getByTestId('explore.map-jump'));
    fireEvent.click(screen.getByTestId('explore.map-jump-alaska'));
    expect(lastProps().maxBounds).toEqual(ALASKA_MAX_CLAMPED);
    const [fit] = callsOf('fitBounds');
    expect(fit?.bounds).toEqual(REGIONS.alaska.fit);
  });

  it('offers zoom buttons where the surface has a pointer and room', async () => {
    draw({}, { size: DESKTOP });
    ready();
    mapFake.scriptCamera(CAMERA);
    await settle(() => {
      fireEvent.click(screen.getByTestId('explore.map-zoom-in'));
    });
    await settle(() => {
      fireEvent.click(screen.getByTestId('explore.map-zoom-out'));
    });
    expect(callsOf('flyTo').map((fly) => [fly.target.zoom, fly.opts.durationMs])).toEqual([
      [10, 180],
      [8, 180],
    ]);
    // "Near me" carries its words beside the icon here.
    expect(screen.getByTestId('explore.map-near-me').textContent).toBe('Near me');
  });

  it('offers no zoom buttons at the expanded breakpoint without a pointer', () => {
    mapFake.setSupport({ hover: false, keyboard: false });
    draw({}, { size: DESKTOP });
    expect(screen.queryByTestId('explore.map-zoom-in')).toBeNull();
  });

  it('camera requests run once per seq', () => {
    const drawn = draw({ coverage: FIXTURE_COVERAGE_TWO });
    drawn.redraw({
      coverage: FIXTURE_COVERAGE_TWO,
      cameraRequest: { seq: 1, kind: 'point', point: [-80, 35.5], zoom: 11 },
    });
    // A surface that has shown no style yet takes no move: the request waits for it.
    expect(callsOf('flyTo')).toHaveLength(0);
    ready();
    const flights = callsOf('flyTo');
    expect(flights).toHaveLength(1);
    expect(flights[0]?.target).toEqual({ center: [-80, 35.5], zoom: 11 });
    expect(flights[0]?.opts.durationMs).toBe(1200);

    drawn.redraw({
      coverage: FIXTURE_COVERAGE_TWO,
      cameraRequest: { seq: 1, kind: 'point', point: [-80, 35.5], zoom: 11 },
    });
    expect(callsOf('flyTo')).toHaveLength(1);

    // The mid Atlantic is in no region.
    drawn.redraw({
      coverage: FIXTURE_COVERAGE_TWO,
      cameraRequest: { seq: 2, kind: 'point', point: [-40, 30], zoom: 11 },
    });
    expect(
      mapFake.calls.filter((call) => call.op === 'flyTo' || call.op === 'jumpTo'),
    ).toHaveLength(1);

    drawn.redraw({
      coverage: FIXTURE_COVERAGE_TWO,
      cameraRequest: { seq: 3, kind: 'point', point: [-157.8, 21.3], zoom: 11 },
    });
    expect(lastProps().maxBounds).toEqual(REGIONS.hawaii.max);
    expect(callsOf('jumpTo')).toEqual([
      { op: 'jumpTo', target: { center: [-157.8, 21.3], zoom: 11 } },
    ]);
    expect(callsOf('flyTo')).toHaveLength(1);
  });

  it('level change clears', () => {
    const onSelectionChange = vi.fn();
    const drawn = draw({ onSelectionChange, selection: DISTRICT });
    ready();
    expect(onSelectionChange).not.toHaveBeenCalled();
    drawn.redraw({ onSelectionChange, selection: DISTRICT, level: 'state' });
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenCalledWith(null, 'clear');
    expect(lastProps().interactiveLayerIds).toEqual(interactiveLayerIds('state'));
  });

  it('keeps a selection that arrives with its level', () => {
    const onSelectionChange = vi.fn();
    const drawn = draw({ onSelectionChange });
    ready();
    drawn.redraw({
      onSelectionChange,
      level: 'state',
      selection: { ...DISTRICT, level: 'state' },
    });
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('reduced motion', async () => {
    function Probe({ reduced }: { reduced: boolean }): JSX.Element {
      return (
        <ReducedMotionOverride value={reduced}>
          <OfficeMap {...officeMapProps()} />
        </ReducedMotionOverride>
      );
    }
    setViewport(PHONE[0], PHONE[1]);
    const view = renderWithProviders(<Probe reduced={false} />);
    layOut(view.container, PHONE);
    expect(mapFake.mountCount()).toBe(1);

    // The surface is mounted again under another key, so its layers take the other transitions.
    view.rerender(<Probe reduced={true} />);
    expect(mapFake.mountCount()).toBe(2);
    ready();
    mapFake.scriptCamera(CAMERA);
    await settle(() => {
      mapFake.emitPress(hitOn([pin(1030, -80)], [-80, 35.5]));
    });
    expect(callsOf('flyTo')[0]?.opts.durationMs).toBe(0);
  });

  it('your districts', () => {
    draw({ level: 'local', viewerDistricts: FIXTURE_VIEWER_DISTRICTS });
    const you = lastProps().geojson['cr-overlay']?.features.filter(
      (feature) => feature.properties['kind'] === 'you',
    );
    expect(you).toHaveLength(1);
    expect(you?.[0]?.properties['label']).toBe('You');
  });

  it('draws no You tag on a level the viewer has no district of', () => {
    draw({ level: 'federal', viewerDistricts: FIXTURE_VIEWER_DISTRICTS });
    expect(lastProps().geojson['cr-overlay']?.features).toEqual([]);
  });

  it('the status line', () => {
    draw();
    expect(screen.getByTestId('explore.map-status').textContent).toBe('loading 0');
    ready(0);
    expect(screen.getByTestId('explore.map-status').textContent).toBe('ready 0');
    ready(2);
    expect(screen.getByTestId('explore.map-status').textContent).toBe('ready 2');
  });

  it('has labels and roles', () => {
    draw({ coverage: FIXTURE_COVERAGE_TWO }, { size: DESKTOP });
    ready();
    const named = (testID: string): [string | null, string | null] => {
      const element = screen.getByTestId(testID);
      return [element.getAttribute('role'), element.getAttribute('aria-label')];
    };
    expect(named('explore.level')).toEqual(['radiogroup', 'District level']);
    expect(named('explore.level-local')).toEqual(['radio', 'Local']);
    expect(named('explore.level-county')).toEqual(['radio', 'County']);
    expect(named('explore.level-state')).toEqual(['radio', 'State']);
    expect(named('explore.level-federal')).toEqual(['radio', 'Federal']);
    expect(screen.getByTestId('explore.level-federal').getAttribute('aria-checked')).toBe('true');
    expect(named('explore.map-near-me')).toEqual(['button', 'Near me']);
    expect(named('explore.map-jump')).toEqual(['button', 'Jump to a region']);
    expect(named('explore.map-zoom-in')).toEqual(['button', 'Zoom in']);
    expect(named('explore.map-zoom-out')).toEqual(['button', 'Zoom out']);
    expect(named('explore.map-legend-title')).toEqual(['button', 'Opportunity for any issue']);
    expect(named('explore.map-legend')).toEqual([
      'group',
      'Opportunity for any issue Five steps, from under 5 to 50 or more out of 100.',
    ]);
    for (const element of document.querySelectorAll('[data-testid]')) {
      expect(element.getAttribute('data-testid')).toMatch(TEST_ID);
    }
    // The hint a screen reader reads after the map, where the map takes keys.
    expect(document.body.textContent).toContain('Arrow keys move the map.');
  });

  it('the handle', async () => {
    const onSelectionChange = vi.fn();
    const handle = createRef<OfficeMapHandle>();
    draw({ onSelectionChange, ref: handle });
    ready();
    expect(handle.current?.selectNeighbor('next')).toBe(false);

    mapFake.scriptCamera(CAMERA);
    // In view: the pressed pin, one near it and one further away.
    mapFake.scriptFeatures([pin(1032, -79), pin(1030, -80), pin(1031, -79.9)]);
    await settle(() => {
      mapFake.emitPress(hitOn([pin(1030, -80)], [-80, 35.5]));
    });
    onSelectionChange.mockClear();

    let stepped = false;
    await settle(() => {
      stepped = handle.current?.selectNeighbor('next') ?? false;
    });
    expect(stepped).toBe(true);
    expect(onSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'place', tileId: 1031 }),
      'neighbor',
    );
    expect(callsOf('flyTo').at(-1)?.target.center).toEqual([-79.9, 35.5]);
    // A step asks for no new ring.
    expect(callsOf('queryRenderedFeatures')).toHaveLength(1);

    await settle(() => {
      stepped = handle.current?.selectNeighbor('next') ?? false;
    });
    expect(stepped).toBe(true);
    expect(onSelectionChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ tileId: 1032 }),
      'neighbor',
    );
    expect(handle.current?.selectNeighbor('next')).toBe(false);

    await expect(handle.current?.getViewport()).resolves.toEqual({
      bounds: CAMERA.bounds,
      zoom: 9,
      area: 'lower48',
    });
  });
});

describe('OfficeMap, mounted again', () => {
  const HOME: LngLatBounds = [-79.02, 35.86, -78.7, 36.24];
  /** Where the camera request of these cases ends. */
  const ASKED: LngLatBounds = [-82, 35, -81, 36];

  /** The part of Explore that outlives the map: the last view and the open request. */
  function Explore({ shown, asks = false }: { shown: boolean; asks?: boolean }): JSX.Element {
    const [viewport, setViewportSeen] = useState<OfficeMapProps['sessionViewport']>(null);
    const [request, setRequest] = useState<OfficeMapProps['cameraRequest']>(
      asks ? { seq: 1, kind: 'bounds', bounds: ASKED, maxZoom: 14 } : null,
    );
    const props = officeMapProps({
      homeBounds: HOME,
      sessionViewport: viewport,
      cameraRequest: request,
      onViewportChange: setViewportSeen,
      onCameraRequestEnd: (seq) => {
        setRequest((current) => (current?.seq === seq ? null : current));
      },
    });
    return shown ? <OfficeMap {...props} /> : <></>;
  }

  async function open(container: HTMLElement): Promise<MapCamera> {
    layOut(container, PHONE);
    const camera = surfaceCamera(PHONE);
    mapFake.scriptCamera(camera);
    await settle(ready);
    return camera;
  }

  it('shows the view it was left at, however many times it is left', async () => {
    setViewport(PHONE[0], PHONE[1]);
    const view = renderWithProviders(<Explore shown={true} />);
    const first = await open(view.container);
    act(() => {
      mapFake.emitCameraIdle(first);
    });
    for (let turn = 0; turn < 5; turn += 1) {
      view.rerender(<Explore shown={false} />);
      view.rerender(<Explore shown={true} />);
      const again = await open(view.container);
      expect(again.zoom).toBeCloseTo(first.zoom, 9);
      expect(again.center[0]).toBeCloseTo(first.center[0], 9);
      expect(again.center[1]).toBeCloseTo(first.center[1], 9);
      act(() => {
        mapFake.emitCameraIdle(again);
      });
    }
    expect(mapFake.mountCount()).toBe(6);
  });

  it('makes a camera request once, and again only when the map was left before the move ended', async () => {
    setViewport(PHONE[0], PHONE[1]);
    const view = renderWithProviders(<Explore shown={true} asks={true} />);
    await open(view.container);
    expect(callsOf('fitBounds').map((call) => call.bounds)).toEqual([ASKED]);

    view.rerender(<Explore shown={false} asks={true} />);
    view.rerender(<Explore shown={true} asks={true} />);
    await open(view.container);
    expect(callsOf('fitBounds').map((call) => call.bounds)).toEqual([ASKED, ASKED]);

    act(() => {
      mapFake.emitCameraIdle(CAMERA);
    });
    view.rerender(<Explore shown={false} asks={true} />);
    view.rerender(<Explore shown={true} asks={true} />);
    const again = await open(view.container);
    expect(callsOf('fitBounds')).toHaveLength(2);
    expect(again.zoom).toBeCloseTo(CAMERA.zoom, 9);
  });
});

describe('OfficeMap, the first open', () => {
  /** The fixture city's box: a home area in the lower 48. */
  const HOME: LngLatBounds = mercatorBoundsToLngLat([-8_910_000, 4_225_000, -8_890_000, 4_245_000]);
  /** The camera the surface opens on: the whole region. */
  const C0: MapCamera = { center: [-98.5, 39.5], zoom: 3, bounds: [-124.9, 24.4, -66.9, 49.4] };
  /** A fixture camera over the home area, where the flight ends. */
  const C1: MapCamera = { center: [-79.95, 35.5], zoom: 11, bounds: [-80.2, 35.3, -79.7, 35.7] };
  const NO_VIEWER = ['==', ['id'], -1];
  /** The viewer filter over the fixture's two exact local districts. */
  const VIEWER = ['match', ['id'], 101, true, 102, true, false];
  const TIMERS = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const;

  function firstOpen(overrides: Partial<OfficeMapProps> = {}): Partial<OfficeMapProps> {
    return {
      level: 'local',
      viewerDistricts: FIXTURE_VIEWER_DISTRICTS,
      homeBounds: HOME,
      firstOpenSequence: true,
      ...overrides,
    };
  }

  function layerOf(id: string): MapLayerSpec {
    const layer = lastProps().layers.find((each) => each.id === id);
    if (layer === undefined) throw new Error(`no layer ${id}`);
    return layer;
  }

  function localDistrict(id: number): MapFeature {
    return {
      layerId: 'cr-local-fill-a',
      sourceId: 'cr-districts-local',
      id,
      properties: {
        district_id: `d_fixture_district_${String(id)}`,
        name: `Fixture Ward ${String(id)}`,
        n: 2,
      },
      point: null,
      bounds: [-80.0, 35.45, -79.9, 35.55],
    };
  }

  function idle(camera: MapCamera): void {
    act(() => {
      mapFake.emitCameraIdle(camera);
    });
  }

  function pass(ms: number): void {
    act(() => {
      vi.advanceTimersByTime(ms);
    });
  }

  /** A case under the fake clock; the real one comes back whatever the case does. */
  async function timed(run: () => Promise<void>): Promise<void> {
    vi.useFakeTimers({ toFake: [...TIMERS] });
    try {
      await run();
    } finally {
      vi.useRealTimers();
    }
  }

  beforeEach(() => {
    mapFake.scriptCamera(C0);
  });

  it('first open creates the surface on the region’s fit box with nothing drawn', () => {
    draw(firstOpen());
    expect(lastProps().initialBounds).toEqual(REGIONS.lower48.fit);
    expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(0);
    expect(layerOf('cr-local-fill-a').layout['visibility']).toBe('visible');
    expect(layerOf('cr-local-line').paint['line-opacity']).toBe(0);
    expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(0);
    expect(layerOf('cr-bubbles-0-disc').paint['circle-opacity']).toBe(0);
    expect(layerOf('cr-local-you-line').filter).toEqual(NO_VIEWER);
    expect(
      lastProps().geojson['cr-overlay']?.features.filter(
        (feature) => feature.properties['kind'] === 'you',
      ),
    ).toEqual([]);
    expect(lastProps().layerIds).toEqual(dataLayerIds(true));
    expect(callsOf('fitBounds')).toEqual([]);
  });

  it('first open flies to the home area when the surface is ready', async () => {
    draw(firstOpen());
    await settle(ready);
    const fits = callsOf('fitBounds');
    expect(fits).toHaveLength(1);
    expect(fits[0]?.bounds).toEqual(HOME);
    expect(fits[0]?.opts).toEqual({
      durationMs: 1200,
      maxZoom: 12,
      padding: lastProps().initialPadding,
    });
    expect(callsOf('flyTo')).toEqual([]);
    expect(callsOf('jumpTo')).toEqual([]);

    // A style that loads again during the flight starts no second one.
    await settle(ready);
    expect(callsOf('fitBounds')).toHaveLength(1);
  });

  it('first open shows the districts at the idle and the pins after them', async () => {
    await timed(async () => {
      draw(firstOpen());
      await settle(ready);
      // The opening camera's own idle, arriving late, draws nothing.
      idle(C0);
      expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(0);
      expect(layerOf('cr-local-you-line').filter).toEqual(NO_VIEWER);

      idle(C1);
      expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(1);
      expect(layerOf('cr-local-fill-b').paint['fill-opacity']).toBe(0);
      expect(layerOf('cr-local-line').paint['line-opacity']).toBe(1);
      expect(layerOf('cr-local-you-line').filter).toEqual(VIEWER);
      expect(
        lastProps().geojson['cr-overlay']?.features.filter(
          (feature) => feature.properties['kind'] === 'you',
        ),
      ).toHaveLength(1);
      expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(0);

      pass(299);
      expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(0);
      pass(1);
      expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);
      expect(layerOf('cr-bubbles-0-disc').paint['circle-opacity']).toBe(1);
    });
  });

  it('first open shows the districts without an idle, when the flight cannot move', async () => {
    await timed(async () => {
      draw(firstOpen());
      await settle(ready);
      pass(1499);
      expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(0);
      pass(1);
      expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(1);
      pass(300);
      expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);
    });
  });

  it('idles before the flight are not reported as viewports', async () => {
    await timed(async () => {
      const onViewportChange = vi.fn();
      draw(firstOpen({ onViewportChange }));
      idle(C0);
      pass(250);
      expect(onViewportChange).not.toHaveBeenCalled();

      await settle(ready);
      // Nor is the stale idle of the opening camera.
      idle(C0);
      pass(250);
      expect(onViewportChange).not.toHaveBeenCalled();

      idle(C1);
      pass(250);
      expect(onViewportChange).toHaveBeenCalledTimes(1);
      expect(onViewportChange).toHaveBeenCalledWith({
        bounds: C1.bounds,
        zoom: 11,
        area: 'lower48',
      });
    });
  });

  it('a press during the flight still selects', async () => {
    const onSelectionChange = vi.fn();
    draw(firstOpen({ onSelectionChange }));
    await settle(ready);
    expect(callsOf('fitBounds')).toHaveLength(1);
    await settle(() => {
      mapFake.emitPress(hitOn([localDistrict(7)], [-79.95, 35.5]));
    });
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'district', tileId: 7, level: 'local' }),
      'press',
    );
    // The selection's own camera move takes the flight's place, so its idle counts wherever it ends.
    expect(
      mapFake.calls.filter((call) => call.op === 'fitBounds' || call.op === 'flyTo'),
    ).toHaveLength(2);
    idle(C0);
    expect(layerOf('cr-local-line').paint['line-opacity']).toBe(1);
  });

  it('hover waits for the districts', async () => {
    draw(firstOpen());
    await settle(ready);
    act(() => {
      mapFake.emitHover(hitOn([localDistrict(7)], [-79.95, 35.5]));
    });
    expect(callsOf('setFeatureState')).toEqual([]);

    // Hover resumes with the next pointer move, not with the idle.
    idle(C1);
    expect(callsOf('setFeatureState')).toEqual([]);
    act(() => {
      mapFake.emitHover(hitOn([localDistrict(7)], [-79.95, 35.5]));
    });
    expect(callsOf('setFeatureState')).toEqual([
      {
        op: 'setFeatureState',
        target: { sourceId: 'cr-districts-local', sourceLayer: 'districts', id: 7 },
        state: { hover: true },
      },
    ]);
  });

  it('the highlight of a list row is applied once the districts are drawn', async () => {
    draw(firstOpen({ highlight: { tileId: 101, level: 'local' } }));
    await settle(ready);
    expect(callsOf('setFeatureState')).toEqual([]);
    idle(C1);
    expect(callsOf('setFeatureState')).toEqual([
      {
        op: 'setFeatureState',
        target: { sourceId: 'cr-districts-local', sourceLayer: 'districts', id: 101 },
        state: { hover: true },
      },
    ]);
  });

  it('asks for no closer view before the districts are drawn', async () => {
    draw(firstOpen());
    // The whole region is below the local level's first zoom.
    await settle(ready);
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();
    idle({ ...C1, zoom: 4 });
    expect(screen.getByTestId('explore.map-notice').getAttribute('aria-label')).toBe(
      'Zoom to offices',
    );
  });

  it('the map reports loading when it mounts', () => {
    const onStateChange = vi.fn();
    const drawn = draw({ onStateChange });
    expect(onStateChange).toHaveBeenCalledTimes(1);
    expect(onStateChange).toHaveBeenCalledWith('loading');

    // Once per mount, whatever the callback's identity.
    const next = vi.fn();
    drawn.redraw({ onStateChange: next });
    expect(next).not.toHaveBeenCalled();
  });

  it('a remount after the sequence starts at the last camera', async () => {
    const props = officeMapProps(firstOpen());
    function Probe({ reduced }: { reduced: boolean }): JSX.Element {
      return (
        <ReducedMotionOverride value={reduced}>
          <OfficeMap {...props} />
        </ReducedMotionOverride>
      );
    }
    setViewport(PHONE[0], PHONE[1]);
    const view = renderWithProviders(<Probe reduced={false} />);
    layOut(view.container, PHONE);
    expect(lastProps().initialBounds).toEqual(REGIONS.lower48.fit);
    await settle(ready);
    idle(C1);

    view.rerender(<Probe reduced={true} />);
    expect(mapFake.mountCount()).toBe(2);
    const again = surfaceCamera(PHONE);
    expect(again.zoom).toBeCloseTo(C1.zoom, 9);
    expect(again.center[0]).toBeCloseTo(C1.center[0], 9);
    expect(again.center[1]).toBeCloseTo(C1.center[1], 2);
    expect(lastProps().initialBounds).not.toEqual(REGIONS.lower48.fit);
    // The sequence is over: everything is drawn, and the new surface gets no flight.
    expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(1);
    expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);
    await settle(ready);
    expect(callsOf('fitBounds')).toHaveLength(1);
  });

  it('reduced motion turned on before the surface is ready jumps to the home area', async () => {
    const props = officeMapProps(firstOpen());
    function Probe({ reduced }: { reduced: boolean }): JSX.Element {
      return (
        <ReducedMotionOverride value={reduced}>
          <OfficeMap {...props} />
        </ReducedMotionOverride>
      );
    }
    setViewport(PHONE[0], PHONE[1]);
    const view = renderWithProviders(<Probe reduced={false} />);
    layOut(view.container, PHONE);

    view.rerender(<Probe reduced={true} />);
    expect(mapFake.mountCount()).toBe(2);
    // No idle has counted yet: the new surface opens on the home area, never on the region's box again.
    expect(lastProps().initialBounds).toEqual(
      boundsAtMaxZoom(HOME, { width: PHONE[0], height: PHONE[1] }, lastProps().initialPadding, 12),
    );
    expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(1);
    expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);

    await settle(ready);
    const fits = callsOf('fitBounds');
    expect(fits).toHaveLength(1);
    expect(fits[0]?.bounds).toEqual(HOME);
    expect(fits[0]?.opts.durationMs).toBe(0);
    expect(fits[0]?.opts.maxZoom).toBe(12);
    await settle(ready);
    expect(callsOf('fitBounds')).toHaveLength(1);
  });

  it('no first open under reduced motion', async () => {
    draw(firstOpen(), { reducedMotion: true });
    expect(lastProps().initialBounds).toEqual(
      boundsAtMaxZoom(HOME, { width: PHONE[0], height: PHONE[1] }, lastProps().initialPadding, 12),
    );
    expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(1);
    expect(layerOf('cr-local-line').paint['line-opacity']).toBe(1);
    expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);
    expect(layerOf('cr-local-you-line').filter).toEqual(VIEWER);
    await settle(ready);
    expect(callsOf('fitBounds')).toEqual([]);
    expect(callsOf('flyTo')).toEqual([]);
  });

  it('no first open when it is not asked for', async () => {
    const onViewportChange = vi.fn();
    draw(firstOpen({ firstOpenSequence: false, onViewportChange }));
    expect(lastProps().initialBounds).toEqual(
      boundsAtMaxZoom(HOME, { width: PHONE[0], height: PHONE[1] }, lastProps().initialPadding, 12),
    );
    expect(layerOf('cr-local-fill-a').paint['fill-opacity']).toBe(1);
    expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);
    await settle(ready);
    expect(callsOf('fitBounds')).toEqual([]);
  });
});
