import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { bucketKeys } from '../bucket.ts';
import { loadSources, sourceHostRules, sourceHosts } from '../data-files.ts';
import type { SourceEntry } from '../data-files.ts';
import { FetchRequestError, ForbiddenHostError } from './fetcher.ts';
import {
  API_KEY_VARIABLES,
  GITHUB_TOKEN_HOSTS,
  BLOCKED_RETRY_MS,
  BLOCKED_RETRY_TIERS_MS,
  RATE_LIMIT_RETRY_MS,
  SENATE_REFUSAL_RETRY_MS,
  HOST_429_BACKOFF_BASE_MS,
  HOST_429_COOLDOWN_MS,
  SENATE_BLOCKED_RETRY_MS,
  HOST_MIN_GAP_MS,
  LEGISTAR_API_HOST,
  blockedRetryMs,
  DOCQUERY_POSTED_PATH,
  FORBIDDEN_PLATFORMS,
  forbiddenPlatformOfHost,
  HostRegistry,
  PLAIN_GET_REENABLED_BEFORE,
  PLAIN_GET_REENABLED_HOSTS,
  RECORD_HOST_CLASSES,
  assertHostClass,
  assertPathAllowed,
  HostRegistrySchema,
  NEVER_FETCHED_HOSTS,
  hostIsOrUnder,
  hostMinGapMs,
  hostRateLimitBackoffMs,
  hostRateLimitCooldownMs,
  keyRegisteredHosts,
  isForbiddenHost,
  isMultiTenantApiHost,
  isProcessLocalRateLimitHost,
  isSharedStorageHost,
  keyedApiFor,
  keyedApiGapMs,
  legistarClientOf,
  multiTenantKeyOf,
  queueForLocalFetch,
  readQueue,
  removeFromQueue,
} from './hosts.ts';
import type { HostRegistryFile } from './hosts.ts';
import { EMPTY_RULES, makeFetcher, removeStateDirs, robotsAnswer } from './test-fakes.ts';

const COOLDOWN_MS = 20 * 60 * 60 * 1000;
const T0 = Date.parse('2026-11-26T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

describe('blocked hosts are marked, not evaded', () => {
  it('applies 20-hour refusal cooldown (and 90 minutes for Senate LIS) and resets on ok', async () => {
    const bucket = createMemoryBucket();
    const registry = new HostRegistry(bucket);
    await registry.load();
    expect(registry.isBlocked('a.example.test', T0)).toBe(false);
    expect(BLOCKED_RETRY_TIERS_MS).toEqual([COOLDOWN_MS]);

    // 1st block -> 20 hours
    registry.markBlocked('a.example.test', 403, 'challenge', iso(T0));
    await registry.save();
    const reloaded = new HostRegistry(bucket);
    await reloaded.load();
    expect(reloaded.blockedHosts()).toEqual(['a.example.test']);
    expect(reloaded.entry('a.example.test')?.consecutive_blocks).toBe(1);
    expect(reloaded.isBlocked('a.example.test', T0 + COOLDOWN_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('A.Example.Test', T0 + COOLDOWN_MS)).toBe(false);

    // 2nd consecutive block -> 20 hours
    const t2 = T0 + COOLDOWN_MS;
    reloaded.markBlocked('a.example.test', 403, 'challenge', iso(t2));
    expect(reloaded.entry('a.example.test')?.consecutive_blocks).toBe(2);
    expect(reloaded.isBlocked('a.example.test', t2 + COOLDOWN_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('a.example.test', t2 + COOLDOWN_MS)).toBe(false);

    // 3rd consecutive block -> 20 hours
    const t3 = t2 + COOLDOWN_MS;
    reloaded.markBlocked('a.example.test', 403, 'challenge', iso(t3));
    expect(reloaded.entry('a.example.test')?.consecutive_blocks).toBe(3);
    expect(reloaded.isBlocked('a.example.test', t3 + COOLDOWN_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('a.example.test', t3 + COOLDOWN_MS)).toBe(false);

    // 4th and subsequent consecutive blocks -> capped at 20 hours
    const t4 = t3 + COOLDOWN_MS;
    reloaded.markBlocked('a.example.test', 403, 'challenge', iso(t4));
    expect(reloaded.entry('a.example.test')?.consecutive_blocks).toBe(4);
    expect(reloaded.isBlocked('a.example.test', t4 + BLOCKED_RETRY_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('a.example.test', t4 + BLOCKED_RETRY_MS)).toBe(false);

    const t5 = t4 + BLOCKED_RETRY_MS;
    reloaded.markBlocked('a.example.test', 403, 'challenge', iso(t5));
    expect(reloaded.entry('a.example.test')?.consecutive_blocks).toBe(5);
    expect(reloaded.isBlocked('a.example.test', t5 + BLOCKED_RETRY_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('a.example.test', t5 + BLOCKED_RETRY_MS)).toBe(false);

    // Senate LIS uses a 90-minute refusal cooldown so 2-hourly Congress vote runs recover promptly.
    reloaded.markBlocked('www.senate.gov', 403, 'challenge', iso(t5));
    expect(SENATE_REFUSAL_RETRY_MS).toBe(90 * 60 * 1000);
    expect(blockedRetryMs('challenge', 1, 'www.senate.gov')).toBe(SENATE_REFUSAL_RETRY_MS);
    expect(blockedRetryMs('first_request_403', 3, 'WWW.SENATE.GOV')).toBe(SENATE_REFUSAL_RETRY_MS);
    expect(reloaded.isBlocked('www.senate.gov', t5 + SENATE_REFUSAL_RETRY_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('www.senate.gov', t5 + SENATE_REFUSAL_RETRY_MS)).toBe(false);

    // Clean ok resets the host and restarts 20h cooldown on a future block.
    const tOk = t5 + BLOCKED_RETRY_MS;
    reloaded.markOk('a.example.test', 200, iso(tOk));
    await reloaded.save();
    expect(reloaded.isBlocked('a.example.test', tOk)).toBe(false);
    const file = await bucket.getJson(bucketKeys.hosts(), HostRegistrySchema);
    expect(file?.['a.example.test']).toEqual({
      status: 'ok',
      since: iso(tOk),
      last_status: 200,
      last_checked_at: iso(tOk),
      reason: null,
    });
    reloaded.markBlocked('a.example.test', 403, 'challenge', iso(tOk + COOLDOWN_MS));
    expect(reloaded.entry('a.example.test')?.consecutive_blocks).toBe(1);
    expect(reloaded.isBlocked('a.example.test', tOk + 2 * COOLDOWN_MS)).toBe(false);
  });

  it('keeps 6h for repeated_429 and probes refusal entries after 20 hours', async () => {
    const bucket = createMemoryBucket();
    const at = iso(T0);
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        'query.wikidata.org': {
          status: 'blocked_from_ci',
          since: at,
          last_status: 429,
          last_checked_at: at,
          reason: 'repeated_429',
        },
        'forbidden.example.test': {
          status: 'blocked_from_ci',
          since: at,
          last_status: 403,
          last_checked_at: at,
          reason: 'first_request_403',
        },
        'walled.example.test': {
          status: 'blocked_from_ci',
          since: at,
          last_status: 403,
          last_checked_at: at,
          reason: 'challenge',
        },
      },
      HostRegistrySchema,
    );

    const reloaded = new HostRegistry(bucket);
    await reloaded.load();
    expect(RATE_LIMIT_RETRY_MS).toBe(6 * 60 * 60 * 1000);
    expect(BLOCKED_RETRY_MS).toBe(COOLDOWN_MS);
    expect(blockedRetryMs('repeated_429')).toBe(RATE_LIMIT_RETRY_MS);
    expect(blockedRetryMs('repeated_429', 10)).toBe(RATE_LIMIT_RETRY_MS);
    expect(blockedRetryMs('repeated_429', 1, 'www.senate.gov')).toBe(RATE_LIMIT_RETRY_MS);
    expect(blockedRetryMs('first_request_403', 1)).toBe(COOLDOWN_MS);
    expect(blockedRetryMs('challenge', 2)).toBe(COOLDOWN_MS);
    expect(blockedRetryMs('challenge', 3)).toBe(COOLDOWN_MS);
    expect(blockedRetryMs('challenge', 4)).toBe(BLOCKED_RETRY_MS);
    expect(blockedRetryMs(null, 4)).toBe(BLOCKED_RETRY_MS);

    // Just before 6 hours all three are still blocked.
    expect(reloaded.isBlocked('query.wikidata.org', T0 + RATE_LIMIT_RETRY_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('forbidden.example.test', T0 + RATE_LIMIT_RETRY_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('walled.example.test', T0 + RATE_LIMIT_RETRY_MS - 1)).toBe(true);

    // At 6 hours repeated_429 lifts; refusal entries stay blocked until 20 hours.
    expect(reloaded.isBlocked('query.wikidata.org', T0 + RATE_LIMIT_RETRY_MS)).toBe(false);
    expect(reloaded.isBlocked('QUERY.WIKIDATA.ORG', T0 + RATE_LIMIT_RETRY_MS)).toBe(false);
    expect(reloaded.isBlocked('forbidden.example.test', T0 + RATE_LIMIT_RETRY_MS)).toBe(true);
    expect(reloaded.isBlocked('walled.example.test', T0 + RATE_LIMIT_RETRY_MS)).toBe(true);

    expect(reloaded.isBlocked('forbidden.example.test', T0 + COOLDOWN_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('walled.example.test', T0 + COOLDOWN_MS - 1)).toBe(true);
    expect(reloaded.isBlocked('forbidden.example.test', T0 + COOLDOWN_MS)).toBe(false);
    expect(reloaded.isBlocked('walled.example.test', T0 + COOLDOWN_MS)).toBe(false);
  });

  it('uses the shorter refusal cooldown for www.senate.gov so two-hour Congress runs can retry', () => {
    const bucket = createMemoryBucket();
    const T0 = Date.parse('2026-12-28T06:00:00.000Z');
    const registry = new HostRegistry(bucket);
    registry.markBlocked('www.senate.gov', 403, 'first_request_403', new Date(T0).toISOString());

    expect(blockedRetryMs('first_request_403', 1, 'www.senate.gov')).toBe(SENATE_BLOCKED_RETRY_MS);
    expect(blockedRetryMs('challenge', 3, 'WWW.SENATE.GOV')).toBe(SENATE_BLOCKED_RETRY_MS);
    expect(blockedRetryMs('first_request_403', 1, 'example.gov')).toBe(BLOCKED_RETRY_MS);
    expect(registry.isBlocked('www.senate.gov', T0 + SENATE_BLOCKED_RETRY_MS - 1)).toBe(true);
    expect(registry.isBlocked('www.senate.gov', T0 + SENATE_BLOCKED_RETRY_MS)).toBe(false);
    expect(registry.isBlocked('www.senate.gov', T0 + 2 * 60 * 60 * 1000)).toBe(false);
  });

  it('lifts stale block marks on plain-GET reenabled hosts while keeping fresh or unrelated blocks', async () => {
    const bucket = createMemoryBucket();
    const stale = '2026-12-22T00:00:00.000Z';
    const fresh = '2026-12-25T12:00:00.000Z';
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        'www.leg.state.nv.us': {
          status: 'blocked_from_ci',
          since: stale,
          last_status: 403,
          last_checked_at: stale,
          reason: 'challenge',
        },
        'www.ncleg.gov': {
          status: 'blocked_from_ci',
          since: stale,
          last_status: 403,
          last_checked_at: stale,
          reason: 'first_request_403',
        },
        'query.wikidata.org': {
          status: 'blocked_from_ci',
          since: stale,
          last_status: 429,
          last_checked_at: stale,
          reason: 'repeated_429',
        },
        'www.sos.ms.gov': {
          status: 'blocked_from_ci',
          since: fresh,
          last_status: 403,
          last_checked_at: fresh,
          reason: 'challenge',
        },
        'unrelated.example.test': {
          status: 'blocked_from_ci',
          since: stale,
          last_status: 403,
          last_checked_at: stale,
          reason: 'challenge',
        },
      },
      HostRegistrySchema,
    );
    const registry = new HostRegistry(bucket);
    await registry.load();
    expect(PLAIN_GET_REENABLED_HOSTS).toEqual(
      expect.arrayContaining([
        'www.leg.state.nv.us',
        'www.ncleg.gov',
        'www.sos.ms.gov',
        'www.cga.ct.gov',
        'lis.njleg.state.nj.us',
        'www.miamidade.gov',
        'query.wikidata.org',
      ]),
    );
    expect(registry.liftReenabledHostBlocks(PLAIN_GET_REENABLED_BEFORE)).toEqual([
      'query.wikidata.org',
      'www.leg.state.nv.us',
      'www.ncleg.gov',
    ]);
    expect(registry.blockedHosts()).toEqual(['unrelated.example.test', 'www.sos.ms.gov']);
  });

  it('does not persist a signed blob link in the local recovery queue', async () => {
    const bucket = createMemoryBucket();
    const host = 'fixture.blob.core.windows.net';
    const entry = {
      url: 'https://' + host + '/fixture.pdf',
      class: 'adapter' as const,
      state: 'IL',
      purpose: 'cache',
      queued_at: iso(T0),
    };
    await queueForLocalFetch(bucket, host, { ...entry, url: entry.url + '?sv=dummy&sig=dummy' });
    expect(bucket.keys()).toEqual([]);
    await queueForLocalFetch(bucket, host, entry);
    expect(await readQueue(bucket, host)).toEqual([entry]);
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

describe('shared object storage hosts (7.1 rule 5)', () => {
  it('names the S3, Cloud Storage and Blob Storage hosts the registers read, and nothing else', () => {
    for (const host of [
      's3.amazonaws.com',
      's3-us-west-2.amazonaws.com',
      's3.us-west-2.amazonaws.com',
      's3.dualstack.us-east-1.amazonaws.com',
      'rigov.s3.amazonaws.com',
      'wapdc-document-images-prod.s3.us-west-2.amazonaws.com',
      'com-courtlistener-storage.s3-us-west-2.amazonaws.com',
      'cg-fixture.s3-us-gov-west-1.amazonaws.com',
      'S3.AMAZONAWS.COM',
      'storage.googleapis.com',
      'fixture-bucket.storage.googleapis.com',
      'ocpf2.blob.core.windows.net',
    ]) {
      expect(isSharedStorageHost(host), host).toBe(true);
    }
    for (const host of [
      'amazonaws.com',
      'ec2.us-east-1.amazonaws.com',
      'fixture.execute-api.us-east-1.amazonaws.com',
      'xs3.amazonaws.com',
      's3.amazonaws.com.example.test',
      'googleapis.com',
      'www.googleapis.com',
      'blob.core.windows.net',
      'fixture.web.core.windows.net',
      'a.example.test',
    ]) {
      expect(isSharedStorageHost(host), host).toBe(false);
    }
  });

  it('lifts only the first-request 403 marks of storage hosts', async () => {
    const at = iso(T0);
    const mark = (reason: 'first_request_403' | 'challenge' | 'repeated_429') => ({
      status: 'blocked_from_ci' as const,
      since: at,
      last_status: 403,
      last_checked_at: at,
      reason,
    });
    const file: HostRegistryFile = {
      's3-us-west-2.amazonaws.com': mark('first_request_403'),
      'fixture-bucket.storage.googleapis.com': mark('first_request_403'),
      's3.amazonaws.com': mark('challenge'),
      'ocpf2.blob.core.windows.net': mark('repeated_429'),
      'a.example.test': mark('first_request_403'),
    };
    const bucket = createMemoryBucket();
    await bucket.putJson(bucketKeys.hosts(), file, HostRegistrySchema);
    const registry = new HostRegistry(bucket);
    await registry.load();
    expect(registry.liftSharedStorageBlocks()).toEqual([
      'fixture-bucket.storage.googleapis.com',
      's3-us-west-2.amazonaws.com',
    ]);
    expect(registry.blockedHosts()).toEqual([
      'a.example.test',
      'ocpf2.blob.core.windows.net',
      's3.amazonaws.com',
    ]);
    expect(registry.liftSharedStorageBlocks()).toEqual([]);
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
    expect(API_KEY_VARIABLES).toEqual(['FEC_API_KEY', 'CORPUS_LAW_KEY', 'GITHUB_TOKEN']);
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

  it("the GitHub token is registered for GitHub's API and raw file hosts only", () => {
    expect(GITHUB_TOKEN_HOSTS).toEqual(['api.github.com', 'raw.githubusercontent.com']);
    expect(keyRegisteredHosts('GITHUB_TOKEN', rules)).toEqual([
      'api.github.com',
      'raw.githubusercontent.com',
    ]);
  });

  it('keyedApiGapMs spaces starts for 90 percent of the hourly limit, never under the floor', () => {
    expect(keyedApiGapMs(1000, 2000)).toBe(4000);
    expect(Math.floor(3_600_000 / keyedApiGapMs(1000, 2000))).toBeLessThanOrEqual(900);
    expect(keyedApiGapMs(100_000, 2000)).toBe(2000);
    expect(keyedApiGapMs(1, 2000)).toBe(3_600_000);
  });

  it('hostMinGapMs gives query.wikidata.org a gentler floor without lowering higher floors', () => {
    expect(HOST_MIN_GAP_MS['query.wikidata.org']).toBe(5_000);
    expect(hostMinGapMs('query.wikidata.org', 2000)).toBe(5_000);
    expect(hostMinGapMs('QUERY.WIKIDATA.ORG', 2000)).toBe(5_000);
    expect(hostMinGapMs('query.wikidata.org', 10_000)).toBe(10_000);
    expect(hostMinGapMs('a.example.test', 2000)).toBe(2000);
  });
});

/** The lobbying, local-vote and state finance datasets and the fetch class each host takes. */
const LOBBY_LOCAL_STATE_DATASETS: Readonly<Record<string, 'dataset' | 'api'>> = {
  'fec-lobbyist-bundle': 'dataset',
  'house-lda': 'dataset',
  legistar: 'api',
  'civicclerk-votes': 'api',
  'austin-council-votes': 'api',
  'dallas-council-votes': 'api',
  'wa-pdc-contributions': 'api',
  'wa-pdc-ie': 'api',
  'tx-tec-cf': 'dataset',
  'va-elect-cf': 'dataset',
  'nc-sbe-cf': 'dataset',
  'la-ethics-cf': 'dataset',
};

/**
 * Hosts these datasets share with a filing adapter that reads them with the adapter class
 * (wa-finance, tx-finance), so the table leaves them out rather than refuse the adapter.
 */
const SHARED_WITH_ADAPTERS = new Set([
  'data.wa.gov',
  'prd.tecprd.ethicsefile.com',
  'dv2dphbeckkgm.cloudfront.net',
]);

const CIVICCLERK_TENANT = /\b([a-z0-9-]+\.api\.civicclerk\.com)\b/g;

/** The hosts an entry is fetched from: its URL host and its hosts, and the CivicClerk tenants its notes name. */
function fetchedHosts(entry: SourceEntry): string[] {
  const hosts = new Set<string>(entry.hosts ?? []);
  try {
    hosts.add(new URL(entry.url).hostname.toLowerCase());
  } catch {
    // A URL pattern whose host is a placeholder names its hosts in `hosts` or `notes`.
  }
  if (entry.id === 'civicclerk-votes') {
    for (const match of (entry.notes ?? '').matchAll(CIVICCLERK_TENANT)) {
      hosts.add(match[1] ?? '');
    }
  }
  return [...hosts].sort();
}

describe('the lobbying, local-vote and state finance datasets', () => {
  it('every new lobbying, local-vote and state finance dataset of data/sources.yaml has a URL host in the host table with its fetch class', async () => {
    const sources = await loadSources();
    for (const [id, cls] of Object.entries(LOBBY_LOCAL_STATE_DATASETS)) {
      const entry = sources.find((candidate) => candidate.id === id);
      expect(entry, id).toBeDefined();
      if (entry === undefined) {
        continue;
      }
      expect(entry.fetch_class, id).toBe(cls);
      const hosts = fetchedHosts(entry);
      expect(hosts.length, id).toBeGreaterThan(0);
      for (const host of hosts) {
        if (SHARED_WITH_ADAPTERS.has(host)) {
          expect(RECORD_HOST_CLASSES[host], `${id} ${host}`).toBeUndefined();
          continue;
        }
        expect(RECORD_HOST_CLASSES[host], `${id} ${host}`).toBe(cls);
        expect(() => {
          assertHostClass(host, cls);
        }).not.toThrow();
        expect(() => {
          assertHostClass(host, cls === 'api' ? 'crawl' : 'api');
        }).toThrow('host_class');
      }
    }
    const civic = sources.find((candidate) => candidate.id === 'civicclerk-votes');
    expect(fetchedHosts(civic as SourceEntry)).toContain('stjosephmo.api.civicclerk.com');
    expect(fetchedHosts(civic as SourceEntry)).toContain('penderconc.api.civicclerk.com');
  });

  it('the twelve entries carry fetch_class, cadence and attribution, and terms_url unless the entry is forbidden: true with notes starting `refused on `', async () => {
    const sources = await loadSources();
    for (const id of Object.keys(LOBBY_LOCAL_STATE_DATASETS)) {
      const entry = sources.find((candidate) => candidate.id === id);
      expect(entry, id).toBeDefined();
      if (entry === undefined) {
        continue;
      }
      expect(entry.kind, id).toBe('dataset');
      expect(entry.fetch_class, id).toBeDefined();
      expect(entry.cadence, id).toBeDefined();
      expect(entry.attribution, id).not.toBeNull();
      if (entry.forbidden) {
        expect(entry.notes ?? '', id).toMatch(/^refused on /);
        expect(entry.terms_url, id).toBeNull();
      } else {
        expect(entry.terms_url, id).not.toBeNull();
        expect(entry.terms_read_on, id).not.toBeNull();
        expect(entry.robots_checked_on, id).not.toBeNull();
      }
    }
  });

  it("no forbidden entry's host is, or is a parent of, the URL host of an entry that is not forbidden", async () => {
    const sources = await loadSources();
    const forbidden = sources.filter((entry) => entry.forbidden).flatMap(sourceHosts);
    expect(forbidden).toContain('efdsearch.senate.gov');
    expect(forbidden).toContain('go.boarddocs.com');
    const twelve = sources.filter(
      (candidate) => candidate.id in LOBBY_LOCAL_STATE_DATASETS && !candidate.forbidden,
    );
    expect(twelve.length).toBeGreaterThan(0);
    for (const entry of twelve) {
      let host: string;
      try {
        host = new URL(entry.url).hostname.toLowerCase();
      } catch {
        continue;
      }
      for (const listed of forbidden) {
        expect(hostIsOrUnder(host, listed), `${entry.id} ${host} under ${listed}`).toBe(false);
      }
    }
  });

  it('lda.gov and lda.senate.gov are unblocked while senate-efd and boarddocs stay forbidden', async () => {
    const sources = await loadSources();
    for (const id of ['lda-gov', 'lda-senate']) {
      expect(sources.find((entry) => entry.id === id)?.forbidden, id).toBe(false);
    }
    for (const id of ['senate-efd', 'boarddocs']) {
      expect(sources.find((entry) => entry.id === id)?.forbidden, id).toBe(true);
    }
    const rules = sourceHostRules(sources);
    for (const host of ['lda.gov', 'www.lda.gov', 'lda.senate.gov']) {
      expect(isForbiddenHost(host, rules), host).toBe(false);
    }
    for (const host of ['efdsearch.senate.gov', 'go.boarddocs.com']) {
      expect(isForbiddenHost(host, rules), host).toBe(true);
    }
  });
});

describe('the meeting platforms we do not read (12b 1.8)', () => {
  afterEach(async () => {
    await removeStateDirs();
  });

  const PLATFORM_URLS: readonly (readonly [string, string])[] = [
    ['https://go.boarddocs.com/zz/fixture/Board.nsf/Public', 'boarddocs'],
    ['https://www.boarddocs.com/', 'boarddocs'],
    ['https://GO.BoardDocs.com/zz/fixture/Board.nsf/files/x.pdf', 'boarddocs'],
  ];

  it('refuses a forbidden meeting platform URL before any request', async () => {
    const register = sourceHostRules(await loadSources());
    for (const [url, platform] of PLATFORM_URLS) {
      expect(forbiddenPlatformOfHost(new URL(url).hostname), url).toBe(platform);
    }
    // The register lists them, and the host table refuses them with no register at all.
    for (const rules of [register, EMPTY_RULES]) {
      const { fetcher, transport } = await makeFetcher({
        hostRules: rules,
        handler: (_req, url) =>
          url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 200, body: 'x' },
      });
      for (const [url] of PLATFORM_URLS) {
        expect(fetcher.isForbidden(new URL(url).hostname), url).toBe(true);
        for (const cls of ['dataset', 'adapter', 'crawl', 'api'] as const) {
          await expect(fetcher.fetch({ url, class: cls }), url).rejects.toThrow(ForbiddenHostError);
        }
        await expect(fetcher.download({ url, class: 'crawl' }, 'raw/x')).rejects.toThrow(
          ForbiddenHostError,
        );
        await expect(fetcher.robotsFor(url)).rejects.toThrow(ForbiddenHostError);
      }
      // Not even robots.txt was asked for.
      expect(transport.requests).toEqual([]);
    }
  });

  it('a redirect to a forbidden platform is never followed', async () => {
    const { fetcher, transport } = await makeFetcher({
      handler: (_req, url) =>
        url.pathname === '/robots.txt'
          ? robotsAnswer(url)
          : {
              status: 302,
              headers: { location: 'https://go.boarddocs.com/zz/fixture/Board.nsf/Public' },
            },
    });
    await expect(
      fetcher.fetch({ url: 'https://www.fixture-district.test/board/minutes', class: 'crawl' }),
    ).rejects.toThrow(ForbiddenHostError);
    expect(transport.requests.map((req) => req.host)).not.toContain('go.boarddocs.com');
  });

  it('a CivicClerk API tenant of M16-S5 is still allowed', async () => {
    const sources = await loadSources();
    const register = sourceHostRules(sources);
    const civic = sources.find((entry) => entry.id === 'civicclerk-votes');
    expect(civic?.forbidden).toBe(false);
    const tenants = civic === undefined ? [] : sourceHosts(civic);
    expect(tenants).toEqual(['stjosephmo.api.civicclerk.com', 'penderconc.api.civicclerk.com']);
    for (const host of [...tenants, 'fixture.api.civicclerk.com']) {
      expect(forbiddenPlatformOfHost(host), host).toBeNull();
      expect(isForbiddenHost(host, register), host).toBe(false);
    }
    for (const host of tenants) {
      expect(RECORD_HOST_CLASSES[host], host).toBe('api');
    }
    const { fetcher } = await makeFetcher({
      hostRules: register,
      handler: (_req, url) =>
        url.pathname === '/robots.txt' ? robotsAnswer(url) : { status: 200, body: '{}' },
    });
    for (const host of tenants) {
      expect(fetcher.isForbidden(host), host).toBe(false);
      const result = await fetcher.fetch({ url: `https://${host}/v1/Events?$top=1`, class: 'api' });
      expect(result.kind, host).toBe('ok');
    }
  });

  it('each platform is a forbidden register entry whose hosts the table refuses, and no read source is caught', async () => {
    const sources = await loadSources();
    const rules = sourceHostRules(sources);
    for (const platform of FORBIDDEN_PLATFORMS) {
      const entry = sources.find((candidate) => candidate.id === platform.sourceId);
      expect(entry?.forbidden, platform.sourceId).toBe(true);
      expect(entry?.kind, platform.sourceId).toBe('crawl_host');
      expect(entry?.fields, platform.sourceId).toBeUndefined();
      expect(entry?.robots_checked_on, platform.sourceId).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      for (const host of entry === undefined ? [] : sourceHosts(entry)) {
        expect(forbiddenPlatformOfHost(host), host).toBe(platform.sourceId);
        expect(rules.forbiddenHosts, host).toContain(host);
      }
    }
    for (const entry of sources.filter((candidate) => !candidate.forbidden)) {
      for (const host of sourceHosts(entry)) {
        expect(forbiddenPlatformOfHost(host), `${entry.id} ${host}`).toBeNull();
      }
    }
    for (const host of [
      'notboarddocs.com',
      'fixture.civicweb.net',
      'civicweb.net.example.test',
      'www.civicclerk.com',
      'fixture.portal.civicclerk.com',
      'civicclerk.example.gov',
      'fixture.municodemeetings.com',
      'meetings.municode.com',
      'notmunicodemeetings.com',
      'meetings.municode.com.example.gov',
      'library.municode.com',
      'mccmeetingspublic.blob.core.usgovcloudapi.net',
    ]) {
      expect(forbiddenPlatformOfHost(host), host).toBeNull();
    }
  });

  it('the Socrata catalog host is an api host', () => {
    expect(RECORD_HOST_CLASSES['api.us.socrata.com']).toBe('api');
    expect(() => {
      assertHostClass('api.us.socrata.com', 'crawl');
    }).toThrow('host_class');
  });

  it('scopes multi-tenant Legistar client keys and lifts stale first_request_403 blocks on webapi.legistar.com', async () => {
    expect(PLAIN_GET_REENABLED_HOSTS).toContain(LEGISTAR_API_HOST);
    expect(isMultiTenantApiHost('webapi.legistar.com')).toBe(true);
    expect(isMultiTenantApiHost('example.test')).toBe(false);
    expect(legistarClientOf(new URL('https://webapi.legistar.com/v1/Seattle/Bodies'))).toBe(
      'seattle',
    );
    expect(multiTenantKeyOf(new URL('https://webapi.legistar.com/v1/a2gov/Events'))).toBe(
      'webapi.legistar.com/v1/a2gov',
    );
    expect(multiTenantKeyOf(new URL('https://webapi.legistar.com/robots.txt'))).toBeNull();

    const bucket = createMemoryBucket();
    const at = iso(T0);
    await bucket.putJson(
      bucketKeys.hosts(),
      {
        'webapi.legistar.com': {
          status: 'blocked_from_ci',
          since: at,
          last_status: 403,
          last_checked_at: at,
          reason: 'first_request_403',
        },
        'other.example.test': {
          status: 'blocked_from_ci',
          since: at,
          last_status: 403,
          last_checked_at: at,
          reason: 'first_request_403',
        },
      },
      HostRegistrySchema,
    );
    const registry = new HostRegistry(bucket);
    await registry.load();
    expect(registry.liftMultiTenantApiBlocks()).toEqual(['webapi.legistar.com']);
    expect(registry.blockedHosts()).toEqual(['other.example.test']);
  });

  it('configures >60s retry backoff and process-local 429 handling for query.wikidata.org', () => {
    expect(isProcessLocalRateLimitHost('query.wikidata.org')).toBe(true);
    expect(isProcessLocalRateLimitHost('data.example.test')).toBe(false);
    expect(HOST_429_BACKOFF_BASE_MS['query.wikidata.org']).toBeGreaterThanOrEqual(15_000);
    expect(HOST_429_COOLDOWN_MS['query.wikidata.org']).toBeGreaterThanOrEqual(60_000);
    const totalWait =
      hostRateLimitBackoffMs('query.wikidata.org', 1, 2000) +
      hostRateLimitBackoffMs('query.wikidata.org', 2, 2000) +
      hostRateLimitBackoffMs('query.wikidata.org', 3, 2000);
    expect(totalWait).toBeGreaterThan(60_000);
    expect(hostRateLimitCooldownMs('query.wikidata.org')).toBeGreaterThanOrEqual(60_000);
    // Non-Wikidata hosts keep the default exponential backoff.
    expect(hostRateLimitBackoffMs('data.example.test', 1, 2000)).toBe(4000);
    expect(hostRateLimitBackoffMs('data.example.test', 2, 2000)).toBe(8000);
  });
});
