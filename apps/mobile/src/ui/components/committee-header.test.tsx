import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color } from '@/ui/tokens';

import { CommitteeHeader } from './committee-header';
import type { CommitteeHeaderProps } from './committee-header';
import { GROUND, PREVIEW, STATES } from './committee-header.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['sameName', 'asFiled', 'longName'] as const;

const ALL: Readonly<Record<StateName, CommitteeHeaderProps>> = STATES;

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
  renderWithProviders(<CommitteeHeader {...ALL[state]} />, options);
  return screen.getByTestId(ALL[state].testID);
}

/** Every element that draws words. */
function words(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[dir="auto"]')];
}

/** True when `after` stands later on the page than `before`. */
function follows(before: Element, after: Element): boolean {
  return (before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

describe('CommitteeHeader', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const root = draw(state, { theme });
        const fixture = ALL[state];
        const name = `${state} ${theme}`;
        // The name in the title role, then the lines under it in the secondary meta line.
        const heading = within(root).getByText(fixture.name);
        expect(heading.style.fontSize, name).toBe('28px');
        expect(heading.style.color, name).toBe(written(color[theme].text));
        const under = fixture.asFiled === null ? [fixture.fecId] : [fixture.asFiled, fixture.fecId];
        expect(
          words(root).map((node) => node.textContent),
          name,
        ).toEqual([fixture.name, ...under]);
        let last: Element = heading;
        for (const text of under) {
          const line = within(root).getByText(text);
          expect(line.style.fontSize, name).toBe('12px');
          expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          expect(follows(last, line), name).toBe(true);
          last = line;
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
      expect(ALL[state].testID, state).toBe(`gallery.committee-header-${kebab(state)}`);
    }
    expect(STATES.sameName.asFiled).toBeNull();
    expect(STATES.asFiled.asFiled).toContain('As filed: ');
    expect(STATES.longName.name).toHaveLength(120);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      // The name is the page's level 1 heading, and the one role the header has.
      const heading = within(root).getByRole('heading', { level: 1, name: ALL[state].name });
      expect(heading.textContent, state).toBe(ALL[state].name);
      expect(root.querySelectorAll('[role]'), state).toHaveLength(1);
    }
  });

  it('has a testID', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      expect(ALL[state].testID, state).toMatch(TEST_ID);
      expect(root.getAttribute('data-testid'), state).toBe(ALL[state].testID);
    }
  });

  it('respects reduced motion', () => {
    for (const reducedMotion of [true, false]) {
      for (const state of STATE_NAMES) {
        const root = draw(state, { reducedMotion });
        for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
          expect(part.style.transform, state).toBe('');
          expect(part.style.transition, state).toBe('');
          expect(part.style.animationName, state).toBe('');
        }
      }
    }
  });

  it('44-point targets', () => {
    // Nothing follows a committee and nothing here opens anything: there is no target.
    for (const state of STATE_NAMES) {
      const root = draw(state);
      expect(root.querySelectorAll(PRESSABLE), state).toHaveLength(0);
    }
  });

  it('130% text', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state, { textScale: 1.3 });
      for (const node of words(root)) {
        expect(node.style.height, state).toBe('');
        expect(node.style.maxHeight, state).toBe('');
        expect(node.style.cssText, state).not.toContain('line-clamp');
      }
      expect(
        parseFloat(within(root).getByText(ALL[state].fecId).style.fontSize),
        state,
      ).toBeCloseTo(12 * 1.3);
    }
    // A long name wraps: it is drawn whole.
    expect(draw('longName', { textScale: 1.3 }).textContent).toContain(STATES.longName.name);
  });

  it('stands for the committee in words alone', () => {
    for (const state of STATE_NAMES) {
      const root = draw(state);
      expect(root.querySelectorAll('img, svg, canvas'), state).toHaveLength(0);
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.backgroundColor, state).toBe('');
        expect(part.style.borderRadius, state).toBe('');
      }
    }
  });
});
