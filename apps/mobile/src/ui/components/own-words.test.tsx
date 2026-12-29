import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';

import { OwnWords } from './own-words';
import type { OwnWordsProps } from './own-words';
import { GROUND, PREVIEW, STATES } from './own-words.fixtures';
import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';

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

const STATE_NAMES = ['current', 'withHistory'] as const;

const ALL: Readonly<Record<StateName, OwnWordsProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one quote in place of whatever was drawn before, and gives back its root. */
function draw(
  props: OwnWordsProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <OwnWords {...props} />;
  renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  );
  return screen.getByTestId(props.testID);
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement): number {
  const drawn = control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return parseFloat(drawn?.style.minHeight ?? '0') + slop;
}

/** Keeps the test page where it is while `press` follows links: the page under test has nowhere to go. */
function withoutLeaving(press: () => void): void {
  const stay = (event: Event): void => {
    event.preventDefault();
  };
  window.addEventListener('click', stay, true);
  press();
  window.removeEventListener('click', stay, true);
}

describe('OwnWords', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          const inside = within(root);
          // The words as sent, in body, with nothing before the quote.
          const line = inside.getByText(fixture.line);
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          expect(root.textContent.startsWith(fixture.line), name).toBe(true);
          const source = inside.getByTestId(`${fixture.testID}-source`);
          expect(source.textContent, name).toBe(fixture.source.label);
          expect(follows(line, source), name).toBe(true);
          const history = inside.queryByTestId(`${fixture.testID}-history`);
          expect(history === null, name).toBe(fixture.history === null);
          if (history !== null) {
            expect(follows(source, history), name).toBe(true);
          }
          // No site is named as proof, no day of a check stands under the words, no report.
          expect(root.textContent, name).not.toMatch(/example\.org|checked|report a problem/i);
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.own-words-${kebab(state)}`);
    }
    expect(STATES.current.history).toBeNull();
    expect(STATES.withHistory.history).not.toBeNull();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const inside = within(draw(fixture));
      // The source says what it opens and that it opens outside the app.
      const anchor = inside.getByRole('link', {
        name: `${fixture.source.label}, opens in your browser`,
      });
      expect(anchor.getAttribute('href'), state).toBe(fixture.source.url);
      expect(anchor.getAttribute('rel'), state).toBe('noopener noreferrer nofollow');
      if (fixture.history !== null) {
        expect(inside.getByRole('button', { name: fixture.history.label }), state).toBeDefined();
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      // Everything a person can press carries an id built on the quote's.
      const pressable = [...root.querySelectorAll(PRESSABLE)];
      expect(pressable.length, state).toBeGreaterThanOrEqual(1);
      for (const element of pressable) {
        const id = element.getAttribute('data-testid') ?? '';
        expect(id, state).toMatch(TEST_ID);
        expect(id.startsWith(`${fixture.testID}-`), state).toBe(true);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
  });

  it('44-point targets', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const inside = within(draw(fixture));
      // The small button is pressed past its drawing, up to a target's height.
      const history = inside.queryByTestId(`${fixture.testID}-history`);
      if (history !== null) {
        expect(targetHeight(history), state).toBeGreaterThanOrEqual(size.target);
      }
      // The source keeps a target's height to itself.
      const source = inside.getByTestId(`${fixture.testID}-source`);
      expect(
        source.querySelector<HTMLElement>('[style*="min-height"]')?.style.minHeight,
        state,
      ).toBe(`${String(size.target)}px`);
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture, { textScale: 1.3 });
      // The quote wraps and grows whatever its length: nothing cuts it.
      const node = within(root).getByText(fixture.line);
      expect(node.style.height, state).toBe('');
      expect(node.style.maxHeight, state).toBe('');
      expect(node.style.cssText, state).not.toContain('line-clamp');
      for (const frame of root.querySelectorAll<HTMLElement>('[style*="min-height"]')) {
        expect(frame.style.height, state).toBe('');
      }
    }
  });

  it('the earlier statements reach the caller, and the source opens by itself', () => {
    const onHistory = vi.fn<() => void>();
    const fetched = vi.spyOn(globalThis, 'fetch');
    const root = draw({
      ...STATES.withHistory,
      history: { label: 'Earlier statements', onPress: onHistory },
    });
    fireEvent.click(screen.getByTestId(`${STATES.withHistory.testID}-history`));
    expect(onHistory).toHaveBeenCalledTimes(1);
    // The source is a link the browser follows: nothing is fetched.
    withoutLeaving(() => {
      fireEvent.click(screen.getByTestId(`${STATES.withHistory.testID}-source`));
    });
    expect(fetched).not.toHaveBeenCalled();
    expect(root.querySelectorAll('img, iframe')).toHaveLength(0);
    fetched.mockRestore();
  });
});
