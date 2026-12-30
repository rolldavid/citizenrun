import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { officialPage } from './official-site.ts';
import type { OfficialSite, SiteRules } from './official-site.ts';

const SITE: OfficialSite = {
  key: 'fixture-town',
  state: 'ZZ',
  unit: 'census:999001',
  name: 'Fixture Hollow town',
  kind: 'city',
  url: 'https://fixturehollow.example.gov/officials',
};

const RULES: SiteRules = {
  termsDecisions: new Map(),
  excludedHosts: new Set(),
};

function stubFetcher(
  responses: Readonly<Record<string, { status: number; body: string } | 'challenge'>>,
): Pick<RunContext, 'fetcher'> {
  const stream: Fetcher['stream'] = async (req: FetchRequest, handler) => {
    const hit = responses[req.url];
    if (hit === 'challenge') {
      return { kind: 'challenge', status: 403 };
    }
    if (hit === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    if (hit.status !== 200) {
      return { kind: 'streamed', status: hit.status, finalUrl: req.url, bytes: 0, aborted: false };
    }
    const bytes = new TextEncoder().encode(hit.body);
    await handler(Readable.from([bytes]), {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      etag: null,
      lastModified: null,
      contentRange: null,
      contentLength: bytes.byteLength,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      bytes: bytes.byteLength,
      aborted: false,
    };
  };
  return { fetcher: { stream } as unknown as Fetcher };
}

describe('officialPage terms handling', () => {
  it('records terms-of-use prose as a note and proceeds to read the officials page', async () => {
    const ctx = stubFetcher({
      'https://fixturehollow.example.gov/': {
        status: 200,
        body: '<html><head><title>Town of Fixture Hollow</title></head><body><a href="/terms">Terms of Use</a></body></html>',
      },
      'https://fixturehollow.example.gov/terms': {
        status: 200,
        body: '<html><body><p>Automated scraping of this site is prohibited.</p></body></html>',
      },
      'https://fixturehollow.example.gov/officials': {
        status: 200,
        body: '<html><head><title>Town of Fixture Hollow Officials</title></head><body><main><h1>Officials</h1></main></body></html>',
      },
    });
    const res = await officialPage(ctx, SITE, 'https://fixturehollow.example.gov/', RULES);
    expect(res.kind).toBe('page');
    if (res.kind !== 'page') return;
    expect(res.url).toBe('https://fixturehollow.example.gov/officials');
    expect(res.termsNote).toBe('Automated scraping of this site is prohibited.');
  });

  it('proceeds when the terms page fails to open (404), but still stops on a technical challenge', async () => {
    const missingTermsCtx = stubFetcher({
      'https://fixturehollow.example.gov/': {
        status: 200,
        body: '<html><head><title>Town of Fixture Hollow</title></head><body><a href="/terms">Terms of Use</a></body></html>',
      },
      'https://fixturehollow.example.gov/officials': {
        status: 200,
        body: '<html><head><title>Town of Fixture Hollow Officials</title></head><body><main><h1>Officials</h1></main></body></html>',
      },
    });
    const ok = await officialPage(
      missingTermsCtx,
      SITE,
      'https://fixturehollow.example.gov/',
      RULES,
    );
    expect(ok.kind).toBe('page');

    const challengedCtx = stubFetcher({
      'https://fixturehollow.example.gov/': {
        status: 200,
        body: '<html><head><title>Town of Fixture Hollow</title></head><body><a href="/terms">Terms of Use</a></body></html>',
      },
      'https://fixturehollow.example.gov/terms': 'challenge',
    });
    const refused = await officialPage(
      challengedCtx,
      SITE,
      'https://fixturehollow.example.gov/',
      RULES,
    );
    expect(refused.kind).toBe('refused');
  });
});
