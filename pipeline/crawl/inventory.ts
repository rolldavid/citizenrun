// The daily crawl's site inventory, `pipeline-state/crawl/sites/<ST>.ndjson.gz` (PIPE-bucket-layout,
// PIPE-page-selection; D-945): every official site the crawl checks in a state, from stage 1's units
// with a validated website and the crawl registries. The inventory never adds a unit site of its
// own: a unit's site is the website stage 1 validated (PIPE-base-load step 10).
import { BJurisdictionSchema, SafeUrlSchema, SourceKeySchema, text } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketKeyError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadSources, sourceHosts } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import {
  CRAWL_CATEGORIES,
  ListedBySchema,
  REGISTRY_PAGES_MAX,
  RegistryStateSchema,
  WatchedPageSchema,
  loadCrawlRegistries,
} from './registry-schema.ts';
import type { CategorisedEntry, CrawlCategory, ListedBy, WatchedPage } from './registry-schema.ts';

/** The `data/sources.yaml` entry of the unit websites stage 1 validates. */
export const UNIT_WEBSITES_SOURCE = 'unit-websites';

/** One site of a state's inventory. */
export const CrawlSiteSchema = z.strictObject({
  /** A jurisdiction source key, or `<category>:<registry key>`. */
  site_key: SourceKeySchema,
  /** The state the site serves; `US` for a national registry entry. */
  state: RegistryStateSchema,
  category: z.enum(CRAWL_CATEGORIES),
  name: text(200),
  site: SafeUrlSchema,
  host: z.string().min(1).max(253),
  pages: z.array(WatchedPageSchema).min(1).max(REGISTRY_PAGES_MAX),
  listed_by: ListedBySchema,
  population: z.int().min(0).nullable(),
  /** The keys of the other entries on the same site, merged into this one. */
  also: z.array(SourceKeySchema),
});
export type CrawlSite = z.infer<typeof CrawlSiteSchema>;

/** What the inventory is built from besides stage 1's units. */
export type InventoryRegisters = {
  readonly registries: readonly CategorisedEntry[];
  /** Hosts that are `forbidden` or `link_only` in `data/sources.yaml` (08 7.1 rule 11). */
  readonly excludedHosts: ReadonlySet<string>;
  /** Hosts `refuse`d in `terms-decisions.yaml`. */
  readonly refusedHosts: ReadonlySet<string>;
  /** The list a unit's website was read on: the unit websites entry of `data/sources.yaml`. */
  readonly unitListedBy: ListedBy;
};

export type InventoryCounts = {
  readonly state: string;
  /** False when the state has no complete stage 1 output, so its units are not known yet. */
  readonly unitsKnown: boolean;
  /** The state's units with a website stage 1 validated, before any merge or drop. */
  readonly unitsWithWebsite: number;
  readonly byCategory: Readonly<Record<CrawlCategory, number>>;
  readonly sites: number;
  readonly droppedExcluded: number;
  readonly droppedRefused: number;
  readonly merged: number;
};

/** A count of zero for every category. */
export function emptyCategoryCounts(): Record<CrawlCategory, number> {
  return {
    unit: 0,
    election_authority: 0,
    legislature: 0,
    court: 0,
    party: 0,
    finance_agency: 0,
    other_public: 0,
  };
}

/** A link-only source (08 7.1 rule 11) where the register carries the field. */
function isLinkOnly(entry: SourceEntry): boolean {
  return 'link_only' in entry && entry.link_only === true;
}

/**
 * The registers the inventory reads: the crawl registries, the hosts excluded by `data/sources.yaml`
 * and the hosts refused by a terms decision.
 */
export async function loadInventoryRegisters(
  opts: { registriesDir?: string; sources?: readonly SourceEntry[] } = {},
): Promise<InventoryRegisters> {
  const sources = opts.sources ?? (await loadSources());
  const registries = await loadCrawlRegistries(opts.registriesDir);
  const unitSource = sources.find((entry) => entry.id === UNIT_WEBSITES_SOURCE);
  if (unitSource === undefined) {
    throw new Error(`data/sources.yaml has no ${UNIT_WEBSITES_SOURCE} entry`);
  }
  return {
    registries: registries.entries,
    excludedHosts: new Set(
      sources.filter((entry) => entry.forbidden || isLinkOnly(entry)).flatMap(sourceHosts),
    ),
    refusedHosts: new Set(
      registries.termsDecisions.filter((row) => row.decision === 'refuse').map((row) => row.host),
    ),
    unitListedBy: { source: unitSource.id, page: unitSource.url },
  };
}

/** The site's URL as the merge compares it: the parsed form, without a trailing slash on a path. */
export function siteIdentity(site: string): string {
  const url = new URL(site);
  url.hash = '';
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/+$/, '');
  }
  return url.href;
}

function hostOf(site: string): string {
  return new URL(site).hostname.toLowerCase();
}

/** The pages in order, the first of each page kept, at most the watch-list cap. */
function uniquePages(pages: readonly WatchedPage[]): WatchedPage[] {
  const seen = new Set<string>();
  const out: WatchedPage[] = [];
  for (const page of pages) {
    const identity = siteIdentity(page.url);
    if (seen.has(identity) || out.length >= REGISTRY_PAGES_MAX) {
      continue;
    }
    seen.add(identity);
    out.push(page);
  }
  return out;
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const CATEGORY_ORDER: ReadonlyMap<CrawlCategory, number> = new Map(
  CRAWL_CATEGORIES.map((category, index) => [category, index]),
);

/** Registry entries before units; among registries, the category order then the key. */
function precedence(a: CrawlSite, b: CrawlSite): number {
  const unitA = a.category === 'unit' ? 1 : 0;
  const unitB = b.category === 'unit' ? 1 : 0;
  if (unitA !== unitB) {
    return unitA - unitB;
  }
  const order = (CATEGORY_ORDER.get(a.category) ?? 0) - (CATEGORY_ORDER.get(b.category) ?? 0);
  return order !== 0 ? order : byString(a.site_key, b.site_key);
}

function unitSite(unit: BJurisdiction, website: string, listedBy: ListedBy): CrawlSite {
  return {
    site_key: unit.source_key,
    state: unit.state,
    category: 'unit',
    name: unit.name,
    site: website,
    host: hostOf(website),
    pages: [{ url: website, page_kind: 'site' }],
    listed_by: listedBy,
    population: unit.population,
    also: [],
  };
}

function registrySite({ category, entry }: CategorisedEntry): CrawlSite {
  const site = new URL(entry.site).href;
  return {
    site_key: `${category}:${entry.key}`,
    state: entry.state,
    category,
    name: entry.name,
    site,
    host: hostOf(site),
    pages: uniquePages([{ url: site, page_kind: 'site' }, ...entry.pages]),
    listed_by: entry.listed_by,
    population: null,
    also: [],
  };
}

/** One site from the entries on one site: the first by precedence leads; the rest are kept in `also`. */
function mergeSites(group: readonly CrawlSite[]): CrawlSite {
  const ordered = [...group].sort(precedence);
  const [lead, ...rest] = ordered;
  if (lead === undefined) {
    throw new Error('a merge group is never empty');
  }
  if (rest.length === 0) {
    return lead;
  }
  return {
    ...lead,
    pages: uniquePages(ordered.flatMap((site) => site.pages)),
    population:
      lead.population ?? rest.find((site) => site.population !== null)?.population ?? null,
    also: rest.map((site) => site.site_key).sort(byString),
  };
}

/**
 * The state's inventory from its stage 1 units and the registers: units without a website are not
 * listed; registry entries are listed in the inventory of their `state` (`US` entries only in
 * `US`); a site on an excluded or refused host is dropped; entries on one site merge, the
 * registry's category leading. Sorted by `site_key`, every row validated.
 */
export function assembleInventory(
  state: string,
  units: readonly BJurisdiction[] | null,
  registers: InventoryRegisters,
): { readonly sites: readonly CrawlSite[]; readonly counts: InventoryCounts } {
  const candidates: CrawlSite[] = [];
  if (state !== 'US') {
    for (const unit of units ?? []) {
      if (unit.website !== null && unit.state === state) {
        candidates.push(unitSite(unit, unit.website, registers.unitListedBy));
      }
    }
  }
  const unitsWithWebsite = candidates.length;
  for (const listed of registers.registries) {
    if (listed.entry.state === state) {
      candidates.push(registrySite(listed));
    }
  }
  let droppedExcluded = 0;
  let droppedRefused = 0;
  const groups = new Map<string, CrawlSite[]>();
  for (const site of candidates) {
    if (registers.excludedHosts.has(site.host)) {
      droppedExcluded += 1;
      continue;
    }
    if (registers.refusedHosts.has(site.host)) {
      droppedRefused += 1;
      continue;
    }
    const identity = siteIdentity(site.site);
    const group = groups.get(identity);
    if (group === undefined) {
      groups.set(identity, [site]);
    } else {
      group.push(site);
    }
  }
  const sites = [...groups.values()]
    .map(mergeSites)
    .sort((a, b) => byString(a.site_key, b.site_key))
    .map((site) => CrawlSiteSchema.parse(site));
  const byCategory = emptyCategoryCounts();
  for (const site of sites) {
    byCategory[site.category] += 1;
  }
  return {
    sites,
    counts: {
      state,
      unitsKnown: state === 'US' || units !== null,
      unitsWithWebsite,
      byCategory,
      sites: sites.length,
      droppedExcluded,
      droppedRefused,
      merged: candidates.length - droppedExcluded - droppedRefused - sites.length,
    },
  };
}

const STATE_OR_US = /^[A-Z]{2}$/;
const NDJSON_GZ_TYPE = 'application/gzip';

/** `pipeline-state/crawl/sites/<ST>.ndjson.gz` (PIPE-bucket-layout). */
export function crawlSitesKey(state: string): string {
  if (!STATE_OR_US.test(state)) {
    throw new BucketKeyError('not a valid state code');
  }
  return `pipeline-state/crawl/sites/${state}.ndjson.gz`;
}

/** The state's inventory, or null when it has none yet. */
export async function readInventory(
  bucket: DataBucket,
  state: string,
): Promise<readonly CrawlSite[] | null> {
  const found = await bucket.getStream(crawlSitesKey(state));
  if (found === null) {
    return null;
  }
  const sites: CrawlSite[] = [];
  for await (const site of readNdjsonGz(found.body, CrawlSiteSchema)) {
    sites.push(site);
  }
  return sites;
}

/**
 * Builds the state's inventory from stage 1's latest complete output and the registers, and
 * writes it (a dry run's bucket counts the write instead). Returns the counts; logs counts only.
 */
export async function buildInventory(
  ctx: RunContext,
  state: string,
  registers?: InventoryRegisters,
): Promise<InventoryCounts> {
  const loaded = registers ?? (await loadInventoryRegisters());
  const units =
    state === 'US'
      ? []
      : await loadStageRows(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema);
  const { sites, counts } = assembleInventory(state, units, loaded);
  await ctx.bucket.putBytes(crawlSitesKey(state), encodeNdjsonGz(sites), NDJSON_GZ_TYPE);
  ctx.log.info('crawl.inventory', {
    state,
    unitsKnown: counts.unitsKnown,
    unitsWithWebsite: counts.unitsWithWebsite,
    sites: counts.sites,
    ...counts.byCategory,
    droppedExcluded: counts.droppedExcluded,
    droppedRefused: counts.droppedRefused,
    merged: counts.merged,
  });
  return counts;
}
