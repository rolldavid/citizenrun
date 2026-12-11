import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, size } from '@/ui/tokens';

import { RecordFooters } from './record-footers';
import type { RecordFootersProps } from './record-footers';
import { GROUND, PREVIEW, STATES } from './record-footers.fixtures';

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

const STATE_NAMES = ['twoFooters', 'withNote', 'linksOnly'] as const;

const ALL: Readonly<Record<StateName, RecordFootersProps>> = STATES;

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

/** Renders the footers in place of whatever was drawn before, and gives back their root. */
function draw(props: RecordFootersProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<RecordFooters {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

describe('RecordFooters', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The footers in the order given, then the links, then the note.
          expect(root.textContent, name).toBe(
            [
              ...fixture.lines,
              ...fixture.links.map((link) => link.label),
              ...(fixture.note === null ? [] : [fixture.note]),
            ].join(''),
          );
          for (const text of [...fixture.lines, ...(fixture.note === null ? [] : [fixture.note])]) {
            const line = screen.getByText(text);
            expect(parseFloat(line.style.fontSize), name).toBeCloseTo(13 * scale);
            expect(line.style.color, name).toBe(written(color[theme].textSecondary));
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
      expect(ALL[state].testID, state).toBe(`gallery.record-footers-${kebab(state)}`);
      expect(ALL[state].links, state).toHaveLength(2);
    }
    expect(STATES.twoFooters.lines).toHaveLength(2);
    expect(STATES.linksOnly.lines).toHaveLength(0);
    expect(STATES.withNote.note).toBe('Some lines need a newer version of the app.');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // Each link is named by its words and leads where it was told to.
      const links = within(root).getAllByRole('link');
      expect(
        links.map((link) => [link.textContent, link.getAttribute('href')]),
        state,
      ).toEqual(fixture.links.map((link) => [link.label, link.href]));
      // Always open: nothing folds the footers away.
      expect(within(root).queryAllByRole('button'), state).toHaveLength(0);
      expect(root.querySelectorAll('[aria-expanded]'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(fixture.testID);
      const ids = [...root.querySelectorAll(PRESSABLE)].map((node) =>
        node.getAttribute('data-testid'),
      );
      expect(ids, state).toEqual(
        fixture.links.map((_link, index) => `${fixture.testID}-link-${String(index)}`),
      );
    }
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
    for (const scale of [1, 1.3]) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const root = draw(fixture, { textScale: scale });
        // Each link stands in a box of its own that is a target high.
        for (const link of within(root).getAllByRole('link')) {
          const box = link.closest<HTMLElement>('[style*="min-height"]');
          expect(
            parseFloat(box?.style.minHeight ?? '0'),
            `${state} ${String(scale)}`,
          ).toBeGreaterThanOrEqual(size.target);
        }
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { textScale: 1.3 });
      expect(words(root).length, state).toBeGreaterThanOrEqual(2);
      for (const node of words(root)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      // The links wrap under each other when they do not fit side by side.
      const box = screen
        .getByTestId(`${ALL[state].testID}-link-0`)
        .closest<HTMLElement>('[style*="min-height"]');
      expect(box?.parentElement?.style.flexWrap, state).toBe('wrap');
    }
  });
});
