import { describe, expect, it } from 'vitest';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { COUNTY_KEY, CRAWL_NOW } from '../__fixtures__/s06/zz-crawl.ts';
import type { PageIndexRow } from '../extract/stage6-files.ts';
import { cacheRaw, harness, html, htmlPage } from './discover.fixtures.ts';
import {
  MAX_FETCHES_PER_JURISDICTION,
  discoverSite,
  extractLinks,
  pageTitle,
  registrableDomain,
} from './discover.ts';

const SITE = 'https://www.fixturecounty.test/';
const site = { jurisdictionKey: COUNTY_KEY, website: SITE, state: 'ZZ' };
const at = (path: string) => new URL(path, SITE).href;

describe('discovery', () => {
  it('the registrable domain drops the first label of a host with more than two', () => {
    expect(registrableDomain('www.co.wake.nc.us')).toBe('co.wake.nc.us');
    expect(registrableDomain('wakegov.com')).toBe('wakegov.com');
    expect(registrableDomain('WWW.Fixturecounty.test')).toBe('fixturecounty.test');
  });

  it('mailto, tel and other domains are dropped', () => {
    const page = htmlPage('Home', [
      ['mailto:clerk@fixturecounty.test', 'Write to the clerk'],
      ['tel:+15550100', 'Call'],
      ['javascript:void(0)', 'Menu'],
      ['data:text/plain,hi', 'Data'],
      ['https://elsewhere.test/clerk', 'Elsewhere'],
      ['http://www.fixturecounty.test/clerk#top', '  The\n   Clerk  '],
      ['/clerk', 'Clerk again'],
      ['https://records.fixturecounty.test/filing', 'Filing'],
    ]);
    expect(extractLinks(page, SITE)).toEqual([
      { url: at('/clerk'), anchor: 'The Clerk' },
      { url: 'https://records.fixturecounty.test/filing', anchor: 'Filing' },
    ]);
    expect(pageTitle(page)).toBe('Home');
    expect(pageTitle('<html><body>no title</body></html>')).toBeNull();
  });

  it('fetch order: home, matching depth-1, matching depth-2, then the rest', async () => {
    // Ten depth-1 links match; each links to one matching depth-2 page; thirty do not match.
    const matching = Array.from(
      { length: 10 },
      (_, i) =>
        [
          `/m${String(i)}/${i < 3 ? 'salary-and-compensation' : 'clerk'}`,
          i === 9 ? 'Candidate filing' : `Page ${String(i)}`,
        ] as const,
    );
    const plain = Array.from(
      { length: 30 },
      (_, i) => [`/p${String(i).padStart(2, '0')}`, `About ${String(i)}`] as const,
    );
    const answers: Record<string, ReturnType<typeof html>> = {
      [SITE]: html(htmlPage('Fixture County', [...plain, ...matching])),
    };
    for (const [path] of matching) {
      answers[at(path)] = html(htmlPage('Inner', [[`${path}/candidate`, 'More']]));
      answers[at(`${path}/candidate`)] = html(htmlPage('Deep', []));
    }
    for (const [path] of plain) {
      answers[at(path)] = html(htmlPage('Plain', [['/never-reached/clerk', 'Clerk']]));
    }
    const h = harness(answers, CRAWL_NOW);
    const found = await discoverSite(h.ctx, site, new Map());
    expect(found.stopped).toBeNull();
    expect(found.requests).toBe(MAX_FETCHES_PER_JURISDICTION);
    expect(h.urls()).toHaveLength(30);
    const urls = h.urls();
    expect(urls[0]).toBe(SITE);
    // Depth 1 by score: the clerk page with the candidate filing anchor (3 matches), the three
    // salary-and-compensation pages (2), then the clerk pages by URL length and URL.
    expect(urls.slice(1, 11)).toEqual([
      at('/m9/clerk'),
      at('/m0/salary-and-compensation'),
      at('/m1/salary-and-compensation'),
      at('/m2/salary-and-compensation'),
      at('/m3/clerk'),
      at('/m4/clerk'),
      at('/m5/clerk'),
      at('/m6/clerk'),
      at('/m7/clerk'),
      at('/m8/clerk'),
    ]);
    // Depth 2: the matching pages found on them, by score then length.
    expect(urls.slice(11, 21).every((url) => url.endsWith('/candidate'))).toBe(true);
    expect(urls[11]).toBe(at('/m0/salary-and-compensation/candidate'));
    // The rest: plain depth-1 links, shortest first, until 30.
    expect(urls.slice(21)).toEqual(plain.slice(0, 9).map(([path]) => at(path)));
    expect(urls).not.toContain(at('/never-reached/clerk'));
    expect(found.pages.map((p) => p.depth)).toEqual([
      0,
      ...Array(10).fill(1),
      ...Array(10).fill(2),
      ...Array(9).fill(1),
    ]);
    for (const req of h.fetcher.requests) {
      expect(req.class).toBe('crawl');
      expect(req.state).toBe('ZZ');
      expect(req.method).toBeUndefined();
      expect(req.headers).toBeUndefined();
    }
  });

  it.each([0, 1, 2, 3])(
    'defers a partial walk when the budget expires after %i requests',
    async (limit) => {
      const h = harness(
        {
          [SITE]: html(
            htmlPage('Home', [
              ['/clerk', 'Clerk'],
              ['/about', 'About'],
            ]),
          ),
          [at('/clerk')]: html(htmlPage('Clerk', [['/salary', 'Salary']])),
          [at('/salary')]: html(htmlPage('Salaries', [])),
          [at('/about')]: html(htmlPage('About', [])),
        },
        CRAWL_NOW,
      );
      const found = await discoverSite(h.ctx, site, new Map(), () => h.urls().length >= limit);
      expect(h.urls()).toEqual([SITE, at('/clerk'), at('/salary'), at('/about')].slice(0, limit));
      expect(found).toEqual({ stopped: 'over_budget', requests: limit, pages: [] });
    },
  );

  it('a PDF is fetched only when its URL or anchor matches', async () => {
    const h = harness(
      {
        [SITE]: html(
          htmlPage('Home', [
            ['/docs/annual-report.pdf', 'Annual report'],
            ['/docs/salary-schedule.pdf', 'Schedule'],
            ['/docs/agenda.pdf', 'Regular meeting agenda'],
            ['/about', 'About'],
          ]),
        ),
        [at('/docs/salary-schedule.pdf')]: { body: '%PDF-1.4', contentType: 'application/pdf' },
        [at('/docs/agenda.pdf')]: { body: '%PDF-1.4', contentType: 'application/pdf' },
        [at('/about')]: html(htmlPage('About', [])),
      },
      CRAWL_NOW,
    );
    const found = await discoverSite(h.ctx, site, new Map());
    expect(h.urls()).toEqual([
      SITE,
      at('/docs/agenda.pdf'),
      at('/docs/salary-schedule.pdf'),
      at('/about'),
    ]);
    expect(found.pages.filter((p) => p.kind === 'pdf').map((p) => p.url)).toEqual([
      at('/docs/agenda.pdf'),
      at('/docs/salary-schedule.pdf'),
    ]);
  });

  it('a 304 reuses the previous body for links', async () => {
    const h = harness(
      {
        [SITE]: { kind: 'not_modified', finalUrl: SITE },
        [at('/clerk')]: html(htmlPage('Clerk to the Board', [])),
      },
      CRAWL_NOW,
    );
    const sha = await cacheRaw(h.bucket, htmlPage('Home', [['/clerk', 'Clerk']]), 'html');
    const previous: PageIndexRow = {
      url: SITE,
      host: 'www.fixturecounty.test',
      jurisdiction_key: COUNTY_KEY,
      kind: 'html',
      status: 200,
      etag: '"v1"',
      last_modified: null,
      raw_sha256: sha,
      text_sha256: null,
      fetched_at: '2026-05-25T06:00:00.000Z',
      checked_at: '2026-05-25T06:00:00.000Z',
      selected: false,
      reason: 'not_selected',
    };
    const found = await discoverSite(h.ctx, site, new Map([[SITE, previous]]));
    expect(h.fetcher.requests[0]?.conditional).toEqual({ etag: '"v1"', lastModified: null });
    expect(h.urls()).toEqual([SITE, at('/clerk')]);
    expect(found.pages[0]?.rawSha256).toBe(sha);
    expect(found.pages[1]?.title).toBe('Clerk to the Board');
  });

  it('a blocked host refusing the home page stops the jurisdiction', async () => {
    const h = harness({ [SITE]: { kind: 'disallowed', reason: 'blocked_host' } }, CRAWL_NOW);
    const found = await discoverSite(h.ctx, site, new Map());
    expect(found).toEqual({ pages: [], requests: 1, stopped: 'blocked' });
    expect(h.urls()).toEqual([SITE]);
  });

  it('a link to a host the fetch layer cannot name is not followed', () => {
    const page = htmlPage('Home', [
      ['https://events_board.fixturecounty.test/agenda', 'Agenda'],
      ['/clerk', 'Clerk'],
    ]);
    expect(extractLinks(page, SITE).map((link) => link.url)).toEqual([at('/clerk')]);
  });

  it('a forbidden host is refused like a blocked host, not thrown', async () => {
    const h = harness({}, CRAWL_NOW);
    const fetcher = h.fetcher as unknown as { fetch: (req: { url: string }) => Promise<unknown> };
    fetcher.fetch = (req) => Promise.reject(new ForbiddenHostError(new URL(req.url).hostname));
    const found = await discoverSite(h.ctx, site, new Map());
    expect(found).toEqual({ pages: [], requests: 1, stopped: 'blocked' });
  });

  it('the host daily cap stops the jurisdiction', async () => {
    const h = harness(
      {
        [SITE]: html(
          htmlPage('Home', [
            ['/clerk', 'Clerk'],
            ['/filing', 'Filing'],
          ]),
        ),
        [at('/clerk')]: { kind: 'disallowed', reason: 'daily_cap' },
      },
      CRAWL_NOW,
    );
    const found = await discoverSite(h.ctx, site, new Map());
    expect(found.stopped).toBe('deferred');
    expect(h.urls()).toEqual([SITE, at('/clerk')]);
  });

  it('a challenge stops the jurisdiction', async () => {
    const h = harness(
      {
        [SITE]: html(
          htmlPage('Home', [
            ['/clerk', 'Clerk'],
            ['/filing', 'Filing'],
            ['/about', 'About'],
          ]),
        ),
        [at('/clerk')]: { kind: 'challenge', status: 403 },
      },
      CRAWL_NOW,
    );
    const found = await discoverSite(h.ctx, site, new Map());
    expect(found).toEqual({ pages: [], requests: 2, stopped: 'blocked' });
    expect(h.urls()).toEqual([SITE, at('/clerk')]);
  });

  it('an inner page error is recorded and the walk goes on', async () => {
    const h = harness(
      {
        [SITE]: html(
          htmlPage('Home', [
            ['/clerk', 'Clerk'],
            ['/filing', 'Filing'],
          ]),
        ),
        [at('/clerk')]: { kind: 'error', status: 500, reason: 'http_status' },
        [at('/filing')]: html(htmlPage('Filing', [])),
      },
      CRAWL_NOW,
    );
    const found = await discoverSite(h.ctx, site, new Map());
    expect(found.stopped).toBeNull();
    expect(found.pages.map((p) => [p.url, p.result.kind])).toEqual([
      [SITE, 'ok'],
      [at('/clerk'), 'error'],
      [at('/filing'), 'ok'],
    ]);
  });

  it('drops sign-in hosts during link extraction and site discovery', async () => {
    const page = htmlPage('Home', [
      ['https://login.fixturecounty.test/clerk', 'Employee login'],
      ['https://sso.fixturecounty.test/filing', 'SSO'],
      ['https://auth.fixturecounty.test/salary', 'Auth'],
      ['/clerk', 'Clerk'],
    ]);
    expect(extractLinks(page, SITE)).toEqual([{ url: at('/clerk'), anchor: 'Clerk' }]);

    const h = harness(
      {
        [SITE]: html(page),
        [at('/clerk')]: html(htmlPage('Clerk', [])),
      },
      CRAWL_NOW,
    );
    const found = await discoverSite(h.ctx, site, new Map());
    expect(found.stopped).toBeNull();
    expect(h.urls()).toEqual([SITE, at('/clerk')]);

    const signInHome = await discoverSite(
      h.ctx,
      { ...site, website: 'https://login.fixturecounty.test/' },
      new Map(),
    );
    expect(signInHome).toEqual({ pages: [], requests: 0, stopped: 'blocked' });
  });
});
