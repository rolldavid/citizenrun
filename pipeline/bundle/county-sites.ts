// The .gov name registered to the county each unit lies in (B-jurisdictions `county_gov_site`, D-1140):
// the register names the county, the Census listing gives the county's FIPS code, and every unit of
// the listing with that code gets the name. The bundle carries it, so the loader proves a contact by
// the same site as the writer. `parent_key` says which county a unit belongs to and stays as it is.
import type { BJurisdiction } from '@citizenrun/shared';
import { countyDomains } from '../crawl/unit-domains.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { LISTING_DATASET, PARSED_LISTING_FILE, readParsedListing } from '../sources/census-gus.ts';
import { storedUnitDomains } from '../sources/dotgov.ts';
import type { DotgovRow } from '../sources/dotgov.ts';

/** A register older than this proves nothing. A late refresh must not take contacts down. */
const REGISTER_MAX_AGE_DAYS = 366;

const CENSUS_KEY = 'census:';

/** Each unit's county as `<state FIPS><county FIPS>`, by the unit's Census id. */
async function countyCodes(
  ctx: RunContext,
  editions: ReadonlySet<string>,
): Promise<ReadonlyMap<string, string>> {
  const codes = new Map<string, string>();
  for (const edition of [...editions].sort()) {
    const key = bucketKeys.dataset(LISTING_DATASET, edition, PARSED_LISTING_FILE);
    if ((await ctx.bucket.head(key)) === null) continue;
    for await (const row of readParsedListing(ctx, edition)) {
      if (row.fips_county !== null) codes.set(row.pid6, `${row.fips_state}${row.fips_county}`);
    }
  }
  return codes;
}

/** The name of each county code; none for a code that two counties share. */
export function countySites(
  jurisdictions: readonly BJurisdiction[],
  codes: ReadonlyMap<string, string>,
  rows: readonly DotgovRow[],
): Map<string, string> {
  const sites = new Map<string, string | null>();
  const counties = jurisdictions.filter((unit) => unit.kind === 'county');
  for (const state of new Set(counties.map((county) => county.state))) {
    const names = countyDomains(state, counties, rows);
    for (const county of counties) {
      if (county.state !== state) continue;
      const code = codeOf(county, codes);
      if (code === undefined) continue;
      sites.set(code, sites.has(code) ? null : (names.get(county.source_key) ?? null));
    }
  }
  return new Map([...sites].filter((entry): entry is [string, string] => entry[1] !== null));
}

function codeOf(
  unit: Pick<BJurisdiction, 'source_key'>,
  codes: ReadonlyMap<string, string>,
): string | undefined {
  return unit.source_key.startsWith(CENSUS_KEY)
    ? codes.get(unit.source_key.slice(CENSUS_KEY.length))
    : undefined;
}

/** `jurisdictions`, each with its `county_gov_site`: null when its county has no registered name. */
export async function withCountySites(
  ctx: RunContext,
  jurisdictions: readonly BJurisdiction[],
  editions: ReadonlySet<string>,
): Promise<BJurisdiction[]> {
  const register = await storedUnitDomains(ctx, REGISTER_MAX_AGE_DAYS);
  if (register === null) ctx.log.warn('bundle.county_sites_no_register');
  const codes = register === null ? new Map<string, string>() : await countyCodes(ctx, editions);
  if (register !== null && codes.size === 0) ctx.log.warn('bundle.county_sites_no_listing');
  const sites = countySites(jurisdictions, codes, register?.rows ?? []);
  let units = 0;
  const out = jurisdictions.map((unit) => {
    const domain = sites.get(codeOf(unit, codes) ?? '');
    if (domain !== undefined) units += 1;
    return { ...unit, county_gov_site: domain === undefined ? null : `https://${domain}/` };
  });
  ctx.log.info('bundle.county_sites', { counties: sites.size, units });
  return out;
}
