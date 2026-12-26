import { act, render } from '@testing-library/react';
import { createRef } from 'react';
import { describe, expect, it } from 'vitest';

import { map } from '@/platform/map';
import type {
  MapCamera,
  MapFeature,
  MapHandle,
  MapHit,
  MapLayerSpec,
  MapSurfaceProps,
} from '@/platform/map/types';
import { resetPlatformFakes } from '@/test/platform';
import { mapFake } from '@/test/platform/map';
import type { MapFakeSurfaceProps } from '@/test/platform/map';

function layer(id: string, overrides: Partial<MapLayerSpec> = {}): MapLayerSpec {
  return {
    id,
    type: 'fill',
    source: 'fixture-source',
    sourceLayer: 'fixture',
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

const recorded = {
  styleUrl: 'https://example.test/style-light.json',
  sources: [
    {
      id: 'fixture-source',
      tiles: ['https://example.test/tiles/{z}/{x}/{y}.pbf'],
      minzoom: 3,
      maxzoom: 12,
    },
  ],
  geojsonSources: [
    {
      id: 'fixture-overlay',
      data: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            id: 1,
            geometry: { type: 'Point', coordinates: [-78.64, 35.78] },
            properties: { name: 'Fixture point' },
          },
        ],
      },
    },
  ],
  layers: [
    layer('fixture-fill', { paint: { 'fill-opacity': 0.4 } }),
    layer('fixture-dot', {
      type: 'circle',
      source: 'fixture-overlay',
      sourceLayer: null,
      before: 'anchor-top',
    }),
  ],
  initialBounds: [-84.32, 33.84, -75.46, 36.59],
  initialPadding: { top: 8, right: 8, bottom: 8, left: 8 },
  maxBounds: [-90, 30, -70, 40],
  minZoom: 3,
  maxZoom: 16,
  attributionPosition: 'bottom-right',
  attributionCompact: false,
  focusable: true,
  attributionButton: true,
  webStyle: {
    css: '.fixture-attribution { font-family: inherit; }',
    cssVariables: { '--fixture-ink': 'inherit' },
  },
  accessibilityLabel: 'Fixture map',
  testID: 'fixture.map',
  interactiveLayerIds: ['fixture-dot', 'fixture-fill'],
  renderMode: 'composited',
} satisfies MapFakeSurfaceProps;

function surfaceProps(overrides: Partial<MapSurfaceProps> = {}): MapSurfaceProps {
  return {
    ...recorded,
    onStatus: () => undefined,
    onFocusChange: () => undefined,
    handleRef: null,
    ...overrides,
  };
}

describe('the map fake', () => {
  it('the fake keeps every surface prop', () => {
    render(<map.Surface {...surfaceProps()} />);
    const kept = mapFake.lastSurfaceProps();
    expect(kept).toEqual(recorded);
    expect(kept).not.toHaveProperty('onStatus');
    expect(kept).not.toHaveProperty('onFocusChange');
    expect(kept).not.toHaveProperty('handleRef');
    expect(kept).not.toHaveProperty('children');
  });

  it('a later render replaces the kept props', () => {
    const { rerender } = render(<map.Surface {...surfaceProps()} />);
    rerender(
      <map.Surface {...surfaceProps({ styleUrl: 'https://example.test/style-dark.json' })} />,
    );
    expect(mapFake.lastSurfaceProps()?.styleUrl).toBe('https://example.test/style-dark.json');
    expect(mapFake.mountCount()).toBe(1);
  });

  it('remounts are counted', () => {
    const { rerender } = render(<map.Surface key="a" {...surfaceProps()} />);
    rerender(<map.Surface key="b" {...surfaceProps()} />);
    expect(mapFake.mountCount()).toBe(2);
  });

  it('markers are listed', () => {
    const { rerender } = render(
      <map.Surface {...surfaceProps()}>
        <map.Marker key="a" coordinate={[-78.64, 35.78]} anchor="bottom" testID="fixture.marker-a">
          {null}
        </map.Marker>
        <map.Marker key="b" coordinate={[-80.84, 35.23]} anchor="center" testID="fixture.marker-b">
          {null}
        </map.Marker>
      </map.Surface>,
    );
    expect(mapFake.markers()).toEqual([
      { testID: 'fixture.marker-a', coordinate: [-78.64, 35.78], anchor: 'bottom' },
      { testID: 'fixture.marker-b', coordinate: [-80.84, 35.23], anchor: 'center' },
    ]);

    rerender(
      <map.Surface {...surfaceProps()}>
        <map.Marker key="b" coordinate={[-80.84, 35.23]} anchor="center" testID="fixture.marker-b">
          {null}
        </map.Marker>
      </map.Surface>,
    );
    expect(mapFake.markers()).toEqual([
      { testID: 'fixture.marker-b', coordinate: [-80.84, 35.23], anchor: 'center' },
    ]);
  });

  it('a marker that moves is listed where it is now', () => {
    const { rerender } = render(
      <map.Surface {...surfaceProps()}>
        <map.Marker key="a" coordinate={[-78.64, 35.78]} anchor="bottom" testID="fixture.marker-a">
          {null}
        </map.Marker>
      </map.Surface>,
    );
    rerender(
      <map.Surface {...surfaceProps()}>
        <map.Marker key="a" coordinate={[-79.05, 35.91]} anchor="bottom" testID="fixture.marker-a">
          {null}
        </map.Marker>
      </map.Surface>,
    );
    expect(mapFake.markers()).toEqual([
      { testID: 'fixture.marker-a', coordinate: [-79.05, 35.91], anchor: 'bottom' },
    ]);
  });

  it('reset clears the new records', () => {
    render(
      <map.Surface {...surfaceProps()}>
        <map.Marker key="a" coordinate={[-78.64, 35.78]} anchor="bottom" testID="fixture.marker-a">
          {null}
        </map.Marker>
      </map.Surface>,
    );
    expect(mapFake.mountCount()).toBe(1);
    resetPlatformFakes();
    expect(mapFake.lastSurfaceProps()).toBeNull();
    expect(mapFake.mountCount()).toBe(0);
    expect(mapFake.markers()).toEqual([]);
  });

  it('the last props hold every prop the surface was given', () => {
    render(<map.Surface {...surfaceProps()} />);
    expect(mapFake.lastProps()).toEqual({
      styleUrl: recorded.styleUrl,
      layerIds: ['fixture-fill', 'fixture-dot'],
      sourceIds: ['fixture-source'],
      geojson: { 'fixture-overlay': recorded.geojsonSources[0]?.data },
      maxBounds: recorded.maxBounds,
      attributionCompact: false,
      interactiveLayerIds: ['fixture-dot', 'fixture-fill'],
      renderMode: 'composited',
      layers: recorded.layers,
      initialBounds: recorded.initialBounds,
      initialPadding: recorded.initialPadding,
      minZoom: 3,
      maxZoom: 16,
      attributionPosition: 'bottom-right',
      webStyle: recorded.webStyle,
      accessibilityLabel: 'Fixture map',
    });
  });

  it('a changed key is one more mount', () => {
    const { rerender } = render(<map.Surface key="a" {...surfaceProps()} />);
    expect(mapFake.mountCount()).toBe(1);
    rerender(<map.Surface key="a" {...surfaceProps({ renderMode: 'default' })} />);
    expect(mapFake.mountCount()).toBe(1);
    rerender(<map.Surface key="b" {...surfaceProps()} />);
    expect(mapFake.mountCount()).toBe(2);
  });

  it("each emit reaches the mounted surface's callback", () => {
    const presses: MapHit[] = [];
    const hovers: (MapHit | null)[] = [];
    const cameras: MapCamera[] = [];
    const commands: string[] = [];
    const focuses: { focused: boolean; keyboard: boolean }[] = [];
    const statuses: unknown[] = [];
    render(
      <map.Surface
        {...surfaceProps({
          onPress: (hit) => {
            presses.push(hit);
          },
          onHover: (hit) => {
            hovers.push(hit);
          },
          onCameraIdle: (camera) => {
            cameras.push(camera);
          },
          onKeyCommand: (command) => {
            commands.push(command);
          },
          onFocusChange: (focus) => {
            focuses.push(focus);
          },
          onStatus: (status) => {
            statuses.push(status);
          },
        })}
      />,
    );
    const hit: MapHit = { point: { x: 4, y: 5 }, lngLat: [-78.64, 35.78], features: [] };
    const camera: MapCamera = { center: [-78.64, 35.78], zoom: 9, bounds: [-79, 35, -78, 36] };
    act(() => {
      mapFake.emitPress(hit);
      mapFake.emitHover(hit);
      mapFake.emitHover(null);
      mapFake.emitCameraIdle(camera);
      mapFake.emitKeyCommand('select');
      mapFake.emitKeyCommand('clear');
      mapFake.emitFocus({ focused: true, keyboard: true });
      mapFake.emitStatus({ kind: 'ready', styleErrors: 2, missing: 0 });
    });
    expect(presses).toEqual([hit]);
    expect(hovers).toEqual([hit, null]);
    expect(cameras).toEqual([camera]);
    expect(commands).toEqual(['select', 'clear']);
    expect(focuses).toEqual([{ focused: true, keyboard: true }]);
    expect(statuses).toEqual([{ kind: 'ready', styleErrors: 2, missing: 0 }]);
  });

  it('the handle records its calls and answers what was scripted', async () => {
    const handleRef = createRef<MapHandle>();
    render(<map.Surface {...surfaceProps({ handleRef })} />);
    const handle = handleRef.current;
    if (handle === null) throw new Error('the fake gave no handle');
    const padding = { top: 1, right: 2, bottom: 3, left: 4 };

    await expect(handle.getCamera()).resolves.toEqual({
      center: [-98.5, 39.5],
      zoom: 3,
      bounds: [-124.9, 24.4, -66.9, 49.4],
    });
    const scripted: MapCamera = { center: [-78.64, 35.78], zoom: 9, bounds: [-79, 35, -78, 36] };
    mapFake.scriptCamera(scripted);
    await expect(handle.getCamera()).resolves.toEqual(scripted);

    const feature: MapFeature = {
      layerId: 'fixture-dot',
      sourceId: 'fixture-overlay',
      id: 1,
      properties: {},
      point: [-78.64, 35.78],
      bounds: null,
    };
    mapFake.scriptFeatures([feature]);
    await expect(handle.queryRenderedFeatures('viewport', ['fixture-dot'])).resolves.toEqual([
      feature,
    ]);

    handle.flyTo({ center: [-78.64, 35.78], zoom: 11 }, { durationMs: 0, padding });
    handle.fitBounds([-79, 35, -78, 36], { durationMs: 240, padding, maxZoom: 14 });
    handle.jumpTo({ center: [-80.84, 35.23], zoom: 8 });
    handle.removeFeatureState({ sourceId: 'fixture-source', sourceLayer: 'fixture', id: 7 });
    expect(mapFake.calls).toEqual([
      { op: 'getCamera' },
      { op: 'getCamera' },
      { op: 'queryRenderedFeatures', at: 'viewport', layerIds: ['fixture-dot'], radius: null },
      {
        op: 'flyTo',
        target: { center: [-78.64, 35.78], zoom: 11 },
        opts: { durationMs: 0, padding },
      },
      {
        op: 'fitBounds',
        bounds: [-79, 35, -78, 36],
        opts: { durationMs: 240, padding, maxZoom: 14 },
      },
      { op: 'jumpTo', target: { center: [-80.84, 35.23], zoom: 8 } },
      {
        op: 'removeFeatureState',
        target: { sourceId: 'fixture-source', sourceLayer: 'fixture', id: 7 },
        key: null,
      },
    ]);
  });

  it('preload is recorded and markers record where they were placed', async () => {
    await expect(map.preload()).resolves.toBeUndefined();
    render(
      <map.Surface {...surfaceProps()}>
        <map.Marker coordinate={[-78.64, 35.78]} anchor="bottom" testID="fixture.marker-a">
          {null}
        </map.Marker>
      </map.Surface>,
    );
    expect(mapFake.calls).toEqual([
      { op: 'preload' },
      { op: 'marker', coordinate: [-78.64, 35.78], anchor: 'bottom' },
    ]);
  });

  it('setSupport changes the flags and reset restores them', () => {
    expect(map.knowsEmptyViews).toBe(true);
    expect(map.hoverSupported).toBe(true);
    expect(map.keyboardSupported).toBe(true);
    mapFake.setSupport({ hover: false, keyboard: false, emptyViews: false });
    expect(map.knowsEmptyViews).toBe(false);
    expect(map.hoverSupported).toBe(false);
    expect(map.keyboardSupported).toBe(false);
    resetPlatformFakes();
    expect(map.knowsEmptyViews).toBe(true);
    expect(map.hoverSupported).toBe(true);
    expect(map.keyboardSupported).toBe(true);
  });

  it('the map draws its own attribution only when a test says so, and reset takes it back', () => {
    expect(map.ownAttribution).toBe(false);
    mapFake.setSupport({ hover: false, keyboard: false, ownAttribution: true });
    expect(map.ownAttribution).toBe(true);
    mapFake.setSupport({ hover: false, keyboard: false });
    expect(map.ownAttribution).toBe(false);
    mapFake.setSupport({ hover: false, keyboard: false, ownAttribution: true });
    resetPlatformFakes();
    expect(map.ownAttribution).toBe(false);
  });

  it('reset restores every default', async () => {
    const handleRef = createRef<MapHandle>();
    render(<map.Surface {...surfaceProps({ handleRef })} />);
    mapFake.scriptCamera({ center: [0, 0], zoom: 5, bounds: [-1, -1, 1, 1] });
    mapFake.scriptFeatures([
      { layerId: 'x', sourceId: 'y', id: 1, properties: {}, point: null, bounds: null },
    ]);
    await map.preload();
    resetPlatformFakes();
    expect(mapFake.calls).toEqual([]);
    expect(mapFake.lastProps()).toBeNull();
    await expect(handleRef.current?.getCamera()).resolves.toEqual({
      center: [-98.5, 39.5],
      zoom: 3,
      bounds: [-124.9, 24.4, -66.9, 49.4],
    });
    await expect(handleRef.current?.queryRenderedFeatures('center', ['x'])).resolves.toEqual([]);
  });

  it('nothing recorded holds a coordinate the test did not give', async () => {
    const handleRef = createRef<MapHandle>();
    render(<map.Surface {...surfaceProps({ handleRef })} />);
    await handleRef.current?.queryRenderedFeatures({ x: 1, y: 2 }, ['fixture-fill'], 4);
    handleRef.current?.setFeatureState(
      { sourceId: 'fixture-source', sourceLayer: 'fixture', id: 3 },
      { hover: true },
    );
    await map.preload();
    // Every number recorded is one this test wrote: the screen point, the radius and the feature id.
    const numbers = JSON.stringify(mapFake.calls).match(/-?\d+(\.\d+)?/g) ?? [];
    expect(new Set(numbers)).toEqual(new Set(['1', '2', '4', '3']));
  });
});
