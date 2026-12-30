import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ShownPicture } from './shown-picture.web';

/** The view the server wrote, with a photo in it that has arrived, or is on its way. */
function serverView(src: string, naturalWidth: number): void {
  const hero = document.createElement('div');
  hero.id = 'os-hero';
  const photo = document.createElement('img');
  photo.src = src;
  Object.defineProperties(photo, {
    complete: { value: naturalWidth > 0 },
    naturalWidth: { value: naturalWidth },
  });
  hero.append(photo);
  document.body.append(hero);
}

const drawn = (container: HTMLElement): string | null =>
  container.querySelector('img')?.getAttribute('src') ?? null;

describe('a picture the page shows already', () => {
  afterEach(() => {
    document.getElementById('os-hero')?.remove();
  });

  it('is drawn from the first moment, and stays once the view is gone', () => {
    serverView('/m/one.webp', 600);
    const { container, rerender } = render(<ShownPicture url="/m/one.webp" />);
    expect(drawn(container)).toBe('/m/one.webp');
    document.getElementById('os-hero')?.remove();
    rerender(<ShownPicture url="/m/one.webp" />);
    expect(drawn(container)).toBe('/m/one.webp');
  });

  it('is nothing for a picture on its way, another one, or a page without the view', () => {
    expect(drawn(render(<ShownPicture url="/m/one.webp" />).container)).toBeNull();
    serverView('/m/one.webp', 0);
    expect(drawn(render(<ShownPicture url="/m/one.webp" />).container)).toBeNull();
    document.getElementById('os-hero')?.remove();
    serverView('/m/one.webp', 600);
    const { container, rerender } = render(<ShownPicture url="/m/two.webp" />);
    expect(drawn(container)).toBeNull();
    rerender(<ShownPicture url="/m/one.webp" />);
    expect(drawn(container)).toBeNull();
  });
});
