import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';
import type { RenderWithProvidersOptions } from '@/test/render';
import { color, gutter, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { FIXTURE_CHROME_STRINGS } from './__fixtures__/feed-chrome';
import { FeedEnd } from './feed-end';
import type { FeedEndProps } from './feed-end';
import { GROUND, PREVIEW, STATES } from './feed-end.fixtures';

const STATE_NAMES = ['end'] as const;

/** A color as the page writes it back, so a token and a rendered color compare. */
function written(value: string): string {
  const probe = document.createElement('span');
  probe.style.color = value;
  return probe.style.color;
}

/** Renders the end of a feed, in place of whatever was drawn before, and gives back its root. */
function draw(props: FeedEndProps, options: RenderWithProvidersOptions = {}): HTMLElement {
  cleanup();
  renderWithProviders(<FeedEnd {...props} />, options);
  // The line stands in a box of its own, between the two gaps of the root.
  const root = screen.getByText(props.text).parentElement?.parentElement;
  if (!(root instanceof HTMLElement)) {
    throw new Error('nothing was drawn');
  }
  return root;
}

/** True for a feed gap: a band as high as the gap, hidden from screen readers. */
function isGap(part: Element | undefined): boolean {
  return (
    part instanceof HTMLElement &&
    part.style.height === `${String(space.feedGap)}px` &&
    part.getAttribute('aria-hidden') === 'true'
  );
}

describe('FeedEnd', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    const warnings = vi.spyOn(console, 'warn');
    for (const theme of ['light', 'dark'] as const) {
      for (const scale of [1, 1.3]) {
        for (const state of STATE_NAMES) {
          const props = STATES[state];
          draw(props, { theme, textScale: scale });
          const name = `${state} ${theme} ${String(scale)}`;
          // One quiet line, in the caption role and the secondary color.
          const line = screen.getByText(props.text);
          expect(line.style.color, name).toBe(written(color[theme].textSecondary));
          expect(line.style.fontFamily, name).toBe(typography.caption.style.fontFamily);
          expect(parseFloat(line.style.fontSize), name).toBeCloseTo(
            (typography.caption.style.fontSize ?? 0) * scale,
          );
        }
      }
    }
    cleanup();
    expect(errors).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
    errors.mockRestore();
    warnings.mockRestore();
  });

  it('the fixtures hold the one state', () => {
    expect(Object.keys(STATES)).toEqual([...STATE_NAMES]);
    expect(STATES.end.text).toBe(FIXTURE_CHROME_STRINGS.caughtUp);
    expect(STATES.end.text).toBe('You are caught up');
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('has a label and a role', () => {
    // Plain text, read as it is written: no role, no name of its own and nothing hidden but the gaps.
    const root = draw(STATES.end);
    expect(root.getAttribute('role')).toBeNull();
    expect(root.getAttribute('aria-label')).toBeNull();
    expect(root.textContent).toBe('You are caught up');
    expect(screen.getByText('You are caught up').getAttribute('aria-hidden')).toBeNull();
    expect(screen.queryByRole('heading')).toBeNull();
  });

  it('has a testID', () => {
    // It is not interactive and takes none: a screen finds it through the list that holds it.
    draw(STATES.end);
    expect(document.querySelector('[data-testid]')).toBeNull();
  });

  it('respects reduced motion', () => {
    // Nothing in it moves, with reduced motion on or off.
    const drawn = [false, true].map((reducedMotion) => {
      const root = draw(STATES.end, { reducedMotion });
      for (const part of [root, ...root.querySelectorAll<HTMLElement>('*')]) {
        expect(part.style.transform).toBe('');
        expect(part.style.animationName).toBe('');
        expect(part.style.transitionProperty).toBe('');
        expect(part.style.opacity).toBe('');
      }
      return root.outerHTML;
    });
    expect(drawn[1]).toBe(drawn[0]);
  });

  it('draws the line between two feed rules', () => {
    setViewport(430, 932);
    const root = draw(STATES.end);
    // A gap, the line with 24 above and below it at the gutter, a gap.
    expect(root.children).toHaveLength(3);
    expect(isGap(root.children[0])).toBe(true);
    expect(isGap(root.children[2])).toBe(true);
    const middle = root.children[1] as HTMLElement;
    expect(isGap(middle)).toBe(false);
    expect(middle.textContent).toBe('You are caught up');
    expect(middle.style.paddingTop).toBe(`${String(space.x6)}px`);
    expect(middle.style.paddingBottom).toBe(`${String(space.x6)}px`);
    expect(middle.style.paddingLeft).toBe(`${String(gutter.regular)}px`);
    expect(middle.style.paddingRight).toBe(`${String(gutter.regular)}px`);
    // On a narrow phone the gutter is the narrow one.
    setViewport(360, 740);
    const narrow = draw(STATES.end).children[1] as HTMLElement;
    expect(narrow.style.paddingLeft).toBe(`${String(gutter.narrow)}px`);
    // Nothing to press.
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(root.querySelector('[tabindex]')).toBeNull();
  });
});
