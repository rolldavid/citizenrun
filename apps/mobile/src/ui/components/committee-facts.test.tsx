import { cleanup, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, rule, space } from '@/ui/tokens';

import { CommitteeFacts } from './committee-facts';
import type { CommitteeFactsProps } from './committee-facts';
import { GROUND, PREVIEW, STATES } from './committee-facts.fixtures';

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

const STATE_NAMES = ['facts', 'empty'] as const;

const ALL: Readonly<Record<StateName, CommitteeFactsProps>> = STATES;
const FACTS: CommitteeFactsProps = STATES.facts;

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

/** Renders one block in place of whatever was drawn before, and gives back its root. */
function draw(props: CommitteeFactsProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<CommitteeFacts {...props} />, options);
  return screen.getByTestId(props.testID);
}

/** The soft rules drawn in a block. */
function rules(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[aria-hidden="true"]')].filter(
    (part) => part.style.height === `${String(rule.hairline)}px`,
  );
}

describe('CommitteeFacts', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      const root = draw(FACTS, { theme });
      const inside = within(root);
      // The section's head, then each sentence in body in the order given, a soft rule between two.
      expect(inside.getByRole('heading', { level: 2, name: FACTS.title }), theme).toBeDefined();
      const items = inside.getAllByRole('listitem');
      expect(items, theme).toHaveLength(FACTS.facts.length);
      FACTS.facts.forEach((fact, index) => {
        const item = items[index];
        if (item === undefined) {
          throw new Error('a fact is missing');
        }
        const line = within(item).getByText(fact);
        expect(line.style.fontSize, theme).toBe('16px');
        expect(line.style.color, theme).toBe(written(color[theme].text));
        const box = within(item).getByTestId(`${FACTS.itemTestID}-${String(index)}`);
        expect(box.style.paddingTop, theme).toBe(`${String(space.x3)}px`);
        expect(box.style.paddingBottom, theme).toBe(`${String(space.x3)}px`);
      });
      expect(rules(root), theme).toHaveLength(FACTS.facts.length - 1);
      // No fact draws nothing at all, the head included.
      cleanup();
      renderWithProviders(<CommitteeFacts {...STATES.empty} />, { theme });
      expect(screen.queryByTestId(STATES.empty.testID), theme).toBeNull();
      expect(screen.queryByText(STATES.empty.title), theme).toBeNull();
    }
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    for (const state of STATE_NAMES) {
      expect(ALL[state].testID, state).toBe(`gallery.committee-facts-${kebab(state)}`);
      expect(ALL[state].itemTestID, state).toBe(`${ALL[state].testID}-fact`);
    }
    expect(STATES.facts.facts.length).toBeGreaterThanOrEqual(3);
    expect(STATES.empty.facts).toHaveLength(0);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    const root = draw(FACTS);
    const inside = within(root);
    expect(inside.getAllByRole('list')).toHaveLength(1);
    // The facts are text: nothing on them can be pressed.
    expect(root.querySelectorAll(PRESSABLE)).toHaveLength(0);
    expect(root.textContent).not.toMatch(/report a problem/i);
  });

  it('has a testID', () => {
    const root = draw(FACTS);
    expect(FACTS.testID).toMatch(TEST_ID);
    expect(root.getAttribute('data-testid')).toBe(FACTS.testID);
    // The screen's own id gives the ids its journeys read.
    const named = draw({ ...FACTS, itemTestID: 'committee.fact', testID: 'committee.facts' });
    expect(within(named).getByTestId('committee.fact-0')).toBeDefined();
  });

  it('respects reduced motion', () => {
    for (const reducedMotion of [true, false]) {
      const root = draw(FACTS, { reducedMotion });
      // The block holds nothing that moves.
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.transform).toBe('');
        expect(part.style.transition).toBe('');
        expect(part.style.animationName).toBe('');
      }
    }
  });

  it('130% text', () => {
    const root = draw(FACTS, { textScale: 1.3 });
    for (const fact of FACTS.facts) {
      const line = within(root).getByText(fact);
      expect(parseFloat(line.style.fontSize)).toBeCloseTo(16 * 1.3);
      expect(line.style.height).toBe('');
      expect(line.style.maxHeight).toBe('');
      expect(line.style.cssText).not.toContain('line-clamp');
    }
  });

  it('prints each sentence as it was sent, in the order sent', () => {
    const root = draw(FACTS);
    const drawn = within(root)
      .getAllByRole('listitem')
      .map((item) => item.querySelector('[dir="auto"]')?.textContent);
    expect(drawn).toEqual(FACTS.facts);
    // An organization's own words keep their quotation marks and their attribution.
    expect(root.textContent).toContain("'our affiliated political committee' (fixtureone.example");
    expect(root.querySelectorAll('img, svg, canvas')).toHaveLength(0);
  });
});
