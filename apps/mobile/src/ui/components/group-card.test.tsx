import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, radius, space } from '@/ui/tokens';

import { drawnShadow } from './__fixtures__/drawn-shadow';
import { GroupCard } from './group-card';
import type { GroupCardProps } from './group-card';
import { GROUND, PREVIEW, STATES } from './group-card.fixtures';

type StateName = keyof typeof STATES;

const STATE_NAMES = ['lines', 'oneLine'] as const;

const ALL: Readonly<Record<StateName, GroupCardProps>> = STATES;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders one card, in place of whatever was drawn before, and gives back its box. */
function draw(props: GroupCardProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  const { container } = renderWithProviders(<GroupCard {...props} />, options);
  const card = container.querySelector<HTMLElement>('[style*="box-shadow"]');
  if (card === null) {
    throw new Error('no card was drawn');
  }
  return card;
}

describe('GroupCard', () => {
  it('renders every state in both themes', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const state of STATE_NAMES) {
        const card = draw(ALL[state], { theme });
        const name = `${state} ${theme}`;
        // One raised surface with the card's radius, shadow and padding, and no line as its edge.
        expect(card.style.backgroundColor, name).toBe(written(color[theme].surface));
        expect(card.style.borderRadius, name).toBe(`${String(radius.card)}px`);
        expect(card.style.boxShadow, name).toBe(drawnShadow(theme, 'card'));
        expect(card.style.padding, name).toBe(`${String(space.cardPadding)}px`);
        expect(card.style.borderWidth, name).toBe('');
        expect(card.textContent, name).not.toBe('');
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the two states', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('is look only: no role, no name, no id and nothing to press', () => {
    for (const state of STATE_NAMES) {
      const card = draw(ALL[state]);
      expect(card.getAttribute('role'), state).toBeNull();
      expect(card.getAttribute('aria-label'), state).toBeNull();
      expect(card.getAttribute('data-testid'), state).toBeNull();
      expect(card.querySelectorAll('button, a, [tabindex]'), state).toHaveLength(0);
    }
    // What it holds is read in order, as text.
    draw(STATES.lines);
    expect(screen.getByText('Sets the county tax roll.')).toBeDefined();
  });
});
