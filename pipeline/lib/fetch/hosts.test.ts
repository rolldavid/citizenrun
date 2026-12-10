import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bucketKeys } from '../bucket.ts';
import { loadSources, sourceHostRules } from '../data-files.ts';
import { FetchRequestError, ForbiddenHostError } from './fetcher.ts';
import {
  API_KEY_VARIABLES,
  BLOCKED_RETRY_MS,
  DOCQUERY_POSTED_PATH,
  HostRegistry,
  RECORD_HOST_CLASSES,
  assertHostClass,
  assertPathAllowed,
  HostRegistrySchema,
  NEVER_FETCHED_HOSTS,
  keyRegisteredHosts,
  isForbiddenHost,
  keyedApiFor,
  keyedApiGapMs,
  queueForLocalFetch,
  readQueue,
  removeFromQueue,
} from './hosts.ts';
import { EMPTY_RULES, makeFetcher, removeStateDirs, robotsAnswer } from './test-fakes.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-11-26T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

describe('blocked hosts are marked, not evaded', () => {
  it('a blocked host is skipped for 30 days, then tried once', async () => {
    const bucket = createMemoryBucket();
    const registry = new HostRegistry(bucket);
    await registry.load();
    expect(registry.isBlocked('a.example.test', T0)).toBe(false);
    registry.markBlocked('a.example.test', 403, 'challenge', iso(T0));
    await registry.save();

    const reloaded = new HostRegistry(bucket);
    await reloaded.load();
    expect(reloaded.blockedHosts()).toEqual(['a.example.test']);
    expect(reloaded.isBlocked('a.example.test', T0 + 29 * DAY_MS)).toBe(true);
    expect(reloaded.isBlocked('A.Example.Test', T0 + BLOCKED_RETRY_MS - 1)).toBe(true);
    // After 30 days one request is allowed; its outcome is recorded.
    expect(reloaded.isBlocked('a.example.test', T0 + BLOCKED_RETRY_MS)).toBe(false);
    reloaded.markBlocked('a.example.test', 403, 'challenge', iso(T0 + BLOCKED_RETRY_MS));
    expect(reloaded.isBlocked('a.example.test', T0 + BLOCKED_RETRY_MS + DAY_MS)).toBe(true);
    reloaded.markOk('a.example.test', 200, iso(T0 + 61 * DAY_MS));
    await reloaded.save();
    expect(reloaded.isBlocked('a.example.test', T0 + 61 * DAY_MS)).toBe(false);
    const file = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(file?.['a.example.test']).toEqual({
      status: 'ok',
      since: iso(T0 + 61 * DAY_MS),
      last_status: 200,
      last_checked_at: iso(T0 + 61 * DAY_MS),
      reason: null,
    });
  });

  it('the queue does not duplicate a URL', async () => {
    const bucket = createMemoryBucket();
    const entry = {
      url: 'https://a.example.test/page',
      class: 'crawl' as const,
      state: 'NC',
      purpose: 'cache',
      queued_at: iso(T0),
    };
    await queueForLocalFetch(bucket, 'a.example.test', entry);
    await queueForLocalFetch(bucket, 'a.example.test', { ...entry, queued_at: iso(T0 + 1000) });
    await queueForLocalFetch(bucket, 'a.example.test', {
      ...entry,
      url: 'https://a.example.test/other',
    });
    const queue = await readQueue(bucket, 'a.example.test');
    expect(queue.map((item) => item.url)).toEqual([
      'https://a.example.test/page',
      'https://a.example.test/other',
    ]);
    expect(queue[0]?.queued_at).toBe(iso(T0));
    await removeFromQueue(bucket, 'a.example.test', ['https://a.example.test/page']);
    expect((await readQueue(bucket, 'a.example.test')).map((item) => item.url)).toEqual([
      'https://a.example.test/other',
    ]);
    await removeFromQueue(bucket, 'a.example.test', ['https://a.example.test/other']);
    expect(bucket.keys()).toEqual([]);
  });

  it('forbidden matches subdomains', () => {
    const rules = { forbiddenHosts: ['ballotpedia.org'], resultsHosts: [], keyedApis: [] };
    expect(isForbiddenHost('ballotpedia.org', rules)).toBe(true);
    expect(isForbiddenHost('www.ballotpedia.org', rules)).toBe(true);
    expect(isForbiddenHost('WWW.Ballotpedia.org', rules)).toBe(true);
    expect(isForbiddenHost('notballotpedia.org', rules)).toBe(false);
    // robots.txt alone no longer keeps a host out (D-982); the one host forbidden by name is the
    // Senate's eFD search, behind a terms gate (D-331 rule 2).
    expect(NEVER_FETCHED_HOSTS).toEqual(['efdsearch.senate.gov']);
    expect(
      isForbiddenHost('www.elections.il.gov', {
        forbiddenHosts: [],
        resultsHosts: [],
        keyedApis: [],
      }),
    ).toBe(false);
    expect(isForbiddenHost('il.gov', { forbiddenHosts: [], resultsHosts: [], keyedApis: [] })).toBe(
      false,
    );
  });
});

describe('record hosts and the docquery path rule', () => {
  afterEach(async () => {
    await removeStateDirs();
  });

  it('docquery serves only posted .fec files', async () => {
    expect(DOCQUERY_POSTED_PATH.test('/dcdev/posted/2032495.fec')).toBe(true);
    expect(() => {
      assertPathAllowed('docquery.fec.gov', '/dcdev/posted/2032495.fec');
    }).not.toThrow();
    expect(() => {
      assertPathAllowed('docquery.fec.gov', '/robots.txt');
    }).not.toThrow();
    expect(() => {
      assertPathAllowed('docquery.fec.gov', '/cgi-bin/forms/C00797670/2032495/');
    }).toThrow(ForbiddenHostError);
    expect(() => {
      assertPathAllowed('docquery.fec.gov', '/dcdev/posted/2032495.pdf');
    }).toThrow(ForbiddenHostError);
    expect(() => {
      assertPathAllowed('docquery.fec.gov', '/dcdev/posted/0123.fec');
    }).toThrow(ForbiddenHostError);

    const { fetcher, transport } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 200, body: 'HDR' },
    });
    await expect(
      fetcher.fetch({
        url: 'https://docquery.fec.gov/cgi-bin/forms/C00797670/2032495/',
        class: 'adapter',
      }),
    ).rejects.toThrow(ForbiddenHostError);
    await expect(
      fetcher.download(
        { url: 'https://docquery.fec.gov/dcdev/posted/2032495.pdf', class: 'adapter' },
        'raw/x',
      ),
    ).rejects.toThrow(ForbiddenHostError);
    expect(transport.requests).toEqual([]);
    const posted = await fetcher.fetch({
      url: 'https://docquery.fec.gov/dcdev/posted/2032495.fec',
      class: 'adapter',
    });
    expect(posted.kind).toBe('ok');
    expect(transport.requests.map((req) => req.path)).toEqual([
      '/robots.txt',
      '/dcdev/posted/2032495.fec',
    ]);
  });

  it('a redirect to a docquery viewer page is never followed', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : {
              status: 302,
              headers: { location: 'https://docquery.fec.gov/cgi-bin/forms/C00797670/2032495/' },
            },
    });
    await expect(
      fetcher.fetch({ url: 'https://docquery.fec.gov/dcdev/posted/2032495.fec', class: 'adapter' }),
    ).rejects.toThrow(ForbiddenHostError);
    expect(transport.pages().map((req) => req.path)).toEqual(['/dcdev/posted/2032495.fec']);
  });

  it('the records hosts carry their classes', () => {
    for (const host of [
      'voteview.com',
      'www.govinfo.gov',
      'data.openstates.org',
      'disclosures-clerk.house.gov',
    ]) {
      expect(RECORD_HOST_CLASSES[host], host).toBe('dataset');
    }
    for (const host of ['ethics.house.gov', 'conduct.house.gov', 'www.ethics.senate.gov']) {
      expect(RECORD_HOST_CLASSES[host], host).toBe('crawl');
      expect(() => {
        assertHostClass(host, 'dataset');
      }).toThrow('host_class');
    }
    expect(() => {
      assertHostClass('Disclosures-Clerk.House.gov', 'crawl');
    }).toThrow('host_class');
    for (const host of ['clerk.house.gov', 'www.senate.gov']) {
      expect(RECORD_HOST_CLASSES[host], host).toBe('adapter');
      expect(() => {
        assertHostClass(host, 'adapter');
      }).not.toThrow();
      expect(() => {
        assertHostClass(host, 'dataset');
      }).toThrow('host_class');
    }
    expect(() => {
      assertHostClass('Clerk.House.gov', 'crawl');
    }).toThrow('host_class');
  });

  it('a listed host with another class is refused', async () => {
    expect(RECORD_HOST_CLASSES['www.govinfo.gov']).toBe('dataset');
    expect(() => {
      assertHostClass('www.govinfo.gov', 'crawl');
    }).toThrow(FetchRequestError);
    expect(() => {
      assertHostClass('www.govinfo.gov', 'crawl');
    }).toThrow('host_class');
    expect(() => {
      assertHostClass('WWW.GovInfo.gov', 'dataset');
    }).not.toThrow();
    expect(() => {
      assertHostClass('api.open.fec.gov', 'api');
    }).not.toThrow();
    expect(() => {
      assertHostClass('docquery.fec.gov', 'dataset');
    }).toThrow('host_class');

    const { fetcher, transport } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 200, body: 'x' },
    });
    await expect(
      fetcher.fetch({ url: 'https://www.govinfo.gov/bulkdata/BILLSTATUS/119', class: 'crawl' }),
    ).rejects.toThrow('host_class');
    await expect(
      fetcher.stream({ url: 'https://voteview.com/static/data/out/x.csv', class: 'api' }, () =>
        Promise.resolve('done'),
      ),
    ).rejects.toThrow('host_class');
    expect(transport.requests).toEqual([]);
  });

  it('an unlisted host is unaffected', async () => {
    expect(() => {
      assertHostClass('www.example.gov', 'crawl');
    }).not.toThrow();
    expect(() => {
      assertPathAllowed('www.example.gov', '/cgi-bin/forms/x');
    }).not.toThrow();
    const { fetcher } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 200, body: 'x' },
    });
    for (const cls of ['dataset', 'adapter', 'crawl', 'api'] as const) {
      expect(
        (await fetcher.fetch({ url: `https://unlisted.example.test/${cls}`, class: cls })).kind,
      ).toBe('ok');
    }
  });
});

describe('the Senate eFD search (D-331 rule 2, D-942)', () => {
  afterEach(async () => {
    await removeStateDirs();
  });

  const EFD_URLS = [
    'https://efdsearch.senate.gov/',
    'https://efdsearch.senate.gov/search/',
    'https://EFDSearch.Senate.gov/search/view/annual/0000/',
    'http://efdsearch.senate.gov/search/home/',
  ];

  it('an efdsearch.senate.gov URL is refused before any request', async () => {
    const register = sourceHostRules(await loadSources());
    // The register marks it forbidden, and the host table refuses it with no register at all.
    expect(register.forbiddenHosts).toContain('efdsearch.senate.gov');
    for (const rules of [register, EMPTY_RULES]) {
      expect(isForbiddenHost('efdsearch.senate.gov', rules)).toBe(true);
      const { fetcher, transport } = await makeFetcher({
        hostRules: rules,
        handler: (_req, url) =>
          url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 200, body: 'x' },
      });
      expect(fetcher.isForbidden('efdsearch.senate.gov')).toBe(true);
      for (const url of EFD_URLS) {
        for (const cls of ['dataset', 'adapter', 'crawl', 'api'] as const) {
          await expect(fetcher.fetch({ url, class: cls })).rejects.toThrow(ForbiddenHostError);
        }
        await expect(fetcher.download({ url, class: 'crawl' }, 'raw/x')).rejects.toThrow(
          ForbiddenHostError,
        );
        await expect(
          fetcher.stream({ url, class: 'crawl' }, () => Promise.resolve('done')),
        ).rejects.toThrow(ForbiddenHostError);
        await expect(fetcher.robotsFor(url)).rejects.toThrow(ForbiddenHostError);
      }
      // Not even robots.txt was asked for.
      expect(transport.requests).toEqual([]);
    }
  });

  it('a redirect to the eFD search is never followed', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : { status: 302, headers: { location: 'https://efdsearch.senate.gov/search/' } },
    });
    await expect(
      fetcher.fetch({ url: 'https://www.ethics.senate.gov/public/index.cfm', class: 'crawl' }),
    ).rejects.toThrow(ForbiddenHostError);
    expect(transport.requests.map((req) => req.host)).not.toContain('efdsearch.senate.gov');
  });

  it('the other Senate hosts are not caught by it', () => {
    for (const host of ['www.senate.gov', 'www.ethics.senate.gov', 'senate.gov']) {
      expect(isForbiddenHost(host, EMPTY_RULES), host).toBe(false);
    }
  });
});

describe('keyed API hosts (D-981)', () => {
  const rules = {
    forbiddenHosts: [],
    resultsHosts: [],
    keyedApis: [
      {
        host: 'api.open.fec.gov',
        keyVariable: 'FEC_API_KEY' as const,
        keyHeader: 'X-Api-Key',
        limitPerHour: 1000,
      },
    ],
  };

  it('keyedApiFor matches the exact host only, in any case', () => {
    expect(keyedApiFor('API.open.fec.gov', rules)?.limitPerHour).toBe(1000);
    expect(keyedApiFor('sub.api.open.fec.gov', rules)).toBeNull();
    expect(keyedApiFor('open.fec.gov', rules)).toBeNull();
  });

  it('keyRegisteredHosts gives the keyed_api hosts of a key and the hosts paired with it', () => {
    expect(keyRegisteredHosts('FEC_API_KEY', rules)).toEqual([
      'api.open.fec.gov',
      'api.congress.gov',
    ]);
    expect(
      keyRegisteredHosts('FEC_API_KEY', { forbiddenHosts: [], resultsHosts: [], keyedApis: [] }),
    ).toEqual(['api.congress.gov']);
  });

  it('the Corpus Law key is a keyed API variable registered only for its own host (D-1005)', () => {
    expect(API_KEY_VARIABLES).toEqual(['FEC_API_KEY', 'CORPUS_LAW_KEY']);
    const withCorpus = {
      ...rules,
      keyedApis: [
        ...rules.keyedApis,
        {
          host: 'corpuslaw.us',
          keyVariable: 'CORPUS_LAW_KEY' as const,
          keyHeader: 'Authorization',
          limitPerHour: 960,
        },
      ],
    };
    expect(keyRegisteredHosts('CORPUS_LAW_KEY', withCorpus)).toEqual(['corpuslaw.us']);
    expect(keyRegisteredHosts('CORPUS_LAW_KEY', rules)).toEqual([]);
    expect(keyRegisteredHosts('FEC_API_KEY', withCorpus)).toEqual([
      'api.open.fec.gov',
      'api.congress.gov',
    ]);
    expect(keyedApiGapMs(960, 2000)).toBe(4167);
  });

  it('keyedApiGapMs spaces starts for 90 percent of the hourly limit, never under the floor', () => {
    expect(keyedApiGapMs(1000, 2000)).toBe(4000);
    expect(Math.floor(3_600_000 / keyedApiGapMs(1000, 2000))).toBeLessThanOrEqual(900);
    expect(keyedApiGapMs(100_000, 2000)).toBe(2000);
    expect(keyedApiGapMs(1, 2000)).toBe(3_600_000);
  });
});
