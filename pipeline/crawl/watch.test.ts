import { describe, expect, it } from 'vitest';
import type { FetchedPage } from '../crawlers/discover.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import { buildWatchList, discoveryDue, fnv1a32, pageOrder, utcWeekday } from './watch.ts';
import type { WatchSite } from './watch.ts';

const HOME = 'https://www.zz-fixture.example.test/';

function okResult(url: string): FetchResult {
  return {
    kind: 'ok',
    finalUrl: url,
    status: 200,
    contentType: 'text/html',
    etag: null,
    lastModified: null,
    sha256: 'c'.repeat(64),
    bytes: 10,
    cacheKey: `cache/raw/${'c'.repeat(64)}.html`,
  };
}

function page(
  path: string,
  anchor = '',
  title: string | null = null,
  result?: FetchResult,
): FetchedPage {
  const url = new URL(path, HOME).href;
  return {
    url,
    kind: 'html',
    depth: 1,
    anchor,
    title,
    result: result ?? okResult(url),
    bodyKey: null,
    rawSha256: null,
    etag: null,
    lastModified: null,
  };
}

function site(pages: WatchSite['pages'] = []): WatchSite {
  return {
    site_key: 'nc-zz-fixture-town',
    state: 'NC',
    category: 'unit',
    site: HOME,
    host: 'www.zz-fixture.example.test',
    pages,
  };
}

const NO_TEMPLATE = { calendarPages: [], rosterUrl: null } as const;

describe('buildWatchList', () => {
  it('watch list is capped and ordered', () => {
    const registry = [
      { url: HOME, page_kind: 'site' as const },
      { url: `${HOME}zz-statutes`, page_kind: 'statute' as const },
      { url: `${HOME}zz-finance`, page_kind: 'finance' as const },
    ];
    const template = {
      calendarPages: [`${HOME}zz-calendar`, 'https://elsewhere.example.test/zz-calendar'],
      rosterUrl: 'https://roster.zz-fixture.example.test/zz-roster',
    };
    const discovered = [
      page('/zz-minutes', 'Meeting minutes'),
      page('/zz-agendas', 'Agendas'),
      page('/zz-board-minutes-archive', 'Minutes archive'),
      ...Array.from({ length: 17 }, (_, i) => page(`/zz-candidate-filing-${String(i)}`, 'Filing')),
    ];
    expect(discovered).toHaveLength(20);
    const list = buildWatchList(site(registry), discovered, template);
    expect(list).toHaveLength(12);
    expect(list[0]).toEqual({ url: HOME, page_kind: 'site' });
    expect(list.slice(1, 3)).toEqual([
      { url: `${HOME}zz-calendar`, page_kind: 'calendar' },
      { url: 'https://roster.zz-fixture.example.test/zz-roster', page_kind: 'roster' },
    ]);
    expect(list.slice(3, 5)).toEqual([
      { url: `${HOME}zz-statutes`, page_kind: 'statute' },
      { url: `${HOME}zz-finance`, page_kind: 'finance' },
    ]);
    expect(list.slice(5, 7)).toEqual([
      { url: `${HOME}zz-agendas`, page_kind: 'agenda' },
      { url: `${HOME}zz-minutes`, page_kind: 'minutes' },
    ]);
    // The selected pages fill the rest: shorter URL first among equal scores, filing as notice.
    expect(list.slice(7).every((entry) => entry.page_kind === 'notice')).toBe(true);
    expect(list.slice(7).map((entry) => entry.url)).toEqual(
      [0, 1, 2, 3, 4].map((i) => `${HOME}zz-candidate-filing-${String(i)}`),
    );
    expect(new Set(list.map((entry) => entry.url)).size).toBe(12);
  });

  it('minutes pages are watched', () => {
    const discovered = [
      page('/zz-council/minutes-2026-11', 'November'),
      page('/zz-council/2026-10', 'October minutes'),
      page('/zz-council/2026-09', 'September', 'Minutes of the council'),
      page('/zz-parks', 'Parks'),
    ];
    const list = buildWatchList(site(), discovered, NO_TEMPLATE);
    const minutes = list.filter((entry) => entry.page_kind === 'minutes');
    expect(minutes).toHaveLength(2);
    expect(minutes.map((entry) => entry.url)).toEqual([
      `${HOME}zz-council/2026-09`,
      `${HOME}zz-council/2026-10`,
    ]);
    expect(list.map((entry) => entry.url)).not.toContain(`${HOME}zz-parks`);
  });

  it('a page that did not answer is not watched as minutes', () => {
    const refused = page('/zz-minutes', 'Minutes', null, {
      kind: 'disallowed',
      reason: 'blocked_host',
    });
    const list = buildWatchList(site(), [refused], NO_TEMPLATE);
    expect(list).toEqual([{ url: HOME, page_kind: 'site' }]);
  });

  it('a word inside another word is not minutes', () => {
    const list = buildWatchList(site(), [page('/zz-agendaless', 'Minutesmen')], NO_TEMPLATE);
    expect(list).toEqual([{ url: HOME, page_kind: 'site' }]);
  });

  it('keeps each URL once, at its first place', () => {
    const list = buildWatchList(
      site([{ url: `${HOME}zz-calendar`, page_kind: 'notice' }]),
      [page('/zz-calendar', 'Candidate filing calendar')],
      { calendarPages: [`${HOME}zz-calendar`], rosterUrl: null },
    );
    expect(list).toEqual([
      { url: HOME, page_kind: 'site' },
      { url: `${HOME}zz-calendar`, page_kind: 'calendar' },
    ]);
  });

  it('a selected page that is not about filing is a site page', () => {
    const list = buildWatchList(site(), [page('/zz-salary', 'Council compensation')], NO_TEMPLATE);
    expect(list[1]).toEqual({ url: `${HOME}zz-salary`, page_kind: 'site' });
  });
});

describe('discoveryDue', () => {
  it('discovery once a week', () => {
    const days = [
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ];
    for (const key of ['nc-zz-fixture-town', 'election_authority:zz-a', 'court:zz-b', 'x']) {
      expect(days.filter((day) => discoveryDue(key, day)).length).toBe(1);
    }
  });

  it('is due every day while the site has no watch list', () => {
    expect(discoveryDue('x', '2026-12-01', false)).toBe(true);
    expect(discoveryDue('x', '2026-12-02', false)).toBe(true);
  });

  it('falls on the weekday of the key hash modulo 7, Monday 0', () => {
    // FNV-1a of "a" is 0xe40c292c = 3826002220 = 7 × 546571745 + 5: weekday 5, a Saturday.
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(discoveryDue('a', '2026-12-05')).toBe(true);
    expect(discoveryDue('a', '2026-12-06')).toBe(false);
  });

  it('counts the weekday in UTC from Monday', () => {
    expect(utcWeekday('2026-11-30')).toBe(0);
    expect(utcWeekday('2026-12-06')).toBe(6);
    expect(() => utcWeekday('2026-02-30')).toThrow(RangeError);
    expect(() => utcWeekday('20261201')).toThrow(RangeError);
  });
});

describe('pageOrder', () => {
  it('puts never-checked pages first, then the oldest checks, URL breaking a tie', () => {
    const pages = [
      { url: 'https://zz.example.test/c', checked_at: '2026-12-02T04:20:00.000Z' },
      { url: 'https://zz.example.test/b', checked_at: null },
      { url: 'https://zz.example.test/d', checked_at: '2026-11-30T04:20:00.000Z' },
      { url: 'https://zz.example.test/a', checked_at: '2026-12-02T04:20:00.000Z' },
      { url: 'https://zz.example.test/e', checked_at: null },
    ];
    expect(pageOrder(pages).map((p) => p.url.slice(-1))).toEqual(['b', 'e', 'd', 'a', 'c']);
    expect(pages[0]?.url.slice(-1)).toBe('c');
  });
});
