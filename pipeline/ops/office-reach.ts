// Counts source leads only. A shared site or county area never identifies a seat or a person.
import { readInventory } from '../crawl/inventory.ts';
import type { CrawlSite } from '../crawl/inventory.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { LISTING_DATASET, readParsedListing } from '../sources/census-gus.ts';

type Place = { state: string; kind: string; census_id: string | null };
type Gap = { unit: string; closing: string | null };
type Site = Pick<CrawlSite, 'site_key' | 'also' | 'state' | 'pages'>;
export function inventoryReach(state: string, due: ReadonlySet<string>, sites: readonly Site[]) {
  const indexed = new Set<string>(),
    roster = new Set<string>(),
    bodies = new Set<string>();
  for (const site of sites) {
    if (site.state !== state) throw new Error('Crawl inventory scope mismatch');
    const watched = site.pages.some((p) => p.page_kind === 'roster');
    for (const key of [site.site_key, ...site.also]) {
      const unit = key.replace(/^governing_body:/, '');
      indexed.add(unit);
      if (!due.has(unit)) continue;
      if (key !== unit) bodies.add(unit);
      if (watched) roster.add(unit);
    }
  }
  const missing = [...due].filter((u) => !indexed.has(u));
  return { indexed, missing, roster: roster.size, bodies: bodies.size };
}

export function countyLeads(
  places: ReadonlyMap<string, Place>,
  reach: ReadonlyMap<string, ReturnType<typeof inventoryReach>>,
  areas: ReadonlyMap<string, string | null>,
) {
  // Count all county candidates before checking for a website. An ambiguous area stays open.
  const counties = new Map<string, string | null>();
  for (const [unit, place] of places) {
    if (place.kind !== 'county' || !place.census_id) continue;
    const area = areas.get(place.state + ':' + place.census_id);
    if (area) counties.set(area, counties.has(area) ? null : unit);
  }
  const counts = new Map<string, number>();
  for (const [state, inventory] of reach) {
    for (const unit of inventory.missing) {
      const place = places.get(unit);
      if (place?.state !== state || place.kind === 'county' || !place.census_id) continue;
      const area = areas.get(state + ':' + place.census_id);
      if (!area) continue;
      const county = counties.get(area);
      if (!county || !inventory.indexed.has(county) || places.get(county)?.state !== state)
        continue;
      counts.set(area, (counts.get(area) ?? 0) + 1);
    }
  }
  return [...counts].sort(([a, x], [b, y]) => y - x || a.localeCompare(b));
}

export async function reachReport(
  ctx: RunContext,
  gaps: ReadonlyMap<string, ReadonlyMap<string, Gap>>,
  places: ReadonlyMap<string, Place>,
): Promise<string> {
  const lines = [
    '### Local source reach',
    '',
    'Distinct jurisdictions with a gap and a filing close through day 60, before the priority cap. Site, body and roster counts overlap. A roster flag means a linked site watches a roster page. Inventory is separate from a successful fetch or an identified holder.',
    '',
    '| State | Due | Site | Body | Roster flag | No site |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  const reach = new Map<string, ReturnType<typeof inventoryReach>>();
  const editions = new Map<string, string>();
  const missing: string[] = [];
  for (const { code } of PIPELINE_STATES) {
    const due = new Set(
      [...(gaps.get(code)?.values() ?? [])].filter((g) => g.closing !== null).map((g) => g.unit),
    );
    if (!due.size) continue;
    let info;
    try {
      const inventory = await readInventory(ctx.bucket, code);
      if (inventory) info = inventoryReach(code, due, inventory);
    } catch {
      // An unavailable inventory must not turn into a count of absent websites.
    }
    if (!info) {
      lines.push(
        '| ' + code + ' | ' + String(due.size) + ' | unknown | unknown | unknown | unknown |',
      );
      continue;
    }
    reach.set(code, info);
    lines.push(
      '| ' +
        [
          code,
          due.size,
          due.size - info.missing.length,
          info.bodies,
          info.roster,
          info.missing.length,
        ].join(' | ') +
        ' |',
    );
    if (!info.missing.length) continue;
    try {
      const meta = await readStageMeta(ctx.bucket, 's01-base', code);
      const edition = meta?.datasets[LISTING_DATASET]?.edition;
      if (edition) editions.set(code, edition);
      else missing.push(code);
    } catch {
      missing.push(code);
    }
  }
  const areas = new Map<string, string | null>();
  const fips = new Map(PIPELINE_STATES.map((s) => [s.code, s.fips]));
  for (const edition of new Set(editions.values())) {
    const batch = new Map<string, string | null>();
    try {
      for await (const row of readParsedListing(ctx, edition)) {
        const state = row.state;
        if (
          !state ||
          editions.get(state) !== edition ||
          !row.active ||
          fips.get(state) !== row.fips_state
        )
          continue;
        const key = state + ':' + row.pid6;
        const county = row.fips_county;
        batch.set(
          key,
          batch.has(key) || !county || county === '000' || county === '999'
            ? null
            : row.fips_state + county,
        );
      }
      for (const [key, value] of batch) areas.set(key, value);
    } catch {
      for (const [code, which] of editions) if (which === edition) missing.push(code);
    }
  }
  const leads = countyLeads(places, reach, areas);
  lines.push(
    '',
    'County directory leads for ' +
      String(leads.reduce((sum, [, n]) => sum + n, 0)) +
      ' jurisdictions without a site across ' +
      String(leads.length) +
      ' county areas. These are research leads only. County geography cannot establish an election authority or district boundary.',
  );
  if (missing.length)
    lines.push('', 'County lookup unavailable for ' + missing.sort().join(', ') + '.');
  if (leads.length)
    lines.push(
      '',
      '| County area FIPS | Jurisdictions |',
      '|---|---:|',
      ...leads.map(([key, count]) => '| ' + key + ' | ' + String(count) + ' |'),
    );
  return lines.join('\n');
}
