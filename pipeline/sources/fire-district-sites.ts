// Offline USFA leads. Never fetch the federal archive for each state.
// Return only candidate sites. The normal discovery walk must still check
// the host budget, refusals, terms, home page, district identity and links.
import type { BJurisdiction } from '@citizenrun/shared';
import { IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import { forbiddenPlatformOf, personalMatch } from '../crawl/registry-schema.ts';
import { websiteRequestUrl } from '../crawlers/website-validate.ts';
import { loadSources, sourceHostRules } from '../lib/data-files.ts';
import { isForbiddenHost, isSharedStorageHost } from '../lib/fetch/hosts.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { fireDepartments, type FireDepartment } from './fire-district-register.ts';

export const SOURCE_IDS = ['usfa-fire-district-sites'] as const;

type Unit = Pick<
  BJurisdiction,
  'state' | 'kind' | 'census_active' | 'source_key' | 'name' | 'website'
>;
type Ref = Pick<OfficeRefRow, 'jurisdiction_key' | 'county_geoid' | 'district_key'>;

const key = (s: string) =>
  s
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim();
function district(s: string) {
  return key(s)
    .replace(/\bDIST\b/g, 'DISTRICT')
    .replace(/\bPROT\b/g, 'PROTECTION')
    .replace(/\bNO (\d+)\b/g, '$1');
}
const host = (s: string) =>
  URL.parse(s)
    ?.hostname.replace(/^www\./, '')
    .replace(/\.$/, '') ?? '';

function homepage(raw: string) {
  if (
    !/^(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9-]{1,61}\.(?:gov|org|com|net|(?:[a-z]{2}\.)?us)\/?$/i.test(
      raw,
    )
  )
    return null;
  const site = websiteRequestUrl(raw)?.replace(/^http:/, 'https:');
  if (!site || !SafeUrlSchema.safeParse(site).success || personalMatch(site)) return null;
  const name = host(site);
  if (
    !name ||
    /^(?:facebook|instagram|social|twitter|x|google|linkedin|youtube|wixsite|wordpress|weebly|godaddy|example|tiktok|flickr|bitly)\./i.test(
      name,
    ) ||
    forbiddenPlatformOf(name) ||
    isSharedStorageHost(name) ||
    isForbiddenHost(name, { forbiddenHosts: [], resultsHosts: [], keyedApis: [] })
  )
    return null;
  return site;
}

export function fireDistrictSites(
  state: string,
  units: readonly Unit[],
  refs: readonly Ref[],
  today: string,
  blocked: (hostname: string) => boolean,
  register: readonly FireDepartment[] = fireDepartments,
): { unitKey: string; site: string }[] {
  const selected = register.filter((r) => r[0] === state);
  if (
    !selected.length ||
    !IsoDateSchema.safeParse(today).success ||
    today < '2026-12-21' ||
    today >= '2027-06-01' ||
    !Number.isFinite(Date.parse(today)) ||
    new Date(today).toISOString().slice(0, 10) !== today
  )
    return [];
  const byKey = new Map<string, Unit | null>(),
    knownHosts = new Set<string>();
  for (const u of units) {
    if (u.website) {
      // A different public entity using a subdomain rules out the parent home.
      const names = host(u.website).split('.');
      for (let i = 0; i < names.length - 1; i++) knownHosts.add(names.slice(i).join('.'));
    }
    if (u.state === state) byKey.set(u.source_key, byKey.has(u.source_key) ? null : u);
  }
  const countyByUnit = new Map<string, string | null>();
  const counties = new Map<string, string | null>();
  for (const ref of refs) {
    const k = ref.jurisdiction_key,
      u = byKey.get(k),
      geo = ref.county_geoid;
    if (!u) continue;
    if (
      u.kind === 'county' &&
      u.census_active &&
      geo &&
      ref.district_key === 'tiger:county:' + geo
    ) {
      counties.set(geo, countyConflict(counties, geo, k) ? null : k);
    } else if (u.kind === 'special_district') {
      const f = geo && ref.district_key === 'county_approx:' + k ? geo : null;
      countyByUnit.set(k, f && !countyConflict(countyByUnit, k, f) ? f : null);
    }
  }
  const nameCounts = new Map<string, number>();
  for (const [k, geo] of countyByUnit) {
    const u = byKey.get(k);
    if (!u || !geo) continue;
    const id = geo + '|' + district(u.name);
    nameCounts.set(id, (nameCounts.get(id) ?? 0) + 1);
  }
  const duplicate = new Set<string>(),
    seen = new Set<string>();
  for (const r of register) {
    const identity = host(websiteRequestUrl(r[6]) ?? '');
    if (seen.has(identity)) duplicate.add(identity);
    seen.add(identity);
  }
  const output: { unitKey: string; site: string }[] = [];
  for (const [st, pid, geo, id, label, county, raw] of selected) {
    const unitKey = 'census:' + pid,
      u = byKey.get(unitKey),
      c = byKey.get(counties.get(geo) ?? '');
    if (
      !u ||
      u.kind !== 'special_district' ||
      u.census_active !== true ||
      u.website !== null ||
      !/^\d{6}$/.test(pid) ||
      !/^\d{5}$/.test(geo) ||
      !/^[a-z0-9]{1,5}$/i.test(id) ||
      countyByUnit.get(unitKey) !== geo ||
      !c ||
      key(c.name) !== county + ' COUNTY' ||
      nameCounts.get(geo + '|' + district(label)) !== 1 ||
      !/^[A-Za-z .0-9'-]+$/.test(u.name) ||
      !/\bFIRE\b.*\bDISTRICT\b/.test(district(label)) ||
      district(u.name) !== district(label) ||
      selected.filter((r) => r[0] === st && (r[1] === pid || r[3] === id)).length !== 1
    )
      continue;
    const site = homepage(raw);
    if (!site) continue;
    const h = host(site);
    if (duplicate.has(h) || knownHosts.has(h) || blocked(h) || blocked('www.' + h)) continue;
    output.push({ unitKey, site });
  }
  return output;
}

function countyConflict(map: ReadonlyMap<string, string | null>, key: string, value: string) {
  return map.has(key) && map.get(key) !== value;
}

// The stage fetcher interface exposes requests only. Use the same offline
// policy rules before admitting a new candidate to the discovery queue.
export async function registeredFireDistrictSites(
  state: string,
  units: readonly Unit[],
  refs: readonly Ref[],
  today: string,
) {
  if (!fireDepartments.some(([st]) => st === state)) return [];
  const rules = sourceHostRules(await loadSources());
  return fireDistrictSites(state, units, refs, today, (name) => isForbiddenHost(name, rules));
}
