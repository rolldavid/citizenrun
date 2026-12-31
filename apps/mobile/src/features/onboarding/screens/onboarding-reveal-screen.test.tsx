import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import type { JSX } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { DistrictRevealPin, loadExploreMapParts } from '@/features/explore';
import {
  FIXTURE_REVEAL_DISTRICTS,
  fixtureLocationResult,
} from '@/features/onboarding/view-models/__fixtures__/reveal-districts';
import { buildDistrictReveal } from '@/features/onboarding/view-models/reveal.build';
import * as fixtures from '@/features/onboarding/view-models/reveal.fixtures';
import type { DistrictRevealViewModel } from '@/features/onboarding/view-models/reveal.types';
import { hapticsFake } from '@/test/platform/haptics';
import { mapFake } from '@/test/platform/map';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { ReducedMotionOverride } from '@/ui/motion';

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
const MORE = 'onboarding.reveal-may-more';
const CONTINUE = 'onboarding.reveal-continue';
const FOURTEEN = 'You live in 14 districts with 38\u00a0elected\u00a0offices.';
const SETTLE = 240;
// Fourteen districts and the move that settles last fourteen steps of 240 ms together.
const STEP = Math.floor((SETTLE * 13) / 14);
const MAP_WAIT_MS = 1200;
/** Motion reduced: everything arrives at once, as it does where the sequence cannot play. */
const STILL: RenderWithProvidersOptions = { reducedMotion: true };
/** The first six fixture districts in the reveal's order, smallest first. */
const FIRST_SIX = [
  'Fixture City Ward 3',
  'Fixture City',
  'Fixture School District',
  'Fixture Water District',
  'Fixture Soil District',
  'Fixture Township',
];
const LIGHT = { method: 'impact', weight: 'light' } as const;
const SUCCESS = { method: 'notify', kind: 'success' } as const;

/**
 * Tells every box that waits for its size what it is, as the first layout does: the map mounts its
 * surface only once it knows its own. jsdom lays nothing out, so the handler the page keeps on an
 * element is called directly:
 * https://github.com/necolas/react-native-web/blob/0.21.2/packages/react-native-web/src/modules/useElementLayout/index.js
 */
function layOut(): void {
  for (const element of document.body.querySelectorAll('*')) {
    const handler: unknown = Reflect.get(element, '__reactLayoutHandler');
    if (typeof handler !== 'function') continue;
    act(() => {
      Reflect.apply(handler, element, [
        { nativeEvent: { layout: { x: 0, y: 0, width: 382, height: 478 } } },
      ]);
    });
  }
}

/**
 * Renders the screen from one view-model, in place of whatever was drawn before, and lays the map
 * out. With `pin`, the reveal is held at that many districts, as the fixture registry holds it.
 */
function draw(
  vm: DistrictRevealViewModel,
  options: RenderWithProvidersOptions = {},
  pin: number | null = null,
): void {
  cleanup();
  mapFake.reset();
  const view = <OnboardingRevealScreenView vm={vm} />;
  renderWithProviders(
    pin === null ? view : <DistrictRevealPin shown={pin}>{view}</DistrictRevealPin>,
    options,
  );
  layOut();
}

/** The level each of the first six fixture districts is named with under its name. */
function levelOf(name: string): string {
  if (name === 'Fixture City Ward 3' || name === 'Fixture City' || name === 'Fixture Township') {
    return 'Local';
  }
  return 'Special district';
}

/** The rows' texts, top to bottom; none when no row is drawn. */
function rowNames(): string[] {
  return screen.queryAllByTestId(ROW).map((row) => row.getAttribute('aria-label') ?? '');
}

/** The same for the districts that may include the person. */
function mayNames(): string[] {
  return screen
    .queryAllByTestId('onboarding.reveal-may-row')
    .map((row) => row.getAttribute('aria-label') ?? '');
}

/** The map reports that it has loaded. */
function mapReady(): void {
  act(() => {
    mapFake.emitStatus({ kind: 'ready', styleErrors: 0, missing: 0 });
  });
}

function pass(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

/** Lets `count` steps of the reveal pass, one at a time, as frames show them. */
function steps(count: number): void {
  for (let step = 0; step < count; step += 1) pass(STEP);
}

/** The sequence's clock and the clock the haptics' gap is read from, moved by hand. */
function holdTheClock(): void {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
}

/** The closing line while it only holds its place: the sentence, hidden from sight and from a screen reader. */
function heldLines(): Element[] {
  return [
    ...screen.getByTestId('onboarding.reveal').querySelectorAll('[aria-hidden="true"]'),
  ].filter((element) => element.textContent === FOURTEEN);
}

/** How many camera moves the map was asked for. */
/** The districts the map holds an outline of. */
function outlines(): unknown[] {
  const features = mapFake.lastProps()?.geojson['cr-overlay']?.features ?? [];
  return features.filter((feature) => feature.properties['kind'] === 'reveal');
}

function fits(): Extract<(typeof mapFake.calls)[number], { op: 'fitBounds' }>[] {
  return mapFake.calls.flatMap((call) => (call.op === 'fitBounds' ? [call] : []));
}

/**
 * The opacity of the reveal's own fade over an element, '' where it does not fade. The screen's
 * entrance and a card's rise move as well, so they are passed over.
 */
function fadeOver(start: HTMLElement): string {
  for (let element = start.parentElement; element !== null; element = element.parentElement) {
    const { opacity, transform } = element.style;
    if (opacity !== '' && !transform.includes('translate')) return opacity;
  }
  return '';
}

/** The opacity set nearest over an element, '' when nothing over it sets one. */
function opacityOver(start: HTMLElement): string {
  for (let element = start.parentElement; element !== null; element = element.parentElement) {
    if (element.style.opacity !== '') return element.style.opacity;
  }
  return '';
}

beforeAll(async () => {
  // The map is a chunk of its own; the box draws it once that has loaded.
  await loadExploreMapParts();
});

beforeEach(() => {
  setViewport(430, 932);
});

afterEach(() => {
  vi.useRealTimers();
});

/** The roles a person works a screen by. */
const CONTROL_ROLES = ['button', 'link', 'checkbox', 'radio', 'switch', 'textbox', 'tab'] as const;

/** Every control on screen has a name a screen reader can say. */
function expectNamedControls(fixture: string): void {
  for (const role of CONTROL_ROLES) {
    expect(screen.queryAllByRole(role, { name: /\S/ }), `${fixture}: ${role}`).toHaveLength(
      screen.queryAllByRole(role).length,
    );
  }
}

describe('OnboardingRevealScreenView', () => {
  // One case per fixture, so none of them has to draw the whole set inside one time limit.
  describe('renders every fixture with named controls', () => {
    it.each(Object.entries(fixtures))('%s', (name, vm) => {
      draw(vm, STILL);
      expectNamedControls(name);
    });
  });

  it('draws fourteen districts: the map, the line, the rows and the button', () => {
    const onDone = vi.fn<() => void>();
    draw({ ...fixtures.revealFourteen, onDone }, STILL);

    // Every outline at once, on a map that takes no touch.
    expect(screen.getByTestId(MAP)).toBeTruthy();
    expect(outlines()).toHaveLength(14);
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
    expect(rows[0]?.textContent).toBe(`${fixtures.revealFourteen.rows[0]?.name ?? ''}Local`);
    expect(rowNames()[0]).toBe(`${fixtures.revealFourteen.rows[0]?.name ?? ''}, Local`);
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
  });

  it('gives the heading the focus', () => {
    draw(fixtures.revealFourteen, STILL);
    expect(document.activeElement).toBe(screen.getByTestId(SUMMARY));
  });

  it('words one district with one office', () => {
    draw(fixtures.revealOne, STILL);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(
      'You live in 1 district with 1\u00a0elected\u00a0office.',
    );
    expect(screen.getAllByTestId(ROW)).toHaveLength(1);
    expect(outlines()).toHaveLength(1);
  });

  it('holds the place of a map whose addresses are loading', () => {
    draw(fixtures.revealMapLoading, STILL);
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
    draw(fixtures.revealFourteen, STILL);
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
      'You live in 3 districts with 9\u00a0elected\u00a0offices.',
    );
  });

  it('lists the districts that may include the person after the certain ones, and asks for no address', () => {
    draw(fixtures.revealApproximate, STILL);
    expect(screen.getByTestId('onboarding.reveal-may-include').textContent).toBe(
      '2 more districts may include you.',
    );
    expect(mayNames()).toEqual([
      'Fixture Fire District, Special district',
      'Fixture Library District, Special district',
    ]);
    expect(screen.queryByTestId(MORE)).toBeNull();
    expect(document.body.textContent).not.toMatch(/address/i);
    // They are neither drawn, nor counted, nor among the certain ones.
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(screen.getAllByTestId(ROW)).toHaveLength(14);
    expect(outlines()).toHaveLength(14);

    const [one] = fixtures.revealApproximate.mayInclude;
    draw({ ...fixtures.revealApproximate, mayInclude: one === undefined ? [] : [one] }, STILL);
    expect(screen.getByTestId('onboarding.reveal-may-include').textContent).toBe(
      '1 more district may include you.',
    );
  });

  it('shows three of a level that may include the person, and the others after one press', () => {
    draw(fixtures.revealZip, STILL);
    const first = mayNames();
    const levels = first.map((name) => name.slice(name.indexOf(', ') + 2));
    expect(levels.filter((level) => level === 'State')).toHaveLength(3);
    expect(levels.filter((level) => level === 'Special district')).toHaveLength(3);
    const all = fixtures.revealZip.mayInclude.length;
    const more = screen.getByTestId(MORE);
    expect(more.textContent).toBe(`Show ${String(all - first.length)} more`);
    expect(more.getAttribute('aria-label')).toBe(
      `Show ${String(all - first.length)} more districts that may include you`,
    );

    fireEvent.click(more);
    const names = mayNames();
    expect(names).toHaveLength(all);
    // Nothing that stood moves; the first one that came has the focus.
    expect(names.slice(0, first.length)).toEqual(first);
    expect(screen.queryByTestId(MORE)).toBeNull();
    expect(document.activeElement?.textContent).toContain(names[first.length]?.split(', ')[0]);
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

  it('every fixture renders', () => {
    expect(Object.keys(fixtures)).toContain('revealSequence');
    for (const [width, height] of [
      [360, 740],
      [430, 932],
      [820, 1180],
      [1440, 900],
    ] as const) {
      setViewport(width, height);
      for (const [name, vm] of Object.entries(fixtures)) {
        // Everything at once: the line is there, and it is the one heading.
        draw(vm, STILL);
        const root = screen.getByTestId('onboarding.reveal');
        expect(root.textContent, name).not.toContain('{{');
        expect(root.textContent, name).not.toContain('reveal.');
        expect(screen.getAllByRole('heading', { level: 1 }), name).toHaveLength(1);
        // And as the sequence starts: no raw key in what is drawn first either.
        draw(vm);
        const first = screen.getByTestId('onboarding.reveal');
        expect(first.textContent, name).not.toContain('{{');
        expect(first.textContent, name).not.toContain('reveal.');
        expect(screen.getByTestId(CONTINUE), name).toBeTruthy();
      }
    }
  });

  it('mid-sequence shows the drawn rows only and no closing line', () => {
    draw(fixtures.revealSequence, {}, 6);
    expect(rowNames()).toEqual(FIRST_SIX.map((name) => `${name}, ${levelOf(name)}`));
    // Six outlines on the map, of the fourteen it holds.
    expect(outlines()).toHaveLength(14);
    expect(
      mapFake.lastProps()?.layers.find((layer) => layer.id === 'cr-reveal-county-line')?.filter,
    ).toEqual([
      'all',
      ['==', ['get', 'kind'], 'reveal'],
      ['==', ['get', 'level'], 'county'],
      ['<=', ['get', 'order'], 6],
    ]);
    // The line holds its place and cannot be seen, read or found.
    expect(screen.queryByTestId(SUMMARY)).toBeNull();
    expect(screen.queryAllByRole('heading')).toEqual([]);
    const held = heldLines();
    expect(held.length).toBeGreaterThan(0);
    const holder = held[0] as HTMLElement;
    expect(opacityOver(holder)).toBe('0');
    expect(holder.querySelector('[data-testid]')).toBeNull();
    expect(holder.querySelector('[role="heading"]')).toBeNull();
    // It stands where the line will: after the map, before the rows.
    const firstRow = screen.getAllByTestId(ROW)[0] as HTMLElement;
    expect(
      screen.getByTestId(MAP).compareDocumentPosition(holder) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      holder.compareDocumentPosition(firstRow) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(screen.getByTestId(CONTINUE).getAttribute('aria-disabled')).not.toBe('true');

    // The notes wait for the line as well.
    draw(fixtures.revealApproximate, {}, 6);
    expect(rowNames()).toHaveLength(6);
    expect(screen.queryByTestId('onboarding.reveal-may-include')).toBeNull();
    // A pin holds the step under reduced motion too, as a capture is taken.
    draw(fixtures.revealSequence, STILL, 6);
    expect(rowNames()).toHaveLength(6);
    expect(screen.queryByTestId(SUMMARY)).toBeNull();
  });

  it('the closing line, the rows without an outline and the notes come with the last district', () => {
    // Fourteen outlined districts and one that has a row and no drawing.
    const unmapped = {
      district: {
        id: '01890000-0000-7000-8000-000000000399',
        tileId: 399,
        name: 'Fixture Unmapped Ward',
        level: 'local',
        geometryQuality: 'exact',
      },
      approximate: false,
      outline: null,
      labelPoint: null,
    } as const;
    const vm: DistrictRevealViewModel = {
      ...buildDistrictReveal(
        fixtureLocationResult([unmapped, ...FIXTURE_REVEAL_DISTRICTS], 38, 'approx'),
        { status: 'loading', data: null },
        () => undefined,
      ),
      mayInclude: fixtures.revealApproximate.mayInclude,
      map: fixtures.revealFourteen.map,
    };
    expect(vm.districts).toHaveLength(14);
    expect(vm.rows).toHaveLength(15);

    // One short of the last: thirteen rows, and nothing of what comes with the line.
    draw(vm, {}, 13);
    expect(rowNames()).toHaveLength(13);
    expect(rowNames().join('|')).not.toContain('Fixture Unmapped Ward');
    expect(screen.queryByTestId(SUMMARY)).toBeNull();
    expect(screen.queryByTestId('onboarding.reveal-may-include')).toBeNull();

    // The last district: the line with both figures, every row and the caption.
    draw(vm, {}, 14);
    const line = screen.getByTestId(SUMMARY);
    expect(line.textContent).toBe('You live in 15 districts with 38\u00a0elected\u00a0offices.');
    expect([...line.querySelectorAll('*')].map((part) => part.textContent)).toEqual(
      expect.arrayContaining(['15', '38']),
    );
    expect(rowNames()).toHaveLength(15);
    vm.rows.forEach((row, index) => {
      expect(rowNames()[index], row.name).toContain(row.name);
    });
    expect(rowNames().at(-1)).toContain('Fixture Unmapped Ward');
    expect(screen.getByTestId('onboarding.reveal-may-include').textContent).toContain(
      '2 more districts may include you.',
    );
    expect(heldLines()).toEqual([]);

    draw(fixtures.revealApproximate, {}, fixtures.revealApproximate.districts.length);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(rowNames()).toHaveLength(fixtures.revealApproximate.rows.length);
    expect(screen.getByTestId('onboarding.reveal-may-include')).toBeTruthy();
  });

  it('the line takes focus when it arrives', () => {
    draw(fixtures.revealSequence, {}, 6);
    expect(screen.queryAllByRole('heading')).toEqual([]);
    expect(document.activeElement).not.toBe(heldLines()[0]);

    draw(fixtures.revealSequence, {}, 14);
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toEqual([screen.getByTestId(SUMMARY)]);
    expect(document.activeElement).toBe(screen.getByTestId(SUMMARY));

    // And in the sequence itself, in the step that draws the last district.
    holdTheClock();
    draw(fixtures.revealFourteen);
    mapReady();
    steps(12);
    expect(screen.queryByTestId(SUMMARY)).toBeNull();
    expect(screen.queryAllByRole('heading')).toEqual([]);
    pass(STEP);
    expect(document.activeElement).toBe(screen.getByTestId(SUMMARY));
  });

  it('See them works from the first frame', () => {
    holdTheClock();
    const onDone = vi.fn<() => void>();
    draw({ ...fixtures.revealFourteen, onDone });
    // The sequence waits for its map: nothing is drawn yet, and the button is there.
    expect(rowNames()).toEqual([]);
    expect(screen.queryByTestId(SUMMARY)).toBeNull();
    const button = screen.getByTestId(CONTINUE);
    expect(button.textContent).toBe('See them');
    expect(button.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(button);
    expect(onDone).toHaveBeenCalledTimes(1);

    // And after the second district.
    mapReady();
    pass(STEP);
    expect(rowNames()).toHaveLength(2);
    fireEvent.click(screen.getByTestId(CONTINUE));
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it('one district at a time, each with its row, and the camera stepping out', () => {
    holdTheClock();
    draw(fixtures.revealFourteen);
    expect(rowNames()).toEqual([]);
    expect(heldLines().length).toBeGreaterThan(0);
    mapReady();
    // The first district is drawn where the map opened.
    expect(rowNames()).toEqual([`${FIRST_SIX[0] ?? ''}, Local`]);
    expect(fits()).toEqual([]);
    pass(STEP - 1);
    expect(rowNames()).toHaveLength(1);
    pass(1);
    expect(rowNames()).toHaveLength(2);
    expect(fits()).toHaveLength(1);
    steps(4);
    expect(rowNames()).toEqual(FIRST_SIX.map((name) => `${name}, ${levelOf(name)}`));
    expect(screen.queryByTestId(SUMMARY)).toBeNull();
    steps(8);
    expect(rowNames()).toHaveLength(14);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(heldLines()).toEqual([]);
    // Thirteen moves out, each a fit over the step's length that stops at zoom 12.
    expect(fits()).toHaveLength(13);
    for (const fit of fits()) {
      expect(fit.opts.durationMs).toBe(STEP);
      expect(fit.opts.maxZoom).toBe(12);
    }
    // Then one back in, on the districts that do not cover the state (D-1100).
    pass(STEP);
    expect(fits()).toHaveLength(14);
    expect(fits()[13]?.bounds).toEqual(fits()[11]?.bounds);
    expect(fits()[13]?.opts).toMatchObject({ durationMs: SETTLE, maxZoom: 12 });
    steps(5);
    expect(fits()).toHaveLength(14);
  });

  it('a light haptic for each district and success for the last', () => {
    holdTheClock();
    draw(fixtures.revealFourteen);
    expect(hapticsFake.calls).toEqual([]);
    mapReady();
    expect(hapticsFake.calls).toEqual([LIGHT]);
    steps(12);
    expect(hapticsFake.calls).toEqual(Array.from({ length: 13 }, () => LIGHT));
    pass(STEP);
    expect(hapticsFake.calls).toEqual([...Array.from({ length: 13 }, () => LIGHT), SUCCESS]);
    steps(20);
    expect(hapticsFake.calls).toHaveLength(14);

    // One district: it is the last, so its haptic is the line's.
    hapticsFake.reset();
    draw(fixtures.revealOne);
    mapReady();
    expect(screen.getByTestId(SUMMARY).textContent).toBe(
      'You live in 1 district with 1\u00a0elected\u00a0office.',
    );
    expect(hapticsFake.calls).toEqual([SUCCESS]);
  });

  it('no haptic and no sequence under reduced motion', () => {
    holdTheClock();
    draw(fixtures.revealFourteen, STILL);
    expect(rowNames()).toHaveLength(14);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    mapReady();
    steps(20);
    expect(rowNames()).toHaveLength(14);
    // The camera was created on every district and does not move.
    expect(fits()).toEqual([]);
    expect(hapticsFake.calls).toEqual([]);
  });

  it('no haptic when the map fails', () => {
    holdTheClock();
    draw(fixtures.revealFourteen);
    expect(rowNames()).toEqual([]);
    act(() => {
      mapFake.emitStatus({ kind: 'error', code: 'map.load_failed' });
    });
    // Everything at once, without the box.
    expect(screen.queryByTestId(MAP)).toBeNull();
    expect(screen.queryByTestId(MAP_WAIT)).toBeNull();
    expect(rowNames()).toHaveLength(14);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    steps(20);
    expect(hapticsFake.calls).toEqual([]);

    // The same midway: what was not drawn yet arrives at once, unfelt.
    draw(fixtures.revealFourteen);
    mapReady();
    steps(2);
    expect(rowNames()).toHaveLength(3);
    const before = hapticsFake.calls.length;
    act(() => {
      mapFake.emitStatus({ kind: 'error', code: 'map.webgl_unavailable' });
    });
    expect(rowNames()).toHaveLength(14);
    expect(screen.getByTestId(SUMMARY)).toBeTruthy();
    steps(20);
    expect(hapticsFake.calls).toHaveLength(before);
  });

  it('no haptic when the map is late', () => {
    holdTheClock();
    draw(fixtures.revealFourteen);
    pass(MAP_WAIT_MS - 1);
    expect(rowNames()).toEqual([]);
    expect(screen.queryByTestId(SUMMARY)).toBeNull();
    pass(1);
    expect(rowNames()).toHaveLength(14);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    // The map arriving later shows every district at once and starts nothing.
    mapReady();
    expect(fits()).toHaveLength(1);
    expect(fits()[0]?.opts.durationMs).toBe(0);
    steps(20);
    expect(fits()).toHaveLength(1);
    expect(hapticsFake.calls).toEqual([]);

    // A map whose addresses never load is waited for no longer than that either.
    draw(fixtures.revealMapLoading);
    expect(screen.getByTestId(MAP_WAIT)).toBeTruthy();
    expect(rowNames()).toEqual([]);
    pass(MAP_WAIT_MS);
    expect(rowNames()).toHaveLength(14);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(hapticsFake.calls).toEqual([]);
  });

  it('the sequence gives way when motion is reduced midway', () => {
    holdTheClock();
    cleanup();
    mapFake.reset();
    const screenWith = (reduced: boolean): JSX.Element => (
      <ReducedMotionOverride value={reduced}>
        <OnboardingRevealScreenView vm={fixtures.revealFourteen} />
      </ReducedMotionOverride>
    );
    const view = renderWithProviders(screenWith(false));
    layOut();
    mapReady();
    pass(STEP);
    expect(rowNames()).toHaveLength(2);
    expect(hapticsFake.calls).toEqual([LIGHT, LIGHT]);

    // The setting is turned on: what was not drawn yet arrives at once, unfelt, and the camera jumps.
    view.rerender(screenWith(true));
    expect(rowNames()).toHaveLength(14);
    expect(screen.getByTestId(SUMMARY).textContent).toBe(FOURTEEN);
    expect(fits().at(-1)?.opts.durationMs).toBe(0);
    steps(20);
    expect(hapticsFake.calls).toEqual([LIGHT, LIGHT]);

    // Turned off again, nothing starts over.
    view.rerender(screenWith(false));
    steps(20);
    expect(rowNames()).toHaveLength(14);
    expect(screen.getByTestId(SUMMARY)).toBeTruthy();
    expect(hapticsFake.calls).toEqual([LIGHT, LIGHT]);
  });

  it('the map and the cards fade in only where everything arrives at once', () => {
    draw(fixtures.revealFourteen, STILL);
    // Drawn clear first, so the fade has somewhere to come from.
    expect(fadeOver(screen.getByTestId(MAP))).toBe('0');
    expect(fadeOver(screen.getAllByTestId(ROW)[0] as HTMLElement)).toBe('0');

    holdTheClock();
    draw(fixtures.revealFourteen);
    expect(fadeOver(screen.getByTestId(MAP))).toBe('');
    // A sequence that gives way to everything at once does not start to fade.
    pass(MAP_WAIT_MS);
    expect(rowNames()).toHaveLength(14);
    expect(fadeOver(screen.getByTestId(MAP))).toBe('');
  });

  it('every card has its place from the start and rises into it', () => {
    holdTheClock();
    draw(fixtures.revealFourteen);
    const card = (name: string): HTMLElement => screen.getByText(name).parentElement as HTMLElement;
    const last = fixtures.revealFourteen.rows.at(-1)?.name ?? '';
    for (const { name } of fixtures.revealFourteen.rows) {
      expect(card(name).style.opacity, name).toBe('0');
      expect(card(name).getAttribute('aria-hidden'), name).toBe('true');
    }
    mapReady();
    expect(card(FIRST_SIX[0] ?? '').style.opacity).toBe('1');
    expect(card(FIRST_SIX[0] ?? '').getAttribute('aria-hidden')).toBeNull();
    expect(card(last).style.opacity).toBe('0');
    steps(13);
    expect(card(last).style.opacity).toBe('1');
  });

  it('beside the map in a wide window, under it elsewhere', () => {
    const half = 'auth.hero-half';
    setViewport(1440, 900);
    draw(fixtures.revealFourteen, STILL);
    const root = screen.getByTestId('onboarding.reveal');
    // The map is the left half; the sentence, the cards and the button are the right one.
    expect(root.contains(screen.getByTestId(MAP))).toBe(false);
    expect(screen.queryByTestId(half)).toBeNull();
    expect(root.contains(screen.getByTestId(CONTINUE))).toBe(true);
    // With no map to draw the half keeps the panel the steps before it had.
    draw(fixtures.revealMapError, STILL);
    expect(screen.getByTestId(half)).toBeTruthy();
    draw(fixtures.revealNoOutline, STILL);
    expect(screen.getByTestId(half)).toBeTruthy();

    setViewport(820, 1180);
    draw(fixtures.revealFourteen, STILL);
    expect(screen.getByTestId('onboarding.reveal').contains(screen.getByTestId(MAP))).toBe(true);
    draw(fixtures.revealMapError, STILL);
    expect(screen.queryByTestId(half)).toBeNull();
  });
});
