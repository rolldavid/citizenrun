// Official websites (P856) of US government units on Wikidata, fetched as three fast national
// SPARQL queries (P774 place FIPS, P882 county FIPS, P2483 NCES district id) and partitioned by
// state in TypeScript to avoid slow per-state UNION/REGEX scans.
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { WIKIDATA_SPARQL, WikidataQueryError } from './wikidata.ts';
import {
  COUNTY_FIPS_PROPERTY,
  PLACE_FIPS_PROPERTY,
  WikidataStateFipsError,
} from './wikidata-local.ts';

export { WikidataQueryError, WikidataStateFipsError };

export const SOURCE_IDS = ['wikidata-websites'] as const;

/** The official website property. */
export const OFFICIAL_WEBSITE_PROPERTY = 'P856';
/** The NCES school district id: the state's two digits and five more. */
export const NCES_DISTRICT_PROPERTY = 'P2483';

/** The three national code queries that feed official website discovery. */
export const OFFICIAL_WEBSITE_QUERY_KINDS = ['place', 'county', 'nces'] as const;
export type OfficialWebsiteQueryKind = (typeof OFFICIAL_WEBSITE_QUERY_KINDS)[number];

/** One item with exactly one official website and the codes that key it to a unit. */
export type OfficialWebsite = {
  readonly qid: string;
  readonly site: string;
  /** FIPS 55-3 place codes, seven digits. */
  readonly fips: readonly string[];
  /** FIPS 6-4 county codes, five digits. */
  readonly county: readonly string[];
  /** NCES district ids, seven digits. */
  readonly nces: readonly string[];
};

const STATE_FIPS = /^\d{2}$/;
const ENTITY = /^https?:\/\/www\.wikidata\.org\/entity\/(Q\d+)$/;
const SEVEN = /^\d{7}$/;
const FIVE = /^\d{5}$/;

/**
 * The national SPARQL query for one code family (`place` = P774, `county` = P882, `nces` = P2483)
 * joined with a non-deprecated P856 official website statement.
 */
export function nationalOfficialWebsitesQuery(kind: OfficialWebsiteQueryKind): string {
  const [codeVar, property] =
    kind === 'place'
      ? ['?fips', PLACE_FIPS_PROPERTY]
      : kind === 'county'
        ? ['?county', COUNTY_FIPS_PROPERTY]
        : ['?nces', NCES_DISTRICT_PROPERTY];
  return [
    `SELECT ?item ${codeVar} ?site WHERE {`,
    `  ?item wdt:${property} ${codeVar} .`,
    `  ?item p:${OFFICIAL_WEBSITE_PROPERTY} ?siteStatement .`,
    `  ?siteStatement ps:${OFFICIAL_WEBSITE_PROPERTY} ?site ; wikibase:rank ?rank .`,
    '  FILTER(?rank != wikibase:DeprecatedRank)',
    '}',
  ].join('\n');
}

/** The request URL of one national code-family query. */
export function nationalOfficialWebsitesUrl(kind: OfficialWebsiteQueryKind): string {
  return `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(nationalOfficialWebsitesQuery(kind))}`;
}

const BindingValue = z.object({ value: z.string() });
const SparqlSchema = z.object({
  results: z.object({
    bindings: z.array(
      z.object({
        item: BindingValue.optional(),
        fips: BindingValue.optional(),
        county: BindingValue.optional(),
        nces: BindingValue.optional(),
        site: BindingValue.optional(),
      }),
    ),
  }),
});

type Item = {
  sites: Set<string>;
  fips: Set<string>;
  county: Set<string>;
  nces: Set<string>;
};

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function accumulateBindings(items: Map<string, Item>, json: unknown): void {
  const parsed = SparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  for (const binding of parsed.data.results.bindings) {
    const qid = ENTITY.exec(binding.item?.value ?? '')?.[1];
    const site = binding.site?.value.trim() ?? '';
    if (qid === undefined || site === '') continue;
    const item = items.get(qid) ?? {
      sites: new Set<string>(),
      fips: new Set<string>(),
      county: new Set<string>(),
      nces: new Set<string>(),
    };
    item.sites.add(site);
    const fips = binding.fips?.value.replace(/-/g, '') ?? '';
    if (SEVEN.test(fips)) item.fips.add(fips);
    const county = binding.county?.value ?? '';
    if (FIVE.test(county)) item.county.add(county);
    const nces = binding.nces?.value ?? '';
    if (SEVEN.test(nces)) item.nces.add(nces);
    items.set(qid, item);
  }
}

function finalizeItems(items: ReadonlyMap<string, Item>): readonly OfficialWebsite[] {
  const out: OfficialWebsite[] = [];
  for (const [qid, item] of items) {
    const [site] = [...item.sites];
    if (item.sites.size !== 1 || site === undefined) continue;
    if (item.fips.size + item.county.size + item.nces.size === 0) continue;
    out.push({
      qid,
      site,
      fips: [...item.fips].sort(byText),
      county: [...item.county].sort(byText),
      nces: [...item.nces].sort(byText),
    });
  }
  return out.sort((a, b) => byText(a.qid, b.qid));
}

/**
 * The items of one SPARQL JSON answer, sorted by QID. An item with several official
 * websites names none of them and is dropped; so is an item with no well-formed code.
 */
export function parseOfficialWebsites(json: unknown): readonly OfficialWebsite[] {
  const items = new Map<string, Item>();
  accumulateBindings(items, json);
  return finalizeItems(items);
}

/**
 * Merges multiple SPARQL JSON answers (e.g., the three national P774, P882 and P2483 queries) into
 * unified items sorted by QID before applying the single-website rule.
 */
export function mergeOfficialWebsiteResponses(
  responses: readonly unknown[],
): readonly OfficialWebsite[] {
  const items = new Map<string, Item>();
  for (const json of responses) {
    accumulateBindings(items, json);
  }
  return finalizeItems(items);
}

/**
 * Partitions national official-website items by two-digit state FIPS code, retaining only each
 * state's codes on its partition's rows and keeping rows sorted by QID.
 */
export function partitionOfficialWebsitesByState(
  items: readonly OfficialWebsite[],
): ReadonlyMap<string, readonly OfficialWebsite[]> {
  const byState = new Map<string, OfficialWebsite[]>();
  for (const item of items) {
    const states = new Set<string>();
    for (const code of item.fips) states.add(code.slice(0, 2));
    for (const code of item.county) states.add(code.slice(0, 2));
    for (const code of item.nces) states.add(code.slice(0, 2));
    for (const state of states) {
      const fips = item.fips.filter((code) => code.startsWith(state));
      const county = item.county.filter((code) => code.startsWith(state));
      const nces = item.nces.filter((code) => code.startsWith(state));
      if (fips.length + county.length + nces.length === 0) continue;
      const list = byState.get(state) ?? [];
      list.push({ qid: item.qid, site: item.site, fips, county, nces });
      byState.set(state, list);
    }
  }
  for (const list of byState.values()) {
    list.sort((a, b) => byText(a.qid, b.qid));
  }
  return byState;
}

const nationalCache = new WeakMap<
  RunContext,
  Promise<ReadonlyMap<string, readonly OfficialWebsite[]>>
>();

async function fetchNationalJson(
  ctx: RunContext,
  kind: OfficialWebsiteQueryKind,
): Promise<unknown> {
  const url = nationalOfficialWebsitesUrl(kind);
  const result = await ctx.fetcher.fetch({
    url,
    class: 'api',
    headers: { Accept: 'application/sparql-results+json' },
  });
  if (result.kind !== 'ok') {
    throw new WikidataQueryError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new WikidataQueryError('not_cached');
  }
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new WikidataQueryError('invalid_json');
  }
}

async function loadNationalOfficialWebsites(
  ctx: RunContext,
): Promise<ReadonlyMap<string, readonly OfficialWebsite[]>> {
  let pending = nationalCache.get(ctx);
  if (pending === undefined) {
    pending = (async () => {
      const responses: unknown[] = [];
      for (const kind of OFFICIAL_WEBSITE_QUERY_KINDS) {
        responses.push(await fetchNationalJson(ctx, kind));
      }
      return partitionOfficialWebsitesByState(mergeOfficialWebsiteResponses(responses));
    })().catch((error: unknown) => {
      nationalCache.delete(ctx);
      throw error;
    });
    nationalCache.set(ctx, pending);
  }
  return pending;
}

/**
 * The official websites of the state's items, served from three national SPARQL queries (P774,
 * P882, P2483) partitioned by state FIPS in TypeScript. Throws WikidataStateFipsError on a bad
 * state code and WikidataQueryError on a failed query.
 */
export async function officialWebsites(
  ctx: RunContext,
  stateFips: string,
): Promise<readonly OfficialWebsite[]> {
  if (!STATE_FIPS.test(stateFips)) {
    throw new WikidataStateFipsError();
  }
  const byState = await loadNationalOfficialWebsites(ctx);
  return byState.get(stateFips) ?? [];
}
