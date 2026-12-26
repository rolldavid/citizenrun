import {
  WEB_MERCATOR_WORLD_M,
  lngLatToMercator,
  mapThemeTokens,
  mercatorBoundsToLngLat,
} from '@citizenrun/shared';
import { act, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { map } from '@/platform/map';
import type { MapSurfaceProps } from '@/platform/map';
import { mapFake } from '@/test/platform/map';
import { renderWithProviders } from '@/test/render';
import { space } from '@/ui/tokens';
import { districtMapStyle } from '@/lib/view-models/district-map';
import { FIXTURE_MAP_META } from './__fixtures__/office-map.fixtures';
import { DistrictMap, districtOverlay } from './district-map';
import { DistrictMapCredit, DistrictMapCreditRoom } from './district-map-credit';
import { boundsAtMaxZoom } from './home-bounds';
import { buildDistrictMapLayers } from './layers';

const outline = {
  svg: 'M0 0 L1000 0 L1000 1000 L0 1000 Z',
  bbox: [-8800000, 4200000, -8780000, 4220000],
} as const;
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
    'uses the theme, a cutout, and a contrasting boundary in %s',
    (theme) => {
      const tokens = mapThemeTokens(theme);
      const layers = buildDistrictMapLayers(tokens);
      expect(layers.map((layer) => layer.id)).toEqual([
        'cr-mask',
        'cr-mask-edge',
        'cr-dmap-veil',
        'cr-dmap-casing',
        'cr-dmap-line',
      ]);
      expect(layers.slice(-3).map((l) => l.paint)).toEqual([
        { 'fill-color': tokens.mask, 'fill-opacity': 0.6 },
        { 'line-color': tokens.lineCasing, 'line-width': 7 },
        { 'line-color': tokens.selection, 'line-width': 3 },
      ]);
      const features = districtOverlay(outline)?.features;
      const veil = features?.[0]?.geometry;
      const border = features?.[1]?.geometry;
      expect(veil?.type).toBe('Polygon');
      expect(border?.type).toBe('MultiLineString');
      expect(veil?.coordinates.slice(1)).toEqual(border?.coordinates);
    },
  );
  it.each(['light', 'dark'] as const)(
    "fills and lines the district in its level's color in %s",
    (theme) => {
      const tokens = mapThemeTokens(theme);
      const layers = buildDistrictMapLayers(tokens, { fill: 'level fill', line: 'level line' });
      expect(layers.slice(-4).map((layer) => layer.id)).toEqual([
        'cr-dmap-veil',
        'cr-dmap-fill',
        'cr-dmap-casing',
        'cr-dmap-line',
      ]);
      const paint = (id: string): unknown => layers.find((layer) => layer.id === id)?.paint;
      expect(paint('cr-dmap-fill')).toEqual({
        'fill-color': 'level fill',
        'fill-opacity': tokens.dim,
      });
      expect(paint('cr-dmap-line')).toEqual({ 'line-color': 'level line', 'line-width': 3 });
    },
  );
  it('fits once with no controls, interactions or district tile requests', () => {
    const style = districtMapStyle(FIXTURE_MAP_META);
    if (!style) throw new Error('missing style');
    expect(style.styleUrl).toBe(
      FIXTURE_MAP_META.styles.light + '?v=' + FIXTURE_MAP_META.tileVersion,
    );
    expect(style.styleUrlDark).toBe(
      FIXTURE_MAP_META.styles.dark + '?v=' + FIXTURE_MAP_META.tileVersion,
    );
    expect(style.sources.map((s) => s.id)).toEqual(
      FIXTURE_MAP_META.sources.filter((s) => s.layer === 'mask').map((s) => s.id),
    );
    const change = vi.fn();
    const view = renderWithProviders(
      <DistrictMap
        {...style}
        testID="fixture.district"
        accessibilityLabel="Map with Fixture County highlighted"
        outline={outline}
        onStateChange={change}
      />,
    );
    layOut(view.container, [360, 180]);
    const padding = { top: space.x4, left: space.x4, right: space.x4, bottom: space.x4 };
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
    // The zoom the box needs to stand inside the card's padding, on 512-point tiles.
    const share = (metres: number): number => metres / WEB_MERCATOR_WORLD_M;
    const needed = Math.log2(
      Math.min(
        (card.width - 2 * space.x4) / (512 * share(east - west)),
        (card.height - 2 * space.x4) / (512 * share(north - south)),
      ),
    );
    expect(needed).toBeLessThan(1);
    expect(props.minZoom).toBeLessThanOrEqual(needed);

    // The map repeats the world beside itself: a veil of more than one turn would cover the nation.
    const [veil] = districtOverlay(nation)?.features ?? [];
    if (veil?.geometry.type !== 'Polygon') throw new Error('no veil');
    const across = veil.geometry.coordinates[0]?.map(([lng]) => lng) ?? [];
    expect(Math.max(...across) - Math.min(...across)).toBeCloseTo(360, 6);
    expect(Math.min(...across)).toBeLessThan(-187.55);
    expect(Math.max(...across)).toBeGreaterThan(-66.95);
  });
  it('reports unusable geometry without mounting', () => {
    const change = vi.fn();
    renderWithProviders(
      <DistrictMap
        outline={{ ...outline, svg: 'invalid' }}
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
    // Where they take two lines, the lines stand far enough apart that no two targets overlap.
    expect(screen.getByTestId('fixture.credit').style.rowGap).toBe('28px');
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
    expect(rowGap).toBe('28px');
    expect(held?.style).toMatchObject({ rowGap, columnGap, flexWrap });
  });
});
