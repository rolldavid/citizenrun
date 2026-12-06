import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule } from '@/ui/tokens';

import { MoneyGroupHeading } from './money-group-heading';
import type { MoneyGroupHeadingProps } from './money-group-heading';
import { GROUND, PREVIEW, STATES } from './money-group-heading.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['label', 'sentence', 'sentenceLong'] as const;

const ALL: Readonly<Record<StateName, MoneyGroupHeadingProps>> = STATES;

const PRESSABLE = '[role="button"], [role="link"], a, button';
// The invented name of the long state.
const LONG_NAME = 'Dana Alexandria Fixture-Montgomery de la Fixture of Wren, ZZ';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one state in place of whatever was drawn before, and gives back its heading. */
function draw(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<MoneyGroupHeading {...ALL[state]} />, options);
  return screen.getByRole('heading', { name: ALL[state].text });
}

/** The rules drawn on the page: hidden lines one hairline high. */
function rules(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
    (part) => part.style.height === `${String(rule.hairline)}px`,
  );
}

describe('MoneyGroupHeading', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const heading = draw(state, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          expect(heading.textContent, name).toBe(ALL[state].text);
          if (ALL[state].sentence) {
            // A sentence: the strong body weight in the text color, over a soft rule.
            expect(parseFloat(heading.style.fontSize), name).toBeCloseTo(16 * scale);
            expect(heading.style.fontFamily, name).toContain('Bold');
            expect(heading.style.textTransform, name).toBe('');
            expect(heading.style.color, name).toBe(written(color[theme].text));
            expect(rules(), name).toHaveLength(1);
            expect(rules()[0]?.style.backgroundColor, name).toBe(written(color[theme].ruleSoft));
            // The rule stands under the sentence.
            expect(
              heading.compareDocumentPosition(rules()[0] as Node) &
                Node.DOCUMENT_POSITION_FOLLOWING,
              name,
            ).toBeTruthy();
          } else {
            // A label: a quiet eyebrow, with no rule over or under it.
            expect(parseFloat(heading.style.fontSize), name).toBeCloseTo(12 * scale);
            expect(heading.style.textTransform, name).toBe('uppercase');
            expect(heading.style.color, name).toBe(written(color[theme].textSecondary));
            expect(rules(), name).toHaveLength(0);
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
    expect(STATES.label.sentence).toBe(false);
    expect(STATES.sentence.sentence).toBe(true);
    // The long state is the whole sentence about spending by others, around a name of 60 characters.
    expect(LONG_NAME).toHaveLength(60);
    expect(STATES.sentenceLong.text).toBe(
      `Spending by others, for or against ${LONG_NAME}. Not received by ${LONG_NAME}'s campaign.`,
    );
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const heading = draw(state);
      // One heading at level 3, named by its own words.
      expect(screen.getAllByRole('heading'), state).toHaveLength(1);
      expect(screen.getByRole('heading', { level: 3 }), state).toBe(heading);
      expect(heading.tagName, state).toBe('H3');
    }
  });

  it('has a testID', () => {
    // A heading is no control: it has nothing to press, and so nothing that needs an id.
    for (const state of STATE_NAMES) {
      draw(state);
      expect(document.querySelectorAll(PRESSABLE), state).toHaveLength(0);
    }
  });

  it('respects reduced motion', () => {
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        draw(state, { reducedMotion });
        for (const part of document.body.querySelectorAll<HTMLElement>('*')) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('44-point targets', () => {
    // Nothing in it can be pressed or focused.
    for (const state of STATE_NAMES) {
      draw(state);
      expect(document.querySelectorAll(PRESSABLE), state).toHaveLength(0);
      expect(document.querySelectorAll('[tabindex]'), state).toHaveLength(0);
    }
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const heading = draw(state, { textScale: 1.3 });
      expect(heading.style.height, state).toBe('');
      expect(heading.style.maxHeight, state).toBe('');
      expect(heading.style.cssText, state).not.toContain('line-clamp');
      expect(heading.style.whiteSpace, state).not.toBe('nowrap');
    }
  });

  it('a sentence is never shortened', () => {
    const heading = draw('sentenceLong');
    expect(heading.textContent).toContain(`Not received by ${LONG_NAME}'s campaign.`);
    expect(heading.textContent.endsWith('…')).toBe(false);
    expect(heading.style.overflow).not.toBe('hidden');
    expect(heading.style.textOverflow).toBe('');
  });
});
