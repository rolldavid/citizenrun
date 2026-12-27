import {
  WEB_MERCATOR_WORLD_M,
  lngLatToMercator,
  mapThemeTokens,
  mercatorBoundsToLngLat,
} from '@citizenrun/shared';
import { act, cleanup, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { map } from '@/platform/map';
import type { LngLatBounds, MapSurfaceProps } from '@/platform/map';
import { mapFake } from '@/test/platform/map';
import { renderWithProviders } from '@/test/render';
import { color, space } from '@/ui/tokens';
import { districtMapStyle } from '@/lib/view-models/district-map';
import { FIXTURE_MAP_META, FIXTURE_MAP_META_OLD } from './__fixtures__/office-map.fixtures';
import { DistrictMap, districtOverlay, roomAround } from './district-map';
import { DistrictMapCredit, DistrictMapCreditRoom } from './district-map-credit';
import { boundsAtMaxZoom } from './home-bounds';
import { LABEL_LAYERS } from './layer-ids';
import { buildDistrictMapLayers } from './layers';
import { mapLevelTokens } from './level-tokens';

const outline = {
  svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
  bbox: [-8800000, 4200000, -8780000, 4220000],
} as const;
const PART = { code: 'NC', whole: false };
const IN_NC = { state: 'NC', wholeState: false };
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

/** The fake's surface, which keeps the callbacks it is given to itself. */
const FakeSurface = map.Surface;
/** Every prop the surface was rendered with, its callbacks included. */
let rendered: MapSurfaceProps[] = [];

function RecordingSurface(props: MapSurfaceProps): JSX.Element {
  rendered.push(props);
  return <FakeSurface {...props} />;
}

describe('District preview', () => {
  beforeEach(() => {
    mapFake.reset();
    rendered = [];
    map.Surface = RecordingSurface;
  });
  afterEach(() => {
    map.Surface = FakeSurface;
  });
  it.each(['light', 'dark'] as const)(
    'fills the district with a light tint inside a clear edge, and covers nothing round it, in %s',
    (theme) => {
      const tokens = mapThemeTokens(theme);
      const layers = buildDistrictMapLayers(tokens, mapLevelTokens(theme), [], PART);
      expect(layers.map((layer) => layer.id)).toEqual([
        'cr-dmap-states-casing',
        'cr-dmap-states',
        'cr-dmap-fill',
        'cr-dmap-casing',
        'cr-dmap-line',
      ]);
      expect(layers.map((l) => l.paint)).toEqual([
        // The lines of states are quieter than on the full map: the district's edge is the strong one.
        { 'line-color': tokens.lineCasing, 'line-width': 3 },
        { 'line-color': tokens.labelSecondary, 'line-width': 1 },
        { 'fill-color': color[theme].brand, 'fill-opacity': 0.18 },
        { 'line-color': tokens.lineCasing, 'line-width': 7 },
        { 'line-color': color[theme].brand, 'line-width': 3 },
      ]);
      const features = districtOverlay(outline)?.features;
      expect(features).toHaveLength(1);
      expect(features?.[0]?.geometry.type).toBe('MultiLineString');
    },
  );
  it('names the places in it and round it, over its edge, where the tiles have their names', () => {
    const levels = mapLevelTokens('light');
    const layers = buildDistrictMapLayers(mapThemeTokens('light'), levels, ['cr-labels'], PART);
    expect(layers.slice(5).map((layer) => layer.id)).toEqual(
      LABEL_LAYERS.map((name) => `cr-label-${name}`),
    );
    const drawn = layers.filter((each) => each.layout.visibility === 'visible');
    // No name moves off its own place, onto a neighbor.
    for (const each of drawn) {
      expect(each.layout).toMatchObject({
        'text-variable-anchor': ['center'],
        'text-radial-offset': 0,
      });
    }
    expect(drawn.map((layer) => layer.id)).toEqual([
      'cr-label-place',
      'cr-label-township',
      'cr-label-county',
      'cr-label-city',
      'cr-label-state',
    ]);
  });
  it('does not name the state the district lies in, and names every other', () => {
    const levels = mapLevelTokens('light');
    const layers = buildDistrictMapLayers(mapThemeTokens('light'), levels, ['cr-labels'], PART);
    const named = layers.find((each) => each.id === 'cr-label-state')?.filter;
    expect(named).toEqual([
      'all',
      ['match', ['get', 'kind'], ['state'], true, false],
      ['any', ['!=', ['get', 'kind'], 'state'], ['!=', ['get', 'st'], 'NC']],
    ]);
  });
  it('keeps every name off the edge of a whole state, and of nothing smaller', () => {
    const drawn = (whole: boolean, sources: string[]): string[] =>
      buildDistrictMapLayers(mapThemeTokens('light'), mapLevelTokens('light'), sources, {
        code: 'TX',
        whole,
      }).map((layer) => layer.id);
    // Over the names, so that it is placed before them and they step aside for it.
    expect(drawn(true, ['cr-labels']).at(-1)).toBe('cr-dmap-line-room');
    expect(drawn(false, ['cr-labels'])).not.toContain('cr-dmap-line-room');
    expect(drawn(true, [])).not.toContain('cr-dmap-line-room');
  });
  it('a tile version without names of its own keeps the names of its base map', () => {
    const style = districtMapStyle(FIXTURE_MAP_META_OLD);
    const { styles, tileVersion } = FIXTURE_MAP_META_OLD;
    expect(style).toEqual({
      styleUrl: `${styles.light}?v=${tileVersion}`,
      styleUrlDark: `${styles.dark}?v=${tileVersion}`,
      sources: [],
    });
  });
  it('fits once with no controls, interactions or district tile requests', () => {
    const style = districtMapStyle(FIXTURE_MAP_META);
    if (!style) throw new Error('missing style');
    expect(style.styleUrl).toBe(
      'http://api.test/map/base-light.json?v=' + FIXTURE_MAP_META.tileVersion,
    );
    expect(style.styleUrlDark).toBe(
      'http://api.test/map/base-dark.json?v=' + FIXTURE_MAP_META.tileVersion,
    );
    expect(style.sources.map((s) => s.id)).toEqual(['cr-labels']);
    const change = vi.fn();
    const view = renderWithProviders(
      <DistrictMap
        {...style}
        {...IN_NC}
        testID="fixture.district"
        accessibilityLabel="Map with Fixture County highlighted"
        outline={outline}
        onStateChange={change}
      />,
    );
    layOut(view.container, [360, 180]);
    // The district takes 58 percent of the picture at most, in its middle: the rest is its surroundings.
    const padding = { top: 37, left: 75, right: 75, bottom: 37 };
    expect(roomAround({ width: 360, height: 180 }, outline.bbox)).toEqual(padding);
    const props = rendered.at(-1);
    expect(props).toMatchObject({
      focusable: false,
      attributionButton: false,
      renderMode: 'composited',
      initialPadding: padding,
      interactiveLayerIds: [],
      initialBounds: boundsAtMaxZoom(
        mercatorBoundsToLngLat(outline.bbox),
        { width: 360, height: 180 },
        padding,
        12,
      ),
    });
    expect(props?.onPress).toBeUndefined();
    expect(props?.onKeyCommand).toBeUndefined();
    act(() => {
      mapFake.emitStatus({ kind: 'ready', styleErrors: 0, missing: 0 });
      mapFake.emitSettled();
    });
    expect(change).toHaveBeenLastCalledWith('ready');
    act(() => {
      mapFake.emitStatus({ kind: 'error', code: 'map.webgl_unavailable' });
    });
    expect(change).toHaveBeenLastCalledWith('unsupported');
  });
  it('shows the whole nation in the card of the smallest phone', () => {
    // From the last of the Aleutians, written west of -180, to Maine.
    const [west, south] = lngLatToMercator([-187.55, 18.91]);
    const [east, north] = lngLatToMercator([-66.95, 71.39]);
    const nation = { svg: outline.svg, bbox: [west, south, east, north] } as const;
    const card = { width: 328, height: 164 };
    const view = renderWithProviders(
      <DistrictMap
        outline={nation}
        {...IN_NC}
        styleUrl="fixture"
        sources={[]}
        testID="fixture.district"
        accessibilityLabel="Map"
        onStateChange={() => undefined}
      />,
    );
    layOut(view.container, [card.width, card.height]);
    const props = rendered.at(-1);
    if (props === undefined) throw new Error('no map');
    expect(props.initialBounds).toEqual(mercatorBoundsToLngLat(nation.bbox));
    // At the least zoom the map goes to, on 512-point tiles, the whole of it is inside the card.
    const wide = (metres: number): number =>
      (512 * 2 ** props.minZoom * metres) / WEB_MERCATOR_WORLD_M;
    expect(wide(east - west)).toBeLessThan(card.width);
    expect(wide(north - south)).toBeLessThan(card.height);
  });
  it('brings a whole state as near as the lines and names of its neighbors, and no nearer', () => {
    const size = { width: 340, height: 180 };
    // As high as Texas: 1400 km on the map, about four fifths of the picture at the first zoom.
    const state = roomAround(size, [-11870000, 2970000, -10410000, 4370000]);
    expect(size.height - 2 * state.top).toBeGreaterThan(143);
    expect(size.height - 2 * state.top).toBeLessThan(size.height * 0.84 + 2);
    // As large as Alaska: it would not stand whole in the picture, so it keeps the usual room.
    expect(roomAround(size, [-20000000, 6660000, -14450000, 11520000])).toEqual({
      top: 37,
      right: 71,
      bottom: 37,
      left: 71,
    });
  });
  it('stands clear of the small picture in the upper right corner', () => {
    const size = { width: 320, height: 220 };
    // Wide enough to reach under the picture from the middle of the map.
    const wide = [-8800000, 4200000, -8770000, 4220000] as const;
    const middle = roomAround(size, wide);
    expect(middle.left).toBe(middle.right);
    const clear = roomAround(size, wide, true);
    // The picture's 64, the 12 beside it and 8 between it and the district.
    expect(clear.right).toBeGreaterThanOrEqual(84);
    expect(clear.left + clear.right).toBe(middle.left + middle.right);
    // A narrow district stays in the middle: nothing stands over it.
    const narrow = [-8800000, 4200000, -8795000, 4220000] as const;
    expect(roomAround(size, narrow, true)).toEqual(roomAround(size, narrow));
  });
  it('a very wide place keeps clear of the left edge and of the small picture', () => {
    // North Slope Borough: 1100 km from side to side, on the cards of a phone and of a wide page.
    const wide = [-18600000, 10300000, -15700000, 11500000] as const;
    for (const width of [296, 328, 398, 720]) {
      const size = { width, height: 220 };
      const { left, right } = roomAround(size, wide, true);
      expect(left).toBeGreaterThanOrEqual(12);
      expect(right).toBeGreaterThanOrEqual(84);
      expect(width - left - right).toBeLessThanOrEqual(Math.ceil(width * 0.58) + 1);
    }
  });
  describe('when tiles of the base map fail', () => {
    const [west, south, east, north] = mercatorBoundsToLngLat(outline.bbox);
    /** A tile that ends short of the district's box, to its west. */
    const beside = [west - 1, south - 1, west - 0.01, north + 1] as const;
    /** One the western part of the district lies on. */
    const under = [west - 1, south - 1, west + 0.05, north + 1] as const;
    /** What the card is told of a map whose first whole view lacks these tiles. */
    function told(lost: readonly LngLatBounds[], styleErrors = lost.length): string[] {
      const said: string[] = [];
      const view = renderWithProviders(
        <DistrictMap
          outline={outline}
          styleUrl="fixture"
          sources={[]}
          {...IN_NC}
          testID="fixture.district"
          accessibilityLabel="Map"
          onStateChange={(status) => {
            said.push(status);
          }}
        />,
      );
      layOut(view.container, [360, 180]);
      mapFake.scriptBareGround(lost);
      act(() => {
        mapFake.emitStatus({ kind: 'loading' });
        mapFake.emitSettled();
        mapFake.emitStatus({ kind: 'ready', styleErrors, missing: 0 });
      });
      // The style has come and its tiles have not: nothing is shown yet.
      expect(said).toEqual(['loading']);
      act(() => {
        mapFake.emitSettled();
      });
      return said;
    }
    it('gives the map up where all of them failed, or one under the district', () => {
      expect(told([under, [east - 0.05, south - 1, east + 1, north + 1]])).toEqual([
        'loading',
        'error',
      ]);
      cleanup();
      expect(told([under])).toEqual(['loading', 'error']);
      cleanup();
      // The same tile, written a turn of the world to the west.
      expect(told([[under[0] - 360, under[1], under[2] - 360, under[3]]])).toEqual([
        'loading',
        'error',
      ]);
    });
    it('keeps the map where one failed beside the district, or only names did', () => {
      expect(told([beside])).toEqual(['loading', 'ready']);
      cleanup();
      expect(told([], 3)).toEqual(['loading', 'ready']);
    });
    it('keeps a map that stands when a tile fails later', () => {
      const said = told([]);
      mapFake.scriptBareGround([under]);
      act(() => {
        mapFake.emitStatus({ kind: 'ready', styleErrors: 1, missing: 1 });
        mapFake.emitSettled();
      });
      expect(said).toEqual(['loading', 'ready']);
    });
  });
  it('reports unusable geometry without mounting', () => {
    const change = vi.fn();
    renderWithProviders(
      <DistrictMap
        outline={{ ...outline, svg: 'invalid' }}
        {...IN_NC}
        styleUrl="fixture"
        sources={[]}
        testID="fixture.district"
        accessibilityLabel="Map"
        onStateChange={change}
      />,
    );
    expect(change).toHaveBeenCalledWith('error');
    expect(rendered).toHaveLength(0);
  });
  it('credits three providers outside the card', () => {
    renderWithProviders(<DistrictMapCredit testID="fixture.credit" />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(3);
    // Each is 16 high and 44 to press: up to the card over it, and the rest under it.
    for (const link of links) {
      const reach = link.firstElementChild as HTMLElement;
      expect([reach.style.top, reach.style.bottom]).toEqual([`-${String(space.x2)}px`, '-20px']);
    }
    // Where they take two lines, the lines stand close, and the lower one's target starts under the
    // words of the upper one: a press on a credit's words opens that credit.
    expect(screen.getByTestId('fixture.credit').style.rowGap).toBe(`${String(space.x2)}px`);
  });
  it('the place of the credits holds the same words, unseen, unread and with nothing to press', () => {
    const { container, unmount } = renderWithProviders(
      <DistrictMapCredit testID="fixture.credit" />,
    );
    const words = container.textContent;
    const { rowGap, columnGap, flexWrap } = screen.getByTestId('fixture.credit').style;
    unmount();
    const room = renderWithProviders(<DistrictMapCreditRoom />).container;
    expect(room.textContent).toBe(words);
    expect(room.querySelectorAll('a, button, [tabindex]')).toHaveLength(0);
    const held = room.querySelector<HTMLElement>('[aria-hidden="true"]');
    expect(held?.textContent).toBe(words);
    expect(held?.style.opacity).toBe('0');
    // It breaks into lines as the credits do, as far apart, so it is as high as they are.
    expect(rowGap).toBe('8px');
    expect(held?.style).toMatchObject({ rowGap, columnGap, flexWrap });
  });
});
