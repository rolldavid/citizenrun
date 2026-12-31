import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { ShownPicture } from './shown-picture.web';

const KEY = 'civic/photos/one.jpg';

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

  it('is drawn from the first moment at the address the view has it from, and stays once the view is gone', () => {
    // The view names a picture by its key; the app has a signed address of the same file.
    serverView(`/m/${KEY}`, 600);
    const { container, rerender } = render(<ShownPicture imageKey={KEY} />);
    expect(new URL(drawn(container) ?? '', document.baseURI).pathname).toBe(`/m/${KEY}`);
    document.getElementById('os-hero')?.remove();
    rerender(<ShownPicture imageKey={KEY} />);
    expect(drawn(container)).not.toBeNull();
  });

  it('is nothing for a picture on its way, another one, or a page without the view', () => {
    expect(drawn(render(<ShownPicture imageKey={KEY} />).container)).toBeNull();
    serverView(`/m/${KEY}`, 0);
    expect(drawn(render(<ShownPicture imageKey={KEY} />).container)).toBeNull();
    document.getElementById('os-hero')?.remove();
    serverView(`/m/${KEY}`, 600);
    const { container, rerender } = render(<ShownPicture imageKey="civic/photos/two.jpg" />);
    expect(drawn(container)).toBeNull();
    rerender(<ShownPicture imageKey={KEY} />);
    expect(drawn(container)).toBeNull();
    // A list may take the same place for another person: the first one's picture goes.
    const row = render(<ShownPicture imageKey={KEY} />);
    expect(drawn(row.container)).not.toBeNull();
    row.rerender(<ShownPicture imageKey="civic/photos/two.jpg" />);
    expect(drawn(row.container)).toBeNull();
  });
});
