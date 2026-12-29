import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { motion } from '@/ui/motion';
import { color, size } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { InteractionPreview } from './pressable';
import type { InteractionPreviewState } from './pressable';
import { TopicMoneyLine } from './topic-money-line';
import type { TopicMoneyLineProps } from './topic-money-line';
import { GROUND, PREVIEW, STATES } from './topic-money-line.fixtures';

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

const STATE_NAMES = ['names', 'noLink'] as const;

const ALL: Readonly<Record<StateName, TopicMoneyLineProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';
/** A transform that moves nothing, as the page writes it. */
const AT_REST = ['', 'scale(1)'];
const CAPTION_LINE = typography.caption.style.lineHeight ?? 0;
/** A sum of money, as a sentence would write one. */
const CURRENCY = /[$€£]\s?\d|\d\s?(dollars|USD)\b/;
/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one line in place of whatever was drawn before, and gives back everything it drew. */
function draw(
  props: TopicMoneyLineProps,
  options: RenderWithProvidersOptions = {},
  preview?: InteractionPreviewState,
): HTMLElement {
  cleanup();
  const element = <TopicMoneyLine {...props} />;
  return renderWithProviders(
    preview === undefined ? (
      element
    ) : (
      <InteractionPreview state={preview}>{element}</InteractionPreview>
    ),
    options,
  ).container;
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** How high a control can be pressed: its drawing and the reach above and below it. */
function targetHeight(control: HTMLElement, drawn?: number): number {
  const frame = control.querySelector<HTMLElement>('[style*="min-height"]');
  const reach = control.firstElementChild;
  const slop =
    reach instanceof HTMLElement && reach.style.position === 'absolute'
      ? -parseFloat(reach.style.top) - parseFloat(reach.style.bottom)
      : 0;
  return (drawn ?? parseFloat(frame?.style.minHeight ?? '0')) + slop;
}

describe('TopicMoneyLine', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const fixture = ALL[state];
          const root = draw(fixture, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // The sentence as given and its footer: nothing else is written.
          expect(
            words(root).map((node) => node.textContent),
            name,
          ).toEqual([fixture.line, fixture.footer]);
          const footer = screen.getByText(fixture.footer);
          expect(parseFloat(footer.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(footer.style.color, name).toBe(written(color[theme].textSecondary));
          const line = screen.getByText(fixture.line);
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(13 * scale);
          expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
          expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          // A name inside the sentence is plain text: no part of the line is set apart.
          expect(line.children, name).toHaveLength(0);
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
      const fixture = ALL[state];
      expect(fixture.testID, state).toBe(`gallery.topic-money-line-${kebab(state)}`);
      expect(fixture.footer, state).toBe(STATES.names.footer);
    }
    // A line that names committees leads to those rows.
    expect(STATES.names.href).toContain('/funding?cycle=2026&committees=');
    expect(STATES.noLink.href).toBeNull();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      const line = screen.getByTestId(fixture.testID);
      if (fixture.href !== null) {
        // The whole sentence is one link, named by the sentence.
        expect(line.getAttribute('role'), state).toBe('link');
        expect(line.getAttribute('href'), state).toBe(fixture.href);
        expect(line.getAttribute('aria-label'), state).toBe(fixture.line);
        expect(line.querySelector('svg')?.closest('[aria-hidden="true"]'), state).not.toBeNull();
      } else {
        // A sentence that leads nowhere is text: no role, no mark after it.
        expect(line.getAttribute('role'), state).toBeNull();
        expect(root.querySelectorAll('svg'), state).toHaveLength(0);
      }
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      expect(fixture.testID, state).toMatch(TEST_ID);
      expect(screen.getByTestId(fixture.testID), state).toBeDefined();
      // The line itself is the only thing that can be pressed.
      expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(fixture.href === null ? 0 : 1);
      // Everything a person can press carries the line's id or one built on it.
      for (const element of root.querySelectorAll(PRESSABLE)) {
        const id = element.getAttribute('data-testid') ?? '';
        expect(id, state).toMatch(TEST_ID);
        expect(id === fixture.testID || id.startsWith(`${fixture.testID}-`), state).toBe(true);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const state of STATE_NAMES) {
      const root = draw(ALL[state], { reducedMotion: true }, { pressed: true });
      for (const part of root.querySelectorAll<HTMLElement>('*')) {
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
        draw(fixture, { textScale: scale });
        const name = `${state} ${String(scale)}`;
        if (fixture.href !== null) {
          // The line draws at least one line of text and is pressed past it, up to a target.
          expect(
            targetHeight(screen.getByTestId(fixture.testID), CAPTION_LINE),
            name,
          ).toBeGreaterThanOrEqual(size.target);
        }
      }
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture, { textScale: 1.3 });
      // Every sentence wraps and grows: nothing cuts it and nothing holds its height.
      for (const text of [fixture.line, fixture.footer]) {
        const node = within(root).getByText(text);
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      if (fixture.href !== null) {
        expect(screen.getByTestId(fixture.testID).style.height, state).toBe('');
      }
    }
  });

  it('no amount', () => {
    for (const state of STATE_NAMES) {
      const fixture = ALL[state];
      const root = draw(fixture);
      // The component writes what it was given and adds no value of its own.
      expect(root.textContent, state).toBe(`${fixture.line}${fixture.footer}`);
      // No sum of money.
      expect(root.textContent, state).not.toMatch(CURRENCY);
      // No count of contributions, no figure set apart and nothing quoted.
      expect(root.textContent, state).not.toMatch(/\d+ (contributions?|gifts?|donations?)/);
      expect(
        root.querySelectorAll('[role="progressbar"], [role="meter"], img'),
        state,
      ).toHaveLength(0);
    }
  });

  it('the footer always follows', () => {
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const fixture = ALL[state];
        const root = draw(fixture, { theme });
        const name = `${state} ${theme}`;
        // The footer is the very next words after the line, on the page and for a screen reader.
        const texts = words(root).map((node) => node.textContent);
        expect(texts.indexOf(fixture.footer), name).toBe(texts.indexOf(fixture.line) + 1);
        const line = within(root).getByText(fixture.line);
        const footer = within(root).getByText(fixture.footer);
        expect(
          line.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING,
          name,
        ).toBeTruthy();
        // It is read with the line: nothing hides it and nothing folds it away.
        expect(footer.closest('[aria-hidden="true"]'), name).toBeNull();
        expect(footer.closest(PRESSABLE), name).toBeNull();
      }
    }
  });
});
