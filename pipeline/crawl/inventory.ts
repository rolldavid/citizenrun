// The daily crawl's site inventory, `pipeline-state/crawl/sites/<ST>.ndjson.gz` (PIPE-bucket-layout,
// PIPE-page-selection; D-945): every official site the crawl checks in a state, from stage 1's units
// with a validated website and the crawl registries. The inventory never adds a unit site of its
// own: a unit's site is the website stage 1 validated (PIPE-base-load step 10). Each state's
// template pages (`template-pages.ts`) join the site that serves them, so the daily crawl watches
// every page a template value is read from (PIPE-templates, D-945). The governing bodies that
// discovery found (`stage-out/s09-bodies/<ST>/bodies.ndjson.gz`), with the verified additions and
// corrections of `governing-bodies.yaml`, join as `governing_body` sites; a body on its unit's own
// site joins that site's watch list.
import { BJurisdictionSchema, SafeUrlSchema, SourceKeySchema, text } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { registrableDomain } from '../crawlers/discover.ts';
import { BucketKeyError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadSources, sourceHosts } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import {
  discoveredBodiesForState,
  loadExcludedDiscoveredHosts,
} from '../stages/local/discovered-bodies.ts';
import {
  CRAWL_CATEGORIES,
  ListedBySchema,
  REGISTRY_PAGES_MAX,
  RegistryStateSchema,
  WatchedPageSchema,
  loadCrawlRegistries,
  loadGoverningBodies,
} from './registry-schema.ts';
import { loadStoredBodies } from './stored-bodies.ts';
import type {
  CategorisedEntry,
  CrawlCategory,
  GoverningBodyEntry,
  GoverningBodyRow,
  ListedBy,
  WatchedPage,
} from './registry-schema.ts';
import { loadTemplatePages } from './template-pages.ts';
import type { TemplatePage } from './template-pages.ts';

/** The `data/sources.yaml` entry of the unit websites stage 1 validates. */
export const UNIT_WEBSITES_SOURCE = 'unit-websites';
/** The template pages one site may carry (a state's statute host carries most of them). */
export const TEMPLATE_PAGES_MAX = 5000;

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
  /**
   * The state template's cited and calendar pages this site serves, watched every day beside the
   * site's own watch list and outside its cap (PIPE-templates); absent when it serves none.
   */
  template_pages: z.array(WatchedPageSchema).min(1).max(TEMPLATE_PAGES_MAX).optional(),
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
  /** Per state, its template's pages (`data/templates/`); none when absent. */
  readonly templatePages?: ReadonlyMap<string, readonly TemplatePage[]>;
  /** Hosts a `data/sources.yaml` entry lists and does not exclude: their terms were read (D-331 rule 5). */
  readonly registeredHosts?: ReadonlySet<string>;
  /** `governing-bodies.yaml`: verified bodies, each replacing a discovered body of its unit. */
  readonly governingBodies?: readonly GoverningBodyEntry[];
  /**
   * Whether `buildInventory` merges verified direct-roster bodies from `data/discovered/`
   * (`discoveredBodiesForState`) alongside stored `s09-bodies` rows. Enabled by default when
   * `loadInventoryRegisters()` loads repository data; disabled in isolated fixture tests unless
   * explicitly enabled.
   */
  readonly includeDiscoveredBodies?: boolean;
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
  /** The template's pages placed on a site of the inventory. */
  readonly templatePages: number;
  /** Of those, the pages on a host no `data/sources.yaml` entry lists; the shard screens its terms. */
  readonly templatePagesScreened: number;
  /** Template pages left out: on an excluded or refused host, or with no site to carry them. */
  readonly templatePagesExcluded: number;
  readonly templatePagesUnplaced: number;
  /**
   * The state's governing bodies: discovered, with the verified entries in place of their unit's
   * discovered body, before any drop or merge. Always set by `assembleInventory`.
   */
  readonly governingBodies?: number;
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
    governing_body: 0,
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
  opts: {
    registriesDir?: string;
    sources?: readonly SourceEntry[];
    templatesDir?: string;
    includeDiscoveredBodies?: boolean;
  } = {},
): Promise<InventoryRegisters> {
  const sources = opts.sources ?? (await loadSources());
  const registries = await loadCrawlRegistries(opts.registriesDir);
  const unitSource = sources.find((entry) => entry.id === UNIT_WEBSITES_SOURCE);
  if (unitSource === undefined) {
    throw new Error(`data/sources.yaml has no ${UNIT_WEBSITES_SOURCE} entry`);
  }
  const includeDiscoveredBodies =
    opts.includeDiscoveredBodies ??
    (opts.registriesDir === undefined && opts.sources === undefined);
  return {
    registries: registries.entries,
    excludedHosts: new Set(
      sources.filter((entry) => entry.forbidden || isLinkOnly(entry)).flatMap(sourceHosts),
    ),
    refusedHosts: new Set(
      registries.termsDecisions.filter((row) => row.decision === 'refuse').map((row) => row.host),
    ),
    unitListedBy: { source: unitSource.id, page: unitSource.url },
    templatePages: await loadTemplatePages(opts.templatesDir),
    registeredHosts: registeredSourceHosts(sources),
    governingBodies: await loadGoverningBodies(opts.registriesDir),
    includeDiscoveredBodies,
  };
}

/** Hosts a `data/sources.yaml` entry lists that is neither forbidden nor link-only (D-331 rule 5). */
export function registeredSourceHosts(sources: readonly SourceEntry[]): ReadonlySet<string> {
  return new Set(
    sources.filter((entry) => !entry.forbidden && !isLinkOnly(entry)).flatMap(sourceHosts),
  );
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

/** Registry entries first, then units, then governing bodies (a body never takes its unit's key). */
function rank(category: CrawlCategory): number {
  return category === 'unit' ? 1 : category === 'governing_body' ? 2 : 0;
}

/** By rank; among registries, the category order; then the key. */
function precedence(a: CrawlSite, b: CrawlSite): number {
  const byRank = rank(a.category) - rank(b.category);
  if (byRank !== 0) {
    return byRank;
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

/**
 * A governing body's site: its home page, then the body's pages in their order, each on a host
 * neither excluded nor refused. It is listed by the unit list its unit is listed by.
 */
function bodySite(
  state: string,
  body: GoverningBodyRow,
  population: number | null,
  registers: Pick<InventoryRegisters, 'excludedHosts' | 'refusedHosts' | 'unitListedBy'>,
): CrawlSite {
  const site = new URL(body.site).href;
  const pages = body.pages.filter((page) => {
    const host = hostOf(page.url);
    return !registers.excludedHosts.has(host) && !registers.refusedHosts.has(host);
  });
  return {
    site_key: `governing_body:${body.unit_key}`,
    state,
    category: 'governing_body',
    name: body.name,
    site,
    host: hostOf(site),
    pages: uniquePages([
      { url: site, page_kind: 'site' },
      ...pages.map((page) => ({ url: page.url, page_kind: page.page_kind })),
    ]),
    listed_by: registers.unitListedBy,
    population,
    also: [],
  };
}

/**
 * The state's bodies: the discovered rows, each replaced by the verified entry of its unit, then the
 * verified entries of units discovery found no body for; in unit key order.
 */
export function stateBodies(
  state: string,
  discovered: readonly GoverningBodyRow[],
  verified: readonly GoverningBodyEntry[],
): readonly GoverningBodyRow[] {
  const byUnit = new Map<string, GoverningBodyRow>();
  for (const row of discovered) {
    byUnit.set(row.unit_key, row);
  }
  for (const entry of verified) {
    if (entry.state !== state) {
      continue;
    }
    byUnit.set(entry.unit_key, {
      unit_key: entry.unit_key,
      office_type_ids: entry.office_type_ids,
      name: entry.name,
      site: entry.site,
      platform: entry.platform,
      pages: entry.pages,
      found_via: entry.found_via,
      read_on: entry.read_on,
      terms: entry.terms,
    });
  }
  return [...byUnit.values()].sort((a, b) => byString(a.unit_key, b.unit_key));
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

type TemplatePlacement = {
  readonly sites: CrawlSite[];
  readonly placed: number;
  readonly screened: number;
  readonly excluded: number;
  readonly unplaced: number;
};

/**
 * The state's template pages placed on its sites (PIPE-templates, D-945). A page on an excluded or
 * refused host, or whose URL a registry page could not hold, is left out; a page on a host no
 * `data/sources.yaml` entry lists is placed and counted, and the daily crawl screens that host's
 * terms before it requests it (D-331 rule 6). Each page goes
 * to the site on its host, else to a site on its registrable domain (registry sites before units),
 * else to the state's first registry site in category order (its election authority where listed);
 * a page a site already names is not repeated. A state with no registry site places only the pages
 * on its sites' hosts and domains.
 */
export function placeTemplatePages(
  sites: readonly CrawlSite[],
  pages: readonly TemplatePage[],
  registers: Pick<InventoryRegisters, 'excludedHosts' | 'refusedHosts' | 'registeredHosts'>,
): TemplatePlacement {
  const ordered = [...sites].sort(precedence);
  const byHost = new Map<string, CrawlSite>();
  const byDomain = new Map<string, CrawlSite>();
  for (const site of ordered) {
    if (!byHost.has(site.host)) byHost.set(site.host, site);
    const domain = registrableDomain(site.host);
    if (!byDomain.has(domain)) byDomain.set(domain, site);
  }
  const lead =
    ordered.find((site) => site.category !== 'unit' && site.category !== 'governing_body') ?? null;
  const named = new Set(sites.flatMap((site) => site.pages.map((page) => page.url)));
  const added = new Map<string, WatchedPage[]>();
  let placed = 0;
  let screened = 0;
  let excluded = 0;
  let unplaced = 0;
  for (const page of pages) {
    const host = hostOf(page.url);
    if (
      registers.excludedHosts.has(host) ||
      registers.refusedHosts.has(host) ||
      !WatchedPageSchema.safeParse(page).success
    ) {
      excluded += 1;
      continue;
    }
    const site = byHost.get(host) ?? byDomain.get(registrableDomain(host)) ?? lead;
    if (site === null) {
      unplaced += 1;
      continue;
    }
    placed += 1;
    if (!(registers.registeredHosts?.has(host) ?? false)) screened += 1;
    if (named.has(page.url)) continue;
    const list = added.get(site.site_key) ?? [];
    list.push({ url: page.url, page_kind: page.page_kind });
    added.set(site.site_key, list);
  }
  return {
    sites: sites.map((site) => {
      const list = added.get(site.site_key);
      if (list === undefined) return site;
      return {
        ...site,
        template_pages: list.slice(0, TEMPLATE_PAGES_MAX).sort((a, b) => byString(a.url, b.url)),
      };
    }),
    placed,
    screened,
    excluded,
    unplaced,
  };
}

/**
 * The state's inventory from its stage 1 units and the registers: units without a website are not
 * listed; registry entries are listed in the inventory of their `state` (`US` entries only in
 * `US`); the state's governing bodies (`bodies`, discovered, with the verified entries in their
 * place) are listed as `governing_body` sites, each on its own site or merged into the site it
 * shares, never leading a unit or registry site; a site on an excluded or refused host is dropped;
 * entries on one site merge, the registry's category leading. Sorted by `site_key`, every row
 * validated.
 */
export function assembleInventory(
  state: string,
  units: readonly BJurisdiction[] | null,
  registers: InventoryRegisters,
  bodies: readonly GoverningBodyRow[] | null = null,
): { readonly sites: readonly CrawlSite[]; readonly counts: InventoryCounts } {
  const candidates: CrawlSite[] = [];
  const population = new Map<string, number | null>();
  if (state !== 'US') {
    for (const unit of units ?? []) {
      population.set(unit.source_key, unit.population);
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
  const governingBodies =
    state === 'US' ? [] : stateBodies(state, bodies ?? [], registers.governingBodies ?? []);
  for (const body of governingBodies) {
    candidates.push(bodySite(state, body, population.get(body.unit_key) ?? null, registers));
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
  const merged = [...groups.values()].map(mergeSites);
  const templates = placeTemplatePages(
    merged,
    registers.templatePages?.get(state) ?? [],
    registers,
  );
  const sites = templates.sites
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
      templatePages: templates.placed,
      templatePagesScreened: templates.screened,
      templatePagesExcluded: templates.excluded,
      templatePagesUnplaced: templates.unplaced,
      governingBodies: governingBodies.length,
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
 * Merges stored `s09-bodies` rows with verified discovered bodies (`discoveredBodiesForState`),
 * deduplicating cleanly by `unit_key` and page URL identity so stored bodies always take
 * precedence while supplementing missing units and missing member pages.
 */
export function mergeInventoryBodies(
  stored: readonly GoverningBodyRow[],
  discovered: readonly GoverningBodyRow[],
): readonly GoverningBodyRow[] {
  const byUnit = new Map<string, GoverningBodyRow>();
  for (const row of stored) {
    byUnit.set(row.unit_key, row);
  }
  for (const extra of discovered) {
    const existing = byUnit.get(extra.unit_key);
    if (existing === undefined) {
      byUnit.set(extra.unit_key, extra);
      continue;
    }
    const seenUrls = new Set(existing.pages.map((page) => siteIdentity(page.url)));
    const addedPages = extra.pages.filter((page) => {
      const id = siteIdentity(page.url);
      if (seenUrls.has(id)) return false;
      seenUrls.add(id);
      return true;
    });
    if (addedPages.length === 0 || existing.pages.length >= REGISTRY_PAGES_MAX) continue;
    byUnit.set(extra.unit_key, {
      ...existing,
      pages: [...existing.pages, ...addedPages].slice(0, REGISTRY_PAGES_MAX),
    });
  }
  return [...byUnit.values()].sort((a, b) => byString(a.unit_key, b.unit_key));
}

/**
 * Builds the state's inventory from stage 1's latest complete output, the latest complete output
 * of body discovery (none yet reads as no body) supplemented with verified discovered governing
 * bodies (`discoveredBodiesForState`) when enabled, and the registers, and writes it (a dry run's
 * bucket counts the write instead). Returns the counts; logs counts only.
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
  let bodies: readonly GoverningBodyRow[] | null =
    state === 'US' ? [] : await loadStoredBodies(ctx, state);
  if (state !== 'US' && loaded.includeDiscoveredBodies === true) {
    const excludedHosts = new Set<string>([
      ...loaded.excludedHosts,
      ...loaded.refusedHosts,
      ...(await loadExcludedDiscoveredHosts()),
    ]);
    const discovered = discoveredBodiesForState(state, { excludedHosts, readOn: ctx.today });
    if (discovered.length > 0) {
      bodies = mergeInventoryBodies(bodies ?? [], discovered);
    }
  }
  const { sites, counts } = assembleInventory(state, units, loaded, bodies);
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
    templatePages: counts.templatePages,
    templatePagesScreened: counts.templatePagesScreened,
    templatePagesLeftOut: counts.templatePagesExcluded + counts.templatePagesUnplaced,
    governingBodies: counts.governingBodies ?? 0,
  });
  return counts;
}
