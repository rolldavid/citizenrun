import type { TFunction } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getI18n } from '@/lib/i18n';
import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size, space } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { MapCard, mapCardText } from './map-card';
import type { MapCardProps } from './map-card';
import { GROUND, PREVIEW, STATES } from './map-card.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = [
  'still',
  'stillPicture',
  'mapLoading',
  'mapReady',
  'withInset',
  'approximate',
  'noOutline',
  'longPlace',
] as const;

const ALL: Readonly<Record<StateName, MapCardProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one card, in place of whatever was drawn before, and gives back the element with its id. */
function draw(props: MapCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<MapCard {...props} />, options);
  return screen.getByTestId(props.testID);
}

const COMPACT = [390, 844] as const;
const EXPANDED = [1440, 900] as const;

describe('MapCard', () => {
  beforeEach(() => {
    setViewport(...COMPACT);
  });

  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const card = draw(ALL[state], { theme, textScale });
          const name = `${state} ${theme} ${String(textScale)}`;
          expect(within(card).getByText(ALL[state].placeName).style.color, name).toBe(
            written(color[theme].text),
          );
          expect(within(card).getByText(ALL[state].levelLabel).style.color, name).toBe(
            written(color[theme].textSecondary),
          );
          const face = [card, ...card.querySelectorAll<HTMLElement>('*')].find(
            (part) => part.style.boxShadow !== '',
          );
          expect(face?.style.boxShadow, name).toBe(drawnShadow(theme, 'card'));
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the eight states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('is one button named by its words and what a press does', () => {
    for (const state of STATE_NAMES) {
      const card = draw(ALL[state]);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      if (state === 'noOutline') {
        // Nothing to show on a map: a picture and plain words, and nothing to press.
        expect(card.getAttribute('role')).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
        continue;
      }
      expect(screen.getAllByRole('button'), state).toEqual([card]);
      // The picture is no part of what is read.
      expect(
        screen.getByTestId(`${ALL[state].testID}-frame`).getAttribute('aria-hidden'),
        state,
      ).toBe('true');
    }
    expect(draw(STATES.still).getAttribute('aria-label')).toBe(
      'Fixture Wren County. County. Show Fixture Wren County on the map',
    );
    expect(draw(STATES.approximate).getAttribute('aria-label')).toBe(
      'Fixture City Council, Ward 3. Local. Check which district you live in. Show Fixture Wren County on the map',
    );
  });

  it('a press opens the map', () => {
    const onPress = vi.fn();
    fireEvent.click(draw({ ...STATES.still, onPress }));
    expect(onPress).toHaveBeenCalledTimes(1);
    // With no way to open it there is no button.
    draw({ ...STATES.still, onPress: null });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('the still picture stands until the map has drawn, and is a pin where the page gives none', () => {
    const frameOf = (state: StateName): HTMLElement =>
      within(draw(ALL[state])).getByTestId(`${ALL[state].testID}-frame`);
    // A pin on the calm tint: never the bare outline of a district.
    for (const theme of ['light', 'dark'] as const) {
      const frame = within(draw(STATES.still, { theme })).getByTestId(
        `${STATES.still.testID}-frame`,
      );
      expect(frame.querySelectorAll('svg')).toHaveLength(1);
      const grounds = [...frame.querySelectorAll<HTMLElement>('*')].map(
        (part) => part.style.backgroundColor,
      );
      expect(grounds).toContain(written(color[theme].tintBlue));
    }
    // The picture a page gives: the state's shape in place of the pin alone.
    expect(frameOf('stillPicture').querySelector('svg')).toBeTruthy();
    // Both are drawn over each other, so the one fades into the other with nothing moving.
    const [still, live] = [...frameOf('mapReady').children] as HTMLElement[];
    expect(still?.style.position).toBe('absolute');
    expect(live).toBeDefined();
  });

  it('the small picture stands in the upper right corner of the map, and only with the map', () => {
    draw(STATES.withInset);
    const corner = screen.getByTestId('gallery.map-card-with-inset-inset');
    expect(corner.style.position).toBe('absolute');
    expect([corner.style.top, corner.style.right]).toEqual([
      `${String(space.x3)}px`,
      `${String(space.x3)}px`,
    ]);
    expect([corner.style.width, corner.style.height]).toEqual(['64px', '64px']);
    draw({ ...STATES.withInset, map: null });
    expect(screen.queryByTestId('gallery.map-card-with-inset-inset')).toBeNull();
    // With no picture there is no empty box.
    draw(STATES.mapReady);
    expect(screen.queryByTestId('gallery.map-card-map-ready-inset')).toBeNull();
  });

  it('the credit stands on the map, outside its button, and only once the map has drawn', () => {
    const credit = <span data-testid="probe.credit" />;
    for (const state of ['still', 'mapLoading'] as const) {
      draw({ ...STATES[state], credit });
      expect(screen.queryByTestId('probe.credit'), state).toBeNull();
    }
    const card = draw({ ...STATES.mapReady, credit });
    // A credit holds links of its own.
    const shown = screen.getByTestId('probe.credit');
    expect(card.contains(shown)).toBe(false);
    expect(shown.parentElement?.style.position).toBe('absolute');
    expect(shown.parentElement?.style.height).toBe(`${String(size.mapCard)}px`);
    // Nothing takes a room under the card.
    draw({ ...STATES.mapReady });
    expect(screen.getByTestId(STATES.mapReady.testID).parentElement?.children).toHaveLength(1);
  });

  it('keeps one height of picture whatever it shows, and a higher one on a wider window', () => {
    for (const [viewport, height] of [
      [COMPACT, size.mapCard],
      [EXPANDED, size.mapCardWide],
    ] as const) {
      setViewport(viewport[0], viewport[1]);
      for (const state of STATE_NAMES) {
        draw(ALL[state]);
        expect(screen.getByTestId(`${ALL[state].testID}-frame`).style.height, state).toBe(
          `${String(height)}px`,
        );
      }
    }
  });

  it('the map takes no press, drag or wheel of the page', () => {
    const frame = within(draw(STATES.mapReady)).getByTestId('gallery.map-card-map-ready-frame');
    expect(window.getComputedStyle(frame).pointerEvents).toBe('none');
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const card = draw(ALL[state], { reducedMotion: true });
      for (const part of [card, ...card.querySelectorAll<HTMLElement>('*')]) {
        expect(['', 'scale(1)'], state).toContain(part.style.transform);
      }
    }
  });

  it('the words of a district: its level, what a press does, and a warning where its shape is not its own', () => {
    const t = getI18n().getFixedT('en') as unknown as TFunction;
    const words = (district: Partial<Parameters<typeof mapCardText>[0]>) =>
      mapCardText(
        { name: 'Fixture Alder', level: 'local', geometryQuality: 'exact', ...district },
        t,
      );
    expect(words({})).toEqual({
      placeName: 'Fixture Alder',
      mapAlt: 'Map with Fixture Alder highlighted',
      levelLabel: 'Local',
      approximateText: null,
      openLabel: 'Show Fixture Alder on the map',
    });
    for (const [level, label] of [
      ['county', 'County'],
      ['state', 'State'],
      ['federal', 'Federal'],
      ['special', 'Special district'],
    ] as const) {
      expect(words({ level }).levelLabel, level).toBe(label);
    }
    // The body's number and its district's are told apart; every other name stands as it is sent.
    const numbered = 'Fixture Alder Public Utility District 1';
    expect(words({ name: `${numbered} District 2` })).toMatchObject({
      placeName: `${numbered}, District 2`,
      openLabel: `Show ${numbered}, District 2 on the map`,
    });
    expect(words({ name: numbered }).placeName).toBe(numbered);
    for (const geometryQuality of ['parent_fallback', 'county_approx'] as const) {
      expect(words({ geometryQuality }).approximateText, geometryQuality).toBe(
        'Check which district you live in.',
      );
    }
  });
});
