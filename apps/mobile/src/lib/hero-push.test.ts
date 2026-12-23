import { beforeEach, describe, expect, it, vi } from 'vitest';

import type * as HeroPush from './hero-push';

let hero: typeof HeroPush;

beforeEach(async () => {
  vi.resetModules();
  hero = await import('./hero-push');
});

describe('hero push', () => {
  it('hrefPath drops the query and the hash', () => {
    expect(hero.hrefPath('/office/x?issue=a#filing')).toBe('/office/x');
    expect(hero.hrefPath('/office/x#filing?a')).toBe('/office/x');
    expect(hero.hrefPath('/p/1')).toBe('/p/1');
  });

  it('routePathOf maps the two hero routes only', () => {
    expect(hero.routePathOf('office/[slug]', { slug: 'x' })).toBe('/office/x');
    expect(hero.routePathOf('p/[id]', { id: '1' })).toBe('/p/1');
    expect(hero.routePathOf('c/[slug]', { slug: 'x' })).toBeNull();
    expect(hero.routePathOf('(tabs)', undefined)).toBeNull();
    for (const params of [undefined, {}, { slug: '' }, { slug: ['x'] }, { id: 'x' }]) {
      expect(hero.routePathOf('office/[slug]', params)).toBeNull();
    }
  });

  it('an armed path is claimed by the next new route', () => {
    hero.armHeroPush('/office/x');
    expect(hero.heroAnimationFor('home', null)).toBe('default');
    expect(hero.heroAnimationFor('post-1', '/p/1')).toBe('default');
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('none');
  });

  it("the claim lasts for the route's life", () => {
    hero.armHeroPush('/office/x');
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('none');
    hero.pruneHeroClaims(['home', 'office-1']);
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('none');
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('none');
  });

  it('an existing route never takes a new mark', () => {
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('default');
    hero.armHeroPush('/office/x');
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('default');
    expect(hero.heroAnimationFor('office-2', '/office/x')).toBe('none');
  });

  it('a mark is used once', () => {
    hero.armHeroPush('/office/x');
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('none');
    expect(hero.heroAnimationFor('office-2', '/office/x')).toBe('default');
  });

  it('disarm drops an unclaimed mark', () => {
    hero.disarmHeroPush('/office/x'); // none to drop: the next arm still counts
    hero.armHeroPush('/office/x');
    hero.armHeroPush('/office/x');
    hero.disarmHeroPush('/office/x');
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('none');
    hero.armHeroPush('/office/x');
    hero.disarmHeroPush('/office/x');
    expect(hero.heroAnimationFor('office-2', '/office/x')).toBe('default');
  });

  it('prune forgets removed routes', () => {
    hero.armHeroPush('/office/x');
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('none');
    hero.pruneHeroClaims(['home']);
    expect(hero.heroAnimationFor('office-1', '/office/x')).toBe('default');
  });

  it("the root stack's keys are read under the root layout's route", () => {
    const stack = { routes: [{ key: 'tabs-1' }, { key: 'office-1' }, {}] };
    expect(hero.rootStackRouteKeys({ routes: [{ state: stack }] })).toEqual(['tabs-1', 'office-1']);
    expect(hero.rootStackRouteKeys({ routes: [{}] })).toBeNull();
    expect(hero.rootStackRouteKeys({ routes: [] })).toBeNull();
  });
});
