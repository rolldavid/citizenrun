import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, size, space } from '@/ui/tokens';

import { LabelChangeRow } from './label-change-row';
import type { LabelChangeRowProps } from './label-change-row';
import { GROUND, PREVIEW, STATES } from './label-change-row.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['labelChange', 'correction', 'noSubject'] as const;

const ALL: Readonly<Record<StateName, LabelChangeRowProps>> = STATES;

const TEST_ID = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const PRESSABLE = '[role="button"], [role="link"], a, button';

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

/** Renders one state in place of whatever was drawn before, and gives back its root. */
function draw(state: StateName, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<LabelChangeRow {...ALL[state]} />, options);
  return screen.getByTestId(ALL[state].testID);
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('LabelChangeRow', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const root = draw(state, { theme });
        const fixture = ALL[state];
        const name = `${state} ${theme}`;
        const inside = within(root);
        // The day in the secondary meta line, then the subject, then the sentence in body.
        const date = inside.getByText(fixture.date);
        expect(date.style.fontSize, name).toBe('12px');
        expect(date.style.color, name).toBe(written(color[theme].textSecondary));
        const line = inside.getByText(fixture.line);
        expect(line.style.fontSize, name).toBe('16px');
        expect(line.style.color, name).toBe(written(color[theme].text));
        expect(follows(date, line), name).toBe(true);
        const subject = inside.queryByTestId(`${fixture.testID}-subject`);
        expect(subject === null, name).toBe(fixture.subject === null);
        if (subject !== null && fixture.subject !== null) {
          expect(subject.textContent, name).toBe(fixture.subject.label);
          const words = subject.querySelector<HTMLElement>('[dir="auto"]');
          expect(words?.style.fontSize, name).toBe('14px');
          expect(follows(date, subject), name).toBe(true);
          expect(follows(subject, line), name).toBe(true);
        }
        // Room above and below the entry, and a soft rule under it.
        const row = root.firstElementChild as HTMLElement;
        expect(row.style.paddingTop, name).toBe(`${String(space.x3)}px`);
        expect(row.style.paddingBottom, name).toBe(`${String(space.x3)}px`);
        const under = root.lastElementChild as HTMLElement;
        expect(under.getAttribute('aria-hidden'), name).toBe('true');
        expect(under.style.height, name).toBe(`${String(rule.hairline)}px`);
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
      expect(ALL[state].testID, state).toBe(`gallery.label-change-row-${kebab(state)}`);
    }
    expect(STATES.labelChange.line).toContain('Label changed on ');
    expect(STATES.correction.line).toContain('Corrected on ');
    expect(STATES.noSubject.subject).toBeNull();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      const { subject } = ALL[state];
      const links = within(root).queryAllByRole('link');
      expect(links, state).toHaveLength(subject === null ? 0 : 1);
      if (subject !== null) {
        // The subject's name is the link's name, and it opens the subject's page inside the app.
        const link = within(root).getByRole('link', { name: subject.label });
        expect(link.getAttribute('href'), state).toBe(subject.href);
        expect(link.getAttribute('target'), state).toBeNull();
      }
      expect(within(root).queryAllByRole('button'), state).toHaveLength(0);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(ALL[state].testID);
      for (const element of root.querySelectorAll(PRESSABLE)) {
        expect(element.getAttribute('data-testid'), state).toBe(`${ALL[state].testID}-subject`);
      }
    }
  });

  it('respects reduced motion', () => {
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const root = draw(state, { reducedMotion });
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('44-point targets', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      const subject = within(root).queryByTestId(`${ALL[state].testID}-subject`);
      if (subject === null) {
        expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(0);
        continue;
      }
      // The link is a target high, and nothing else in the row can be pressed.
      const room = subject.querySelector<HTMLElement>('[style*="min-height"]');
      expect(room?.style.minHeight, state).toBe(`${String(size.target)}px`);
      expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(1);
    }
    expect(size.target).toBeGreaterThanOrEqual(44);
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state, { textScale: 1.3 });
      for (const node of root.querySelectorAll<HTMLElement>('[dir="auto"]')) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      expect(parseFloat(within(root).getByText(ALL[state].line).style.fontSize), state).toBeCloseTo(
        16 * 1.3,
      );
    }
  });

  it('says what changed and nothing about who asked', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      const fixture = ALL[state];
      // The day, the subject and the sentence are all the words there are.
      expect(root.textContent, state).toBe(
        `${fixture.date}${fixture.subject?.label ?? ''}${fixture.line}`,
      );
      // No color tells a before from an after.
      const tones = new Set(
        [...root.querySelectorAll<HTMLElement>('[dir="auto"]')].map((node) => node.style.color),
      );
      for (const tone of tones) {
        expect([
          written(color.light.text),
          written(color.light.textSecondary),
          written(color.light.linkText),
        ]).toContain(tone);
      }
      expect(root.querySelectorAll('img, svg, canvas'), state).toHaveLength(0);
    }
  });
});
