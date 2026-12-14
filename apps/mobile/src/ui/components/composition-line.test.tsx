import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';

import { CompositionLine } from './composition-line';
import type { CompositionLineProps } from './composition-line';
import { GROUND, PREVIEW, STATES } from './composition-line.fixtures';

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
// An interface icon loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type StateName = keyof typeof STATES;

const STATE_NAMES = ['one', 'withProcedural'] as const;

const ALL: Readonly<Record<StateName, CompositionLineProps>> = STATES;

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

/** Renders the lines in place of whatever was drawn before, and gives back their root. */
function draw(props: CompositionLineProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<CompositionLine {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

describe('CompositionLine', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The sentences as given, in the order given, in the secondary caption.
          expect(
            words(root).map((node) => node.textContent),
            name,
          ).toEqual(fixture.lines);
          for (const node of words(root)) {
            expect(parseFloat(node.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(node.style.color, name).toBe(written(color[theme].textSecondary));
          }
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
      expect(ALL[state].testID, state).toBe(`gallery.composition-line-${kebab(state)}`);
    }
    expect(STATES.one.lines).toHaveLength(1);
    expect(STATES.withProcedural.lines).toHaveLength(2);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state]);
      // Plain sentences: nothing to press, and no bar, meter or picture of the split.
      expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(0);
      expect(root.querySelectorAll('[role="heading"]'), state).toHaveLength(0);
      expect(
        root.querySelectorAll('svg, img, [role="progressbar"], [role="meter"]'),
        state,
      ).toHaveLength(0);
      for (const node of words(root)) {
        expect(node.children, state).toHaveLength(0);
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
    }
    // With no line there is nothing on the page, not even a gap.
    cleanup();
    const { container } = renderWithProviders(
      <CompositionLine lines={[]} testID="gallery.composition-line-none" />,
    );
    expect(screen.queryByTestId('gallery.composition-line-none')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { reducedMotion: true });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(AT_REST, state).toContain(part.style.transform);
        expect(part.style.transition, state).toBe('');
        expect(part.style.animationName, state).toBe('');
      }
    }
  });

  it('44-point targets', () => {
    // The lines hold nothing to press, at either text size.
    for (const scale of [1, 1.3]) {
      for (const state of STATE_NAMES) {
        const root = draw(ALL[state], { textScale: scale });
        expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(0);
      }
    }
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      expect(words(root), state).toHaveLength(ALL[state].lines.length);
      for (const node of words(root)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
    }
  });

  it('no party color', () => {
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(STATES.withProcedural, { theme });
      // The parties are named in words; every part of the line is one ink.
      const inks = new Set(words(root).map((node) => node.style.color));
      expect([...inks], theme).toEqual([written(color[theme].textSecondary)]);
    }
  });
});
