// Website discovery for units whose listing row names no web address (PIPE-base-load step 10,
// D-320): a candidate from the CISA .gov registry, then from the official website (P856) of the
// unit's Wikidata item, kept only when it validates as a listed address does and its home page
// names the unit. A search engine, a directory or a guessed domain is never a source.
import type { FieldMetaRow } from '@citizenrun/shared';
import {
  canonicalDistrictKey,
  evaluateSiteIdentity,
  namesUnit,
  normalizeLocalAbbreviations,
  unitNameKey,
} from '../../crawlers/website-confirm.ts';
import type { SiteIdentityUnitKind } from '../../crawlers/website-confirm.ts';
import { websiteRequestUrl } from '../../crawlers/website-validate.ts';
import type { WebsiteVerdict } from '../../crawlers/website-validate.ts';
import {
  ipedsAlternateNamesForEntry,
  ipedsAlternateNamesForUnit,
  ipedsWebsiteMeta,
  type IpedsCollegeBoardEntry,
} from '../../lib/ipeds-college-boards.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  joinCollegeBoardsToIpeds,
  loadIpedsDirectory,
  type CollegeBoardJoinUnit,
  type IpedsInstitution,
} from '../../sources/ipeds-hd.ts';
import {
  CIVICPATCH_SOURCE_URL,
  isOfficialPlaceHost,
  type CivicPatchWebsiteCandidate,
} from '../../sources/civicpatch.ts';
import type { DotgovRow } from '../../sources/dotgov.ts';
import type { OfficialWebsite } from '../../sources/wikidata-websites.ts';
import type { UnitKind } from './listing.ts';

export const DISCOVERY_COUNTERS = [
  'website_discovered:dotgov',
  'website_discovered:wikidata',
  'website_discovered:civicpatch',
  'website_discovered:ipeds',
  'website_discovery_unconfirmed',
] as const;
export type DiscoveryCounter = (typeof DISCOVERY_COUNTERS)[number];

/** Units whose candidates are checked at once; each host keeps its own pace in the fetcher. */
const DISCOVERY_CONCURRENCY = 8;
/** The longest official website a Wikidata candidate may give; a longer value is not a home page. */
const SITE_MAX = 500;

/** The TIGER feature a unit owns, by its layer and GEOID. */
export type UnitFeature = { readonly layer: string; readonly geoid: string };

export type DiscoveryUnit = {
  readonly pid6: string;
  /** The jurisdiction's name, which the name key and the home page check read. */
  readonly name: string;
  /** The unit's Census kind when known; used to prevent cross-type registry collisions. */
  readonly kind?: UnitKind;
  /** The TIGER feature the unit owns, or null (special districts, unmatched units). */
  readonly feature: UnitFeature | null;
  /**
   * True when the listing row, `data/unit-overrides.yaml` or, for a school unit, the NCES
   * directory gives a web address: never discovered.
   */
  readonly listed: boolean;
  /** Optional in-memory place/ZIP evidence for strict site confirmation; never persisted or logged. */
  readonly city?: string | null;
  readonly county?: string | null;
  readonly zip?: string | null;
  readonly address1?: string | null;
  readonly address2?: string | null;
};

export type DiscoveredSite = { readonly url: string; readonly meta: FieldMetaRow };

export type DiscoveryInput = {
  readonly state: string;
  /** Every unit of the state: the name key must match exactly one of them. */
  readonly units: readonly DiscoveryUnit[];
  /** The registry's local rows and the file's URL; null when no edition could be read. */
  readonly dotgov: { readonly sourceUrl: string; readonly rows: readonly DotgovRow[] } | null;
  /** The state's items with one official website; null when the query failed. */
  readonly wikidata: readonly OfficialWebsite[] | null;
  /** Verified CivicPatch website candidates for local governments; optional. */
  readonly civicpatch?: readonly CivicPatchWebsiteCandidate[] | null;
  /** Verified NCES IPEDS HD2024 college board website and alternate-name entries; optional. */
  readonly ipeds?: readonly IpedsCollegeBoardEntry[] | null;
  /** Optional set of county names in `state`, used to reject wrong-county candidate sites. */
  readonly stateCounties?: ReadonlySet<string>;
  /** Validates a candidate exactly as a listed address (PIPE-base-load step 10). */
  readonly validate: (address: string) => Promise<WebsiteVerdict>;
  /** The home page body the validation of `address` fetched, or null when it cannot be read. */
  readonly fetchHome: (address: string) => Promise<string | null>;
  /** The website of the state's last good output, kept when discovery reaches no verdict. */
  readonly previous: (pid6: string) => DiscoveredSite | null;
  readonly checkedAt: string;
  readonly count: (counter: DiscoveryCounter) => void;
};

type Candidate = {
  readonly address: string;
  readonly source: 'dotgov' | 'wikidata' | 'civicpatch' | 'ipeds';
  readonly requireStrictIdentity?: boolean;
  readonly meta: (checkedAt: string) => FieldMetaRow;
};

/** The Wikidata code that keys a unit's item: P774 for a place, consolidated city or county subdivision, P882 for a county, P2483 for a school district. */
export function wikidataCode(
  feature: UnitFeature | null,
): { readonly property: 'fips' | 'county' | 'nces'; readonly code: string } | null {
  if (feature === null) return null;
  const { layer, geoid } = feature;
  switch (layer) {
    case 'county':
      return /^\d{5}$/.test(geoid) ? { property: 'county', code: geoid } : null;
    case 'place':
    case 'concity':
      return /^\d{7}$/.test(geoid) ? { property: 'fips', code: geoid } : null;
    case 'cousub':
      // A county subdivision's GEOID is state, county and subdivision; FIPS 55 drops the county.
      return /^\d{10}$/.test(geoid)
        ? { property: 'fips', code: `${geoid.slice(0, 2)}${geoid.slice(5)}` }
        : null;
    case 'unsd':
    case 'elsd':
    case 'scsd':
      return /^\d{7}$/.test(geoid) ? { property: 'nces', code: geoid } : null;
    default:
      return null;
  }
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

type DomainFamily = 'County' | 'City' | 'School District' | 'Special District';

type UnitDesignator =
  | 'county'
  | 'parish'
  | 'borough'
  | 'city'
  | 'town'
  | 'village'
  | 'township'
  | 'municipality'
  | 'plantation';

const COUNTY_FRONT = /^(?:the )?(?:city and )?(county|parish|borough) of (.+)$/u;
const COUNTY_END = /^(.+) (county|parish|borough)(?: of)?$/u;
const CITY_CHARTER_FRONT = /^(?:the )?charter (township) of (.+)$/u;
const CITY_CHARTER_END = /^(.+) charter (township)(?: of)?$/u;
const CITY_INC_VILLAGE_FRONT = /^(?:the )?incorporated (village) of (.+)$/u;
const CITY_INC_VILLAGE_END = /^(.+) incorporated (village)(?: of)?$/u;
const CITY_FRONT =
  /^(?:the )?(city|town|village|township|borough|municipality|plantation) of (.+)$/u;
const CITY_END = /^(.+) (city|town|village|township|borough|municipality|plantation)(?: of)?$/u;
const SCHOOL_NAME =
  /\b(?:school district|schools|unified school|consolidated school|school corporation|board of education|isd|usd|cusd|ccsd|chsd|ufsd|hsd|esd|csd|sd)\b/u;
const COUNTY_DISTRICT_FOLLOW =
  /\bco (?=(?:school|water|fire|conservation|soil|hospital|health|library|park|transit|sanitary|sewer|drainage|utility|public|authority|commission|board|service|district)\b)/gu;

function normalizeLabel(name: string, family?: DomainFamily | null): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replace(/#(?=\d)/gu, ' ')
    .replace(/[.'’]/gu, '')
    .replace(/[-,/()]/gu, ' ')
    .replace(/[^a-z0-9 ]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  const withAbbrev = normalizeLocalAbbreviations(cleaned).replace(
    COUNTY_DISTRICT_FOLLOW,
    'county ',
  );
  return family === 'County'
    ? withAbbrev
        .replace(/\bco\b/gu, 'county')
        .replace(/\s+/gu, ' ')
        .trim()
    : withAbbrev;
}

function extractCountyDesignator(
  normalized: string,
): { readonly designator: UnitDesignator; readonly base: string } | null {
  const front = COUNTY_FRONT.exec(normalized);
  if (front !== null) {
    const designator = front[1] as UnitDesignator;
    const base = (front[2] ?? '').trim();
    return base !== '' && /[a-z0-9]/u.test(base) ? { designator, base } : null;
  }
  const end = COUNTY_END.exec(normalized);
  if (end !== null) {
    const base = (end[1] ?? '').trim();
    const designator = end[2] as UnitDesignator;
    return base !== '' && /[a-z0-9]/u.test(base) ? { designator, base } : null;
  }
  return null;
}

function extractCityDesignator(
  normalized: string,
): { readonly designator: UnitDesignator; readonly base: string } | null {
  for (const pattern of [CITY_CHARTER_FRONT, CITY_INC_VILLAGE_FRONT, CITY_FRONT]) {
    const front = pattern.exec(normalized);
    if (front !== null) {
      const designator = front[1] as UnitDesignator;
      const base = (front[2] ?? '').trim();
      return base !== '' && /[a-z0-9]/u.test(base) ? { designator, base } : null;
    }
  }
  for (const pattern of [CITY_CHARTER_END, CITY_INC_VILLAGE_END, CITY_END]) {
    const end = pattern.exec(normalized);
    if (end !== null) {
      const base = (end[1] ?? '').trim();
      const designator = end[2] as UnitDesignator;
      return base !== '' && /[a-z0-9]/u.test(base) ? { designator, base } : null;
    }
  }
  return null;
}

function dotgovFamily(domainType: string): DomainFamily | null {
  switch (domainType) {
    case 'County':
      return 'County';
    case 'City':
      return 'City';
    case 'School District':
      return 'School District';
    case 'Special District':
    case 'Independent Intercity':
      return 'Special District';
    default:
      return null;
  }
}

function unitFamily(unit: DiscoveryUnit, normalized: string): DomainFamily | null {
  if (unit.kind !== undefined) {
    switch (unit.kind) {
      case 'county':
        return 'County';
      case 'city':
      case 'township':
        return 'City';
      case 'school_district':
        return 'School District';
      case 'special_district':
        return 'Special District';
    }
  }
  switch (unit.feature?.layer) {
    case 'county':
      return 'County';
    case 'place':
    case 'concity':
    case 'cousub':
      return 'City';
    case 'unsd':
    case 'elsd':
    case 'scsd':
      return 'School District';
    case undefined:
      break;
  }
  const county = extractCountyDesignator(normalized);
  if (county !== null && county.designator !== 'borough') return 'County';
  const city = extractCityDesignator(normalized);
  if (city !== null && city.designator !== 'borough') return 'City';
  if (SCHOOL_NAME.test(normalized)) return 'School District';
  return null;
}

function typedIdentity(
  family: DomainFamily,
  name: string,
): {
  readonly typedKey: string | null;
  readonly districtKey: string | null;
  readonly designator: UnitDesignator | null;
} {
  const normalized = normalizeLabel(name, family);
  if (normalized === '') return { typedKey: null, districtKey: null, designator: null };
  if (family === 'County') {
    const parsed = extractCountyDesignator(normalized);
    return parsed === null
      ? { typedKey: null, districtKey: null, designator: null }
      : {
          typedKey: `${family}:${parsed.designator}:${parsed.base}`,
          districtKey: null,
          designator: parsed.designator,
        };
  }
  if (family === 'City') {
    const parsed = extractCityDesignator(normalized);
    return parsed === null
      ? { typedKey: null, districtKey: null, designator: null }
      : {
          typedKey: `${family}:${parsed.designator}:${parsed.base}`,
          districtKey: null,
          designator: parsed.designator,
        };
  }
  const canonical = canonicalDistrictKey(normalized);
  return {
    typedKey: `${family}:${normalized}`,
    districtKey: canonical === null ? null : `${family}:${canonical}`,
    designator: null,
  };
}

function designatorsConflict(a: UnitDesignator | null, b: UnitDesignator | null): boolean {
  return a !== null && b !== null && a !== b && a !== 'municipality' && b !== 'municipality';
}

/** Each unit's candidates in order: the registry's domains, then its item's website. */
function candidatesOf(input: DiscoveryInput): Map<string, Candidate[]> {
  const byTypedKey = new Map<string, string[]>();
  const byDistrictKey = new Map<string, string[]>();
  const byFamilyAndKey = new Map<string, string[]>();
  const byUnknownFamilyKey = new Map<string, string[]>();
  const unitDesignators = new Map<string, UnitDesignator | null>();
  for (const unit of input.units) {
    const normalized = normalizeLabel(unit.name);
    const family = unitFamily(unit, normalized);
    const identity =
      family === null
        ? { typedKey: null, districtKey: null, designator: null }
        : typedIdentity(family, unit.name);
    unitDesignators.set(unit.pid6, identity.designator);
    if (identity.typedKey !== null) pushTo(byTypedKey, identity.typedKey, unit.pid6);
    if (identity.districtKey !== null) pushTo(byDistrictKey, identity.districtKey, unit.pid6);
    const key = unitNameKey(unit.name);
    if (key !== '') {
      if (family !== null) pushTo(byFamilyAndKey, `${family}:${key}`, unit.pid6);
      else pushTo(byUnknownFamilyKey, key, unit.pid6);
    }
  }
  const wanted = new Set(input.units.filter((unit) => !unit.listed).map((unit) => unit.pid6));
  const out = new Map<string, Candidate[]>();

  // (0) NCES IPEDS HD2024: curated official-list addresses for public college governing boards.
  if (input.ipeds && input.ipeds.length > 0) {
    const rows = input.ipeds
      .filter(
        (row) => row.state === input.state && row.website !== null && row.memberCollege !== true,
      )
      .sort((a, b) => byText(a.unit, b.unit));
    for (const row of rows) {
      const pid6 = row.unit.startsWith('census:') ? row.unit.slice('census:'.length) : row.unit;
      if (!wanted.has(pid6) || row.website === null) continue;
      pushTo(out, pid6, {
        address: row.website,
        source: 'ipeds',
        meta: (checkedAt) => ipedsWebsiteMeta(row, checkedAt),
      });
    }
  }

  // (a) The .gov registry: pass 1 preserves domainType and explicit kind words; pass 1.5 matches
  // unique canonical school/special-district forms preserving numbers and qualifiers; pass 2 falls
  // back to a unique domainType-compatible unitNameKey match without conflicting designators.
  if (input.dotgov !== null) {
    const { sourceUrl } = input.dotgov;
    const rows = input.dotgov.rows
      .filter((row) => row.state === input.state)
      .sort((a, b) => byText(a.domain, b.domain));
    for (const row of rows) {
      const family = dotgovFamily(row.domainType);
      if (family === null) continue;
      const rowId = typedIdentity(family, row.organization);
      let pid6: string | undefined;
      if (rowId.typedKey !== null) {
        const typedMatches = byTypedKey.get(rowId.typedKey) ?? [];
        if (typedMatches.length > 1) continue;
        if (typedMatches.length === 1) [pid6] = typedMatches;
      }
      if (pid6 === undefined && rowId.districtKey !== null) {
        const districtMatches = byDistrictKey.get(rowId.districtKey) ?? [];
        if (districtMatches.length > 1) continue;
        if (districtMatches.length === 1) [pid6] = districtMatches;
      }
      if (pid6 === undefined) {
        const key = unitNameKey(row.organization);
        if (key === '') continue;
        const matched = [
          ...(byFamilyAndKey.get(`${family}:${key}`) ?? []),
          ...(byUnknownFamilyKey.get(key) ?? []),
        ];
        const [only] = matched;
        if (matched.length !== 1 || only === undefined) continue;
        if (designatorsConflict(rowId.designator, unitDesignators.get(only) ?? null)) continue;
        pid6 = only;
      }
      if (!wanted.has(pid6)) continue;
      pushTo(out, pid6, {
        address: `https://${row.domain}`,
        source: 'dotgov',
        meta: (checkedAt) => ({
          source_url: sourceUrl,
          quote: `${row.domain} | ${row.organization} | ${row.state}`,
          confidence: 'medium',
          checked_at: checkedAt,
        }),
      });
    }
  }

  // (b) Wikidata: the one item whose code is the unit's, when no other unit has that code.
  if (input.wikidata !== null) {
    const items = new Map<string, OfficialWebsite[]>();
    for (const item of input.wikidata) {
      for (const code of item.fips) pushTo(items, `fips:${code}`, item);
      for (const code of item.county) pushTo(items, `county:${code}`, item);
      for (const code of item.nces) pushTo(items, `nces:${code}`, item);
    }
    const unitsByCode = new Map<string, string[]>();
    for (const unit of input.units) {
      const code = wikidataCode(unit.feature);
      if (code !== null) pushTo(unitsByCode, `${code.property}:${code.code}`, unit.pid6);
    }
    for (const unit of input.units) {
      if (unit.listed) continue;
      const code = wikidataCode(unit.feature);
      if (code === null) continue;
      const key = `${code.property}:${code.code}`;
      const found = items.get(key) ?? [];
      const [item] = found;
      if (found.length !== 1 || item === undefined || unitsByCode.get(key)?.length !== 1) continue;
      if (item.site.length > SITE_MAX) continue;
      pushTo(out, unit.pid6, {
        address: item.site,
        source: 'wikidata',
        meta: (checkedAt) => ({
          source_url: `https://www.wikidata.org/wiki/${item.qid}`,
          quote: `${item.qid} P856 ${item.site}`,
          confidence: 'low',
          checked_at: checkedAt,
        }),
      });
    }
  }

  // (c) CivicPatch: verified municipal/county website candidates whose host matches the place.
  if (input.civicpatch && input.civicpatch.length > 0) {
    const unitsByPid6 = new Map(input.units.map((u) => [u.pid6, u]));
    const rows = input.civicpatch
      .filter((row) => row.state === input.state)
      .sort((a, b) => byText(a.site, b.site));
    for (const row of rows) {
      const normalized = normalizeLabel(row.unit);
      const county = extractCountyDesignator(normalized);
      const family: DomainFamily =
        county !== null && county.designator !== 'borough' ? 'County' : 'City';
      const rowId = typedIdentity(family, row.unit);
      let pid6: string | undefined;
      if (rowId.typedKey !== null) {
        const typedMatches = byTypedKey.get(rowId.typedKey) ?? [];
        if (typedMatches.length > 1) continue;
        if (typedMatches.length === 1) [pid6] = typedMatches;
      }
      if (pid6 === undefined) {
        const key = unitNameKey(row.unit);
        if (key === '') continue;
        const matched = [
          ...(byFamilyAndKey.get(`${family}:${key}`) ?? []),
          ...(byUnknownFamilyKey.get(key) ?? []),
        ];
        const [only] = matched;
        if (matched.length !== 1 || only === undefined) continue;
        if (designatorsConflict(rowId.designator, unitDesignators.get(only) ?? null)) continue;
        pid6 = only;
      }
      if (!wanted.has(pid6)) continue;
      const unit = unitsByPid6.get(pid6);
      if (
        unit === undefined ||
        row.site.length > SITE_MAX ||
        !isOfficialPlaceHost(row.site, unit.name, input.state)
      ) {
        continue;
      }
      pushTo(out, pid6, {
        address: row.site,
        source: 'civicpatch',
        meta: (checkedAt) => ({
          source_url: CIVICPATCH_SOURCE_URL,
          quote: `CivicPatch | ${row.unit} | ${row.site}`,
          confidence: 'low',
          checked_at: checkedAt,
        }),
      });
    }
  }

  // One request per address: a candidate the registry and Wikidata both give is checked once.
  for (const [pid6, list] of out) {
    const seen = new Set<string>();
    out.set(
      pid6,
      list.filter((candidate) => {
        const url = websiteRequestUrl(candidate.address);
        if (url === null) return true;
        if (seen.has(url)) return false;
        seen.add(url);
        return true;
      }),
    );
  }
  return out;
}

async function pool<T>(
  items: readonly T[],
  size: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      if (item !== undefined) await work(item);
    }
  });
  await Promise.all(runners);
}

function resolveIdentityKind(unit: DiscoveryUnit): SiteIdentityUnitKind {
  if (unit.kind !== undefined) return unit.kind;
  if (unit.feature === null) {
    return /\bschool\b/i.test(unit.name) ? 'school_district' : 'special_district';
  }
  switch (unit.feature.layer) {
    case 'county':
      return 'county';
    case 'place':
    case 'concity':
      return 'city';
    case 'cousub':
      return 'township';
    case 'unsd':
    case 'elsd':
    case 'scsd':
      return 'school_district';
    default:
      return /\bschool\b/i.test(unit.name) ? 'school_district' : 'special_district';
  }
}

export async function discoverWebsites(
  input: DiscoveryInput,
): Promise<Map<string, DiscoveredSite | null>> {
  const candidates = candidatesOf(input);
  const ipedsByPid6 = new Map<string, IpedsCollegeBoardEntry>();
  for (const row of input.ipeds ?? []) {
    if (row.state !== input.state) continue;
    const pid6 = row.unit.startsWith('census:') ? row.unit.slice('census:'.length) : row.unit;
    ipedsByPid6.set(pid6, row);
  }
  const derivedCounties =
    input.stateCounties ??
    new Set(
      input.units
        .filter((u) => u.kind === 'county' || u.feature?.layer === 'county')
        .map((u) => u.name.replace(/\b(?:county|parish|borough)\b/gi, '').trim())
        .filter((c) => c !== ''),
    );
  const countiesByName = new Map<string, Set<string>>();
  for (const unit of input.units) {
    const key = normalizeLabel(unit.name);
    if (key === '') continue;
    const set = countiesByName.get(key) ?? new Set<string>();
    set.add(unit.county ? normalizeLabel(unit.county) : unit.pid6);
    countiesByName.set(key, set);
  }
  const out = new Map<string, DiscoveredSite | null>();
  const units = input.units.filter((unit) => !unit.listed);
  await pool(units, DISCOVERY_CONCURRENCY, async (unit) => {
    // A source that could not be read may have named a candidate for the unit.
    let undecided =
      input.dotgov === null || (input.wikidata === null && wikidataCode(unit.feature) !== null);
    const ipedsEntry = ipedsByPid6.get(unit.pid6);
    const alternateNames =
      ipedsEntry !== undefined
        ? ipedsAlternateNamesForEntry(ipedsEntry)
        : ipedsAlternateNamesForUnit(unit.pid6, input.state);
    const identityKind = resolveIdentityKind(unit);
    const duplicateNameInState = (countiesByName.get(normalizeLabel(unit.name))?.size ?? 0) > 1;
    for (const candidate of candidates.get(unit.pid6) ?? []) {
      const verdict = await input.validate(candidate.address);
      if (verdict.kind === 'unchecked') {
        undecided = true;
        continue;
      }
      if (verdict.kind === 'invalid') continue;
      let html = await input.fetchHome(candidate.address);
      if (html === null && verdict.website !== candidate.address) {
        html = await input.fetchHome(verdict.website);
      }
      if (html === null) {
        undecided = true;
        continue;
      }
      const nameOk = namesUnit(html, unit.name, alternateNames);
      const identity = evaluateSiteIdentity({
        unit: {
          id: unit.pid6,
          name: unit.name,
          kind: identityKind,
          state: input.state,
          city: unit.city ?? null,
          county: unit.county ?? null,
          zip: unit.zip ?? null,
          address1: unit.address1 ?? null,
          address2: unit.address2 ?? null,
        },
        finalUrl: verdict.website,
        homeHtml: html,
        engineNameOk: nameOk,
        alternateNames,
        duplicateNameInState,
        ...(derivedCounties.size > 0 ? { stateCounties: derivedCounties } : {}),
        origin: candidate.requireStrictIdentity === true ? 'unverified_guess' : 'official_list',
      });
      if (!identity.accept) {
        input.count('website_discovery_unconfirmed');
        continue;
      }
      input.count(`website_discovered:${candidate.source}`);
      out.set(unit.pid6, { url: verdict.website, meta: candidate.meta(input.checkedAt) });
      return;
    }
    out.set(unit.pid6, undecided ? input.previous(unit.pid6) : null);
  });
  return out;
}

const COLLEGE_BOARD_NAME_RE =
  /\b(?:college|colleges|junior\s+college|community\s+college|technical\s+college|ccd)\b/iu;

/**
 * Matches unlisted public college / community-college governing boards against the NCES IPEDS
 * HD2024 directory (`loadIpedsDirectory` + `joinCollegeBoardsToIpeds`). Returns an empty array
 * whenever no eligible college units remain or when the IPEDS archive is unavailable/unseeded.
 */
export async function resolveLiveIpedsCollegeBoards(
  ctx: RunContext,
  input: {
    readonly state: string;
    readonly units: readonly CollegeBoardJoinUnit[];
    readonly existingPid6s?: ReadonlySet<string>;
    readonly institutions?: ReadonlyMap<string, IpedsInstitution> | null;
  },
): Promise<readonly IpedsCollegeBoardEntry[]> {
  const candidates = input.units.filter(
    (u) =>
      !(input.existingPid6s?.has(u.pid6) ?? false) &&
      COLLEGE_BOARD_NAME_RE.test(u.name) &&
      /^\d{6}$/u.test(u.pid6),
  );
  if (candidates.length === 0) return [];

  let institutions = input.institutions;
  if (institutions === undefined) {
    try {
      const loaded = await loadIpedsDirectory(ctx);
      institutions = loaded.institutions;
    } catch {
      return [];
    }
  }
  if (institutions === null || institutions.size === 0) return [];

  const matched = joinCollegeBoardsToIpeds(candidates, [...institutions.values()]);
  const out: IpedsCollegeBoardEntry[] = [];
  for (const [pid6, inst] of matched) {
    out.push({
      unit: `census:${pid6}`,
      state: inst.state,
      unitid: inst.unitid,
      sector: inst.sector,
      officialName: inst.instnm,
      alternateNames: [...inst.aliases],
      website: inst.webAddress,
    });
  }
  return out;
}
