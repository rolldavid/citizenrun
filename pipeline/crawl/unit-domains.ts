// A registry match is a route to test. Only the government's own page can
// establish body ownership, terms, office identity and service.
import type { BJurisdiction } from '@citizenrun/shared';
import { normalizeLocalAbbreviations } from '../crawlers/website-confirm.ts';
import type { DotgovRow } from '../sources/dotgov.ts';

type Unit = Pick<
  BJurisdiction,
  'source_key' | 'state' | 'name' | 'kind' | 'website' | 'census_id' | 'census_active'
>;
const family = (kind: Unit['kind']) => {
  switch (kind) {
    case 'city':
    case 'township':
      return 'City';
    case 'county':
      return 'County';
    case 'school_district':
      return 'School District';
    case 'special_district':
      return 'Special District';
    case 'nation':
    case 'state':
    case 'party':
    case 'coop':
      return null;
  }
};

const COUNTY_DISTRICT_FOLLOW =
  /\bco (?=(?:school|water|fire|conservation|soil|hospital|health|library|park|transit|sanitary|sewer|drainage|utility|public|authority|commission|board|service|district)\b)/gu;

// Move one legal designator from the front of the name to its Census
// position. Do not erase embedded names (e.g. Kansas City), district numbers,
// direction, or a city/town/village distinction within a county.
function key(type: string, name: string) {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/#(?=\d)/gu, ' ')
    .replace(/[.'’]/gu, '')
    .replace(/[-,]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!/^[a-z0-9 ]+$/u.test(cleaned)) return null;
  let value = normalizeLocalAbbreviations(cleaned).replace(COUNTY_DISTRICT_FOLLOW, 'county ');
  if (type === 'County')
    value = value
      .replace(/\bco\b/gu, 'county')
      .replace(/\s+/gu, ' ')
      .trim();
  if (type === 'School District' || type === 'Special District') {
    return value.length >= 8 && value.includes(' ') ? type + ':' + value : null;
  }
  if (type === 'City') {
    const charterFront = /^(?:the )?charter (township) of (.+)$/u.exec(value);
    const charterEnd = /^(.+) charter (township)$/u.exec(value);
    const charterPlace = charterFront?.[2] ?? charterEnd?.[1];
    if (charterPlace && /[a-z]{3}/u.test(charterPlace)) return type + ':township:' + charterPlace;
    const villageFront = /^(?:the )?incorporated (village) of (.+)$/u.exec(value);
    const villageEnd = /^(.+) incorporated (village)$/u.exec(value);
    const villagePlace = villageFront?.[2] ?? villageEnd?.[1];
    if (villagePlace && /[a-z]{3}/u.test(villagePlace)) return type + ':village:' + villagePlace;
  }
  const edge =
    type === 'County' ? 'county|parish|borough' : 'city|village|township|town|borough|municipality';
  const front = new RegExp('^(?:the )?(' + edge + ') of (.+)$', 'u').exec(value);
  const end = new RegExp('^(.+) (' + edge + ')$', 'u').exec(value);
  const unit = front?.[1] ?? end?.[2],
    place = front?.[2] ?? end?.[1];
  if (!unit || !place || !/[a-z]{3}/u.test(place)) return null;
  return type + ':' + unit + ':' + place;
}

function claim(m: Map<string, string | null>, id: string, value: string) {
  m.set(id, m.has(id) ? null : value);
}

const GOV_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.gov$/u;

/**
 * The `.gov` name registered to each county of `state`, by the county's key. The registered
 * organization has to name one county and no other. A county with several names gets the one its
 * website on file uses, and none when that does not decide.
 */
export function countyDomains(
  state: string,
  jurisdictions: readonly Pick<Unit, 'source_key' | 'state' | 'name' | 'kind' | 'website'>[],
  rows: readonly DotgovRow[],
): Map<string, string> {
  const byName = new Map<string, string | null>();
  const websites = new Map<string, string | null>();
  for (const county of jurisdictions) {
    if (county.state !== state || county.kind !== 'county') continue;
    websites.set(county.source_key, county.website);
    const id = key('County', county.name);
    if (id !== null) claim(byName, id, county.source_key);
  }
  const owners = new Map<string, string | null>();
  for (const row of rows) {
    if (!GOV_NAME.test(row.domain)) continue;
    const isCounty = row.domainType === 'County' && row.state === state;
    const id = isCounty ? key('County', row.organization) : null;
    const owner = id === null ? undefined : (byName.get(id) ?? undefined);
    // A name listed twice says nothing for sure.
    owners.set(row.domain, owners.has(row.domain) ? null : (owner ?? null));
  }
  const names = new Map<string, string[]>();
  for (const [domain, owner] of owners) {
    if (owner !== null) names.set(owner, [...(names.get(owner) ?? []), domain]);
  }
  const found = new Map<string, string>();
  for (const [county, domains] of names) {
    const website = websites.get(county) ?? null;
    const host = website === null ? null : new URL(website).hostname.toLowerCase();
    const [only] =
      domains.length === 1
        ? domains
        : domains.filter((domain) => host === domain || host?.endsWith(`.${domain}`) === true);
    if (only !== undefined) found.set(county, only);
  }
  return found;
}

export function unitDomains(
  state: string,
  jurisdictions: readonly Unit[],
  rows: readonly DotgovRow[],
) {
  const byName = new Map<string, string | null>();
  const domains = new Map<string, string | null>();
  const taken = new Map<string, string | null>();
  const available = new Set<string>();
  for (const j of jurisdictions) {
    if (j.website) {
      const domain = new URL(j.website).hostname.split('.').slice(-2).join('.');
      claim(taken, domain, j.source_key);
    }
    const type = family(j.kind);
    if (j.state !== state || !type) continue;
    const id = key(type, j.name);
    if (!id) continue;
    // Inactive namesakes and sites already identified for other units
    // participate in collision checks, but never get an extra visit.
    claim(byName, id, j.source_key);
    if (
      j.census_active &&
      j.census_id !== null &&
      /^\d{6}$/u.test(j.census_id) &&
      j.source_key === 'census:' + j.census_id
    )
      available.add(j.source_key);
  }
  for (const row of rows) {
    if (domains.has(row.domain)) {
      domains.set(row.domain, null);
      continue;
    }
    const id = key(row.domainType, row.organization);
    const owner = id && row.state === state ? byName.get(id) : null;
    domains.set(row.domain, owner ?? null);
  }
  const matched = new Map<string, string | null>();
  for (const [domain, owner] of domains) {
    if (owner) claim(matched, owner, domain);
  }
  const routes = new Map<string, string>();
  for (const [owner, domain] of matched) {
    if (!domain || !available.has(owner) || taken.has(domain) || !GOV_NAME.test(domain)) continue;
    routes.set(owner, 'https://' + domain + '/');
  }
  return routes;
}
