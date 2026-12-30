import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { linksFake } from '@/test/platform/links';

import { keepLinkOpener, openStartLink, resetStartLink, routeSystemLink } from './start-link';

const ROOT = 'fixture-scheme:///';
const OFFICE = 'fixture-scheme://office/fixture-county-sheriff';
const POST = 'fixture-scheme://p/fixture-post';

let opened: string[];

/** The router's own listener: it opens what it is given. */
function listener(url: string): void {
  opened.push(url);
}

beforeEach(() => {
  opened = [];
  resetStartLink();
  linksFake.reset();
});

afterEach(() => {
  resetStartLink();
  linksFake.reset();
});

describe('a link opened while the app starts', () => {
  it('is kept from the router, and opens once the app is ready', () => {
    // The app's own address is its start, where the guard leads on.
    expect(routeSystemLink(ROOT, true)).toBe(ROOT);
    keepLinkOpener(listener);
    // The router calls its listener for a path only, and has no screen to show one on yet.
    expect(routeSystemLink(OFFICE, false)).toBe('');
    expect(opened).toEqual([]);
    openStartLink();
    expect(opened).toEqual([OFFICE]);
  });

  it('opens once only, and later links are the router’s again', () => {
    routeSystemLink(ROOT, true);
    keepLinkOpener(listener);
    routeSystemLink(OFFICE, false);
    linksFake.setNewestLink(OFFICE);
    openStartLink();
    openStartLink();
    // The app is drawn anew in the same process: the router listens again.
    keepLinkOpener(listener);
    openStartLink();
    expect(opened).toEqual([OFFICE]);
    expect(routeSystemLink(POST, false)).toBe(POST);
  });

  it('opens when it came before any of the app’s code listened', () => {
    linksFake.setNewestLink(OFFICE);
    routeSystemLink(ROOT, true);
    keepLinkOpener(listener);
    openStartLink();
    expect(opened).toEqual([OFFICE]);
  });

  it('opens the newest of several', () => {
    routeSystemLink(ROOT, true);
    keepLinkOpener(listener);
    routeSystemLink(OFFICE, false);
    routeSystemLink(POST, false);
    openStartLink();
    expect(opened).toEqual([POST]);
  });

  it('does not open the link that started the app a second time', () => {
    linksFake.setNewestLink(OFFICE);
    expect(routeSystemLink(OFFICE, true)).toBe(OFFICE);
    keepLinkOpener(listener);
    routeSystemLink(OFFICE, false);
    openStartLink();
    expect(opened).toEqual([]);
  });

  it('waits for the router when the app is ready first', () => {
    routeSystemLink(OFFICE, false);
    openStartLink();
    expect(opened).toEqual([]);
    const release = keepLinkOpener(listener);
    expect(opened).toEqual([OFFICE]);
    release();
  });

  it('sends the Apple return to sign-in, as at any other time', () => {
    routeSystemLink(ROOT, true);
    keepLinkOpener(listener);
    routeSystemLink('fixture-scheme://auth/apple?code=x', false);
    openStartLink();
    expect(opened).toEqual(['/sign-in']);
    expect(routeSystemLink('fixture-scheme://auth/apple?code=x', false)).toBe('/sign-in');
  });
});
