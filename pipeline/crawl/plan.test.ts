import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { registrableDomain } from '../crawlers/discover.ts';
import { loadSources } from '../lib/data-files.ts';
import { repoRoot } from '../lib/paths.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { assembleInventory } from './inventory.ts';
import type { CrawlSite } from './inventory.ts';
import {
  CRAWL_WINDOW_MINUTES,
  MAX_SHARDS,
  SHARD_MINUTES,
  SHARD_PLAN_MINUTES,
  domainOwners,
  domainPart,
  laneEstimateSeconds,
  planShards,
  siteRequests,
  siteDomains,
} from './plan.ts';
import { loadCrawlRegistries } from './registry-schema.ts';
import { DISCOVERY_DAY_REQUESTS, REQUEST_SECONDS } from './sizing.ts';
import { discoveryDue } from './watch.ts';

const DAY = '2026-12-02';
const LISTED = { source: 'fixture-list', page: 'https://www.zz-fixture-list.example.gov/' };
const SIZING = { maxShards: MAX_SHARDS, shardMinutes: SHARD_MINUTES };

function site(
  state: string,
  key: string,
  host: string,
  population: number | null = null,
): CrawlSite {
  return {
    site_key: key,
    state,
    category: 'unit',
    name: `Fixture ${key}`,
    site: `https://${host}/`,
    host,
    pages: [{ url: `https://${host}/`, page_kind: 'site' }],
    listed_by: LISTED,
    population,
    also: [],
  };
}

/** The national fixture: every state's and the national registry entries, plus fixture units. */
async function nationalInventories(extra: readonly CrawlSite[]): Promise<Map<string, CrawlSite[]>> {
  const { entries } = await loadCrawlRegistries();
  const registers = {
    registries: entries,
    excludedHosts: new Set<string>(),
    refusedHosts: new Set<string>(),
    unitListedBy: LISTED,
  };
  const out = new Map<string, CrawlSite[]>();
  for (const state of [...PIPELINE_STATES.map((row) => row.code), 'US']) {
    const { sites } = assembleInventory(state, null, registers);
    out.set(state, [...sites, ...extra.filter((entry) => entry.state === state)]);
  }
  return out;
}

describe('planShards', () => {
  it('one host, one shard', async () => {
    const shared = 'www.zz-shared-host.example.gov';
    const inventories = await nationalInventories([
      site('VA', 'census:zz-va-1', shared, 5000),
      site('NC', 'census:zz-nc-1', shared, 100),
      site('VA', 'census:zz-va-2', 'www.zz-va-only.example.gov'),
    ]);
    const plan = planShards(inventories, SIZING, { day: DAY });
    const owners = domainOwners(inventories);
    const keys = new Set(plan.shards.map((shard) => shard.key));
    const parts = new Map(plan.shards.map((shard) => [shard.key.split('-')[0] ?? '', shard.parts]));

    // Every domain of the national inventory lands in exactly one shard of the plan.
    const seen = new Map<string, string>();
    for (const sites of inventories.values()) {
      for (const entry of sites) {
        for (const domain of siteDomains(entry)) {
          const owner = owners.get(domain) ?? '';
          const key = `${owner}-${String(domainPart(domain, parts.get(owner) ?? 1))}`;
          expect(keys.has(key), domain).toBe(true);
          const earlier = seen.get(domain);
          expect(earlier === undefined || earlier === key, domain).toBe(true);
          seen.set(domain, key);
        }
      }
    }
    expect(seen.size).toBeGreaterThan(100);

    // The shared host is NC's: NC comes before VA in code order, whatever the population.
    const domain = registrableDomain(shared);
    expect(owners.get(domain)).toBe('NC');
    const sharedKey = seen.get(domain) ?? '';
    expect(sharedKey.startsWith('NC-')).toBe(true);
    const shard = plan.shards.find((entry) => entry.key === sharedKey);
    expect(shard?.states).toEqual(expect.arrayContaining(['NC', 'VA']));
    expect(seen.get(registrableDomain('www.zz-va-only.example.gov'))?.startsWith('VA-')).toBe(true);
    expect(plan.shards.some((entry) => entry.key.startsWith('US-'))).toBe(true);
    expect(plan.deferred).toEqual([]);
  });

  it('a big state splits stably', () => {
    // 350 sites on their own domains, none with a watch list, so each is due for discovery: a lane
    // of the measured walk and robots.txt at the measured seconds a request.
    const sites = Array.from({ length: 350 }, (_, i) =>
      site('WY', `census:zz-wy-${String(i)}`, `www.zz-wy-${String(i)}.example.gov`),
    );
    const lane = (siteRequests(undefined, true, 1) + 1) * REQUEST_SECONDS;
    const seconds = laneEstimateSeconds(sites.map(() => lane));
    const sizing = { maxShards: 100, shardMinutes: 20 };
    expect(seconds).toBeGreaterThan(2 * 1200);
    expect(seconds).toBeLessThanOrEqual(3 * 1200);

    const first = planShards(new Map([['WY', sites]]), sizing, { day: DAY });
    const again = planShards(new Map([['WY', [...sites].reverse()]]), sizing, { day: DAY });
    expect(first.shards.map((shard) => shard.key)).toEqual(['WY-0', 'WY-1', 'WY-2']);
    expect(again).toEqual(first);
    expect(first.shards.every((shard) => shard.parts === 3)).toBe(true);
    expect(first.shards.reduce((sum, shard) => sum + shard.sites, 0)).toBe(350);
    // A site's key follows its domain alone.
    const one = sites[7] as CrawlSite;
    const part = domainPart(registrableDomain(one.host), 3);
    const alone = planShards(new Map([['WY', sites]]), sizing, { day: '2026-12-03' });
    expect(alone.shards.map((shard) => shard.key)).toContain(`WY-${String(part)}`);
  });

  it('deferral keeps the oldest', () => {
    const sites = Array.from({ length: 40 }, (_, i) =>
      site('WY', `census:zz-wy-${String(i).padStart(2, '0')}`, `www.zz-d${String(i)}.example.gov`),
    );
    // Checks spread over November in a scrambled order; one site never checked.
    const oldestChecked = new Map<string, string | null>();
    sites.forEach((entry, i) => {
      const day = ((i * 17) % 40) + 1;
      oldestChecked.set(
        entry.site_key,
        i === 5
          ? null
          : new Date(Date.parse('2026-10-20T04:30:00.000Z') + day * 3_600_000).toISOString(),
      );
    });
    const lane = (siteRequests(undefined, true, 1) + 1) * REQUEST_SECONDS;
    const total = laneEstimateSeconds(sites.map(() => lane));
    const plan = planShards(
      new Map([['WY', sites]]),
      // Room for 20.5 sites' worth of lanes: the 20 checked longest ago fit, the 21st does not.
      { maxShards: 1, shardMinutes: SHARD_MINUTES, windowMinutes: (total / 2 + lane / 16) / 60 },
      { day: DAY, oldestChecked },
    );
    const ranked = [...sites]
      .map((entry) => ({ key: entry.site_key, at: oldestChecked.get(entry.site_key) ?? null }))
      .sort((a, b) =>
        a.at === b.at
          ? a.key < b.key
            ? -1
            : 1
          : a.at === null
            ? -1
            : b.at === null
              ? 1
              : a.at < b.at
                ? -1
                : 1,
      );
    const kept = ranked.slice(0, 20).map((entry) => entry.key);
    const deferred = ranked
      .slice(20)
      .map((entry) => entry.key)
      .sort();
    expect(plan.deferred).toEqual(deferred);
    expect(plan.shards.reduce((sum, shard) => sum + shard.sites, 0)).toBe(20);
    expect(kept).toContain('census:zz-wy-05');
    expect(plan.deferred).not.toContain('census:zz-wy-05');
  });

  it('a first day costs the measured discovery of every site', () => {
    // 830 sites on their own hosts with no watch list: the three-state day that took 116.1 minutes.
    const sites = Array.from({ length: 830 }, (_, i) =>
      site('WY', `census:zz-m-${String(i)}`, `www.zz-m${String(i)}.example.gov`),
    );
    const plan = planShards(
      new Map([['WY', sites]]),
      { maxShards: 1, shardMinutes: 1000, windowMinutes: 1000 },
      { day: DAY },
    );
    const minutes = plan.shards.reduce((sum, shard) => sum + shard.estimated_minutes, 0);
    expect(siteRequests(undefined, true, 1)).toBe(DISCOVERY_DAY_REQUESTS);
    expect(minutes).toBeGreaterThanOrEqual(112);
    expect(minutes).toBeLessThanOrEqual(120);
  });

  it('a site off its discovery day costs its watched pages only', () => {
    const due = Array.from({ length: 20 }, (_, i) => `census:zz-w-${String(i)}`).filter((key) =>
      discoveryDue(key, DAY, true),
    );
    const notDue = Array.from({ length: 20 }, (_, i) => `census:zz-w-${String(i)}`).filter(
      (key) => !discoveryDue(key, DAY, true),
    );
    expect(due.length).toBeGreaterThan(0);
    const sites = [...due, ...notDue].map((key, i) =>
      site('WY', key, `www.zz-w${String(i)}.example.gov`),
    );
    const watchedPages = new Map(sites.map((entry) => [entry.site_key, 2]));
    const plan = planShards(
      new Map([['WY', sites]]),
      { maxShards: 1, shardMinutes: 1000, windowMinutes: 1000 },
      { day: DAY, watchedPages },
    );
    const lanes = [
      ...due.map(() => (DISCOVERY_DAY_REQUESTS + 1) * REQUEST_SECONDS),
      ...notDue.map(() => (2 + 1) * REQUEST_SECONDS),
    ];
    expect(plan.shards[0]?.estimated_minutes).toBe(
      Math.ceil(laneEstimateSeconds(lanes) / 60 - 1e-9),
    );
    expect(siteRequests(2, false, 1)).toBe(2);
    // A site's inventory pages on its own domain beyond the home page are checked beside its walk.
    expect(siteRequests(undefined, true, 4)).toBe(DISCOVERY_DAY_REQUESTS + 3);
  });

  it('a day with room defers nothing and keeps one state a shard', () => {
    const plan = planShards(
      new Map([
        ['NC', [site('NC', 'census:zz-nc', 'www.zz-nc.example.gov')]],
        ['VA', [site('VA', 'census:zz-va', 'www.zz-va.example.gov')]],
      ]),
      { maxShards: MAX_SHARDS, shardMinutes: SHARD_MINUTES, windowMinutes: CRAWL_WINDOW_MINUTES },
      { day: DAY },
    );
    expect(plan.shards.map((shard) => [shard.key, shard.states])).toEqual([
      ['NC-0', ['NC']],
      ['VA-0', ['VA']],
    ]);
    expect(plan.deferred).toEqual([]);
  });

  it('splits a large state at SHARD_PLAN_MINUTES into three parts while keeping every host in one part', () => {
    const sites = Array.from({ length: 700 }, (_, i) =>
      site('TX', `census:zz-tx-${String(i)}`, `www.zz-tx-${String(i)}.example.gov`),
    );
    const small = [site('WY', 'census:zz-wy-0', 'www.zz-wy-0.example.gov')];
    const plan = planShards(
      new Map([
        ['TX', sites],
        ['WY', small],
      ]),
      {
        maxShards: MAX_SHARDS,
        shardMinutes: SHARD_PLAN_MINUTES,
        windowMinutes: CRAWL_WINDOW_MINUTES,
      },
      { day: DAY },
    );
    const txShards = plan.shards.filter((shard) => shard.key.startsWith('TX-'));
    expect(txShards.map((shard) => shard.key)).toEqual(['TX-0', 'TX-1', 'TX-2']);
    expect(txShards.every((shard) => shard.parts === 3)).toBe(true);
    expect(txShards.every((shard) => shard.estimated_minutes <= SHARD_PLAN_MINUTES)).toBe(true);
    expect(txShards.reduce((sum, shard) => sum + shard.sites, 0)).toBe(sites.length);
    expect(plan.shards.filter((shard) => shard.key.startsWith('WY-')).map((s) => s.key)).toEqual([
      'WY-0',
    ]);
    // Every host maps to one part only.
    const seen = new Map<string, number>();
    for (const entry of sites) {
      const domain = registrableDomain(entry.host);
      const part = domainPart(domain, 3);
      const prev = seen.get(domain);
      expect(prev === undefined || prev === part).toBe(true);
      seen.set(domain, part);
    }
    expect(seen.size).toBe(sites.length);
  });
});

describe('the daily crawl workflow', () => {
  it('runs the matrix at MAX_SHARDS wide on its schedule', () => {
    const text = readFileSync(
      join(repoRoot(), '.github', 'workflows', 'pipeline-crawl-daily.yml'),
      'utf8',
    );
    const flow = parse(text) as {
      on: { schedule: { cron: string }[] };
      jobs: Record<
        string,
        { 'timeout-minutes': number; container?: unknown; strategy?: { 'max-parallel': number } }
      >;
    };
    expect(flow.on.schedule.map((entry) => entry.cron)).toEqual(['17 4 * * *']);
    expect(flow.jobs.crawl?.strategy?.['max-parallel']).toBe(MAX_SHARDS);
    expect(flow.jobs.crawl?.['timeout-minutes']).toBe(150);
    expect(SHARD_MINUTES).toBe(105);
    expect(SHARD_PLAN_MINUTES).toBe(40);
    expect(REQUEST_SECONDS).toBeCloseTo(2.59, 6);
    // The crawl and reground jobs have a browser for the pages the register marks `browser`
    // (D-1005); the plan job needs none.
    expect(flow.jobs.plan?.container).toBeUndefined();
    expect(flow.jobs.crawl?.container).toBe('mcr.microsoft.com/playwright:v1.65.1-noble');
    expect(flow.jobs.reground?.container).toBe('mcr.microsoft.com/playwright:v1.65.1-noble');
    expect(text).not.toContain('upload-artifact');
  });
});

describe('the crawl registries and data/sources.yaml', () => {
  it('every list a registry entry cites is a source with a cadence', async () => {
    const sources = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    const { entries } = await loadCrawlRegistries();
    const cited = new Set(entries.map(({ entry }) => entry.listed_by.source));
    expect(cited.size).toBeGreaterThan(10);
    for (const id of cited) {
      expect(['daily', 'weekly', 'hourly_in_filing_window'], id).toContain(
        sources.get(id)?.cadence,
      );
    }
    expect(sources.get('crawl-daily')).toMatchObject({
      cadence: 'daily',
      schedule: { workflow: 'pipeline-crawl-daily.yml', job: 'crawl', cron: '17 4 * * *' },
    });
  });
});
