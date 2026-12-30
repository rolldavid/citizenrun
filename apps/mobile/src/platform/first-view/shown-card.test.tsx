import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ShownCard } from './shown-card.web';

const WIDTH = 390;

/** The landing as the server wrote it, with one office in it. */
function serverView(width: number): HTMLElement {
  const hero = document.createElement('div');
  hero.id = 'os-hero';
  const card = document.createElement('div');
  card.className = 'os-landing__card';
  const link = document.createElement('a');
  link.href = '/o/one';
  card.append(document.createElementNS('http://www.w3.org/2000/svg', 'svg'), link);
  card.getBoundingClientRect = () => new DOMRect(92, 514, width, 257);
  hero.append(card);
  document.body.append(hero);
  return hero;
}

const drawn = (container: HTMLElement): HTMLElement | null =>
  container.querySelector<HTMLElement>('.os-landing__card');

describe('the card the page shows already', () => {
  afterEach(() => {
    document.getElementById('os-hero')?.remove();
  });

  it('stands in the same place once the view is gone, and is no link', () => {
    const hero = serverView(206);
    const { container, rerender } = render(<ShownCard windowWidth={WIDTH} />);
    hero.remove();
    rerender(<ShownCard windowWidth={WIDTH} />);
    const card = drawn(container);
    expect(card?.querySelectorAll('svg')).toHaveLength(1);
    expect(card?.style).toMatchObject({ left: '92px', top: '514px', width: '206px' });
    expect(card?.closest('[aria-hidden="true"]')).not.toBeNull();
    expect(container.querySelector('a')).toBeNull();
  });

  it('leaves the view its own', () => {
    const hero = serverView(206);
    render(<ShownCard windowWidth={WIDTH} />);
    expect(hero.querySelectorAll('svg')).toHaveLength(1);
  });

  it('is nothing without a card, for a hidden one, and in a window of another width', () => {
    expect(drawn(render(<ShownCard windowWidth={WIDTH} />).container)).toBeNull();
    serverView(0);
    expect(drawn(render(<ShownCard windowWidth={WIDTH} />).container)).toBeNull();
    document.getElementById('os-hero')?.remove();
    serverView(206);
    const { container, rerender } = render(<ShownCard windowWidth={WIDTH} />);
    rerender(<ShownCard windowWidth={WIDTH + 100} />);
    expect(drawn(container)).toBeNull();
  });
});
