import { afterEach, describe, expect, it } from 'vitest';
import { TestClock, makeFetcher, removeStateDirs } from '../lib/fetch/test-fakes.ts';
import type { Handler } from '../lib/fetch/test-fakes.ts';
import { scriptedRun } from '../sources/dataset.fixtures.ts';
import type { Answer } from '../sources/dataset.fixtures.ts';
import {
  fallbackRequestUrls,
  validateWebsite,
  validateWebsiteWithHygiene,
  websiteOutcome,
  websiteRequestUrl,
} from './website-validate.ts';

const PAGE = '<!doctype html><title>Town hall</title>';

function run(answer: Answer | undefined) {
  return scriptedRun(() => answer);
}

/** A Tuesday morning in North Carolina: crawl-class requests are fetched at any hour. */
const WEEKDAY_MORNING = '2026-11-24T16:00:00.000Z';
const ODD_HOSTS = [
  'www.co,coleman.tx.us',
  'www.ogden_ks.gov',
  'www.prestonsburg.net.',
  'www.-town.example.gov',
  'www..example.gov',
];

/** The real fetcher over a fake transport: robots.txt is 404 and every page is HTML. */
async function realFetcher(page: Handler) {
  return makeFetcher({
    clock: new TestClock(WEEKDAY_MORNING),
    handler: (req, url) =>
      url.pathname === '/robots.txt' ? { status: 404, body: 'not found' } : page(req, url),
  });
}

afterEach(async () => {
  await removeStateDirs();
});

describe('validateWebsite', () => {
  it('a 200 HTML page on https is valid and stored as origin plus path', async () => {
    const { fetcher } = run({ kind: 'body', contentType: 'text/html; charset=utf-8', body: PAGE });
    await expect(
      validateWebsite(fetcher, 'https://www.example.gov/home/index.html?utm=1#top', 'NC'),
    ).resolves.toEqual({ kind: 'valid', website: 'https://www.example.gov/home/index.html' });
    expect(fetcher.requests[0]?.req).toMatchObject({ class: 'crawl', state: 'NC' });
  });

  it('an http-only site is invalid', async () => {
    const { fetcher } = run({ kind: 'disallowed', reason: 'not_https' });
    await expect(validateWebsite(fetcher, 'http://www.example.gov', 'NC')).resolves.toEqual({
      kind: 'invalid',
    });
  });

  it('a 404 is invalid', async () => {
    const { fetcher } = run({ kind: 'error', status: 404, reason: 'http_status' });
    await expect(validateWebsite(fetcher, 'https://www.example.gov', 'NC')).resolves.toEqual({
      kind: 'invalid',
    });
  });

  it('a 200 that is not 200 exactly, or a network error, is invalid', async () => {
    const accepted = run({ kind: 'body', status: 203, contentType: 'text/html', body: PAGE });
    await expect(
      validateWebsite(accepted.fetcher, 'https://www.example.gov', 'NC'),
    ).resolves.toEqual({ kind: 'invalid' });
    const down = run({ kind: 'error', status: null, reason: 'network' });
    await expect(validateWebsite(down.fetcher, 'https://www.example.gov', 'NC')).resolves.toEqual({
      kind: 'invalid',
    });
  });

  it('a PDF is invalid', async () => {
    const { fetcher } = run({
      kind: 'body',
      contentType: 'application/pdf',
      body: new Uint8Array([37, 80, 68, 70]),
    });
    await expect(validateWebsite(fetcher, 'https://www.example.gov/a.pdf', 'NC')).resolves.toEqual({
      kind: 'invalid',
    });
  });

  it('the daily cap leaves it unchecked and keeps the last value', async () => {
    const { fetcher } = run({ kind: 'disallowed', reason: 'daily_cap' });
    const verdict = await validateWebsite(fetcher, 'https://www.example.gov', 'NC');
    expect(verdict).toEqual({ kind: 'unchecked', reason: 'daily_cap' });
    expect(websiteOutcome(verdict, 'https://www.example.gov/')).toEqual({
      website: 'https://www.example.gov/',
      counter: 'website_unchecked',
      kept: true,
    });
    expect(websiteOutcome(verdict, null)).toEqual({
      website: null,
      counter: 'website_unchecked',
      kept: false,
    });
  });

  it('a crawl-policy refusal or a challenge leaves it unchecked', async () => {
    const refused = run({ kind: 'disallowed', reason: 'blocked_host' });
    await expect(
      validateWebsite(refused.fetcher, 'https://www.example.gov', 'NC'),
    ).resolves.toEqual({ kind: 'unchecked', reason: 'blocked_host' });
    const challenge = run({ kind: 'challenge', status: 403 });
    await expect(
      validateWebsite(challenge.fetcher, 'https://www.example.gov', 'NC'),
    ).resolves.toEqual({ kind: 'unchecked', reason: 'challenge' });
  });

  it('a bare host gets https', async () => {
    const { fetcher } = run({ kind: 'body', contentType: 'text/html', body: PAGE });
    await expect(validateWebsite(fetcher, 'www.example.gov', 'WA')).resolves.toEqual({
      kind: 'valid',
      website: 'https://www.example.gov/',
    });
    expect(fetcher.requests.map((request) => request.url)).toEqual(['https://www.example.gov/']);
  });

  it('an address that is not a web address is invalid without a request', async () => {
    const { fetcher } = run(undefined);
    await expect(validateWebsite(fetcher, 'N/A see clerk', 'NC')).resolves.toEqual({
      kind: 'invalid',
    });
    await expect(validateWebsite(fetcher, 'mailto:clerk@example.gov', 'NC')).resolves.toEqual({
      kind: 'invalid',
    });
    expect(fetcher.requests).toEqual([]);
  });

  it('a host the fetch layer cannot name is invalid without a request', async () => {
    const { fetcher, transport } = await realFetcher(() => ({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: PAGE,
    }));
    for (const host of ODD_HOSTS) {
      expect(websiteRequestUrl(host)).toBeNull();
      await expect(validateWebsite(fetcher, host, 'TX')).resolves.toEqual({ kind: 'invalid' });
      await expect(validateWebsite(fetcher, `https://${host}/`, 'TX')).resolves.toEqual({
        kind: 'invalid',
      });
    }
    expect(transport.requests).toEqual([]);
    await expect(validateWebsite(fetcher, 'www.example.test', 'TX')).resolves.toEqual({
      kind: 'valid',
      website: 'https://www.example.test/',
    });
  });

  it('a site that redirects to a host the fetch layer cannot name is invalid', async () => {
    const { fetcher } = await realFetcher((_req, url) =>
      url.hostname === 'www.example.test'
        ? { status: 302, headers: { location: 'https://www.ogden_ks.gov/' }, body: '' }
        : { status: 200, headers: { 'content-type': 'text/html' }, body: PAGE },
    );
    await expect(validateWebsite(fetcher, 'www.example.test', 'WA')).resolves.toEqual({
      kind: 'invalid',
    });
  });

  it('a state whose listing holds malformed addresses still gets a verdict for every unit', async () => {
    const { fetcher } = await realFetcher(() => ({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: PAGE,
    }));
    const addresses = ['www.a.example.test', ...ODD_HOSTS, 'N/A', 'https://www.b.example.test/x'];
    const verdicts = await Promise.all(
      addresses.map((address) => validateWebsite(fetcher, address, 'WA')),
    );
    expect(verdicts.map((verdict) => verdict.kind)).toEqual([
      'valid',
      ...ODD_HOSTS.map(() => 'invalid'),
      'invalid',
      'valid',
    ]);
  });

  it('an invalid verdict writes null', () => {
    expect(websiteOutcome({ kind: 'invalid' }, 'https://www.example.gov/')).toEqual({
      website: null,
      counter: 'website_invalid',
      kept: false,
    });
  });

  it('rejects hijacked gambling, foreign-spam, and parked domains without requesting them, and rejects redirects to them', async () => {
    const { fetcher, transport } = await realFetcher((_req, url) =>
      url.hostname === 'www.expired-district.org'
        ? { status: 302, headers: { location: 'https://m.betpipo18.com/' }, body: '' }
        : { status: 200, headers: { 'content-type': 'text/html' }, body: PAGE },
    );
    expect(websiteRequestUrl('https://m.betpipo18.com/')).toBeNull();
    expect(websiteRequestUrl('https://disdiksukoharjo.com/')).toBeNull();
    await expect(validateWebsite(fetcher, 'https://m.betpipo18.com/', 'CO')).resolves.toEqual({
      kind: 'invalid',
    });
    await expect(validateWebsite(fetcher, 'https://disdiksukoharjo.com/', 'CO')).resolves.toEqual({
      kind: 'invalid',
    });
    expect(transport.requests).toEqual([]);
    await expect(
      validateWebsite(fetcher, 'https://www.expired-district.org/', 'CO'),
    ).resolves.toEqual({ kind: 'invalid' });
  });

  it('refuses known parked domains without fetching and swaps verified .gov / moved URLs via hygiene', async () => {
    const { fetcher, transport } = await realFetcher(() => ({
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: PAGE,
    }));

    expect(websiteRequestUrl('https://chamberscounty.com/')).toBeNull();
    await expect(validateWebsite(fetcher, 'https://chamberscounty.com/', 'AL')).resolves.toEqual({
      kind: 'invalid',
    });
    expect(transport.requests).toEqual([]);

    const cleared = await validateWebsiteWithHygiene(
      fetcher,
      { webAddress: 'https://chamberscounty.com/', state: 'AL', kind: 'county' },
      'AL',
    );
    expect(cleared).toEqual({
      kind: 'invalid',
      needsDiscovery: true,
      hygieneAction: 'clear_parked',
    });

    const replaced = await validateWebsiteWithHygiene(
      fetcher,
      {
        webAddress: 'https://algercourthouse.com/',
        unitId: 'census:166579',
        state: 'MI',
        kind: 'county',
      },
      'MI',
    );
    expect(replaced).toEqual({
      kind: 'valid',
      website: 'https://algercounty.gov/',
      hygieneAction: 'replace_gov',
    });
  });

  it('holds cross-domain redirects without a government word and rejects /lander stubs', async () => {
    const { fetcher, bucket } = await realFetcher((_req, url) => {
      if (url.hostname === 'www.old-borough.example.test') {
        return {
          status: 301,
          headers: { location: 'https://www.comfort-hvac.example.test/' },
          body: '',
        };
      }
      if (url.hostname === 'www.comfort-hvac.example.test') {
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: '<!doctype html><title>Priority Comfort HVAC</title><body>Furnace and AC repair.</body>',
        };
      }
      if (url.hostname === 'www.old-town.example.test') {
        return {
          status: 301,
          headers: { location: 'https://www.new-town-site.example.test/' },
          body: '',
        };
      }
      if (url.hostname === 'www.new-town-site.example.test') {
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: '<!doctype html><title>Town of Fixtureville — Official Website</title><body>Town hall agendas and minutes.</body>',
        };
      }
      if (url.hostname === 'www.parked-stub.example.test') {
        return {
          status: 200,
          headers: { 'content-type': 'text/html' },
          body: '<script>window.location.href="/lander"</script>',
        };
      }
      if (url.hostname === 'www.broker-redirect.example.test') {
        return {
          status: 302,
          headers: { location: 'https://unstoppabledomains.com/d/example.com' },
          body: '',
        };
      }
      return { status: 200, headers: { 'content-type': 'text/html' }, body: PAGE };
    });

    await expect(
      validateWebsite(fetcher, 'https://www.old-borough.example.test/', 'PA', { bucket }),
    ).resolves.toEqual({ kind: 'invalid' });

    await expect(
      validateWebsite(fetcher, 'https://www.old-town.example.test/', 'PA', { bucket }),
    ).resolves.toEqual({ kind: 'valid', website: 'https://www.new-town-site.example.test/' });

    await expect(
      validateWebsite(fetcher, 'https://www.parked-stub.example.test/', 'PA', { bucket }),
    ).resolves.toEqual({ kind: 'invalid' });

    await expect(
      validateWebsite(fetcher, 'https://www.broker-redirect.example.test/', 'ME', { bucket }),
    ).resolves.toEqual({ kind: 'invalid' });
  });

  it('recovers via alternate www./bare host, host root on 404 subpath, and http->https same-domain redirect', async () => {
    expect(fallbackRequestUrls('https://example.test/old/page').map((f) => f.url)).toEqual([
      'https://www.example.test/old/page',
      'https://example.test/',
      'https://www.example.test/',
      'http://example.test/old/page',
    ]);

    // 1) Alternate www. form recovers when bare host fails TLS/connection.
    const altWww = await realFetcher((_req, url) => {
      if (url.hostname === 'bare-fail.example.test') {
        return Promise.reject(new Error('TLS error'));
      }
      if (url.hostname === 'www.bare-fail.example.test') {
        return { status: 200, headers: { 'content-type': 'text/html' }, body: PAGE };
      }
      return { status: 404, body: '' };
    });
    await expect(
      validateWebsite(altWww.fetcher, 'https://bare-fail.example.test/', 'MN'),
    ).resolves.toEqual({ kind: 'valid', website: 'https://www.bare-fail.example.test/' });

    // 2) Host root recovers when a listed subpath returns 404.
    const rootFallback = await realFetcher((_req, url) => {
      if (url.hostname === 'moved-path.example.test' && url.pathname === '/') {
        return { status: 200, headers: { 'content-type': 'text/html' }, body: PAGE };
      }
      return { status: 404, body: 'not found' };
    });
    await expect(
      validateWebsite(rootFallback.fetcher, 'https://moved-path.example.test/old-page.html', 'MN'),
    ).resolves.toEqual({ kind: 'valid', website: 'https://moved-path.example.test/' });

    // 3) http:// probe recovers ONLY when it redirects cleanly to https:// on the same domain.
    const httpToHttps = await realFetcher((_req, url) => {
      if (url.href === 'http://redirect-only.example.test/') {
        return {
          status: 301,
          headers: { location: 'https://portal.redirect-only.example.test/' },
          body: '',
        };
      }
      if (url.href === 'https://portal.redirect-only.example.test/') {
        return { status: 200, headers: { 'content-type': 'text/html' }, body: PAGE };
      }
      return Promise.reject(new Error('connection failed'));
    });
    await expect(
      validateWebsite(httpToHttps.fetcher, 'https://redirect-only.example.test/', 'MN'),
    ).resolves.toEqual({ kind: 'valid', website: 'https://portal.redirect-only.example.test/' });
  });

  it('rejects plain http that does not redirect to https, cross-domain http->https redirects, and never probes fallbacks after a challenge or policy refusal', async () => {
    // Plain http 200 without redirect to https MUST be rejected.
    const plainHttp = await realFetcher((_req, url) => {
      if (url.protocol === 'http:') {
        return { status: 200, headers: { 'content-type': 'text/html' }, body: PAGE };
      }
      return Promise.reject(new Error('no https'));
    });
    await expect(
      validateWebsite(plainHttp.fetcher, 'https://http-only.example.test/', 'MN'),
    ).resolves.toEqual({ kind: 'invalid' });

    // Cross-domain http -> https redirect MUST be rejected.
    const crossDomain = await realFetcher((_req, url) => {
      if (url.href === 'http://old-domain.example.test/') {
        return {
          status: 301,
          headers: { location: 'https://other-owner.example.org/' },
          body: '',
        };
      }
      if (url.href === 'https://other-owner.example.org/') {
        return { status: 200, headers: { 'content-type': 'text/html' }, body: PAGE };
      }
      return Promise.reject(new Error('no https'));
    });
    await expect(
      validateWebsite(crossDomain.fetcher, 'https://old-domain.example.test/', 'MN'),
    ).resolves.toEqual({ kind: 'invalid' });

    // Challenge on primary MUST stop immediately without probing fallbacks.
    const challenged = run({ kind: 'challenge', status: 403 });
    await expect(
      validateWebsite(challenged.fetcher, 'https://blocked.example.gov/sub', 'NC'),
    ).resolves.toEqual({ kind: 'unchecked', reason: 'challenge' });
    expect(challenged.fetcher.requests).toHaveLength(1);

    // Policy refusal (daily_cap) MUST stop immediately without probing fallbacks.
    const capped = run({ kind: 'disallowed', reason: 'daily_cap' });
    await expect(
      validateWebsite(capped.fetcher, 'https://capped.example.gov/sub', 'NC'),
    ).resolves.toEqual({ kind: 'unchecked', reason: 'daily_cap' });
    expect(capped.fetcher.requests).toHaveLength(1);
  });
});
