import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadExploreMapParts } from '@/features/explore';
import * as fixtures from '@/features/onboarding/view-models/reveal.fixtures';
import type { DistrictRevealViewModel } from '@/features/onboarding/view-models/reveal.types';
import { mapFake } from '@/test/platform/map';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';

import { OnboardingRevealScreenView } from './onboarding-reveal-screen';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

const MAP = 'onboarding.reveal-map';
const MAP_WAIT = 'onboarding.reveal-map-loading';
const SUMMARY = 'onboarding.reveal-summary';
const ROW = 'onboarding.reveal-row';
const CONTINUE = 'onboarding.reveal-continue';
const FOURTEEN = 'You live in 14 districts with 38 elected offices.';

/**
 * Tells every box that waits for its size what it is, as the first layout does: the map mounts its
 * surface only once it knows its own. jsdom lays nothing out, so the handler the page keeps on an
 * element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(): void {
  for (const element of screen.getByTestId('onboarding.reveal').querySelectorAll('*')) {
    const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
    if (typeof handler !== 'function') continue;
    act(() => {
      Reflect.apply(handler, element, [
        { nativeEvent: { layout: { x: 0, y: 0, width: 382, height: 478 } } },
      ]);
    });
  }
}

/** Renders the screen from one view-model, in place of whatever was drawn before, and lays the map out. */
function draw(vm: DistrictRevealViewModel, options: RenderWithProvidersOptions = {}): void {
  cleanup();
  mapFake.reset();
  renderWithProviders(<OnboardingRevealScreenView vm={vm} />, options);
  layOut();
}

/** The rows' titles, top to bottom. */
function rowNames(): string[] {
  return screen.getAllByTestId(ROW).map((row) => row.textContent);
}

beforeAll(async () => {
  // The map is a chunk of its own; the box draws it once that has loaded.
  await loadExploreMapParts();
});

beforeEach(() => {
  setViewport(430, 932);
});

describe('OnboardingRevealScreenView', () => {
  it('draws fourteen districts: the map, the line, the rows and the button', () => {
    const onDone = vi.fn<() => void>();
    draw({ ...fixtures.revealFourteen, onDone });

    // Every outline at once, on a map that takes no touch.
    expect(screen.getByTestId(MAP)).toBeTruthy();
    expect(mapFake.lastProps()?.geojson['cr-overlay']?.features).toHaveLength(14);
    expect(mapFake.lastProps()?.interactiveLayerIds).toEqual([]);

    // The closing line is the screen's one heading, read as one sentence.
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toBe(screen.getByTestId(SUMMARY));
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);

    // One row a district, in the view-model's order, each with its level under its name.
    const rows = screen.getAllByTestId(ROW);
    expect(rows).toHaveLength(14);
    fixtures.revealFourteen.rows.forEach((row, index) => {
      expect(rows[index]?.textContent, row.name).toContain(row.name);
    });
    expect(rows[0]?.textContent).toBe(`${fixtures.revealFourteen.rows[0]?.name ?? ''} Local`);
    // A row is read, not pressed.
    expect(rows.every((row) => row.getAttribute('role') !== 'button')).toBe(true);
    expect(rows.every((row) => row.closest('a') === null)).toBe(true);

    // The button never waits for the map.
    const button = screen.getByTestId(CONTINUE);
    expect(button.textContent).toBe('See them');
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(button);
    expect(onDone).toHaveBeenCalledTimes(1);

    expect(screen.queryByTestId('onboarding.reveal-may-include')).toBeNull();
    expect(screen.queryByTestId('onboarding.reveal-approximate')).toBeNull();
  });

  it('gives the heading the focus', () => {
    draw(fixtures.revealFourteen);
    expect(document.activeElement).toBe(screen.getByTestId(SUMMARY));
  });

  it('words one district with one office', () => {
    draw(fixtures.revealOne);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(
      'You live in 1 district with 1 elected office.',
    );
    expect(screen.getAllByTestId(ROW)).toHaveLength(1);
    expect(mapFake.lastProps()?.geojson['cr-overlay']?.features).toHaveLength(1);
  });

  it('holds the place of a map whose addresses are loading', () => {
    draw(fixtures.revealMapLoading);
    expect(screen.getByTestId(MAP_WAIT)).toBeTruthy();
    expect(screen.queryByTestId(MAP)).toBeNull();
    expect(mapFake.lastProps()).toBeNull();
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(screen.getAllByTestId(ROW)).toHaveLength(14);
    expect(screen.getByTestId(CONTINUE).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('draws no box for a map that failed to load', () => {
    draw(fixtures.revealMapError);
    expect(screen.queryByTestId(MAP)).toBeNull();
    expect(screen.queryByTestId(MAP_WAIT)).toBeNull();
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(screen.getAllByTestId(ROW)).toHaveLength(14);
    expect(screen.getByTestId(CONTINUE).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('takes the box away when the device cannot draw a map', () => {
    draw(fixtures.revealFourteen);
    expect(screen.getByTestId(MAP)).toBeTruthy();
    act(() => {
      mapFake.emitStatus({ kind: 'error', code: 'map.webgl_unavailable' });
    });
    expect(screen.queryByTestId(MAP)).toBeNull();
    expect(screen.queryByTestId(MAP_WAIT)).toBeNull();
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(screen.getAllByTestId(ROW)).toHaveLength(14);
    expect(screen.getByTestId(CONTINUE).getAttribute('aria-disabled')).not.toBe('true');
  });

  it('draws no map when no district has an outline', () => {
    draw(fixtures.revealNoOutline);
    expect(screen.queryByTestId(MAP)).toBeNull();
    expect(screen.queryByTestId(MAP_WAIT)).toBeNull();
    expect(mapFake.lastProps()).toBeNull();
    expect(rowNames()).toHaveLength(3);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(
      'You live in 3 districts with 9 elected offices.',
    );
  });

  it('names the districts that may include the person, and says the location is approximate', () => {
    draw(fixtures.revealApproximate);
    expect(screen.getByTestId('onboarding.reveal-may-include').textContent).toBe(
      '2 more districts may include you. Each office page says how to check.',
    );
    expect(screen.getByTestId('onboarding.reveal-approximate').textContent).toBe(
      'Based on your approximate location. Add your address for exact districts.',
    );
    // They are named in that one line: neither drawn, nor counted, nor given a row.
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(screen.getAllByTestId(ROW)).toHaveLength(14);
    expect(mapFake.lastProps()?.geojson['cr-overlay']?.features).toHaveLength(14);

    draw({ ...fixtures.revealApproximate, approximateCount: 1 });
    expect(screen.getByTestId('onboarding.reveal-may-include').textContent).toBe(
      '1 more district may include you. Each office page says how to check.',
    );
  });

  it('the dark theme passes the dark style', () => {
    const vm: DistrictRevealViewModel = {
      ...fixtures.revealFourteen,
      map: {
        ...fixtures.revealFourteen.map,
        styleUrl: 'https://map.example.test/style-light.json?v=7',
        styleUrlDark: 'https://map.example.test/style-dark.json?v=7',
      },
    };
    draw(vm, { theme: 'dark' });
    expect(mapFake.lastProps()?.styleUrl).toBe('https://map.example.test/style-dark.json?v=7');
    draw(vm);
    expect(mapFake.lastProps()?.styleUrl).toBe('https://map.example.test/style-light.json?v=7');
  });

  it('draws every state at each width with no raw key', () => {
    for (const [width, height] of [
      [360, 740],
      [430, 932],
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      for (const [name, vm] of Object.entries(fixtures)) {
        draw(vm);
        const root = screen.getByTestId('onboarding.reveal');
        expect(root.textContent, name).not.toContain('{{');
        expect(root.textContent, name).not.toContain('reveal.');
        expect(screen.getAllByRole('heading', { level: 1 }), name).toHaveLength(1);
      }
    }
  });
});
