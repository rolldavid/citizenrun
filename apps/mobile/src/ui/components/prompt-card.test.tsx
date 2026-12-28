import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import {
  FIXTURE_LONG_REASON,
  FIXTURE_STRINGS,
  confirmDistricts,
  setLocation,
} from './__fixtures__/feed-items';
import { fixtureAltText } from './__fixtures__/fixture-canvas';
import { pressOrder } from './__fixtures__/following-link';
import { PromptCard } from './prompt-card';
import type { PromptCardProps } from './prompt-card';
import { GROUND, PREVIEW, STATES } from './prompt-card.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Neither a canvas nor an icon loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a card loads no asset');
  },
}));

// The router's link, standing in a test: it gives its child the anchor a browser would get and
// follows it after the child's own press, so a case reads the order of the two.
vi.mock('expo-router', async () => {
  const { FollowingLink } = await import('./__fixtures__/following-link');
  return { Link: FollowingLink };
});

type StateName = keyof typeof STATES;

const STATE_NAMES = ['setLocation', 'confirmDistricts', 'longReason'] as const;

const ALL: Readonly<Record<StateName, PromptCardProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const REASON = 'Add your location to see your own offices';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one card, in place of whatever was drawn before, and gives back its root. */
function draw(props: PromptCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<PromptCard {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The header row of a card: the row as high as a card's header. */
function headerOf(card: HTMLElement): HTMLElement {
  const header = [...card.children].find(
    (part): part is HTMLElement =>
      part instanceof HTMLElement && part.style.minHeight === `${String(size.cardHeaderMin)}px`,
  );
  if (header === undefined) {
    throw new Error('the card draws no header row');
  }
  return header;
}

/** The canvas of a card's box: the picture the box's button lies over, hidden from screen readers. */
function canvasOf(testID: string): HTMLElement {
  const canvas = screen.getByTestId(`${testID}-box`).parentElement?.previousElementSibling;
  if (!(canvas instanceof HTMLElement) || canvas.getAttribute('aria-hidden') !== 'true') {
    throw new Error('the box lies over no canvas');
  }
  return canvas;
}

afterEach(() => {
  pressOrder.length = 0;
});

describe('PromptCard', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = ALL[state];
          const card = draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The reason on its one line, the canvas and the two buttons.
          const reason = within(headerOf(card)).getByText(props.reason);
          expect(reason.style.color, name).toBe(written(color[theme].text));
          expect(parseFloat(reason.style.fontSize), name).toBeCloseTo(
            (typography.label.style.fontSize ?? 0) * scale,
          );
          expect(headerOf(card).textContent, name).toBe(props.reason);
          expect(canvasOf(props.testID).querySelector('svg'), name).not.toBeNull();
          expect(screen.getByTestId(`${props.actions.testID}-primary`).textContent, name).toBe(
            FIXTURE_STRINGS.useMyLocation,
          );
          expect(screen.getByTestId(`${props.actions.testID}-secondary`).textContent, name).toBe(
            FIXTURE_STRINGS.typeAddress,
          );
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the three states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.prompt-card-${kebab(state)}`);
      expect(ALL[state].actions, state).toMatchObject({
        kind: 'location',
        primaryLabel: FIXTURE_STRINGS.useMyLocation,
        secondaryLabel: FIXTURE_STRINGS.typeAddress,
        testID: `gallery.prompt-card-${kebab(state)}-actions`,
      });
    }
    // Each canvas's alt text is its builder's, for the feed item the state stands for.
    expect(STATES.setLocation.altText).toBe(fixtureAltText(setLocation, 0));
    expect(STATES.confirmDistricts.altText).toBe(fixtureAltText(confirmDistricts, 0));
    expect(STATES.setLocation.altText).toBe(
      'Set your location to see the offices on your own ballot.',
    );
    expect(STATES.confirmDistricts.altText).toBe(
      'District lines changed near you. Confirm your location.',
    );
    expect(STATES.setLocation.reason).toBe(REASON);
    expect(STATES.confirmDistricts.reason).toBe('Confirm your location');
    expect(STATES.longReason.reason).toBe(FIXTURE_LONG_REASON);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const card = draw(props);
      expect(card.getAttribute('role'), state).toBe('group');
      // The box is a button named by the alt text of its canvas: it goes nowhere by itself.
      const box = screen.getByRole('button', { name: props.altText });
      expect(box.getAttribute('data-testid'), state).toBe(`${props.testID}-box`);
      expect(box.getAttribute('href'), state).toBeNull();
      expect(screen.queryByRole('link'), state).toBeNull();
      // Then the two buttons, each named by its own words.
      expect(screen.getAllByRole('button'), state).toEqual([
        box,
        screen.getByRole('button', { name: FIXTURE_STRINGS.useMyLocation }),
        screen.getByRole('button', { name: FIXTURE_STRINGS.typeAddress }),
      ]);
      // The header's tile is decoration: the pin says nothing a screen reader needs.
      const tile = headerOf(card).querySelector('[aria-hidden="true"]');
      expect(tile?.querySelector('svg'), state).not.toBeNull();
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      draw(props);
      expect(props.testID, state).toMatch(TEST_ID);
      const ids = [...document.querySelectorAll('[data-testid]')].map((part) =>
        String(part.getAttribute('data-testid')),
      );
      // Every part is named after the card, and no id is given twice.
      expect(new Set(ids).size, state).toBe(ids.length);
      for (const id of ids) {
        expect(id.startsWith(props.testID), `${state} ${id}`).toBe(true);
      }
      expect(ids, state).toContain(props.testID);
      expect(ids, state).toContain(`${props.testID}-box`);
      expect(ids, state).toContain(`${props.actions.testID}-primary`);
      expect(ids, state).toContain(`${props.actions.testID}-secondary`);
    }
  });

  it('respects reduced motion', () => {
    // The card adds no motion of its own: a press on the box moves nothing (MO-press) and nothing
    // in the canvas moves, with motion reduced or not.
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        const card = draw(props, { reducedMotion });
        const box = screen.getByTestId(`${props.testID}-box`);
        const canvas = canvasOf(props.testID);
        fireEvent.pointerDown(box);
        fireEvent.mouseDown(box);
        for (const part of [
          card,
          box,
          ...box.querySelectorAll<HTMLElement>('*'),
          canvas,
          ...canvas.querySelectorAll<HTMLElement>('*'),
        ]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('the box does what the first button does', () => {
    const onPrimary = vi.fn();
    const onSecondary = vi.fn();
    draw({
      ...STATES.setLocation,
      actions: { ...STATES.setLocation.actions, onPrimary, onSecondary },
    });
    // A press on the box is a press on the first button, and nothing else.
    fireEvent.click(screen.getByTestId('gallery.prompt-card-set-location-box'));
    expect(onPrimary).toHaveBeenCalledTimes(1);
    expect(onSecondary).not.toHaveBeenCalled();
    expect(pressOrder).toEqual([]);
    fireEvent.click(screen.getByTestId('gallery.prompt-card-set-location-actions-primary'));
    expect(onPrimary).toHaveBeenCalledTimes(2);
    // The second button keeps its own press.
    fireEvent.click(screen.getByTestId('gallery.prompt-card-set-location-actions-secondary'));
    expect(onSecondary).toHaveBeenCalledTimes(1);
    expect(onPrimary).toHaveBeenCalledTimes(2);
    // The box shows no words of its own: the canvas says the sentence, as a picture under it.
    expect(screen.getByTestId('gallery.prompt-card-set-location-box').textContent).toBe('');
    expect(canvasOf('gallery.prompt-card-set-location').querySelector('svg text')).not.toBeNull();
  });

  it('has no menu and no meta', () => {
    for (const state of STATE_NAMES) {
      const props = ALL[state];
      const card = draw(props);
      // No menu, and no control that puts the card away.
      expect(screen.queryByRole('button', { name: 'More actions' }), state).toBeNull();
      expect(screen.queryByTestId(`${props.testID}-menu`), state).toBeNull();
      expect(
        screen.queryByRole('button', { name: /close|dismiss|hide|not now/i }),
        state,
      ).toBeNull();
      expect(screen.getAllByRole('button'), state).toHaveLength(3);
      // The header has the reason alone, on one line, and is no link.
      expect(headerOf(card).textContent, state).toBe(props.reason);
      // Nothing after the action row: the block the meta rows stand in holds none.
      const row = screen.getByTestId(props.actions.testID);
      const parts = [...card.children];
      const after = parts.slice(parts.findIndex((part) => part.contains(row)) + 1);
      expect(after, state).toHaveLength(1);
      expect(after[0]?.childElementCount, state).toBe(0);
      expect(after[0]?.textContent, state).toBe('');
      expect(screen.queryByTestId(`${props.testID}-source`), state).toBeNull();
      expect(screen.queryByTestId(`${props.testID}-closing`), state).toBeNull();
    }
  });
});
