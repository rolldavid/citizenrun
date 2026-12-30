import { render } from '@testing-library/react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setViewport } from '@/test/render';

import { PAGE_TOP, useHeroPage } from './use-hero-page';

const HERO = 264;
const COMPACT = [390, 844] as const;
/** How high every box of the page says it is. */
let height = HERO;

/** A page of the frame's boxes alone; `seen` hears where the card stands each time it is drawn. */
function Page({ seen }: { seen: (display: unknown) => void }): JSX.Element {
  const frame = useHeroPage();
  const { heroRef } = frame;
  seen(frame.card.some((style) => style.display === 'none') ? 'none' : 'placed');
  return (
    <View>
      <View ref={heroRef} style={frame.hero} testID="hero" />
      <View style={frame.card} testID="card" />
      <View style={frame.columns} testID="columns" />
    </View>
  );
}

describe('the frame of a page with a hero', () => {
  beforeEach(() => {
    height = HERO;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, 0, 800, height),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setViewport(...COMPACT);
  });

  it('the card beside a wide page stands before anything is painted', () => {
    setViewport(1440, 900);
    const seen = vi.fn<(display: unknown) => void>();
    // Nothing tells the page its layout here: what it has, it asked for itself.
    const { getByTestId } = render(<Page seen={seen} />);
    expect(seen.mock.lastCall).toEqual(['placed']);
    expect(getByTestId('card').style.display).not.toBe('none');
    expect(getByTestId('columns').style.marginTop).toBe(`${String(HERO + PAGE_TOP)}px`);
    expect(getByTestId('hero').style.marginBottom).toBe(`${String(-(HERO + PAGE_TOP))}px`);
  });

  it('a page whose hero cannot be measured yet keeps the card back', () => {
    setViewport(1440, 900);
    height = 0;
    const { getByTestId } = render(<Page seen={vi.fn()} />);
    expect(getByTestId('card').style.display).toBe('none');
  });
});
