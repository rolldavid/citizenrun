import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { size } from '@/ui/tokens';

import { PageDots } from './page-dots';
import type { PageDotsProps } from './page-dots';
import { STATES } from './page-dots.fixtures';

/** The place of the current dot among those drawn, and how many are drawn. */
function drawn(props: PageDotsProps): { at: number; count: number } {
  const view = renderWithProviders(<PageDots {...props} />);
  const dots = [...screen.getByTestId(props.testID).children].map((dot) =>
    dot instanceof HTMLElement ? dot.style.width : '',
  );
  view.unmount();
  return { at: dots.indexOf(`${String(size.pageDot.current)}px`), count: dots.length };
}

describe('PageDots', () => {
  it('one dot for each page, the current one larger', () => {
    for (const props of Object.values(STATES)) {
      expect(drawn(props), props.testID).toEqual({ at: props.index, count: props.count });
    }
  });

  it('with less room the dots follow the page in view', () => {
    const at = (index: number): { at: number; count: number } =>
      drawn({ count: 10, index, most: 5, testID: 'probe.dots' });
    expect(at(0)).toEqual({ at: 0, count: 5 });
    expect(at(1)).toEqual({ at: 1, count: 5 });
    expect(at(5)).toEqual({ at: 2, count: 5 });
    expect(at(9)).toEqual({ at: 4, count: 5 });
  });

  it('says nothing to a screen reader', () => {
    renderWithProviders(<PageDots {...STATES.first} />);
    expect(screen.getByTestId(STATES.first.testID).getAttribute('aria-hidden')).toBe('true');
  });
});
