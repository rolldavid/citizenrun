import { describe, expect, it } from 'vitest';
import { filingsRunContext, memoryBucket } from '../testing/filings.ts';
import { fakeFetcher } from './__fixtures__/zz-fake-fetcher.ts';
import { loadPlatforms, platformOf } from './platforms.ts';
import type { Platform } from './platforms.ts';
import { allowedTarget, checkLink, robotsReaderOf, siteLinks } from './site-links.ts';

const PLATFORMS: readonly Platform[] = [
  {
    host: 'secure.actblue.com',
    name: 'ActBlue',
    kinds: ['donate'],
    terms_url: 'https://www.actblue.com/legal-terms/',
    read_on: '2026-12-09',
  },
  {
    host: 'mobilize.us',
    name: 'Mobilize',
    kinds: ['volunteer'],
    terms_url: null,
    read_on: '2026-12-09',
  },
];

const PAGE = 'https://www.fixture-campaign.example.test/';
const DOMAIN = 'fixture-campaign.example.test';

function page(anchors: string): string {
  return `<!doctype html><html><body><p>Call 555-201-0100</p>${anchors}</body></html>`;
}

describe('siteLinks', () => {
  it('keeps a donate anchor on the campaign domain, by its text or its path', () => {
    const links = siteLinks(
      page(
        '<a href="/donate">Chip in</a><a href="https://shop.fixture-campaign.example.test/get-involved">Help</a>',
      ),
      PAGE,
      DOMAIN,
      PLATFORMS,
    );
    expect(links).toEqual([
      {
        kind: 'donate',
        url: 'https://www.fixture-campaign.example.test/donate',
        anchor: 'Chip in',
      },
      {
        kind: 'volunteer',
        url: 'https://shop.fixture-campaign.example.test/get-involved',
        anchor: 'Help',
      },
    ]);
  });

  it('keeps a donate anchor to a listed platform of that kind', () => {
    const links = siteLinks(
      page(
        '<a href="https://secure.actblue.com/donate/fixture">Donate</a><a href="https://www.mobilize.us/fixture/">Volunteer</a>',
      ),
      PAGE,
      DOMAIN,
      PLATFORMS,
    );
    expect(links.map((link) => [link.kind, link.url])).toEqual([
      ['donate', 'https://secure.actblue.com/donate/fixture'],
      ['volunteer', 'https://www.mobilize.us/fixture/'],
    ]);
  });

  it('drops an anchor to an unlisted host, and a platform link of a kind it does not serve', () => {
    const links = siteLinks(
      page(
        '<a href="https://payments.other.example.test/give">Give</a><a href="https://secure.actblue.com/volunteer">Volunteer</a>',
      ),
      PAGE,
      DOMAIN,
      PLATFORMS,
    );
    expect(links).toEqual([]);
  });

  it('never keeps a mailto, tel or javascript link, nor an http one, nor an unrelated anchor', () => {
    const links = siteLinks(
      page(
        [
          '<a href="mailto:fixture@example.test">Donate by email</a>',
          '<a href="tel:5552010100">Volunteer by phone</a>',
          '<a href="javascript:void(0)">Donate</a>',
          '<a href="http://www.fixture-campaign.example.test/donate">Donate</a>',
          '<a href="/about">About the candidate</a>',
        ].join(''),
      ),
      PAGE,
      DOMAIN,
      PLATFORMS,
    );
    expect(links).toEqual([]);
  });

  it('reads the kinds case-insensitively and keeps one link per kind and URL', () => {
    const links = siteLinks(
      page('<a href="/act">JOIN OUR TEAM</a><a href="/act">Join the team</a>'),
      PAGE,
      DOMAIN,
      PLATFORMS,
    );
    expect(links).toEqual([
      {
        kind: 'volunteer',
        url: 'https://www.fixture-campaign.example.test/act',
        anchor: 'JOIN OUR TEAM',
      },
    ]);
  });
});

describe('platforms', () => {
  it('reads the data file and matches a listed host and its subdomains only', async () => {
    const platforms = await loadPlatforms();
    expect(platforms.map((p) => p.host)).toContain('secure.actblue.com');
    expect(platformOf('secure.actblue.com', platforms)?.name).toBe('ActBlue');
    expect(platformOf('www.mobilize.us', platforms)?.name).toBe('Mobilize');
    expect(platformOf('actblue.com.example.test', platforms)).toBeNull();
    expect(allowedTarget('https://www.mobilize.us/x/', DOMAIN, platforms, 'donate')).toBe(false);
    expect(allowedTarget('https://www.mobilize.us/x/', DOMAIN, platforms, 'volunteer')).toBe(true);
  });
});

describe('checkLink', () => {
  const now = '2026-12-09T04:00:00.000Z';

  it('drops a link that redirects to another domain that is neither the campaign nor a platform', async () => {
    const bucket = memoryBucket();
    const fetcher = fakeFetcher(bucket, {
      'https://www.fixture-campaign.example.test/donate': {
        status: 302,
        redirectTo: 'https://elsewhere.example.test/pay',
      },
      'https://elsewhere.example.test/pay': { status: 200 },
    });
    const ctx = { ...filingsRunContext({ bucket, now }), fetcher };
    const check = await checkLink(ctx, robotsReaderOf(fetcher), {
      url: 'https://www.fixture-campaign.example.test/donate',
      state: 'VA',
      allowRedirect: (next) => allowedTarget(next, DOMAIN, PLATFORMS, 'donate'),
    });
    expect(check).toEqual({ kind: 'dropped', reason: 'redirect' });
    expect(fetcher.requests.map((r) => r.url)).not.toContain('https://elsewhere.example.test/pay');
  });

  it('follows a redirect to a listed platform and sends HEAD, then GET when HEAD is refused', async () => {
    const bucket = memoryBucket();
    const fetcher = fakeFetcher(bucket, {
      'https://www.fixture-campaign.example.test/donate': {
        status: 301,
        redirectTo: 'https://secure.actblue.com/donate/fixture',
      },
      'https://secure.actblue.com/donate/fixture': { status: 200 },
      'https://www.fixture-campaign.example.test/volunteer': { status: 405 },
    });
    const ctx = { ...filingsRunContext({ bucket, now }), fetcher };
    const robots = robotsReaderOf(fetcher);
    const allow = (next: string) => allowedTarget(next, DOMAIN, PLATFORMS);
    expect(
      await checkLink(ctx, robots, {
        url: 'https://www.fixture-campaign.example.test/donate',
        state: 'VA',
        allowRedirect: allow,
      }),
    ).toEqual({ kind: 'reachable', status: 200 });
    expect(fetcher.requests[0]).toMatchObject({ method: 'HEAD', class: 'crawl' });
    // 405 to HEAD, then the same answer to GET: one failed check.
    expect(
      await checkLink(ctx, robots, {
        url: 'https://www.fixture-campaign.example.test/volunteer',
        state: 'VA',
        allowRedirect: allow,
      }),
    ).toEqual({ kind: 'unreachable', status: 405 });
    expect(fetcher.requests.slice(-2).map((r) => r.method)).toEqual(['HEAD', 'GET']);
  });

  it('makes no request when robots.txt disallows the path', async () => {
    const bucket = memoryBucket();
    const fetcher = fakeFetcher(
      bucket,
      { 'https://www.fixture-campaign.example.test/donate': { status: 200 } },
      { 'www.fixture-campaign.example.test': 'disallowed' },
    );
    const ctx = { ...filingsRunContext({ bucket, now }), fetcher };
    expect(
      await checkLink(ctx, robotsReaderOf(fetcher), {
        url: 'https://www.fixture-campaign.example.test/donate',
        state: 'VA',
        allowRedirect: () => true,
      }),
    ).toEqual({ kind: 'not_checked', reason: 'robots' });
    expect(fetcher.requests).toEqual([]);
  });
});
