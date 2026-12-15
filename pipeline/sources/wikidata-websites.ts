// Official websites (P856) of a state's government units on Wikidata, for website discovery
// (D-320): one SPARQL query a state, the item keyed to the Census unit by its FIPS place code
// (P774), its county FIPS code (P882) or its NCES district id (P2483).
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
 * The SPARQL text for the official websites of the items of the state `stateFips`: an item with a
 * P774 code of the state (written `SSPPPPP` or `SS-PPPPP`), a P882 code of the state or a P2483 id
 * of the state, and a P856 statement that is not deprecated.
 */
export function officialWebsitesQuery(stateFips: string): string {
  if (!STATE_FIPS.test(stateFips)) {
    throw new WikidataStateFipsError();
  }
  return [
    'SELECT ?item ?fips ?county ?nces ?site WHERE {',
    '  {',
    `    ?item wdt:${PLACE_FIPS_PROPERTY} ?rawFips . BIND(REPLACE(?rawFips, "-", "") AS ?fips)`,
    `    FILTER(REGEX(?fips, "^${stateFips}[0-9]{5}$"))`,
    '  } UNION {',
    `    ?item wdt:${COUNTY_FIPS_PROPERTY} ?county .`,
    `    FILTER(REGEX(?county, "^${stateFips}[0-9]{3}$"))`,
    '  } UNION {',
    `    ?item wdt:${NCES_DISTRICT_PROPERTY} ?nces .`,
    `    FILTER(REGEX(?nces, "^${stateFips}[0-9]{5}$"))`,
    '  }',
    `  ?item p:${OFFICIAL_WEBSITE_PROPERTY} ?siteStatement .`,
    `  ?siteStatement ps:${OFFICIAL_WEBSITE_PROPERTY} ?site ; wikibase:rank ?rank .`,
    '  FILTER(?rank != wikibase:DeprecatedRank)',
    '}',
  ].join('\n');
}

/** The request URL of one state's query. */
export function officialWebsitesUrl(stateFips: string): string {
  return `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(officialWebsitesQuery(stateFips))}`;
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

/**
 * The items of one state's SPARQL JSON answer, sorted by QID. An item with several official
 * websites names none of them and is dropped; so is an item with no well-formed code.
 */
export function parseOfficialWebsites(json: unknown): readonly OfficialWebsite[] {
  const parsed = SparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  const items = new Map<string, Item>();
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
 * The official websites of the state's items (one request through the fetcher's `api` class).
 * Throws WikidataStateFipsError on a bad state code and WikidataQueryError on a failed query.
 */
export async function officialWebsites(
  ctx: RunContext,
  stateFips: string,
): Promise<readonly OfficialWebsite[]> {
  const url = officialWebsitesUrl(stateFips);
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
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new WikidataQueryError('invalid_json');
  }
  return parseOfficialWebsites(json);
}
