// The daily crawl's shard plan (PIPE-bucket-layout, PIPE-page-selection; D-945 item 2, 08 7.1 rule
// 3): the day's shards, each a state's sites or one stable host group of a big state. Every host is
// in exactly one shard of the plan: a host's pages, on whichever state's sites they appear, go to
// the first state in code order whose inventory names the host (D-945). Hosts are
// grouped by registrable domain, so a site's discovery, which follows links on its domain, stays
// inside its shard. A shard's minutes are estimated from the measured cost of a day: a site due
// for discovery that day takes its walk, every other site its watched pages, each request holding
// its host's lane for the measured seconds.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { registrableDomain } from '../crawlers/discover.ts';
import { BucketKeyError } from '../lib/bucket.ts';
import { SHARD_KEY } from './change-events.ts';
import type { CrawlSite } from './inventory.ts';
import { RegistryStateSchema } from './registry-schema.ts';
import { DISCOVERY_DAY_REQUESTS, HOSTS_IN_FLIGHT, REQUEST_SECONDS } from './sizing.ts';
import { discoveryDue, fnv1a32 } from './watch.ts';

/**
 * The matrix's `max-parallel`: the 20 concurrent jobs GitHub gives a public repository (D-1006). A
 * host is in one shard only, so the shards never share a host's two-second lane.
 */
export const MAX_SHARDS = 20;
/** A shard's run budget; its job's `timeout-minutes` is 150. */
export const SHARD_MINUTES = 105;
/**
 * Planned minutes at which a state splits into multiple host-group shards so large states finish
 * well within the job's run budget (`SHARD_MINUTES`).
 */
export const SHARD_PLAN_MINUTES = 40;
/** The matrix's window, 04:32 to 06:17 UTC, beside the other scheduled workflows. */
export const CRAWL_WINDOW_MINUTES = 105;

export const CrawlPlanShardSchema = z.strictObject({
  key: z.string().regex(SHARD_KEY),
  /** The states whose sites have a page in the shard. */
  states: z.array(RegistryStateSchema).min(1),
  /** The number of host groups the shard's state is split into; the key's number is one of them. */
  parts: z.int().min(1).max(999),
  hosts: z.int().min(0),
  sites: z.int().min(0),
  estimated_minutes: z.int().min(0),
});
export type CrawlPlanShard = z.infer<typeof CrawlPlanShardSchema>;

export const CrawlPlanSchema = z.strictObject({
  day: IsoDateSchema,
  /** The states whose inventories the plan was made from, in code order. */
  scope: z.array(RegistryStateSchema),
  shards: z.array(CrawlPlanShardSchema),
  /** The site keys left to a later day when the day holds less than the inventories need. */
  deferred: z.array(z.string().min(1)),
});
export type CrawlPlan = z.infer<typeof CrawlPlanSchema>;

/** `pipeline-state/crawl/plan/<YYYY-MM-DD>.json` (PIPE-bucket-layout). */
export function crawlPlanKey(day: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new BucketKeyError('not a valid day');
  }
  return `pipeline-state/crawl/plan/${day}.json`;
}

export type PlanSizing = {
  readonly maxShards: number;
  readonly shardMinutes: number;
  /** The matrix's window; the day holds `maxShards × windowMinutes` shard-minutes. */
  readonly windowMinutes?: number;
};

export type PlanOptions = {
  readonly day: string;
  /** Per site key: the oldest `checked_at` of its watched pages, null when one was never checked. */
  readonly oldestChecked?: ReadonlyMap<string, string | null>;
  /** Per site key: the pages its last watch list holds. */
  readonly watchedPages?: ReadonlyMap<string, number>;
};

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The states in code order (their codes sorted, `US` among them). */
export function stateOrder(states: Iterable<string>): string[] {
  return [...new Set(states)].sort(byString);
}

/** The registrable domain of a URL's host, or null for a URL that does not parse. */
export function domainOfUrl(url: string): string | null {
  try {
    return registrableDomain(new URL(url).hostname);
  } catch {
    return null;
  }
}

/** A site's inventory pages: its named pages and its template pages. */
function inventoryPages(
  site: Pick<CrawlSite, 'pages' | 'template_pages'>,
): readonly { readonly url: string }[] {
  return [...site.pages, ...(site.template_pages ?? [])];
}

/** The domains a site names: its own host's and each of its inventory pages'. */
export function siteDomains(site: Pick<CrawlSite, 'host' | 'pages' | 'template_pages'>): string[] {
  const out = new Set([registrableDomain(site.host)]);
  for (const page of inventoryPages(site)) {
    const domain = domainOfUrl(page.url);
    if (domain !== null) {
      out.add(domain);
    }
  }
  return [...out];
}

/** Each domain under the first state in code order whose inventory names it (D-945). */
export function domainOwners(
  inventories: ReadonlyMap<string, readonly CrawlSite[]>,
): Map<string, string> {
  const owners = new Map<string, string>();
  for (const state of stateOrder(inventories.keys())) {
    for (const site of inventories.get(state) ?? []) {
      for (const domain of siteDomains(site)) {
        if (!owners.has(domain)) {
          owners.set(domain, state);
        }
      }
    }
  }
  return owners;
}

/** The host group of a domain when its state is split into `parts` groups: FNV-1a modulo `parts`. */
export function domainPart(domain: string, parts: number): number {
  return fnv1a32(domain) % parts;
}

/** The shard key of a domain owned by `state` split into `parts` groups. */
export function shardKeyOf(state: string, domain: string, parts: number): string {
  return `${state}-${String(domainPart(domain, parts))}`;
}

/** The state and the group number of a shard key. */
export function parseShardKey(key: string): { readonly state: string; readonly part: number } {
  if (!SHARD_KEY.test(key)) {
    throw new BucketKeyError('not a valid shard key');
  }
  const dash = key.lastIndexOf('-');
  return { state: key.slice(0, dash), part: Number(key.slice(dash + 1)) };
}

/**
 * Requests a site takes from its own domain on the plan's day, robots.txt aside: on its discovery
 * day the walk's measured cost and its inventory pages discovery does not fetch (all but the home
 * page); on another day its watched pages, or its inventory pages before it has a watch list.
 */
export function siteRequests(
  watched: number | undefined,
  due: boolean,
  inventoryOwn: number,
): number {
  if (due) return DISCOVERY_DAY_REQUESTS + Math.max(0, inventoryOwn - 1);
  return watched ?? inventoryOwn;
}

/**
 * The seconds a set of domain lanes takes with eight hosts in flight: the longest lane, or the
 * total over eight lanes when that is longer (the sizing model's throughput, 08 7.1 rule 3).
 */
export function laneEstimateSeconds(lanes: Iterable<number>): number {
  let sum = 0;
  let longest = 0;
  for (const lane of lanes) {
    sum += lane;
    longest = Math.max(longest, lane);
  }
  return Math.max(sum / HOSTS_IN_FLIGHT, longest);
}

type SiteLoad = {
  readonly site: CrawlSite;
  readonly home: string;
  /** Requests a day per domain, the site's own domain and each of its pages' other domains. */
  readonly requests: ReadonlyMap<string, number>;
  readonly hosts: ReadonlyMap<string, ReadonlySet<string>>;
};

function loadOf(site: CrawlSite, watched: number | undefined, day: string): SiteLoad {
  const home = registrableDomain(site.host);
  const pages = inventoryPages(site);
  const own = pages.filter((page) => domainOfUrl(page.url) === home).length;
  const due = discoveryDue(site.site_key, day, watched !== undefined);
  const requests = new Map<string, number>([[home, siteRequests(watched, due, own)]]);
  const hosts = new Map<string, Set<string>>([[home, new Set([site.host])]]);
  for (const page of pages) {
    const domain = domainOfUrl(page.url);
    if (domain === null || domain === home) {
      continue;
    }
    requests.set(domain, (requests.get(domain) ?? 0) + 1);
    const set = hosts.get(domain) ?? new Set<string>();
    set.add(new URL(page.url).hostname.toLowerCase());
    hosts.set(domain, set);
  }
  return { site, home, requests, hosts };
}

type DomainLane = { requests: number; hosts: Set<string>; sites: Set<string>; states: Set<string> };

/** The lanes of the given site loads by domain; robots.txt is one request a host a day. */
function lanesOf(loads: readonly SiteLoad[]): Map<string, DomainLane> {
  const lanes = new Map<string, DomainLane>();
  for (const load of loads) {
    for (const [domain, requests] of load.requests) {
      const lane = lanes.get(domain) ?? {
        requests: 0,
        hosts: new Set<string>(),
        sites: new Set<string>(),
        states: new Set<string>(),
      };
      lane.requests += requests;
      for (const host of load.hosts.get(domain) ?? []) {
        lane.hosts.add(host);
      }
      if (domain === load.home) {
        lane.sites.add(load.site.site_key);
      }
      lane.states.add(load.site.state);
      lanes.set(domain, lane);
    }
  }
  return lanes;
}

function laneSeconds(lane: DomainLane): number {
  return (lane.requests + lane.hosts.size) * REQUEST_SECONDS;
}

/** Never checked first, then the oldest check; the site key breaks a tie. */
function oldestFirst(
  oldest: ReadonlyMap<string, string | null>,
): (a: SiteLoad, b: SiteLoad) => number {
  return (a, b) => {
    const at = oldest.has(a.site.site_key) ? (oldest.get(a.site.site_key) ?? null) : null;
    const bt = oldest.has(b.site.site_key) ? (oldest.get(b.site.site_key) ?? null) : null;
    if (at !== bt) {
      if (at === null) return -1;
      if (bt === null) return 1;
      return byString(at, bt);
    }
    return byString(a.site.site_key, b.site.site_key);
  };
}

/**
 * The day's plan. Each domain goes to its owner state; a state's estimate is its domains' lanes at
 * eight hosts in flight and the measured seconds a request (`REQUEST_SECONDS`). When the states
 * together need more than `maxShards × windowMinutes`, each state keeps the same share of its
 * estimate for its sites
 * checked longest ago (never-checked first) and lists the rest as deferred (OI-crawl-capacity's
 * fallback). A state over `shardMinutes` splits into `n` host groups by FNV-1a of the domain modulo
 * `n` (keys `<ST>-0` to `<ST>-(n-1)`, stable while `n` is); small states share no shard.
 */
export function planShards(
  inventories: ReadonlyMap<string, readonly CrawlSite[]>,
  sizing: PlanSizing,
  opts: PlanOptions,
): CrawlPlan {
  const owners = domainOwners(inventories);
  const scope = stateOrder(inventories.keys());
  const watched = opts.watchedPages ?? new Map<string, number>();
  const oldest = opts.oldestChecked ?? new Map<string, string | null>();

  // Each site's load, under the state that owns its own domain.
  const homed = new Map<string, SiteLoad[]>();
  for (const state of scope) {
    for (const site of inventories.get(state) ?? []) {
      const load = loadOf(site, watched.get(site.site_key), opts.day);
      const owner = owners.get(load.home) ?? state;
      const list = homed.get(owner) ?? [];
      list.push(load);
      homed.set(owner, list);
    }
  }

  // Loads that land in each owner state's domains: its homed sites, and other states' pages there.
  const allLoads = [...homed.values()].flat();
  const allLanes = lanesOf(allLoads);
  const needed = new Map<string, number>();
  for (const state of scope) {
    const own = [...allLanes].filter(([domain]) => owners.get(domain) === state);
    needed.set(state, laneEstimateSeconds(own.map(([, lane]) => laneSeconds(lane))));
  }
  const total = [...needed.values()].reduce((sum, seconds) => sum + seconds, 0);
  const capacity = sizing.maxShards * (sizing.windowMinutes ?? CRAWL_WINDOW_MINUTES) * 60;

  const deferred = new Set<string>();
  if (total > capacity) {
    const share = capacity / total;
    for (const state of scope) {
      const allowed = (needed.get(state) ?? 0) * share;
      const own = homed.get(state) ?? [];
      const ownSet = new Set(own);
      // The state's lanes start with the pages other states' sites have on its domains.
      const lanes = new Map<string, DomainLane>(
        [...lanesOf(allLoads.filter((load) => !ownSet.has(load)))].filter(
          ([domain]) => owners.get(domain) === state,
        ),
      );
      let sum = 0;
      let longest = 0;
      for (const lane of lanes.values()) {
        sum += laneSeconds(lane);
        longest = Math.max(longest, laneSeconds(lane));
      }
      for (const load of [...own].sort(oldestFirst(oldest))) {
        let nextSum = sum;
        let nextLongest = longest;
        const touched: [string, DomainLane][] = [];
        for (const [domain, requests] of load.requests) {
          if (owners.get(domain) !== state) {
            continue;
          }
          const lane = lanes.get(domain);
          const hosts = new Set([...(lane?.hosts ?? []), ...(load.hosts.get(domain) ?? [])]);
          const next: DomainLane = {
            requests: (lane?.requests ?? 0) + requests,
            hosts,
            sites: lane?.sites ?? new Set<string>(),
            states: lane?.states ?? new Set<string>(),
          };
          const before = lane === undefined ? 0 : laneSeconds(lane);
          nextSum += laneSeconds(next) - before;
          nextLongest = Math.max(nextLongest, laneSeconds(next));
          touched.push([domain, next]);
        }
        if (Math.max(nextSum / HOSTS_IN_FLIGHT, nextLongest) <= allowed) {
          sum = nextSum;
          longest = nextLongest;
          for (const [domain, next] of touched) {
            lanes.set(domain, next);
          }
        } else {
          deferred.add(load.site.site_key);
        }
      }
    }
  }

  const keptLoads = allLoads.filter((load) => !deferred.has(load.site.site_key));
  const lanes = lanesOf(keptLoads);
  const shards: CrawlPlanShard[] = [];
  for (const state of scope) {
    const own = [...lanes].filter(([domain]) => owners.get(domain) === state);
    if (own.length === 0) {
      continue;
    }
    const seconds = laneEstimateSeconds(own.map(([, lane]) => laneSeconds(lane)));
    const parts = Math.max(1, Math.ceil(seconds / (sizing.shardMinutes * 60) - 1e-9));
    for (let part = 0; part < parts; part += 1) {
      const group = own.filter(([domain]) => domainPart(domain, parts) === part);
      if (group.length === 0) {
        continue;
      }
      const hosts = new Set<string>();
      const sites = new Set<string>();
      const states = new Set<string>();
      for (const [, lane] of group) {
        for (const host of lane.hosts) hosts.add(host);
        for (const site of lane.sites) sites.add(site);
        for (const s of lane.states) states.add(s);
      }
      shards.push({
        key: `${state}-${String(part)}`,
        states: stateOrder(states),
        parts,
        hosts: hosts.size,
        sites: sites.size,
        estimated_minutes: Math.ceil(
          laneEstimateSeconds(group.map(([, lane]) => laneSeconds(lane))) / 60 - 1e-9,
        ),
      });
    }
  }
  return CrawlPlanSchema.parse({
    day: opts.day,
    scope,
    shards,
    deferred: [...deferred].sort(byString),
  });
}
