import {
  ALASKA_MAX_CLAMPED,
  MAP_WEB_CSS,
  REGIONS,
  lngLatToMercator,
  mercatorBoundsToLngLat,
} from '@citizenrun/shared';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createRef, useState } from 'react';
import type { JSX } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { LngLatBounds, MapCamera, MapFeature, MapHit, MapLayerSpec } from '@/platform/map';
import { hapticsFake } from '@/test/platform/haptics';
import { mapFake } from '@/test/platform/map';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { resetRouterMock } from '@/test/router-mock';
import { motion, ReducedMotionOverride } from '@/ui/motion';

import { RENT_PAID } from './__fixtures__/layer-states.fixtures';
import {
  FIXTURE_COVERAGE_TWO,
  FIXTURE_MAP_META,
  FIXTURE_MAP_META_OLD,
  levelFilter,
  officeMapProps,
} from './__fixtures__/office-map.fixtures';
import { isWholeIn, regionMaxBounds } from './camera';
import { boundsAtMaxZoom } from './home-bounds';
import { dataLayerIds, interactiveLayerIds } from './layers';
import { OfficeMap } from './office-map';
import type {
  MapCameraRequest,
  MapSelection,
  MapViewport,
  OfficeMapHandle,
  OfficeMapProps,
} from './office-map.types';
import { resetPlaceHint } from './place-hint-session';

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
  layerId: 'cr-numbers',
  sourceId: 'cr-offices',
  id: 9001,
  properties: { cluster: true, count: 40, expand_zoom: 9 },
  point: [-80.2, 35.4],
  bounds: null,
};

/** A number of the newer tiles: a state's own total, with the place it stands for. */
const NUMBER: MapFeature = {
  ...BUBBLE,
  id: 9002,
  properties: {
    cluster: true,
    count: 1200,
    places: 30,
    expand_zoom: 5,
    district_id: 'd_fixture_state_11',
    name: 'Fixture State',
    level: 'state',
    kind: 'state',
  },
  point: [-82.7, 40.3],
};

function district(id: number, name: string): MapFeature {
  return {
    layerId: 'cr-federal-fill',
    sourceId: 'cr-districts-federal',
    id,
    properties: { district_id: `d_fixture_district_${String(id)}`, name, n: 4, 'l:f': 4 },
    point: null,
    bounds: [-80.5, 35.2, -79.5, 35.8],
  };
}

function hitOn(features: readonly MapFeature[], lngLat: readonly [number, number]): MapHit {
  return { point: { x: 120, y: 300 }, lngLat, features };
}

/** The map with the federal level chosen, whose districts `district` makes. */
const FEDERAL: Partial<OfficeMapProps> = { filter: levelFilter('federal') };

const PLACE: MapSelection = {
  kind: 'place',
  districtId: 'd_fixture_place_1030',
  tileId: 1030,
  point: [-80, 35.5],
  officeCount: 1,
  matchCount: null,
  officeSlug: 'fixture-office-1030',
  glyphType: 'city-council',
  level: 'local',
  sizeBucket: 'medium',
};

const DISTRICT: MapSelection = {
  kind: 'district',
  districtId: 'd_fixture_district_7',
  tileId: 7,
  level: 'federal',
  districtKind: null,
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

function ready(styleErrors = 0, missing = styleErrors): void {
  act(() => {
    mapFake.emitStatus({ kind: 'ready', styleErrors, missing });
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
  resetPlaceHint();
});

describe('OfficeMap', () => {
  it('the surface receives its props', () => {
    draw();
    const props = lastProps();
    // The base map without place names: every name on the map is drawn from our own tiles.
    expect(props.styleUrl.endsWith('base-light.json?v=t0abcdef0001')).toBe(true);
    expect(props.sourceIds).toEqual([
      'cr-precincts',
      'cr-districts-special',
      'cr-districts-local',
      'cr-districts-county',
      'cr-districts-state',
      'cr-districts-federal',
      'cr-mask',
      'cr-labels',
      'cr-offices',
      'cr-state-names',
    ]);
    expect(Object.keys(props.geojson)).toEqual(['cr-country', 'cr-overlay', 'cr-cover']);
    expect(props.layerIds).toEqual(dataLayerIds(true));
    expect(props.interactiveLayerIds).toEqual(interactiveLayerIds(null));
    expect(props.initialBounds).toEqual(REGIONS.lower48.fit);
    // A phone goes out to the whole country, and no further than where all of it is in view.
    const { zoom, bounds } = surfaceCamera(PHONE);
    expect(zoom).toBeLessThan(3);
    expect(props.minZoom).toBeCloseTo(zoom, 6);
    expect(isWholeIn(bounds, REGIONS.lower48.fit)).toBe(true);
    if (props.maxBounds === null) throw new Error('the camera is held nowhere');
    expect(isWholeIn(props.maxBounds, bounds)).toBe(true);
    expect(props.maxZoom).toBe(16);
    expect(props.attributionPosition).toBe('bottom-right');
    expect(props.attributionCompact).toBe(true);
    expect(props.renderMode).toBe('default');
    expect(props.webStyle?.css).toBe(MAP_WEB_CSS);
    expect(props.webStyle?.cssVariables['--cr-map-attrib-label']).toBe('"Map data"');
    expect(props.accessibilityLabel).toBe('Map of districts and offices');
  });

  it('a tile version made before the levels keeps its own names and draws the layers it has', () => {
    draw({ meta: FIXTURE_MAP_META_OLD });
    const props = lastProps();
    expect(props.styleUrl.endsWith('style-light.json?v=t0abcdef0001')).toBe(true);
    expect(props.sourceIds).toEqual([
      'cr-districts-local',
      'cr-districts-county',
      'cr-districts-state',
      'cr-districts-federal',
      'cr-mask',
      'cr-offices',
    ]);
    expect(props.layerIds).toEqual(
      dataLayerIds(true).filter((id) => !/special|precinct|cr-label-/.test(id)),
    );
    // The level control offers only the levels the tiles draw.
    expect(screen.queryByTestId('explore.level-special')).toBeNull();
    expect(screen.queryByTestId('explore.level-local')).not.toBeNull();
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
    expect(lastProps().styleUrl.endsWith('base-dark.json?v=t0abcdef0001')).toBe(true);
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
        glyphType: 'city-council',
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

  describe('a press on a number that names its place', () => {
    /** Pieces of the state's shape, as the tiles cut it. */
    const piece = (bounds: LngLatBounds, id = 11): MapFeature => ({
      layerId: 'cr-state-fill',
      sourceId: 'cr-districts-state',
      id,
      properties: { district_id: `d_fixture_state_${String(id)}`, name: 'Fixture State', n: 4 },
      point: null,
      bounds,
    });

    it('chooses the place at once with its name and number, and flies once to its own box', async () => {
      const onSelectionChange = vi.fn();
      draw({ onSelectionChange });
      ready();
      mapFake.scriptCamera({ center: [-90, 38], zoom: 4, bounds: [-110, 25, -70, 50] });
      mapFake.scriptFeatures([
        piece([-84, 38, -82, 42]),
        piece([-82, 38.5, -80.5, 41.5]),
        piece([-88, 38, -85, 42], 12),
      ]);
      const read = callsOf('getCamera').length;
      act(() => {
        mapFake.emitPress(hitOn([NUMBER], [-82.71, 40.29]));
        // In the same turn: nothing has been read of the map yet.
        expect(onSelectionChange).toHaveBeenCalledWith(
          {
            kind: 'district',
            districtId: 'd_fixture_state_11',
            tileId: null,
            level: 'state',
            districtKind: 'state',
            name: 'Fixture State',
            officeCount: 1200,
            listCount: 1200,
            outline: null,
          },
          'press',
        );
        expect(callsOf('getCamera')).toHaveLength(read);
      });
      await settle(() => undefined);
      expect(callsOf('flyTo')).toEqual([]);
      const fits = callsOf('fitBounds');
      expect(fits).toHaveLength(1);
      expect(fits[0]?.bounds).toEqual([-84, 38, -80.5, 42]);
      // From the country to one state is a flight, not a nudge.
      expect(fits[0]?.opts.durationMs).toBe(1200);
      expect(onSelectionChange).toHaveBeenCalledTimes(1);
    });

    it('gives the camera the room its sheet takes with the same press', async () => {
      function Page(): JSX.Element {
        const [selection, setSelection] = useState<MapSelection | null>(null);
        const covered = selection === null ? 0 : 400;
        return (
          <OfficeMap
            {...officeMapProps({
              selection,
              onSelectionChange: setSelection,
              insets: { top: 0, right: 0, bottom: covered, left: 0 },
            })}
          />
        );
      }
      setViewport(PHONE[0], PHONE[1]);
      const view = renderWithProviders(<Page />);
      layOut(view.container, PHONE);
      ready();
      mapFake.scriptCamera({ center: [-90, 38], zoom: 4, bounds: [-110, 25, -70, 50] });
      mapFake.scriptFeatures([piece([-84, 38, -80.5, 42])]);
      await settle(() => {
        mapFake.emitPress(hitOn([NUMBER], [-82.71, 40.29]));
      });
      const moves = [...callsOf('fitBounds'), ...callsOf('flyTo')];
      expect(moves).toHaveLength(1);
      expect(moves[0]?.opts.padding.bottom).toBeGreaterThan(400);
      // The number answers the press and stays while the camera is on its way.
      const numbers = (): string =>
        JSON.stringify(lastProps().layers.find(({ id }) => id === 'cr-numbers'));
      const label = (): unknown => lastProps().geojson['cr-overlay']?.features[0]?.geometry;
      const own = JSON.stringify(['!=', ['get', 'district_id'], 'd_fixture_state_11']);
      const pressed = JSON.stringify(['==', ['get', 'district_id'], 'd_fixture_state_11']);
      expect(numbers()).toContain(pressed);
      expect(numbers()).not.toContain(own);
      expect(label()).toBeUndefined();
      act(() => {
        mapFake.emitCameraIdle({ center: [-82.7, 40.3], zoom: 6, bounds: [-86, 37, -79, 43] });
      });
      // Then its own number is not said twice, and its name stands where the number was.
      expect(numbers()).toContain(own);
      expect(numbers()).not.toContain(pressed);
      expect(label()).toEqual({ type: 'Point', coordinates: [-82.7, 40.3] });
    });

    it('shows the numbers in it, where they begin a little closer than its box', async () => {
      draw();
      ready();
      mapFake.scriptCamera({ center: [-90, 38], zoom: 3, bounds: [-130, 15, -50, 60] });
      // At this width its box is fitted at 4.7, and what it holds has its numbers from 5.
      mapFake.scriptFeatures([piece([-104, 27, -94, 34])]);
      await settle(() => {
        mapFake.emitPress(hitOn([NUMBER], [-99, 31]));
      });
      expect(callsOf('fitBounds')).toEqual([]);
      const [fly] = callsOf('flyTo');
      expect(fly?.target.zoom).toBe(5);
      expect(fly?.target.center[0]).toBeCloseTo(-99, 6);
    });

    it('shows them round its own point, where its box is far too large for them', async () => {
      draw();
      ready();
      mapFake.scriptCamera({ center: [-90, 38], zoom: 3, bounds: [-130, 15, -50, 60] });
      mapFake.scriptFeatures([piece([-112, 27, -84, 47])]);
      await settle(() => {
        mapFake.emitPress(hitOn([NUMBER], [-99, 31]));
      });
      expect(callsOf('fitBounds')).toEqual([]);
      expect(callsOf('flyTo').map((call) => call.target)).toEqual([
        { center: [-82.7, 40.3], zoom: 5 },
      ]);
    });

    it('stays far enough out of a small state for the numbers of its counties', async () => {
      draw();
      ready();
      mapFake.scriptCamera({ center: [-90, 38], zoom: 4, bounds: [-110, 25, -70, 50] });
      mapFake.scriptFeatures([piece([-82.8, 40.2, -82.6, 40.4])]);
      await settle(() => {
        mapFake.emitPress(hitOn([NUMBER], [-82.71, 40.29]));
      });
      expect(callsOf('fitBounds')).toEqual([]);
      const [fly] = callsOf('flyTo');
      expect(fly?.target.zoom).toBe(7.9);
      expect(fly?.target.center[0]).toBeCloseTo(-82.7, 6);
    });

    it('flies to its point, as close as the number says, where its shape is not drawn', async () => {
      draw();
      ready();
      mapFake.scriptCamera({ center: [-90, 38], zoom: 4, bounds: [-110, 25, -70, 50] });
      mapFake.scriptFeatures([]);
      await settle(() => {
        mapFake.emitPress(hitOn([NUMBER], [-82.71, 40.29]));
      });
      expect(callsOf('flyTo').map((call) => call.target)).toEqual([
        { center: [-82.7, 40.3], zoom: 5 },
      ]);
    });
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
    const drawn = draw({ ...FEDERAL, onSelectionChange });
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
    // Read once: the pieces of its shape, and its neighbours.
    expect(callsOf('queryRenderedFeatures').map((query) => query.layerIds)).toEqual([
      ['cr-federal-fill', 'cr-federal-line'],
    ]);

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
    const drawn = draw({ ...FEDERAL, onSelectionChange });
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
    // The number under the mark was asked for first, to be lit.
    const [lit, query] = callsOf('queryRenderedFeatures');
    expect(lit?.layerIds).toEqual(['cr-numbers']);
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
    expect(onSelectionChange).toHaveBeenCalledWith(null, 'key');
  });

  it('hover and highlight', () => {
    vi.useFakeTimers();
    try {
      const onHoverDistrict = vi.fn();
      const drawn = draw({ ...FEDERAL, onHoverDistrict });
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
        'Federal · Fixture District 7, 4 offices',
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
      // The screen is told of each district once, and when the pointer has left.
      expect(onHoverDistrict.mock.calls).toEqual([
        [{ tileId: 7, level: 'federal' }],
        [{ tileId: 8, level: 'federal' }],
        [null],
      ]);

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

  it('a place whose panel lists more counts its own offices as its own, clear of the foot of the map', () => {
    vi.useFakeTimers();
    try {
      draw({ filter: levelFilter('county') });
      ready();
      const county: MapFeature = {
        ...district(9, 'Fixture County'),
        layerId: 'cr-county-fill',
        sourceId: 'cr-districts-county',
        properties: {
          district_id: 'd_fixture_district_9',
          name: 'Fixture County',
          kind: 'county',
          n: 6,
          'l:c': 4,
        },
      };
      act(() => {
        mapFake.emitHover(hitOn([county], [-80, 35.5]));
        vi.advanceTimersByTime(500);
      });
      const tooltip = (): HTMLElement => screen.getByTestId('explore.map-tooltip');
      expect(tooltip().textContent).toBe('County · Fixture County, 4 offices of its own');
      expect(tooltip().style.top).not.toBe('');
      expect(tooltip().style.bottom).toBe('');
      act(() => {
        mapFake.emitHover(null);
      });
      act(() => {
        mapFake.emitHover({ ...hitOn([county], [-80, 35.5]), point: { x: 120, y: 800 } });
        vi.advanceTimersByTime(500);
      });
      expect(tooltip().style.bottom).not.toBe('');
      expect(tooltip().style.top).toBe('');
    } finally {
      vi.useRealTimers();
    }
  });

  it('the tooltip of a number keeps clear of it, and goes with a press and with a moving camera', async () => {
    vi.useFakeTimers();
    try {
      draw();
      mapFake.scriptCamera({ ...CAMERA, center: [-82.7, 40.3], zoom: 4 });
      ready();
      act(() => {
        mapFake.emitCameraIdle({ ...CAMERA, center: [-82.7, 40.3], zoom: 4 });
      });
      const point = (): void => {
        act(() => {
          mapFake.emitHover(hitOn([NUMBER], [-82.7, 40.3]));
          vi.advanceTimersByTime(500);
        });
      };
      const tooltip = (): HTMLElement | null => screen.queryByTestId('explore.map-tooltip');
      point();
      expect(tooltip()?.textContent).toBe('State · Fixture State, 1,200 offices');
      // The pointer stands on its middle, at 120 and 300: a disc of 17 with its ring, then a gap.
      expect(tooltip()?.style.left).toBe('146px');
      expect(tooltip()?.style.top).toBe('326px');

      act(() => {
        mapFake.emitMoveStart();
      });
      expect(tooltip()).toBeNull();

      point();
      expect(tooltip()).not.toBeNull();
      act(() => {
        mapFake.emitPress(hitOn([NUMBER], [-82.7, 40.3]));
      });
      expect(tooltip()).toBeNull();
      act(() => {
        vi.advanceTimersByTime(2000);
      });
      expect(tooltip()).toBeNull();
      await act(async () => {
        await Promise.resolve();
      });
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
        'Local · Fixture council seat 1030',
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
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();

    ready();
    expect(onStateChange).toHaveBeenLastCalledWith('ready');
    expect(screen.queryByTestId('explore.map-loading')).toBeNull();
    expect(disabled('explore.map-near-me')).not.toBe('true');
    expect(disabled('explore.map-jump')).not.toBe('true');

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

  it('a level whose borders start closer in says so in one line, and is chosen all the same', async () => {
    mapFake.scriptCamera({ ...CAMERA, zoom: 9 });
    const drawn = draw({ filter: levelFilter('local') });
    await settle(ready);
    const line = (): string | null | undefined =>
      screen.queryByTestId('explore.map-borders')?.textContent;
    expect(line()).toBeUndefined();
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 4 });
    });
    expect(line()).toBe('Zoom in to see city and town borders.');
    // The pins and the bubbles are of the level already.
    const pins = lastProps().layers.find((layer) => layer.id === 'cr-numbers');
    expect(JSON.stringify(pins?.filter)).toContain('l:l');
    // One line stands there, never two, and nothing interrupts.
    expect(screen.queryByTestId('explore.map-prompt')).toBeNull();
    expect(screen.queryByTestId('explore.map-notice')).toBeNull();
    drawn.redraw({ filter: levelFilter('special') });
    expect(line()).toBe('Zoom in to see special districts.');
    drawn.redraw({ filter: levelFilter('county') });
    expect(line()).toBe('Zoom in to see county borders.');
    drawn.redraw({ filter: levelFilter('federal') });
    expect(line()).toBeUndefined();
    // With All there is nothing to wait for: the map draws what fits its zoom.
    drawn.redraw({ filter: levelFilter(null) });
    expect(line()).toBeUndefined();
    drawn.redraw({ filter: levelFilter('local') });
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 8 });
    });
    expect(line()).toBeUndefined();
  });

  it('says it of the view it opened on, before any move', async () => {
    // The surface reports its camera only when a move ends: the opening view is read once.
    mapFake.scriptCamera({ ...CAMERA, zoom: 4 });
    draw({ filter: levelFilter('local') });
    expect(screen.queryByTestId('explore.map-borders')).toBeNull();
    await settle(ready);
    expect(screen.getByTestId('explore.map-borders').textContent).toBe(
      'Zoom in to see city and town borders.',
    );
  });

  it('reports the view it opened on, before any move', async () => {
    vi.useFakeTimers();
    try {
      const onViewportChange = vi.fn();
      mapFake.scriptCamera({ ...CAMERA, zoom: 4 });
      draw({ onViewportChange });
      await act(async () => {
        mapFake.emitStatus({ kind: 'ready', styleErrors: 0, missing: 0 });
        await vi.advanceTimersByTimeAsync(300);
      });
      expect(onViewportChange).toHaveBeenCalledExactlyOnceWith({
        bounds: CAMERA.bounds,
        zoom: 4,
        area: 'lower48',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the zoom of a move that ended while the opening view was being read', async () => {
    mapFake.scriptCamera({ ...CAMERA, zoom: 4 });
    draw({ filter: levelFilter('local') });
    await settle(() => {
      mapFake.emitStatus({ kind: 'ready', styleErrors: 0, missing: 0 });
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 9 });
    });
    expect(screen.queryByTestId('explore.map-borders')).toBeNull();
  });

  it('a level with no office in the settled view says so and offers every level', async () => {
    const onLevelChange = vi.fn();
    const drawn = draw({ onLevelChange, filter: levelFilter('special') });
    await settle(ready);
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    expect(empty()).toBeNull();

    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(callsOf('queryRenderedFeatures').at(-1)?.layerIds).toEqual([
      'cr-pins-hit',
      'cr-numbers',
      'cr-special-fill',
    ]);
    expect(empty()?.textContent).toContain('We have no special district offices in this view yet.');
    expect(empty()?.getAttribute('aria-live')).toBe('polite');
    expect(screen.queryByTestId('explore.map-prompt')).toBeNull();
    fireEvent.click(screen.getByTestId('explore.map-empty-all'));
    expect(onLevelChange).toHaveBeenCalledWith(null);

    // It is of that choice alone: another level is asked again.
    drawn.redraw({ filter: levelFilter('county') });
    expect(empty()).toBeNull();
    // A district with offices of the level is in view: nothing to say.
    mapFake.scriptFeatures([{ ...district(7, 'Fixture'), properties: { n: 9, 'l:c': 2 } }]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeNull();
    // Another filter took them away: the sentence names both.
    drawn.redraw({ filter: { ...RENT_PAID, level: 'local' } });
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()?.textContent).toContain('No local offices in this view match your filters.');
  });

  it('takes the empty view back when the camera moves or a tile fails', async () => {
    draw({ filter: levelFilter('special') });
    await settle(ready);
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    const seen = async (features: readonly MapFeature[] | null): Promise<void> => {
      mapFake.scriptFeatures(features);
      await settle(() => {
        mapFake.emitSettled();
      });
    };
    await seen([]);
    expect(empty()).toBeTruthy();
    // The new view has not been read yet: nothing is said of it.
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 14 });
    });
    expect(empty()).toBeNull();
    await seen([]);
    expect(empty()).toBeTruthy();
    // A tile that did not arrive may hold one.
    ready(1);
    expect(empty()).toBeNull();
  });

  it.each([
    ['the web', true],
    ['a phone', false],
  ])('on %s, takes the empty view back as soon as a move starts', async (_where, emptyViews) => {
    mapFake.setSupport({ hover: emptyViews, keyboard: emptyViews, emptyViews });
    draw({ filter: levelFilter('special') });
    await settle(ready);
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeTruthy();
    act(() => {
      mapFake.emitMoveStart();
    });
    expect(empty()).toBeNull();
    // An answer that was on its way when the move started is of the view before it.
    await settle(() => {
      mapFake.emitSettled();
      mapFake.emitMoveStart();
    });
    expect(empty()).toBeNull();
    // The map came to rest where it was: read again, it says so again.
    await settle(() => {
      mapFake.emitCameraIdle(CAMERA);
      mapFake.emitSettled();
    });
    expect(empty()).toBeTruthy();
  });

  it('keeps the empty view through a move that leaves the view as it was', async () => {
    draw({ filter: levelFilter('special') });
    await settle(ready);
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    const [west, south, east, north] = CAMERA.bounds;
    const pixel = (east - west) / 360;
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitCameraIdle(CAMERA);
      mapFake.emitSettled();
    });
    expect(empty()).toBeTruthy();
    // The box grew by a pixel: the surface reports the end of a move, and nothing else is in view.
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, bounds: [west, south, east + pixel, north] });
    });
    expect(empty()).toBeTruthy();
    // The view is read again all the same, and what it then holds counts.
    mapFake.scriptFeatures([{ ...district(7, 'Fixture'), properties: { n: 9, 'l:x': 2 } }]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeNull();
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeTruthy();
    // A box a third wider shows another view.
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, bounds: [west, south, east + 120 * pixel, north] });
    });
    expect(empty()).toBeNull();
  });

  it('says it again once the failed tile has come, and keeps it when only the base map fails', async () => {
    draw({ filter: levelFilter('special') });
    await settle(ready);
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    mapFake.scriptFeatures([]);
    ready(1);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeNull();
    // The surface says both in one frame, before anything is drawn again in between.
    await settle(() => {
      mapFake.emitStatus({ kind: 'ready', styleErrors: 1, missing: 0 });
      mapFake.emitSettled();
    });
    expect(empty()).toBeTruthy();
    // An error that took nothing of ours away leaves the note where it is.
    ready(2, 0);
    expect(empty()).toBeTruthy();
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeTruthy();
    // And the other way round: a tile that fails in the frame of the read is not read past.
    await settle(() => {
      mapFake.emitStatus({ kind: 'ready', styleErrors: 3, missing: 1 });
      mapFake.emitSettled();
    });
    expect(empty()).toBeNull();
  });

  it('says nothing of a view it could not read, or that moved on while it was read', async () => {
    draw({ filter: levelFilter('special') });
    await settle(ready);
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeTruthy();
    mapFake.scriptFeatures(null);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeNull();
    // The camera moved before the answer came back: the answer is of the view before.
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitSettled();
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 14 });
    });
    expect(empty()).toBeNull();
  });

  it('a key on a map that could not be read presses nothing', async () => {
    const onSelectionChange = vi.fn();
    draw({ ...FEDERAL, selection: DISTRICT, onSelectionChange });
    await settle(ready);
    // An empty answer is a press on nothing, which clears the place.
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitKeyCommand('select');
    });
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    mapFake.scriptFeatures(null);
    await settle(() => {
      mapFake.emitKeyCommand('select');
    });
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
  });

  it('where an empty view is not proof, says only that none is showing, in place of the prompt', async () => {
    mapFake.setSupport({ hover: false, keyboard: false, emptyViews: false });
    mapFake.scriptCamera({ ...CAMERA, zoom: 10 });
    const onLevelChange = vi.fn();
    const drawn = draw({ onLevelChange, filter: levelFilter('special') });
    await settle(ready);
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    const seen = async (features: readonly MapFeature[] | null): Promise<void> => {
      mapFake.scriptFeatures(features);
      await settle(() => {
        mapFake.emitSettled();
      });
    };
    expect(screen.getByTestId('explore.map-prompt').textContent).toBe(
      'Choose a district to see its offices.',
    );
    await seen([]);
    // True also where a tile failed: it speaks of the map, not of what we have.
    expect(empty()?.textContent).toContain('No special district offices are showing here.');
    expect(screen.queryByTestId('explore.map-prompt')).toBeNull();
    fireEvent.click(screen.getByTestId('explore.map-empty-all'));
    expect(onLevelChange).toHaveBeenCalledWith(null);

    // It goes with the camera, and the prompt is back until the new view was read.
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 14 });
    });
    expect(empty()).toBeNull();
    expect(screen.getByTestId('explore.map-prompt')).toBeTruthy();
    // A read that failed says nothing.
    await seen(null);
    expect(empty()).toBeNull();
    await seen([]);
    expect(empty()).toBeTruthy();
    await seen([{ ...district(7, 'Fixture'), properties: { n: 9, 'l:x': 2 } }]);
    expect(empty()).toBeNull();
    // With another filter set it is the same sentence.
    drawn.redraw({ filter: { ...RENT_PAID, level: 'local' } });
    await seen([]);
    expect(empty()?.textContent).toContain('No local offices are showing here.');
  });

  it('goes on reading a view it called empty, and no other', async () => {
    draw({ filter: levelFilter('special') });
    await settle(ready);
    expect(mapFake.lastSurfaceProps()?.settleAgain).toBe(false);
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(mapFake.lastSurfaceProps()?.settleAgain).toBe(true);
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 14 });
    });
    expect(mapFake.lastSurfaceProps()?.settleAgain).toBe(false);
  });

  it('an empty view stands in place of the line on borders too', async () => {
    mapFake.scriptCamera({ ...CAMERA, zoom: 4 });
    draw({ filter: levelFilter('special') });
    await settle(ready);
    expect(screen.getByTestId('explore.map-borders')).toBeTruthy();
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(screen.getByTestId('explore.map-empty')).toBeTruthy();
    expect(screen.queryByTestId('explore.map-borders')).toBeNull();
  });

  it('claims no empty view with All, offline, or where part of the map failed', async () => {
    mapFake.scriptFeatures([]);
    const drawn = draw({ filter: levelFilter(null) });
    await settle(ready);
    const quiet = async (): Promise<void> => {
      await settle(() => {
        mapFake.emitSettled();
      });
      expect(screen.queryByTestId('explore.map-empty')).toBeNull();
    };
    await quiet();
    drawn.redraw({ filter: levelFilter('county'), isOffline: true });
    await quiet();
    drawn.redraw({ filter: levelFilter('county'), isOffline: false });
    await settle(() => {
      ready(1);
    });
    await quiet();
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
    expect(lastProps().maxBounds?.[0]).toBe(REGIONS.hawaii.max[0]);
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
    expect(lastProps().maxBounds?.[0]).toBe(ALASKA_MAX_CLAMPED[0]);
    expect(lastProps().maxBounds?.[2]).toBe(ALASKA_MAX_CLAMPED[2]);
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

  it('with room the controls stand on one bar, in one order, before the map', () => {
    draw(
      { coverage: FIXTURE_COVERAGE_TWO, wide: { on: false, onToggle: vi.fn() } },
      { size: DESKTOP },
    );
    ready();
    const bar = screen.getByTestId('explore.map-controls');
    expect([...bar.querySelectorAll('button')].map((button) => button.dataset.testid)).toEqual([
      'explore.map-wide',
      'explore.map-near-me',
      'explore.map-jump',
      'explore.map-zoom-out',
      'explore.map-zoom-in',
    ]);
    expect(
      bar.compareDocumentPosition(screen.getByTestId('explore.map')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it('a phone has no bar: its controls stand under the levels', () => {
    draw({ coverage: FIXTURE_COVERAGE_TWO });
    ready();
    expect(screen.queryByTestId('explore.map-controls')).toBeNull();
    expect(screen.getByTestId('explore.map-near-me').textContent).toBe('');
  });

  it('the numbers keep clear of what lies over the map, in the view it is in or is sent to', async () => {
    draw();
    const boxes = (): readonly unknown[] => lastProps().geojson['cr-cover']?.features ?? [];
    expect(boxes()).toEqual([]);
    ready();
    act(() => {
      mapFake.emitCameraIdle(CAMERA);
    });
    const before = boxes();
    expect(before.length).toBeGreaterThan(0);
    // The same view again changes nothing.
    act(() => {
      mapFake.emitCameraIdle(CAMERA);
    });
    mapFake.scriptCamera(CAMERA);
    mapFake.scriptFeatures([]);
    await settle(() => {
      mapFake.emitPress(hitOn([NUMBER], [-82.71, 40.29]));
    });
    expect(boxes()).not.toEqual(before);
  });

  it('the number under the pointer is lit, and the one under the mark of the keyboard', async () => {
    const drawn = draw();
    ready();
    const target = { sourceId: 'cr-offices', sourceLayer: 'offices', id: NUMBER.id };
    const lit = (): unknown => callsOf('setFeatureState').at(-1)?.target;
    const unlit = (): unknown => callsOf('removeFeatureState').at(-1)?.target;
    act(() => {
      mapFake.emitHover(hitOn([NUMBER], [-82.7, 40.3]));
    });
    expect(lit()).toEqual(target);
    act(() => {
      mapFake.emitHover(null);
    });
    expect(unlit()).toEqual(target);

    mapFake.scriptFeatures([NUMBER]);
    await settle(() => {
      mapFake.emitFocus({ focused: true, keyboard: true });
    });
    expect(callsOf('setFeatureState')).toHaveLength(2);
    expect(lit()).toEqual(target);
    await settle(() => {
      mapFake.emitFocus({ focused: false, keyboard: false });
    });
    expect(callsOf('removeFeatureState')).toHaveLength(2);
    drawn.redraw({});
    expect(callsOf('setFeatureState')).toHaveLength(2);
  });

  describe('plus and minus while a flight is on its way', () => {
    const FAR: MapCamera = { center: [-95, 37], zoom: 5, bounds: [-110, 28, -80, 45] };
    const TO: MapCameraRequest = { seq: 1, kind: 'point', point: [-80, 35.5], zoom: 11 };
    const zoom = async (way: 'in' | 'out'): Promise<void> => {
      await settle(() => {
        fireEvent.click(screen.getByTestId(`explore.map-zoom-${way}`));
      });
    };
    const flights = (): unknown[] =>
      callsOf('flyTo').map(({ target, opts }) => [target.center, target.zoom, opts.durationMs]);
    /** A map as wide as a desktop's, on its way to the place of the request. */
    const fly = async (overrides: Partial<OfficeMapProps> = {}): Promise<Drawn> => {
      const drawn = draw({ cameraRequest: TO, ...overrides }, { size: DESKTOP });
      mapFake.scriptCamera(FAR);
      await settle(ready);
      return drawn;
    };

    it('go to the place of the flight, one level closer or further with each press', async () => {
      await fly();
      await zoom('in');
      await zoom('in');
      await zoom('out');
      expect(flights()).toEqual([
        [[-80, 35.5], 11, 1200],
        [[-80, 35.5], 12, 1200],
        [[-80, 35.5], 13, 1200],
        [[-80, 35.5], 12, 1200],
      ]);
    });

    it('settle with the sheet once the place is in view and near', async () => {
      await fly();
      mapFake.scriptCamera({ center: [-80, 35.5], zoom: 11.5, bounds: [-80.5, 35, -79.5, 36] });
      await zoom('in');
      expect(flights().at(-1)).toEqual([[-80, 35.5], 12, 240]);
    });

    it('stop at the limit of the map without a new move', async () => {
      await fly({ cameraRequest: { ...TO, zoom: 16 } });
      await zoom('in');
      expect(flights()).toHaveLength(1);
      await zoom('out');
      expect(flights().at(-1)).toEqual([[-80, 35.5], 15, 1200]);
    });

    it('go to the bounds of a flight, in the middle of what the controls leave free', async () => {
      await fly({
        cameraRequest: { seq: 1, kind: 'bounds', bounds: [-79, 35.8, -78.6, 36.2], maxZoom: 11 },
      });
      const fit = callsOf('fitBounds')[0];
      await zoom('in');
      const next = callsOf('flyTo')[0];
      expect(next?.target.center[0]).toBeCloseTo(-78.8, 6);
      expect(next?.target.center[1]).toBeCloseTo(36, 2);
      expect(next?.target.zoom).toBeGreaterThan(9);
      expect(next?.opts.padding).toEqual(fit?.opts.padding);
    });

    it('start from where the map stands after its end, a hand on the map, or another map', async () => {
      const here = [[-95, 37], 6, 180];
      await fly();
      act(() => {
        mapFake.emitCameraIdle(CAMERA);
      });
      await zoom('in');
      expect(flights().at(-1)).toEqual(here);
      cleanup();
      mapFake.reset();
      await fly();
      act(() => {
        mapFake.emitStatus({ kind: 'loading' });
      });
      ready();
      await zoom('in');
      expect(flights().at(-1)).toEqual(here);
    });

    it('take a newer request as the goal', async () => {
      const drawn = await fly();
      drawn.redraw({ cameraRequest: { ...TO, seq: 2, point: [-100, 40], zoom: 8 } });
      await zoom('in');
      expect(flights().at(-1)).toEqual([[-100, 40], 9, 1200]);
    });

    it('take the number pressed on the way as the goal', async () => {
      await fly();
      await settle(() => {
        mapFake.emitPress(hitOn([BUBBLE], [-80.2, 35.4]));
      });
      await zoom('in');
      expect(flights().slice(1)).toEqual([
        [[-80.2, 35.4], 9, 300],
        [[-80.2, 35.4], 10, 1200],
      ]);
    });

    it('say nothing of the point where the first flight was left', async () => {
      const onViewportChange = vi.fn();
      const onCameraRequestEnd = vi.fn();
      const special = { filter: levelFilter('special'), onViewportChange, onCameraRequestEnd };
      await fly(special);
      onViewportChange.mockClear();
      mapFake.scriptStoppedAt({ ...FAR, zoom: 9 });
      await zoom('in');
      // The request is still on its way, and the line under the map speaks of no view between.
      expect(onCameraRequestEnd).not.toHaveBeenCalled();
      expect(screen.queryByTestId('explore.map-prompt')).toBeNull();
      expect(onViewportChange.mock.lastCall?.[0]).toMatchObject({ zoom: 12 });
      act(() => {
        mapFake.emitCameraIdle({ ...CAMERA, zoom: 12 });
      });
      expect(onCameraRequestEnd).toHaveBeenCalledWith(1);
      expect(screen.getByTestId('explore.map-prompt').textContent).toBe(
        'Choose a district to see its offices.',
      );
    });

    it('the keys do the same, and are left to the library with nothing on its way', async () => {
      await fly();
      await settle(() => {
        expect(mapFake.emitZoomKey(1)).toBe(true);
      });
      await settle(() => {
        expect(mapFake.emitZoomKey(1)).toBe(true);
      });
      expect(flights().at(-1)).toEqual([[-80, 35.5], 13, 1200]);
      act(() => {
        mapFake.emitCameraIdle(CAMERA);
      });
      expect(mapFake.emitZoomKey(-1)).toBe(false);
      expect(flights()).toHaveLength(3);
    });

    it('a held key is one step, and its repeats do not reach the library either', async () => {
      await fly();
      await settle(() => {
        mapFake.emitZoomKey(1);
      });
      for (let repeat = 0; repeat < 5; repeat += 1) {
        await settle(() => {
          expect(mapFake.emitZoomKey(1, true)).toBe(true);
        });
      }
      expect(flights()).toEqual([
        [[-80, 35.5], 11, 1200],
        [[-80, 35.5], 12, 1200],
      ]);
      // With nothing on its way a held key is the library's, as before.
      act(() => {
        mapFake.emitCameraIdle(CAMERA);
      });
      expect(mapFake.emitZoomKey(1, true)).toBe(false);
    });

    it('open a place that was searched for in the view they asked for, without a second flight', async () => {
      const onSelectionChange = vi.fn();
      const onViewportChange = vi.fn<OfficeMapProps['onViewportChange']>();
      const search = { ...TO, zoom: 10, choose: 'county' } as const;
      const moves = (): number => callsOf('flyTo').length + callsOf('fitBounds').length;
      const county: MapFeature = {
        ...district(5, 'Fixture county'),
        layerId: 'cr-county-fill',
        properties: { district_id: 'd_fixture_county', name: 'Fixture county', kind: 'county' },
      };
      const arrive = async (): Promise<void> => {
        mapFake.scriptCamera(CAMERA);
        mapFake.scriptFeatures([county]);
        await settle(() => {
          mapFake.emitCameraIdle(CAMERA);
          mapFake.emitSettled();
        });
        expect(onSelectionChange).toHaveBeenLastCalledWith(
          expect.objectContaining({ districtId: 'd_fixture_county' }),
          'press',
        );
      };
      // Without a press on the way the place is shown whole.
      await fly({ cameraRequest: search, onSelectionChange });
      await arrive();
      expect(moves()).toBe(2);

      cleanup();
      mapFake.reset();
      onSelectionChange.mockClear();
      const drawn = await fly({ cameraRequest: search, onSelectionChange, onViewportChange });
      await zoom('out');
      expect(flights().at(-1)).toEqual([[-80, 35.5], 9, 1200]);
      await arrive();
      expect(moves()).toBe(2);
      const selection: MapSelection = {
        ...DISTRICT,
        districtId: 'd_fixture_county',
        tileId: 5,
        level: 'county',
        districtKind: 'county',
      };
      // The view is the person's own, so a turned map keeps it; the way back shows the place whole.
      await waitFor(() => {
        expect(onViewportChange.mock.lastCall?.[0]).toMatchObject({
          zoom: CAMERA.zoom,
          chosen: { districtId: 'd_fixture_county', moved: true },
        });
      });
      await settle(() => {
        drawn.redraw({ selection, cameraRequest: { seq: 2, kind: 'chosen' } });
      });
      expect(moves()).toBe(3);
    });

    it('make the view of a chosen place the person’s own', async () => {
      const onViewportChange = vi.fn<OfficeMapProps['onViewportChange']>();
      const drawn = draw({ ...FEDERAL, onViewportChange }, { size: DESKTOP });
      ready();
      mapFake.scriptCamera(FAR);
      mapFake.scriptFeatures([district(7, 'Fixture District 7')]);
      await settle(() => {
        mapFake.emitPress(hitOn([district(7, 'Fixture District 7')], [-80, 35.5]));
      });
      drawn.redraw({ ...FEDERAL, onViewportChange, selection: DISTRICT });
      const moved = (): unknown => onViewportChange.mock.lastCall?.[0].chosen?.moved;
      expect(moved()).toBe(false);
      await zoom('in');
      expect(moved()).toBe(true);
    });

    it('with reduced motion nothing is on its way', async () => {
      draw({ cameraRequest: TO }, { size: DESKTOP, reducedMotion: true });
      mapFake.scriptCamera(CAMERA);
      await settle(ready);
      expect(mapFake.emitZoomKey(1)).toBe(false);
      await zoom('in');
      expect(flights()).toEqual([
        [[-80, 35.5], 11, 0],
        [[-80, 35.5], 10, 0],
      ]);
    });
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
    expect(lastProps().maxBounds?.[0]).toBe(REGIONS.hawaii.max[0]);
    expect(callsOf('jumpTo')).toEqual([
      { op: 'jumpTo', target: { center: [-157.8, 21.3], zoom: 11 } },
    ]);
    expect(callsOf('flyTo')).toHaveLength(1);
  });

  it('draws the selected place it is given, whatever its level, and changes no selection itself', () => {
    const onSelectionChange = vi.fn();
    const drawn = draw({ ...FEDERAL, onSelectionChange, selection: DISTRICT });
    ready();
    drawn.redraw({ onSelectionChange, selection: DISTRICT, filter: levelFilter('state') });
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(lastProps().interactiveLayerIds).toEqual(interactiveLayerIds('state'));
    // The district is still drawn as selected, from its own level's tiles.
    const selected = lastProps().layers.find((layer) => layer.id === 'cr-federal-sel-line');
    expect(selected?.filter).toEqual(['==', ['get', 'district_id'], 'd_fixture_district_7']);
  });

  it('keeps a selection that arrives with its level', () => {
    const onSelectionChange = vi.fn();
    const drawn = draw({ onSelectionChange });
    ready();
    drawn.redraw({
      onSelectionChange,
      filter: levelFilter('state'),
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

  it('keeps its size while another page hides it', () => {
    setViewport(PHONE[0], PHONE[1]);
    const view = renderWithProviders(<OfficeMap {...officeMapProps()} />);
    // Mounted under another page it waits: no camera is worked out for a map of no size.
    layOut(view.container, [0, 0]);
    expect(mapFake.mountCount()).toBe(0);
    layOut(view.container, PHONE);
    ready();
    const shown = lastProps();
    expect(shown.maxBounds).not.toEqual(regionMaxBounds('lower48'));
    layOut(view.container, [0, 0]);
    expect(lastProps().maxBounds).toEqual(shown.maxBounds);
    expect(lastProps().attributionCompact).toBe(shown.attributionCompact);
    layOut(view.container, PHONE);
    expect(mapFake.mountCount()).toBe(1);
    expect(lastProps().maxBounds).toEqual(shown.maxBounds);
  });

  it("marks nothing as the viewer's: no tag, no outline and no person", () => {
    draw({
      filter: levelFilter('local'),
      homeBounds: mercatorBoundsToLngLat([-8_910_000, 4_225_000, -8_890_000, 4_245_000]),
    });
    ready();
    expect(lastProps().geojson['cr-overlay']?.features).toEqual([]);
    expect(lastProps().layerIds.some((id) => id.includes('you'))).toBe(false);
    expect(mapFake.markers()).toEqual([]);
    expect(document.body.textContent).not.toContain('You');
  });

  it('draws only what passes the filters, and says when one cannot be drawn', () => {
    const drawn = draw({ filter: levelFilter('local') });
    ready();
    const layer = (id: string): MapLayerSpec => {
      const found = lastProps().layers.find((each) => each.id === id);
      if (found === undefined) throw new Error(`no layer ${id}`);
      return found;
    };
    const fill = layer('cr-local-fill').paint['fill-color'];
    expect(JSON.stringify(layer('cr-pins-hit').filter)).not.toContain('c:l2112.1');
    expect(screen.queryByTestId('explore.map-filter-note')).toBeNull();

    drawn.redraw({ filter: { ...RENT_PAID, level: 'local' } });
    expect(JSON.stringify(layer('cr-pins-hit').filter)).toContain('c:l2112.1');
    expect(JSON.stringify(layer('cr-numbers').filter)).toContain('c:l2112.1');
    expect(Array.isArray(layer('cr-local-fill').paint['fill-opacity'])).toBe(true);
    // Nothing is recolored: the fill is the level's own.
    expect(layer('cr-local-fill').paint['fill-color']).toEqual(fill);

    drawn.redraw({ filter: levelFilter('local'), impactFilterSet: true });
    expect(screen.getByTestId('explore.map-filter-note').textContent).toBe(
      'The map does not use the Impact filter. The list does.',
    );
    // "My issues" narrows the list and not the map: the map says that too, alone or with Impact.
    drawn.redraw({ filter: levelFilter('local'), myIssuesSet: true });
    expect(screen.getByTestId('explore.map-filter-note').textContent).toBe(
      'The map shows offices for every issue. The list shows My issues.',
    );
    drawn.redraw({ filter: levelFilter('local'), myIssuesSet: true, impactFilterSet: true });
    expect(screen.getByTestId('explore.map-filter-note').textContent).toBe(
      'The map shows offices for every issue and does not use the Impact filter. The list does both.',
    );
    // An issue chip narrows both: nothing to say.
    drawn.redraw({ filter: { ...RENT_PAID, level: 'local' } });
    expect(screen.queryByTestId('explore.map-filter-note')).toBeNull();
  });

  it('says that it does not use the open-seat filter where its tiles do not tell the open seats', () => {
    const filter = { ...levelFilter('local'), openSeat: true };
    const drawn = draw({ filter });
    ready();
    expect(screen.queryByTestId('explore.map-open-note')).toBeNull();
    const { filterKeys } = FIXTURE_MAP_META;
    if (filterKeys === undefined) throw new Error('the fixture has no filter keys');
    const { issues, profiles, days } = filterKeys;
    const older = { ...FIXTURE_MAP_META, filterKeys: { issues, profiles, days } };
    drawn.redraw({ filter, meta: older });
    expect(screen.getByTestId('explore.map-open-note').textContent).toBe(
      'The map does not use the Likely open filter yet. The list does.',
    );
    drawn.redraw({ filter: levelFilter('local'), meta: older });
    expect(screen.queryByTestId('explore.map-open-note')).toBeNull();

    // The same for the next vote, which came to the tiles later, and one sentence for both.
    const byVote = { ...levelFilter('local'), voteWithin: 90 };
    drawn.redraw({ filter: byVote, meta: older });
    expect(screen.getByTestId('explore.map-open-note').textContent).toBe(
      'The map does not use the Next vote filter yet. The list does.',
    );
    drawn.redraw({ filter: { ...byVote, openSeat: true }, meta: older });
    expect(screen.getByTestId('explore.map-open-note').textContent).toBe(
      'The map does not use the Likely open and Next vote filters yet. The list does.',
    );
    const open = { ...FIXTURE_MAP_META, filterKeys: { ...older.filterKeys, open: [] } };
    drawn.redraw({ filter: { ...byVote, openSeat: true }, meta: open });
    expect(screen.getByTestId('explore.map-open-note').textContent).toBe(
      'The map does not use the Next vote filter yet. The list does.',
    );
    // Beside a list, with a place chosen, it stands alone in the corner.
    const wide = { on: false, onToggle: vi.fn() };
    drawn.redraw({ filter: { ...byVote, openSeat: true }, meta: open, selection: DISTRICT, wide });
    expect(screen.queryByTestId('explore.map-prompt')).toBeNull();
    expect(screen.getByTestId('explore.map-open-note')).toBeTruthy();
    // The first tiles that tell end it.
    drawn.redraw({ filter: { ...byVote, openSeat: true }, meta: FIXTURE_MAP_META });
    expect(screen.queryByTestId('explore.map-open-note')).toBeNull();
  });

  it('a pin with offices of more than one level is named with no level', () => {
    vi.useFakeTimers();
    try {
      const drawn = draw({ filter: levelFilter(null) });
      ready();
      const several = pin(1031, -80);
      const over = (properties: MapFeature['properties']): string | null => {
        act(() => {
          mapFake.emitHover(null);
        });
        act(() => {
          mapFake.emitHover(
            hitOn(
              [{ ...several, properties: { ...several.properties, ...properties } }],
              [-80, 35.5],
            ),
          );
          vi.advanceTimersByTime(500);
        });
        return screen.getByTestId('explore.map-tooltip').textContent;
      };
      expect(over({ count: 5, 'l:l': 3, 'l:c': 2 })).toBe('5 offices');
      expect(over({ count: 5, 'l:l': 5 })).toBe('Local · 5 offices');
      // The filters leave offices of one level alone: the count is of that level.
      const paid = { 'c:l2112.1': 2, 'l:l': 3, 'l:c': 2 };
      drawn.redraw({ filter: { ...RENT_PAID, level: null } });
      expect(over({ count: 5, ...paid })).toBe('Local · 2 offices');
      // With a level chosen the pin stands for that level's offices.
      drawn.redraw({ filter: levelFilter('county') });
      expect(over({ count: 5, 'l:l': 3, 'l:c': 2 })).toBe('County · 2 offices');
    } finally {
      vi.useRealTimers();
    }
  });

  it('on a phone the levels take the whole width of the map, and Near me stands under them', () => {
    const widthsOver = (): string[] => {
      const widths: string[] = [];
      const near = screen.getByTestId('explore.map-near-me');
      for (
        let box = screen.getByRole('radiogroup').parentElement;
        box !== null && !box.contains(near);
        box = box.parentElement
      ) {
        widths.push(box.style.width);
      }
      return widths;
    };
    for (const width of [360, 430]) {
      draw({}, { size: [width, 600] });
      // The bar, its box and the group at the left: the group at the right wraps to the next line.
      expect(widthsOver(), String(width)).toEqual(['100%', '100%', '100%']);
      cleanup();
    }
    draw({}, { size: [820, 1180] });
    expect(widthsOver().filter((width) => width === '100%')).toEqual([]);
  });

  it('a pin under a filter is named with the offices that pass it', () => {
    vi.useFakeTimers();
    try {
      draw({ filter: { ...RENT_PAID, level: 'local' } });
      ready();
      const several = pin(1031, -80);
      act(() => {
        mapFake.emitHover(
          hitOn(
            [{ ...several, properties: { ...several.properties, count: 5, 'c:l2112.1': 2 } }],
            [-80, 35.5],
          ),
        );
        vi.advanceTimersByTime(500);
      });
      expect(screen.getByTestId('explore.map-tooltip').textContent).toBe('Local · 2 offices');
    } finally {
      vi.useRealTimers();
    }
  });

  it('a name on the map is pressed like its district', async () => {
    const onSelectionChange = vi.fn();
    draw({ onSelectionChange, filter: levelFilter('local') });
    ready();
    mapFake.scriptCamera(CAMERA);
    const name: MapFeature = {
      layerId: 'cr-label-county',
      sourceId: 'cr-labels',
      id: 70,
      properties: {
        name: 'Fixture County',
        level: 'county',
        kind: 'county',
        rank: 2,
        district_id: 'd_fixture_district_70',
      },
      point: [-80.1, 35.3],
      bounds: null,
    };
    await settle(() => {
      mapFake.emitPress(hitOn([name], [-80.1, 35.3]));
    });
    expect(onSelectionChange).toHaveBeenCalledWith(
      {
        kind: 'district',
        districtId: 'd_fixture_district_70',
        tileId: 70,
        level: 'county',
        districtKind: 'county',
        name: 'Fixture County',
        officeCount: null,
        outline: null,
      },
      'press',
    );
  });

  it('the name of a place with no government opens nothing: the district under it answers', async () => {
    vi.useFakeTimers();
    try {
      const onSelectionChange = vi.fn();
      draw({ ...FEDERAL, onSelectionChange });
      ready();
      mapFake.scriptCamera(CAMERA);
      // Such a name has no id, no district and no level.
      const name: MapFeature = {
        layerId: 'cr-label-place',
        sourceId: 'cr-labels',
        id: null,
        properties: { name: 'Fixture Place', kind: 'place', rank: 9 },
        point: [-80, 35.5],
        bounds: null,
      };
      const under = district(7, 'Fixture District 7');
      act(() => {
        mapFake.emitHover(hitOn([name, under], [-80, 35.5]));
        vi.advanceTimersByTime(500);
      });
      expect(screen.getByTestId('explore.map-tooltip').textContent).toBe(
        'Federal · Fixture District 7, 4 offices',
      );
      act(() => {
        mapFake.emitHover(hitOn([name], [-80, 35.5]));
        vi.advanceTimersByTime(500);
      });
      expect(screen.queryByTestId('explore.map-tooltip')).toBeNull();
      await act(async () => {
        mapFake.emitPress(hitOn([name, under], [-80, 35.5]));
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(onSelectionChange.mock.calls[0]?.[0]).toMatchObject({
        kind: 'district',
        districtId: 'd_fixture_district_7',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('six choices, All first, each with its word and its glyph', () => {
    const onLevelChange = vi.fn();
    draw({ onLevelChange, filter: levelFilter('county') }, { size: DESKTOP });
    ready();
    const group = screen.getByTestId('explore.level');
    const radios = [...group.querySelectorAll('[role="radio"]')];
    expect(radios.map((radio) => radio.getAttribute('aria-label'))).toEqual([
      'All',
      'Federal',
      'State',
      'County',
      'Local',
      'Special',
    ]);
    expect(radios.map((radio) => radio.getAttribute('aria-checked'))).toEqual([
      'false',
      'false',
      'false',
      'true',
      'false',
      'false',
    ]);
    // A glyph and a word, and no sample of a line.
    for (const radio of radios) {
      expect(radio.querySelectorAll('svg').length, radio.getAttribute('aria-label') ?? '').toBe(1);
    }
    expect(group.textContent).toBe('AllFederalStateCountyLocalSpecial');
    // Only one cell is a tab stop, and the arrow keys move the choice.
    expect(radios.filter((radio) => radio.getAttribute('tabindex') === '0')).toHaveLength(1);
    fireEvent.keyDown(group, { key: 'ArrowRight' });
    expect(onLevelChange).toHaveBeenLastCalledWith('local');
    fireEvent.keyDown(group, { key: 'ArrowLeft' });
    expect(onLevelChange).toHaveBeenLastCalledWith('state');
    fireEvent.click(screen.getByTestId('explore.level-special'));
    expect(onLevelChange).toHaveBeenLastCalledWith('special');
    fireEvent.click(screen.getByTestId('explore.level-all'));
    expect(onLevelChange).toHaveBeenLastCalledWith(null);
  });

  it('opens on All, and says every word on a phone too', () => {
    draw();
    ready();
    expect(screen.getByTestId('explore.level-all').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('explore.level').textContent).toBe(
      'AllFederalStateCountyLocalSpecial',
    );
    expect(screen.queryByTestId('explore.map-key')).toBeNull();
  });

  it('with All a press opens the smallest place drawn, and a row of any level is outlined', async () => {
    const onSelectionChange = vi.fn();
    const onHoverDistrict = vi.fn();
    const drawn = draw({ onSelectionChange, onHoverDistrict });
    ready();
    mapFake.scriptCamera(CAMERA);
    const place = (level: 'state' | 'county' | 'local', id: number): MapFeature => ({
      ...district(id, `Fixture ${level}`),
      layerId: `cr-${level}-fill`,
      sourceId: `cr-districts-${level}`,
    });
    const under = [place('state', 1), place('county', 2), place('local', 3)];
    act(() => {
      mapFake.emitHover(hitOn(under, [-80, 35.5]));
    });
    expect(callsOf('setFeatureState').map((call) => call.target)).toEqual([
      { sourceId: 'cr-districts-local', sourceLayer: 'districts', id: 3 },
    ]);
    expect(onHoverDistrict).toHaveBeenLastCalledWith({ tileId: 3, level: 'local' });
    await settle(() => {
      mapFake.emitPress(hitOn(under, [-80, 35.5]));
    });
    expect(onSelectionChange).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'district', tileId: 3, level: 'local' }),
      'press',
    );
    // Its neighbours are the places of its own size.
    expect(callsOf('queryRenderedFeatures').at(-1)?.layerIds).toEqual([
      'cr-local-fill',
      'cr-local-line',
    ]);
    drawn.redraw({ highlight: { tileId: 21, level: 'special' } });
    expect(callsOf('setFeatureState').at(-1)?.target).toEqual({
      sourceId: 'cr-districts-special',
      sourceLayer: 'districts',
      id: 21,
    });
  });

  it('the wide map button says what it does in words, and names the key that brings the list back', () => {
    const onToggle = vi.fn();
    const drawn = draw({ wide: { on: false, onToggle } }, { size: DESKTOP });
    ready();
    const button = screen.getByTestId('explore.map-wide');
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('aria-label')).toBe('Wider map');
    expect(button.textContent).toBe('Wider map');
    expect(screen.queryByTestId('explore.map-wide-key')).toBeNull();
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
    // It is the first control of the map in the tab order.
    expect(document.body.querySelector('button, [role="radio"]')).toBe(button);
    // And it comes before the map itself, which takes the keys after it.
    const map = screen.getByTestId('explore.map');
    expect(button.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);

    drawn.redraw({ wide: { on: true, onToggle } });
    const back = screen.getByTestId('explore.map-wide');
    expect(back.getAttribute('aria-label')).toBe('Show the list');
    // The key that also brings the list back is named beside it, for the eye only.
    const key = screen.getByTestId('explore.map-wide-key');
    expect(key.textContent).toBe('Esc');
    expect(key.getAttribute('aria-hidden')).toBe('true');
  });

  it('beside the list the map is narrow: the button keeps its words', () => {
    const onToggle = vi.fn();
    // The width the map has beside the list on a 1440 screen.
    draw({ wide: { on: false, onToggle } }, { size: [500, 780] });
    ready();
    expect(screen.getByTestId('explore.map-wide').textContent).toBe('Wider map');
  });

  it('a map too narrow for the words shows the icon alone, still named', () => {
    draw({ wide: { on: false, onToggle: vi.fn() } }, { size: [280, 700] });
    ready();
    const button = screen.getByTestId('explore.map-wide');
    expect(button.textContent).toBe('');
    expect(button.getAttribute('aria-label')).toBe('Wider map');
    // The prompt stands over the controls, as wide as the map less its insets.
    expect(screen.getByTestId('explore.map-notes').style.maxWidth).toBe('256px');
  });

  it('says what choosing a place gives until one is chosen', () => {
    const drawn = draw({ filter: levelFilter(null) });
    ready();
    const prompt = (): string | null | undefined =>
      screen.queryByTestId('explore.map-prompt')?.textContent;
    expect(prompt()).toBe('Choose a place to see its offices.');
    drawn.redraw({ filter: levelFilter('county') });
    expect(prompt()).toBe('Choose a county to see its offices.');
    drawn.redraw({ filter: levelFilter('state') });
    expect(prompt()).toBe('Choose a state to see its offices.');
    drawn.redraw({ filter: levelFilter('special') });
    expect(prompt()).toBe('Choose a district to see its offices.');
    // Once a place has been chosen it is not said again, chosen or cleared.
    drawn.redraw({ filter: levelFilter('federal'), selection: DISTRICT });
    expect(prompt()).toBeUndefined();
    drawn.redraw({ filter: levelFilter('federal'), selection: null });
    expect(prompt()).toBeUndefined();
  });

  it('makes room on a phone for the place that is chosen: the notes go, and the controls keep under the screen’s own', () => {
    const drawn = draw({ myIssuesSet: true, insets: { top: 104, right: 0, bottom: 0, left: 0 } });
    ready();
    expect(screen.queryByTestId('explore.map-notes')).not.toBeNull();
    const row = screen.getByTestId('explore.level').closest<HTMLElement>('[style*="top: 116px"]');
    expect(row).not.toBeNull();
    drawn.redraw({ myIssuesSet: true, selection: DISTRICT });
    expect(screen.queryByTestId('explore.map-notes')).toBeNull();
    // Beside a list the notes stand clear of the place: they stay.
    drawn.redraw({
      myIssuesSet: true,
      selection: DISTRICT,
      wide: { on: false, onToggle: vi.fn() },
    });
    expect(screen.queryByTestId('explore.map-notes')).not.toBeNull();
  });

  it('goes back to a view exactly, and the choice it came from does not take the camera again', async () => {
    const drawn = draw(FEDERAL);
    ready();
    mapFake.scriptCamera(CAMERA);
    await settle(() => {
      mapFake.emitPress(hitOn([district(7, 'Fixture District 7')], [-80.1, 35.3]));
    });
    expect(callsOf('fitBounds')).toHaveLength(1);
    const view = {
      bounds: [-100, 25, -70, 45] as LngLatBounds,
      zoom: 4.2,
      area: 'lower48' as const,
    };
    await settle(() => {
      drawn.redraw({ ...FEDERAL, cameraRequest: { seq: 1, kind: 'view', view } });
    });
    await settle(() => {
      drawn.redraw({ ...FEDERAL, cameraRequest: null });
    });
    const fits = callsOf('fitBounds');
    expect(fits).toHaveLength(2);
    expect(fits[1]?.bounds).toEqual(view.bounds);
    expect(fits[1]?.opts).toEqual({
      durationMs: 1200,
      maxZoom: 16,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
    });
  });

  it('shows the chosen place whole again when the map gets another width', async () => {
    const onToggle = vi.fn();
    const drawn = draw({ ...FEDERAL, wide: { on: false, onToggle } }, { size: [640, 820] });
    ready();
    mapFake.scriptCamera(CAMERA);
    await settle(() => {
      mapFake.emitPress(hitOn([district(7, 'Fixture District 7')], [-80.1, 35.3]));
    });
    expect(callsOf('fitBounds')).toHaveLength(1);
    const chosen = { ...FEDERAL, selection: DISTRICT };
    drawn.redraw({ ...chosen, wide: { on: false, onToggle } });
    // The button alone moves nothing: the map has not got its new width yet.
    await settle(() => {
      drawn.redraw({ ...chosen, wide: { on: true, onToggle } });
    });
    expect(callsOf('fitBounds')).toHaveLength(1);
    const widen = async (width: number): Promise<void> => {
      await settle(() => {
        layOut(document.body, [width, 820]);
      });
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, motion.duration.sheet + 50);
        });
      });
    };
    await widen(1120);
    expect(callsOf('fitBounds')).toHaveLength(2);
    // Another window too, as long as the map stands where it was put.
    const shown = { ...CAMERA, center: [-80, 35.5] as const, zoom: 9.5 };
    act(() => {
      mapFake.emitCameraIdle(shown);
    });
    await widen(1240);
    expect(callsOf('fitBounds')).toHaveLength(3);
    // A person who has moved the map since keeps the view.
    act(() => {
      mapFake.emitCameraIdle(shown);
      mapFake.emitCameraIdle({ ...shown, center: [-80.3, 35.2] });
    });
    await widen(1340);
    expect(callsOf('fitBounds')).toHaveLength(3);
  });

  it('a map made again in another size shows the chosen place whole, once', async () => {
    const chosen: Partial<OfficeMapProps> = {
      ...FEDERAL,
      selection: DISTRICT,
      sessionViewport: { bounds: [-81, 34, -79, 37], zoom: 8, area: 'lower48' },
    };
    draw(chosen, { size: [932, 430] });
    ready();
    mapFake.scriptCamera({ ...CAMERA, zoom: 8 });
    mapFake.scriptFeatures([district(7, 'Fixture District 7')]);
    expect(callsOf('fitBounds')).toHaveLength(0);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(callsOf('fitBounds').map((call) => call.bounds)).toEqual([[-80.5, 35.2, -79.5, 35.8]]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(callsOf('fitBounds')).toHaveLength(1);
  });

  it('a turned map leaves the place where the person had moved it to', async () => {
    const session = { bounds: [-81, 34, -79, 37], zoom: 8, area: 'lower48' } as const;
    const chosen = { districtId: DISTRICT.districtId, moved: true, box: null };
    draw(
      { ...FEDERAL, selection: DISTRICT, sessionViewport: { ...session, chosen } },
      { size: [932, 430] },
    );
    ready();
    mapFake.scriptCamera({ ...CAMERA, zoom: 8 });
    mapFake.scriptFeatures([district(7, 'Fixture District 7')]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect([...callsOf('fitBounds'), ...callsOf('flyTo')]).toEqual([]);
  });

  it('a turned map shows the whole place by the box it had, though only a part of it is drawn', async () => {
    const box = [-83, 35, -79, 36] as const;
    draw(
      {
        ...FEDERAL,
        selection: DISTRICT,
        sessionViewport: {
          bounds: [-81, 34, -79, 37],
          zoom: 8,
          area: 'lower48',
          chosen: { districtId: DISTRICT.districtId, moved: false, box },
        },
      },
      { size: [932, 430] },
    );
    ready();
    mapFake.scriptCamera({ ...CAMERA, zoom: 8 });
    mapFake.scriptFeatures([district(7, 'Fixture District 7')]);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(callsOf('fitBounds').map((call) => call.bounds)).toEqual([box]);
  });

  it('says with the view what a turned map needs of the chosen place: its box, and a move by hand', async () => {
    vi.useFakeTimers();
    try {
      const onViewportChange = vi.fn<OfficeMapProps['onViewportChange']>();
      const drawn = draw({ ...FEDERAL, onViewportChange });
      ready();
      const view: MapCamera = { center: [-80, 35.5], zoom: 7, bounds: [-84, 33, -76, 38] };
      mapFake.scriptCamera(view);
      mapFake.scriptFeatures([district(7, 'Fixture District 7')]);
      await settle(() => {
        mapFake.emitPress(hitOn([district(7, 'Fixture District 7')], [-80, 35.5]));
      });
      drawn.redraw({ ...FEDERAL, onViewportChange, selection: DISTRICT });
      act(() => {
        vi.advanceTimersByTime(2000);
        mapFake.emitCameraIdle(view);
      });
      await settle(() => {
        mapFake.emitSettled();
      });
      act(() => {
        vi.advanceTimersByTime(300);
      });
      const last = (): unknown => onViewportChange.mock.calls.at(-1)?.[0].chosen;
      const box = [-80.5, 35.2, -79.5, 35.8];
      expect(last()).toEqual({ districtId: DISTRICT.districtId, moved: false, box });
      act(() => {
        mapFake.emitCameraIdle({ ...view, center: [-80, 37], bounds: [-84, 34.5, -76, 39.5] });
        vi.advanceTimersByTime(300);
      });
      expect(last()).toEqual({ districtId: DISTRICT.districtId, moved: true, box });
    } finally {
      vi.useRealTimers();
    }
  });

  it('says where a move goes when it starts, and shows a place come back to before that', async () => {
    const onViewportChange = vi.fn<OfficeMapProps['onViewportChange']>();
    const drawn = draw({ ...FEDERAL, onViewportChange });
    ready();
    mapFake.scriptCamera(CAMERA);
    act(() => {
      mapFake.emitCameraIdle({ ...CAMERA, zoom: 4 });
    });
    onViewportChange.mockClear();
    await settle(() => {
      mapFake.emitPress(hitOn([district(7, 'Fixture District 7')], [-80.1, 35.3]));
    });
    // Both at once: the view the place was chosen from, and then where the map goes.
    expect(onViewportChange).toHaveBeenCalledTimes(2);
    expect(onViewportChange.mock.calls[0]?.[0].zoom).toBe(4);
    const [going] = onViewportChange.mock.calls[1] ?? [];
    const [west = 0, south = 0, east = 0, north = 0] = going?.bounds ?? [];
    expect(west).toBeLessThan(-80.5);
    expect(east).toBeGreaterThan(-79.5);
    expect(south).toBeLessThan(35.2);
    expect(north).toBeGreaterThan(35.8);
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 300);
      });
    });
    expect(onViewportChange).toHaveBeenCalledTimes(2);

    // The way back to a place the map had not shown yet: that place, whole.
    const before = callsOf('fitBounds').length;
    await settle(() => {
      drawn.redraw({
        ...FEDERAL,
        onViewportChange,
        selection: DISTRICT,
        cameraRequest: { seq: 1, kind: 'chosen' },
      });
    });
    expect(callsOf('fitBounds')).toHaveLength(before + 1);
    expect(callsOf('fitBounds').at(-1)?.bounds).toEqual([-80.5, 35.2, -79.5, 35.8]);
  });

  it('opens the place that was searched for, once the map is there', async () => {
    const onSelectionChange = vi.fn();
    const drawn = draw({ onSelectionChange });
    ready();
    mapFake.scriptCamera(CAMERA);
    const town = (id: number, kind: string, layerId: string): MapFeature => ({
      ...district(id, `Fixture ${kind}`),
      layerId,
      properties: { district_id: `d_fixture_${kind}`, name: `Fixture ${kind}`, kind, n: 2 },
    });
    mapFake.scriptFeatures([town(4, 'city', 'cr-local-fill'), town(5, 'county', 'cr-county-fill')]);
    const search = (seq: number, choose: 'county' | 'smallest' | 'township'): Promise<void> =>
      settle(() => {
        drawn.redraw({
          onSelectionChange,
          cameraRequest: { seq, kind: 'point', point: [-80, 35.5], zoom: 10, choose },
        });
      });
    const arrive = (): Promise<void> =>
      settle(() => {
        mapFake.emitCameraIdle(CAMERA);
        mapFake.emitSettled();
      });
    await search(1, 'county');
    // The tiles of the view it leaves can settle first: they are not the place's.
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(onSelectionChange).not.toHaveBeenCalled();
    await arrive();
    expect(onSelectionChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ districtId: 'd_fixture_county', name: 'Fixture county' }),
      'press',
    );
    await search(2, 'smallest');
    await arrive();
    expect(onSelectionChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ districtId: 'd_fixture_city' }),
      'press',
    );
    // None of that kind is drawn there: the map shows the point and opens nothing in its place.
    onSelectionChange.mockClear();
    await search(3, 'township');
    await arrive();
    expect(onSelectionChange).not.toHaveBeenCalled();
    // A person who moves the map on their way has gone somewhere else.
    await search(4, 'county');
    await settle(() => {
      mapFake.emitCameraIdle(CAMERA);
      mapFake.emitMoveStart();
      mapFake.emitSettled();
    });
    expect(onSelectionChange).not.toHaveBeenCalled();
  });

  it('an Escape that clears the place closes nothing else, and one with no place goes on to the page', () => {
    const heard = vi.fn();
    document.addEventListener('keydown', heard);
    try {
      const drawn = draw(
        { selection: DISTRICT, wide: { on: true, onToggle: vi.fn() } },
        { size: DESKTOP },
      );
      ready();
      const escape = (): void => {
        act(() => {
          mapFake.emitKeyCommand('clear');
        });
        fireEvent.keyDown(screen.getByTestId('explore.map'), { key: 'Escape' });
      };
      escape();
      expect(heard).not.toHaveBeenCalled();
      drawn.redraw({ selection: null, wide: { on: true, onToggle: vi.fn() } });
      escape();
      expect(heard).toHaveBeenCalledTimes(1);
    } finally {
      document.removeEventListener('keydown', heard);
    }
  });

  it('no wide map button where there is no list beside the map', () => {
    draw();
    ready();
    expect(screen.queryByTestId('explore.map-wide')).toBeNull();
  });

  it('the status line', () => {
    draw();
    expect(screen.getByTestId('explore.map-status').textContent).toBe('loading 0');
    ready(0);
    expect(screen.getByTestId('explore.map-status').textContent).toBe('ready 0');
    ready(2);
    expect(screen.getByTestId('explore.map-status').textContent).toBe('ready 2');
    // No page draws it: it stands in the page for the tests alone.
    const box = screen.getByTestId('explore.map-status').parentElement;
    if (box === null) throw new Error('the status line stands in no box');
    expect(getComputedStyle(box).display).toBe('none');
  });

  it('has labels and roles', () => {
    draw({ coverage: FIXTURE_COVERAGE_TWO }, { size: DESKTOP });
    ready();
    const named = (testID: string): [string | null, string | null] => {
      const element = screen.getByTestId(testID);
      return [element.getAttribute('role'), element.getAttribute('aria-label')];
    };
    expect(named('explore.level')).toEqual(['radiogroup', 'Level of government']);
    expect(named('explore.level-all')).toEqual(['radio', 'All']);
    expect(named('explore.level-local')).toEqual(['radio', 'Local']);
    expect(named('explore.level-county')).toEqual(['radio', 'County']);
    expect(named('explore.level-state')).toEqual(['radio', 'State']);
    expect(named('explore.level-federal')).toEqual(['radio', 'Federal']);
    expect(named('explore.level-special')).toEqual(['radio', 'Special']);
    expect(screen.getByTestId('explore.level-all').getAttribute('aria-checked')).toBe('true');
    expect(named('explore.map-near-me')).toEqual(['button', 'Near me']);
    expect(named('explore.map-jump')).toEqual(['button', 'Jump to a region']);
    expect(named('explore.map-zoom-in')).toEqual(['button', 'Zoom in']);
    expect(named('explore.map-zoom-out')).toEqual(['button', 'Zoom out']);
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

    // The move takes its time: the view it ends on is the one that is kept.
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, motion.duration.cameraFly);
      });
    });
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

describe('OfficeMap, the whole country', () => {
  const CALIFORNIA = [-119.7, 36.7] as const;
  const RHODE_ISLAND = [-71.5, 41.6] as const;
  const NEW_ENGLAND = ['CT', 'MA', 'NH', 'RI', 'VT'];

  /** What the map's own layer of the states answers with. */
  function onCountry(code: string): MapFeature {
    return {
      layerId: 'cr-country-fill',
      sourceId: 'cr-country',
      id: 1,
      properties: { kind: 'state', st: code },
      point: null,
      bounds: [-124, 32, -114, 42],
    };
  }

  function layerOf(id: string): MapLayerSpec {
    const layer = lastProps().layers.find((each) => each.id === id);
    if (layer === undefined) throw new Error(`no layer ${id}`);
    return layer;
  }

  /** The states drawn as chosen. */
  function lit(): string[] {
    const { filter } = layerOf('cr-country-lit-fill');
    const codes = (filter as unknown[][])[2]?.[2] as string[];
    return codes.filter((code) => code !== '');
  }

  function held(): boolean {
    return layerOf('cr-country-line').paint['line-opacity'] === 1;
  }

  /** The map on its opening view, with the shapes of the states there. */
  async function drawCountry(
    overrides: Partial<OfficeMapProps> = {},
    options: Parameters<typeof draw>[1] = {},
  ): Promise<Drawn & { opened: MapCamera }> {
    const drawn = draw(overrides, options);
    const opened = surfaceCamera(options.size ?? PHONE);
    mapFake.scriptCamera(opened);
    mapFake.scriptFeatures([]);
    await settle(ready);
    await waitFor(() => {
      expect(lastProps().geojson['cr-country']?.features.length).toBeGreaterThan(49);
    });
    return { ...drawn, opened };
  }

  it('one press on a state chooses it as its number would, with one move, and lights it at once', async () => {
    const onSelectionChange = vi.fn();
    await drawCountry({ onSelectionChange });
    act(() => {
      mapFake.emitPress(hitOn([onCountry('CA')], CALIFORNIA));
      // In the same turn: nothing has been read of the map yet.
      expect(onSelectionChange).toHaveBeenCalledTimes(1);
    });
    expect(onSelectionChange).toHaveBeenCalledWith(
      {
        kind: 'district',
        districtId: 'a5fbaf32-1e26-5b4c-b8ed-bc4266ce819c',
        tileId: null,
        level: 'state',
        districtKind: 'state',
        name: 'California',
        officeCount: null,
        state: 'CA',
        outline: null,
      },
      'press',
    );
    expect(lit()).toEqual(['CA']);
    expect(held()).toBe(true);
    await settle(() => undefined);
    // Its box is known, so the one move ends where the numbers of its counties begin, as from its number.
    const flights = callsOf('flyTo');
    expect(flights).toHaveLength(1);
    expect(callsOf('fitBounds')).toEqual([]);
    expect(flights[0]?.target.center[0]).toBeCloseTo(-119.3, 0);
    expect(flights[0]?.target.zoom).toBeGreaterThan(4.5);
    expect(flights[0]?.opts.durationMs).toBe(1200);
  });

  it('keeps the shape of the pressed state until its tiles are drawn', async () => {
    const drawn = await drawCountry();
    act(() => {
      mapFake.emitPress(hitOn([onCountry('CA')], CALIFORNIA));
    });
    act(() => {
      mapFake.emitCameraIdle({ center: CALIFORNIA, zoom: 4.9, bounds: [-126, 28, -112, 44] });
    });
    expect(held()).toBe(true);
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(held()).toBe(false);

    // A move cut short under the numbers waits for nothing.
    act(() => {
      mapFake.emitCameraIdle(drawn.opened);
      mapFake.emitPress(hitOn([onCountry('CA')], CALIFORNIA));
    });
    expect(held()).toBe(true);
    act(() => {
      mapFake.emitCameraIdle({ ...drawn.opened, zoom: 2.6 });
    });
    expect(held()).toBe(false);
  });

  it('small states under one finger: the press shows their region and chooses nothing', async () => {
    const onSelectionChange = vi.fn();
    await drawCountry({ onSelectionChange });
    await settle(() => {
      mapFake.emitPress(hitOn([onCountry('RI')], RHODE_ISLAND));
    });
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(lit()).toEqual(NEW_ENGLAND);
    const fits = callsOf('fitBounds');
    expect(fits).toHaveLength(1);
    expect(fits[0]?.bounds[0]).toBeCloseTo(-73.7, 0);
    expect(fits[0]?.bounds[3]).toBeCloseTo(45.3, 0);
    // Closer in, each state has its number and no county has one yet.
    expect(fits[0]?.opts.maxZoom).toBeLessThan(5);
  });

  it('a press beside a shore means the state, and one on the open sea or in Canada nothing', async () => {
    const onSelectionChange = vi.fn();
    await drawCountry({ onSelectionChange });
    await settle(() => {
      mapFake.emitPress(hitOn([], [-105, 54]));
      mapFake.emitPress(hitOn([], [-62, 30]));
    });
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(callsOf('fitBounds')).toEqual([]);
    await settle(() => {
      mapFake.emitPress(hitOn([], [-79.4, 27]));
    });
    expect(onSelectionChange.mock.calls[0]?.[0]).toMatchObject({ state: 'FL', name: 'Florida' });
  });

  it('from the first zoom of the tiles on a press means what it did', async () => {
    const onSelectionChange = vi.fn();
    await drawCountry({ onSelectionChange });
    act(() => {
      mapFake.emitCameraIdle({ center: CALIFORNIA, zoom: 3.3, bounds: [-135, 20, -105, 50] });
    });
    await settle(() => {
      mapFake.emitPress(hitOn([], CALIFORNIA));
    });
    expect(onSelectionChange).not.toHaveBeenCalled();
    expect(callsOf('fitBounds')).toEqual([]);
  });

  it('the region asked for again shows the whole country, and leaves the chosen place', async () => {
    const onSelectionChange = vi.fn();
    const coverage = FIXTURE_COVERAGE_TWO;
    const drawn = await drawCountry({ onSelectionChange, coverage });
    act(() => {
      mapFake.emitPress(hitOn([onCountry('CA')], CALIFORNIA));
    });
    act(() => {
      mapFake.emitCameraIdle({ center: CALIFORNIA, zoom: 4.9, bounds: [-126, 28, -112, 44] });
    });
    const [selection] = onSelectionChange.mock.calls[0] as [MapSelection];
    await settle(() => {
      drawn.redraw({ selection, coverage });
    });
    fireEvent.click(screen.getByTestId('explore.map-jump'));
    await settle(() => {
      fireEvent.click(screen.getByTestId('explore.map-jump-lower48'));
    });
    expect(onSelectionChange).toHaveBeenLastCalledWith(null, 'clear');
    const last = callsOf('fitBounds').at(-1);
    expect(last?.bounds).toEqual(REGIONS.lower48.fit);
    expect(last?.opts.padding).toMatchObject({ left: 12, right: 12 });
  });

  it('the zoom buttons go over the change from the letters to the numbers in one step', async () => {
    const { opened } = await drawCountry();
    // The library's own step of a key would end between them, so the map takes it.
    let taken = false;
    await settle(() => {
      taken = mapFake.emitZoomKey(1);
    });
    expect(taken).toBe(true);
    expect(callsOf('flyTo').at(-1)?.target.zoom).toBeGreaterThanOrEqual(3.2);
    const closer = { ...opened, zoom: 3.2 };
    mapFake.scriptCamera(closer);
    act(() => {
      mapFake.emitCameraIdle(closer);
    });
    await settle(() => {
      mapFake.emitZoomKey(-1);
    });
    // Out again to the view the map opened on.
    expect(callsOf('fitBounds').at(-1)?.bounds).toEqual(REGIONS.lower48.fit);
    // Far from it every key is the library's.
    act(() => {
      mapFake.emitCameraIdle({ ...opened, zoom: 9 });
    });
    expect(mapFake.emitZoomKey(1)).toBe(false);
  });

  it('a pinch that ends between the letters and the numbers goes on the way it was going', async () => {
    const onViewportChange = vi.fn();
    const { opened } = await drawCountry({ onViewportChange });
    const flown = callsOf('flyTo').length;
    onViewportChange.mockClear();
    act(() => {
      mapFake.emitCameraIdle({ ...opened, zoom: 3.07 });
    });
    expect(callsOf('flyTo')).toHaveLength(flown + 1);
    const on = callsOf('flyTo').at(-1);
    expect(on?.target.zoom).toBe(3.2);
    // It grows where it stands: about the middle of what is drawn, whatever the controls cover.
    const [west, south, east, north] = opened.bounds;
    const middle = mercatorBoundsToLngLat([
      ...lngLatToMercator([west, south]),
      ...lngLatToMercator([east, north]),
    ]);
    expect(on?.target.center[0]).toBeCloseTo((middle[0] + middle[2]) / 2, 6);
    expect(on?.opts.padding).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    // Nothing is asked for on the way: the view that counts is the one it ends on.
    expect(onViewportChange).not.toHaveBeenCalled();
    act(() => {
      mapFake.emitCameraIdle({ ...opened, zoom: 3.2 });
    });
    expect(callsOf('flyTo')).toHaveLength(flown + 1);
    act(() => {
      mapFake.emitCameraIdle({ ...opened, zoom: 3.12 });
    });
    expect(callsOf('flyTo')).toHaveLength(flown + 2);
    expect(callsOf('flyTo').at(-1)?.target.zoom).toBeLessThan(3);
  });

  it('claims nothing about the states under a filter or a level, and names no closer borders', async () => {
    await drawCountry({ filter: { ...levelFilter('state'), ...RENT_PAID, level: 'state' } });
    act(() => {
      mapFake.emitCameraIdle(surfaceCamera(PHONE));
    });
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(screen.queryByTestId('explore.map-none-here')).toBeNull();
    expect(layerOf('cr-country-fill').paint['fill-opacity']).toEqual([
      'interpolate',
      ['linear'],
      ['zoom'],
      3,
      expect.any(Number),
      3.08,
      0,
    ]);
    expect(lit()).toEqual([]);
  });

  it('the pointer lights the state a press would open and names it', async () => {
    await drawCountry({}, { size: [560, 900] });
    act(() => {
      mapFake.emitHover(hitOn([onCountry('CA')], CALIFORNIA));
    });
    expect(lit()).toEqual(['CA']);
    expect((await screen.findByTestId('explore.map-tooltip')).textContent).toContain('California');
    act(() => {
      mapFake.emitHover(hitOn([onCountry('RI')], RHODE_ISLAND));
    });
    expect(lit()).toEqual(NEW_ENGLAND);
    expect(screen.queryByTestId('explore.map-tooltip')).toBeNull();
    act(() => {
      mapFake.emitHover(null);
    });
    expect(lit()).toEqual([]);
  });

  it('the mark of the keyboard lights the state under it, for as long as the map has the focus', async () => {
    await drawCountry();
    // In Colorado, which Enter would open.
    mapFake.scriptCamera({ ...surfaceCamera(PHONE), center: [-105.5, 39] });
    await settle(() => {
      mapFake.emitFocus({ focused: true, keyboard: true });
    });
    expect(lit()).toEqual(['CO']);
    await settle(() => {
      mapFake.emitFocus({ focused: false, keyboard: false });
    });
    expect(lit()).toEqual([]);
  });

  it('every state is a button for the keyboard and a screen reader, one Tab stop in all', async () => {
    const onSelectionChange = vi.fn();
    await drawCountry({ onSelectionChange });
    const group = screen.getByRole('group', { name: 'States' });
    const buttons = [...group.querySelectorAll<HTMLElement>('[role="button"], button')];
    expect(buttons).toHaveLength(49);
    expect(buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1);
    // Small ones too: with a name there is nothing to guess.
    const small = screen.getByRole('button', { name: 'Rhode Island, open' });
    act(() => {
      small.focus();
    });
    expect(lit()).toEqual(['RI']);
    await settle(() => {
      fireEvent.click(small);
    });
    expect(onSelectionChange.mock.calls).toHaveLength(1);
    expect(onSelectionChange.mock.calls[0]?.[0]).toMatchObject({ state: 'RI' });
    expect(onSelectionChange.mock.calls[0]?.[1]).toBe('key');
    act(() => {
      mapFake.emitCameraIdle({ center: RHODE_ISLAND, zoom: 7, bounds: [-73, 41, -70, 43] });
    });
    expect(screen.queryByRole('group', { name: 'States' })).toBeNull();
  });

  it('reduced motion takes the map there at once', async () => {
    await drawCountry({}, { reducedMotion: true });
    await settle(() => {
      mapFake.emitPress(hitOn([onCountry('CA')], CALIFORNIA));
    });
    expect(callsOf('flyTo').map((call) => call.opts.durationMs)).toEqual([0]);
    expect(callsOf('fitBounds')).toEqual([]);
  });

  it('a wider map keeps the whole country, and goes back to it', async () => {
    const onToggle = vi.fn();
    const narrow = [560, 820] as const;
    const drawn = await drawCountry({ wide: { on: false, onToggle } }, { size: narrow });
    const widen = async (on: boolean, width: number): Promise<void> => {
      await settle(() => {
        drawn.redraw({ wide: { on, onToggle } });
      });
      await settle(() => {
        layOut(document.body, [width, 820]);
      });
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, motion.duration.sheet + 50);
        });
      });
    };
    await widen(true, 1240);
    expect(lastProps().minZoom).toBe(3);
    expect(callsOf('fitBounds').map((call) => call.bounds)).toEqual([REGIONS.lower48.fit]);
    act(() => {
      mapFake.emitCameraIdle({ center: [-95.9, 38], zoom: 3.6, bounds: [-126, 18, -65, 53] });
    });
    await widen(false, 560);
    expect(lastProps().minZoom).toBeLessThan(3);
    expect(callsOf('fitBounds')).toHaveLength(2);
    const back = surfaceCamera(narrow);
    act(() => {
      mapFake.emitCameraIdle(back);
    });
    // Not where a person has gone elsewhere since.
    act(() => {
      const half = (560 / (512 * 2 ** 9)) * 180;
      const bounds = [-80 - half, 35, -80 + half, 36] as const;
      mapFake.emitCameraIdle({ center: [-80, 35.5], zoom: 9, bounds });
    });
    await widen(true, 1240);
    expect(callsOf('fitBounds')).toHaveLength(2);
  });

  it('a press on letters that stand beside their state opens it, and the pointer lights it there', async () => {
    const onSelectionChange = vi.fn();
    await drawCountry({ onSelectionChange });
    // The letters of Florida, in the Gulf: no shape is under them.
    act(() => {
      mapFake.emitHover(hitOn([], [-84.6, 27.7]));
    });
    expect(lit()).toEqual(['FL']);
    await settle(() => {
      mapFake.emitPress(hitOn([], [-84.6, 27.7]));
    });
    expect(onSelectionChange.mock.calls[0]?.[0]).toMatchObject({ state: 'FL' });
  });

  it('a map that says again in a flight that it is ready, as one without a network does, flies on', async () => {
    const { opened } = await drawCountry();
    await settle(() => {
      mapFake.emitPress(hitOn([onCountry('CA')], CALIFORNIA));
    });
    expect(callsOf('flyTo')).toHaveLength(1);
    // On its way, between the letters and the numbers.
    mapFake.scriptCamera({ ...opened, zoom: 3.1 });
    for (let tile = 1; tile < 5; tile += 1) {
      await settle(() => {
        ready(0, tile);
      });
    }
    expect(callsOf('flyTo')).toHaveLength(1);
  });

  it('an opening view that could not be read is read with the next chance', async () => {
    const onViewportChange = vi.fn();
    draw({ onViewportChange });
    mapFake.scriptCamera(null);
    await settle(ready);
    mapFake.scriptCamera(surfaceCamera(PHONE));
    await settle(ready);
    await waitFor(() => {
      expect(onViewportChange).toHaveBeenCalledTimes(1);
    });
  });

  it('the small states with nothing under the filters say so', async () => {
    const { opened } = await drawCountry({ filter: { ...RENT_PAID, level: null } });
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    await settle(() => {
      mapFake.emitSettled();
    });
    // Of the letters nothing is known.
    expect(empty()).toBeNull();
    await settle(() => {
      mapFake.emitPress(hitOn([onCountry('RI')], RHODE_ISLAND));
    });
    const region: MapCamera = { center: [-71.5, 43], zoom: 4.99, bounds: [-78, 36, -65, 48] };
    const look = async (camera: MapCamera): Promise<void> => {
      mapFake.scriptCamera(camera);
      act(() => {
        mapFake.emitCameraIdle(camera);
      });
      await settle(() => {
        mapFake.emitSettled();
      });
    };
    await look(region);
    expect(empty()?.textContent).toBe('No offices here match your filters.');
    expect(screen.queryByTestId('explore.map-prompt')).toBeNull();
    // Away from the region a state may have its number out of view.
    await look({ ...region, bounds: [-90, 36, -77, 48] });
    expect(empty()).toBeNull();
    await look(opened);
    expect(empty()).toBeNull();
  });

  it('the small states with offices, or with no filter, say nothing', async () => {
    const drawn = await drawCountry({ filter: { ...RENT_PAID, level: null } });
    const empty = (): HTMLElement | null => screen.queryByTestId('explore.map-empty');
    await settle(() => {
      mapFake.emitPress(hitOn([onCountry('RI')], RHODE_ISLAND));
    });
    const number = {
      ...onCountry('RI'),
      layerId: 'cr-numbers',
      sourceId: 'cr-offices',
      properties: { cluster: true, st: 'RI', count: 40, n: 40, 'c:l2112.1': 40 },
    };
    const region: MapCamera = { center: [-71.5, 43], zoom: 4.99, bounds: [-78, 36, -65, 48] };
    mapFake.scriptCamera(region);
    mapFake.scriptFeatures([number]);
    act(() => {
      mapFake.emitCameraIdle(region);
    });
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeNull();
    mapFake.scriptFeatures([]);
    drawn.redraw({ filter: levelFilter(null) });
    await settle(() => {
      mapFake.emitSettled();
    });
    expect(empty()).toBeNull();
  });

  it('a state that does not fit is shown round its people', async () => {
    await drawCountry({}, { size: [360, 480] });
    await settle(() => {
      mapFake.emitPress(hitOn([onCountry('CA')], CALIFORNIA));
    });
    const [fly] = callsOf('flyTo');
    expect(fly?.target.zoom).toBe(5);
    // The middle of the box is at 37.4 and that of the letters at 36.7.
    expect(fly?.target.center[1]).toBeLessThan(36.3);
    expect(fly?.target.center[1]).toBeGreaterThan(35);
  });

  it('a turned phone shows the whole country again, also after a map too low for it', async () => {
    const onViewportChange = vi.fn();
    const first = await drawCountry({ onViewportChange });
    act(() => {
      mapFake.emitCameraIdle(first.opened);
    });
    await waitFor(() => {
      expect(onViewportChange).toHaveBeenCalled();
    });
    const portrait = onViewportChange.mock.lastCall?.[0] as MapViewport;
    expect(portrait.country).toBe(true);
    cleanup();

    // On its side the map begins at the numbers, and cuts the country above and below.
    const side = [844, 200] as const;
    onViewportChange.mockClear();
    draw({ onViewportChange, sessionViewport: portrait }, { size: side });
    expect(lastProps().minZoom).toBe(3);
    expect(lastProps().initialBounds).toEqual(REGIONS.lower48.fit);
    // The box the camera is held in is no wider than the map, which goes a little closer for it.
    const cut = { ...surfaceCamera(side), zoom: 3.07, bounds: [-160, 30, -35, 47] as const };
    mapFake.scriptCamera(cut);
    await settle(ready);
    await waitFor(() => {
      expect(onViewportChange).toHaveBeenCalled();
    });
    const landscape = onViewportChange.mock.lastCall?.[0] as MapViewport;
    expect(landscape.country).toBe(true);
    // Until the person goes somewhere.
    onViewportChange.mockClear();
    act(() => {
      mapFake.emitCameraIdle({ ...cut, center: [-85, 39], bounds: [-147, 30, -22, 47] });
    });
    await waitFor(() => {
      expect(onViewportChange).toHaveBeenCalled();
    });
    expect((onViewportChange.mock.lastCall?.[0] as MapViewport).country).toBeUndefined();
    cleanup();

    draw({ sessionViewport: landscape });
    expect(lastProps().initialBounds).toEqual(REGIONS.lower48.fit);
  });

  it('a map that only grows higher keeps the whole country too, and shows it as before when it is low again', async () => {
    const onToggle = vi.fn();
    const drawn = await drawCountry({ wide: { on: false, onToggle } }, { size: [700, 330] });
    act(() => {
      mapFake.emitCameraIdle(drawn.opened);
    });
    const heighten = async (on: boolean, height: number): Promise<void> => {
      await settle(() => {
        drawn.redraw({ wide: { on, onToggle } });
      });
      await settle(() => {
        layOut(document.body, [700, height]);
      });
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, motion.duration.sheet + 50);
        });
      });
    };
    await heighten(true, 988);
    expect(callsOf('fitBounds').map((call) => call.bounds)).toEqual([REGIONS.lower48.fit]);
    act(() => {
      mapFake.emitCameraIdle({ center: [-95.9, 38], zoom: 3.04, bounds: [-126, 3, -65, 62] });
    });
    await heighten(false, 330);
    expect(callsOf('fitBounds')).toHaveLength(2);
  });

  it('a map with room for the numbers has none of it', async () => {
    draw({}, { size: DESKTOP });
    await settle(ready);
    expect(lastProps().minZoom).toBe(3);
    expect(lastProps().geojson['cr-country']?.features).toEqual([]);
    expect(layerOf('cr-country-fill').layout['visibility']).toBe('none');
    expect(screen.queryByRole('group', { name: 'States' })).toBeNull();
  });
});

describe('OfficeMap, the first open', () => {
  /** The fixture city's box: a home area in the lower 48. */
  const HOME: LngLatBounds = mercatorBoundsToLngLat([-8_910_000, 4_225_000, -8_890_000, 4_245_000]);
  /** The camera the surface opens on: the whole region. */
  const C0: MapCamera = { center: [-98.5, 39.5], zoom: 3, bounds: [-124.9, 24.4, -66.9, 49.4] };
  /** A fixture camera over the home area, where the flight ends. */
  const C1: MapCamera = { center: [-79.95, 35.5], zoom: 11, bounds: [-80.2, 35.3, -79.7, 35.7] };
  const TIMERS = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const;

  function firstOpen(overrides: Partial<OfficeMapProps> = {}): Partial<OfficeMapProps> {
    return {
      filter: levelFilter(null),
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
      layerId: 'cr-local-fill',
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

  /** The view the flight home starts at: the middle of the country, where the tiles begin. */
  function expectFlightStart(): void {
    const { center, zoom } = surfaceCamera(PHONE);
    const [west, , east] = REGIONS.lower48.fit;
    expect(zoom).toBeCloseTo(3, 6);
    expect(center[0]).toBeCloseTo((west + east) / 2, 0);
  }

  it('first open creates the surface on the middle of the region with nothing drawn', () => {
    draw(firstOpen());
    expectFlightStart();
    expect(layerOf('cr-country-line').layout['visibility']).toBe('none');
    expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(0);
    expect(layerOf('cr-places-local-line').layout['visibility']).toBe('visible');
    expect(layerOf('cr-places-state-line').paint['line-opacity']).toBe(0);
    expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(0);
    expect(layerOf('cr-numbers').paint['icon-opacity']).toBe(0);
    expect(lastProps().geojson['cr-overlay']?.features).toEqual([]);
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
      expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(0);
      // The larger places' lines wait with them.
      expect(layerOf('cr-places-county-line').paint['line-opacity']).toBe(0);

      idle(C1);
      expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(1);
      expect(layerOf('cr-places-state-line').paint['line-opacity']).toBe(1);
      expect(layerOf('cr-places-county-line').paint['line-opacity']).toBe(1);
      expect(lastProps().geojson['cr-overlay']?.features).toEqual([]);
      expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(0);

      pass(299);
      expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(0);
      pass(1);
      expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);
      expect(layerOf('cr-numbers').paint['icon-opacity']).not.toBe(0);
    });
  });

  it('first open shows the districts without an idle, when the flight cannot move', async () => {
    await timed(async () => {
      draw(firstOpen());
      await settle(ready);
      pass(1499);
      expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(0);
      pass(1);
      expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(1);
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
    expect(layerOf('cr-places-state-line').paint['line-opacity']).toBe(1);
  });

  it('plus on the way home goes to the home area, one level closer', async () => {
    draw(firstOpen(), { size: DESKTOP });
    mapFake.scriptCamera(C0);
    await settle(ready);
    const home = callsOf('fitBounds')[0];
    expect(home?.opts.durationMs).toBeGreaterThan(0);
    await settle(() => {
      fireEvent.click(screen.getByTestId('explore.map-zoom-in'));
    });
    const next = callsOf('flyTo')[0];
    expect(next?.target.center[0]).toBeCloseTo((HOME[0] + HOME[2]) / 2, 6);
    expect(next?.target.center[1]).toBeCloseTo((HOME[1] + HOME[3]) / 2, 2);
    expect(next?.target.zoom).toBeGreaterThan(C1.zoom);
    expect(next?.opts.padding).toEqual(home?.opts.padding);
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

  it('says nothing of closer borders before the districts are drawn', async () => {
    draw(firstOpen({ filter: levelFilter('local') }));
    // The whole region is below the local level's first zoom.
    await settle(ready);
    expect(screen.queryByTestId('explore.map-borders')).toBeNull();
    idle({ ...C1, zoom: 4 });
    expect(screen.getByTestId('explore.map-borders').textContent).toBe(
      'Zoom in to see city and town borders.',
    );
  });

  it('first open with a level chosen fades its districts in, framed by the larger ones', async () => {
    draw(firstOpen({ filter: levelFilter('local') }));
    await settle(ready);
    expect(layerOf('cr-local-fill').paint['fill-opacity']).toBe(0);
    expect(layerOf('cr-county-line').paint['line-opacity']).toBe(0);
    idle(C1);
    expect(layerOf('cr-local-fill').paint['fill-opacity']).not.toBe(0);
    expect(layerOf('cr-county-line').paint['line-opacity']).toBe(1);
    expect(layerOf('cr-places-county-line').layout['visibility']).toBe('none');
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
    expectFlightStart();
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
    expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(1);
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
    expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(1);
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
    expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(1);
    expect(layerOf('cr-places-state-line').paint['line-opacity']).toBe(1);
    expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);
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
    expect(layerOf('cr-places-local-line').paint['line-opacity']).toBe(1);
    expect(layerOf('cr-pins-0-disc').paint['circle-opacity']).toBe(1);
    await settle(ready);
    expect(callsOf('fitBounds')).toEqual([]);
  });
});
