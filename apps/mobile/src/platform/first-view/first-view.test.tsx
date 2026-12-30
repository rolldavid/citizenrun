import { afterEach, describe, expect, it } from 'vitest';

import { firstView } from './index.web';

const NAMES = ['explore', 'offices', 'campaigns'];

/** The view the server wrote, 800 high, whose three parts stand 240 apart. */
function serverView(): HTMLElement {
  const hero = document.createElement('div');
  hero.id = 'os-hero';
  hero.append(
    ...NAMES.map((name, index) => {
      const part = document.createElement('section');
      part.dataset['part'] = name;
      part.getBoundingClientRect = () =>
        new DOMRect(0, index * 240 - 200 - hero.scrollTop, 300, 240);
      return part;
    }),
  );
  Object.defineProperty(hero, 'clientHeight', { value: 800 });
  document.body.append(hero);
  return hero;
}

describe('the first view', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('says which part of it a person has scrolled to', () => {
    const hero = serverView();
    expect(firstView.partRead()).toBeNull();
    hero.scrollTop = 40;
    expect(firstView.partRead()).toBe('offices');
    hero.scrollTop = 180;
    expect(firstView.partRead()).toBe('campaigns');
    hero.scrollTop = -600;
    expect(firstView.partRead()).toBeNull();
    hero.remove();
    expect(firstView.partRead()).toBeNull();
  });
});
