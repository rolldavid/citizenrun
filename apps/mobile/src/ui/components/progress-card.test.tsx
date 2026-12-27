import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, gradient, radius, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { ProgressCard } from './progress-card';
import type { ProgressCardProps } from './progress-card';
import { GROUND, PREVIEW, STATES } from './progress-card.fixtures';

// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// Nothing here loads an asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('no asset is loaded here');
  },
}));

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

type StateName = keyof typeof STATES;

const STATE_NAMES = ['deadline', 'steps', 'long'] as const;

const ALL: Readonly<Record<StateName, ProgressCardProps>> = STATES;

const COMPACT = [390, 844] as const;

/** Renders one card, in place of whatever was drawn before, and gives back its box. */
function draw(props: ProgressCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  setViewport(...COMPACT);
  const { container } = renderWithProviders(<ProgressCard {...props} />, options);
  const card = [...container.querySelectorAll<HTMLElement>('*')].find(
    (part) => part.style.boxShadow !== '',
  );
  if (card === undefined) {
    throw new Error('no card was drawn');
  }
  return card;
}

describe('ProgressCard', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const props = ALL[state];
        const card = draw(props, { theme });
        const name = `${state} ${theme}`;
        // A card: the card radius and shadow, on the soft gradient that ends in the blue tint.
        expect(card.style.borderRadius, name).toBe(`${String(radius.card)}px`);
        expect(card.style.boxShadow, name).toBe(drawnShadow(theme, 'card'));
        const [ground, inside] = [...card.children] as HTMLElement[];
        expect(ground?.style.position, name).toBe('absolute');
        expect(ground?.style.overflow, name).toBe('hidden');
        const paint = ground?.firstElementChild as HTMLElement;
        expect(paint.getAttribute('aria-hidden'), name).toBe('true');
        expect(paint.style.backgroundColor, name).toBe(
          written(gradient[theme].progressCard.stops[0]?.[0] ?? ''),
        );
        expect(gradient[theme].progressCard.stops.at(-1)?.[0], name).toBe(color[theme].tintBlue);
        expect(inside?.style.padding, name).toBe(`${String(space.cardPadding)}px`);
        // The ring at the left, then the figure, the words and the date, in that order.
        const beside = inside?.firstElementChild as HTMLElement;
        expect(beside.style.flexDirection, name).toBe('row');
        expect(beside.firstElementChild?.querySelector('circle'), name).not.toBeNull();
        const words = screen.getByText(props.words);
        expect(words.style.color, name).toBe(written(color[theme].text));
        if (props.figure !== null) {
          const figure = [...card.querySelectorAll<HTMLElement>('[dir]')].find(
            (part) =>
              part.textContent === props.figure &&
              part.style.fontSize === `${String(typography.numeralHero.style.fontSize ?? 0)}px`,
          );
          expect(figure, name).toBeDefined();
          expect(
            (figure as HTMLElement).compareDocumentPosition(words) &
              Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).toBeTruthy();
        }
        if (props.date !== null) {
          const date = screen.getByText(props.date);
          expect(date.style.color, name).toBe(written(color[theme].text));
          expect(
            words.compareDocumentPosition(date) & Node.DOCUMENT_POSITION_FOLLOWING,
            name,
          ).toBeTruthy();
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
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // The ring carries its own name; the card adds none, and its words are read as text.
    const steps = draw(STATES.steps);
    expect(screen.getAllByRole('progressbar')).toHaveLength(1);
    expect(screen.getByRole('progressbar').getAttribute('aria-label')).toBe(
      'Run plan: 2 of 5 steps done',
    );
    expect(steps.getAttribute('role')).toBeNull();
    expect(steps.getAttribute('aria-label')).toBeNull();
    // A deadline ring is decoration: the figure, the words and the date say the days.
    const deadline = draw(STATES.deadline);
    expect(deadline.querySelectorAll('[role]')).toHaveLength(0);
    expect(screen.getByText('days until filing closes')).toBeDefined();
    expect(screen.getByText('Fri, Nov 20, 2026')).toBeDefined();
    expect(deadline.querySelectorAll('button, a, [tabindex]')).toHaveLength(0);
  });

  it('has a testID', () => {
    expect(draw(STATES.deadline).getAttribute('data-testid')).toBe(
      'gallery.progress-card-deadline',
    );
    expect(draw(STATES.steps).getAttribute('data-testid')).toBeNull();
  });

  it('a count never stands without its date', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => draw({ ...STATES.deadline, date: null })).toThrow(/needs its date/);
    errors.mockRestore();
  });

  it('at large text the ring stands above the words', () => {
    const inside = (scale: number): HTMLElement =>
      draw(STATES.deadline, { textScale: scale }).children[1]?.firstElementChild as HTMLElement;
    expect(inside(1).style.flexDirection).toBe('row');
    expect(inside(1.3).style.flexDirection).not.toBe('row');
    expect(inside(1.3).style.alignItems).toBe('flex-start');
  });

  it('is not a gradient surface: its words keep the theme colors', () => {
    for (const theme of ['light', 'dark'] as const) {
      draw(STATES.deadline, { theme });
      expect(screen.getByText('days until filing closes').style.color).toBe(
        written(color[theme].text),
      );
    }
  });
});
