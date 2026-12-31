import { START_PATH } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import { serverIcon } from './explore-icons.ts';
import { frameRail, frameTabs, PLACES } from './frame-view.ts';

const CTX: PageContext = {
  t: pageTranslator('The app'),
  appName: 'The app',
  origin: 'https://example.org',
  appStoreId: null,
};
const PAGES = ['/office/clerk-abc123', '/c/anna-example-abc123'];
/** The destinations that are marked as the one a person is at. */
const hereOf = (html: string): string[] =>
  [
    ...html.matchAll(
      /<a class="os-frame__place os-frame__place--here" href="([^"]+)" aria-label="[^"]+" aria-current="page">/g,
    ),
  ].map((match) => match[1] ?? '');
/** The path of an icon's drawing, with how it is filled. */
const drawing = (name: 'explore' | 'exploreFilled'): string =>
  /<path [^>]*>|<path [^>]*\/>/.exec(serverIcon(name, 24))?.[0] ?? name;

// The app takes the rail over as it stands: what is marked in one is marked in the other.
describe('the side navigation as the server writes it', () => {
  it('marks Explore on Explore, whoever looks at it', () => {
    for (const viewer of ['visitor', 'account'] as const) {
      const rail = frameRail(viewer, START_PATH, CTX);
      expect(hereOf(rail), viewer).toEqual([START_PATH]);
      expect(rail, viewer).toContain(drawing('exploreFilled'));
    }
  });

  it('marks it for a visitor on every page, which they reached from there', () => {
    for (const path of PAGES) {
      expect(hereOf(frameRail('visitor', path, CTX)), path).toEqual([START_PATH]);
    }
  });

  it('names every place on its link, because the narrow rail hides the word', () => {
    const rail = frameRail('account', '/office/clerk-abc123', CTX);
    const named = [
      ...rail.matchAll(
        /<a class="os-frame__place" href="[^"]+" aria-label="([^"]+)">[\s\S]*?<span class="os-frame__word">([^<]+)<\/span>/g,
      ),
    ];
    expect(named.map((match) => match[1])).toEqual(PLACES.map(({ label }) => CTX.t(label)));
    expect(named.map((match) => match[2])).toEqual(named.map((match) => match[1]));
  });

  it('marks nothing for a person with an account on a page that is none of the destinations', () => {
    for (const path of PAGES) {
      const rail = frameRail('account', path, CTX);
      expect(hereOf(rail), path).toEqual([]);
      expect(rail, path).toContain(drawing('explore'));
      expect(rail, path).not.toContain(drawing('exploreFilled'));
    }
  });
});

describe('the tabs at the foot of a phone', () => {
  it('names the five places, and marks and fills the one a person is at', () => {
    for (const { path, icon, here } of PLACES.slice(0, 3)) {
      const tabs = frameTabs(path, CTX);
      expect([...tabs.matchAll(/ href="([^"]+)"/g)].map((match) => match[1])).toEqual(
        PLACES.map((one) => one.path),
      );
      expect(tabs.match(/aria-current="page"/g)).toHaveLength(1);
      expect(tabs).toContain(`href="${path}" aria-current="page"><i>${serverIcon(here, 24)}</i>`);
      expect(tabs).not.toContain(`href="${path}"><i>${serverIcon(icon, 24)}`);
      expect(frameRail('account', path, CTX)).toContain(serverIcon(here, 24));
    }
  });
});
