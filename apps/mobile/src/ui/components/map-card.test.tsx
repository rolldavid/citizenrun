import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, level as levelColors, size } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { MapCard } from './map-card';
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
  'shape',
  'mapLoading',
  'mapReady',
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

/** The path of the district's shape. */
function shapeOf(card: HTMLElement): Element | null {
  return within(card)
    .getByTestId(`${card.getAttribute('data-testid') ?? ''}-frame`)
    .querySelector('path');
}

describe('MapCard', () => {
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

  it('the fixtures hold the six states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('is one button named by its words and what a press does', () => {
    for (const state of STATE_NAMES) {
      const card = draw(ALL[state]);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      if (state === 'noOutline') {
        // Nothing to show on a map: plain words, and nothing to press.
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
    expect(draw(STATES.shape).getAttribute('aria-label')).toBe(
      'Fixture Wren County. County. Show Fixture Wren County on the map',
    );
    expect(draw(STATES.approximate).getAttribute('aria-label')).toBe(
      'Fixture City Council, Ward 3. Local. Check which district you live in. Show Fixture Wren County on the map',
    );
  });

  it('a press opens the map', () => {
    const onPress = vi.fn();
    fireEvent.click(draw({ ...STATES.shape, onPress }));
    expect(onPress).toHaveBeenCalledTimes(1);
    // With no way to open it there is no button.
    draw({ ...STATES.shape, onPress: null });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it("the shape takes its level's color, and no other", () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const [state, id] of [
        ['shape', 'county'],
        ['approximate', 'local'],
        ['longPlace', 'special'],
      ] as const) {
        const path = shapeOf(draw(ALL[state], { theme }));
        const colors = levelColors[id];
        expect(path?.getAttribute('fill'), state).toBe(
          theme === 'light' ? colors.fillLight : colors.fillDark,
        );
        expect(path?.getAttribute('stroke'), state).toBe(
          theme === 'light' ? colors.light : colors.dark,
        );
      }
    }
  });

  it('the credit stands under the card only while the map is shown', () => {
    const credit = <span data-testid="probe.credit" />;
    draw({ ...STATES.mapLoading, credit });
    expect(screen.queryByTestId('probe.credit')).toBeNull();
    const card = draw({ ...STATES.mapReady, credit });
    // Outside the button: a credit holds links of its own.
    expect(card.contains(screen.getByTestId('probe.credit'))).toBe(false);
    draw({ ...STATES.shape, credit });
    expect(screen.queryByTestId('probe.credit')).toBeNull();
  });

  it("the credit's place is held until the map is drawn, so nothing under the card moves", () => {
    const words = {
      credit: <span data-testid="probe.credit" />,
      creditRoom: <span data-testid="probe.room" />,
    };
    for (const state of ['shape', 'mapLoading'] as const) {
      const card = draw({ ...STATES[state], ...words });
      expect(screen.queryByTestId('probe.credit'), state).toBeNull();
      expect(card.contains(screen.getByTestId('probe.room')), state).toBe(false);
    }
    draw({ ...STATES.mapReady, ...words });
    expect(screen.getByTestId('probe.credit')).toBeTruthy();
    expect(screen.queryByTestId('probe.room')).toBeNull();
  });

  it('keeps one height of picture whatever it shows', () => {
    for (const state of ['shape', 'mapLoading', 'mapReady'] as const) {
      draw(ALL[state]);
      expect(screen.getByTestId(`${ALL[state].testID}-frame`).style.height, state).toBe(
        `${String(size.mapCard)}px`,
      );
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const card = draw(ALL[state], { reducedMotion: true });
      for (const part of [card, ...card.querySelectorAll<HTMLElement>('*')]) {
        expect(['', 'scale(1)'], state).toContain(part.style.transform);
      }
    }
  });
});
