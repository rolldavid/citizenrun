// Synthesizes verified direct-roster `GoverningBodyRow` entries for `loadStateBodies` from the
// committed address-only discovery registries under `data/discovered/`:
// - `exa-municipal-councils-and-towns.json` (municipal councils, towns, townships, boroughs,
//   Vermont selectboards, Michigan townships)
// - `exa-school-and-special-districts.json` (public school boards and non-conditioned
//   resident-voter special districts; conditioned-vote districts stay strictly excluded)
// - `new-england-board-pages.json` (verified New England school boards, town officer pages,
//   and elected board pages with canonical `census:<PID6>` unit keys)
//
// Strictly read-only, zero PII, zero network calls, zero private databases: skips PDFs,
// news/blog/story/agenda paths, forbidden/link-only/unofficial hosts, and BoardDocs portals.
import { SafeUrlSchema } from '@citizenrun/shared';
import {
  BODY_NAME_WORD,
  GoverningBodyRowSchema,
  REGISTRY_PAGES_MAX,
  forbiddenPlatformOfUrl,
  personalMatch,
} from '../../crawl/registry-schema.ts';
import type { BodyPlatform, GoverningBodyRow } from '../../crawl/registry-schema.ts';
import { looksLikePdf } from '../../crawlers/discover.ts';
import { loadSources, sourceHosts } from '../../lib/data-files.ts';
import {
  canonicalDiscoveredUnitKey,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  loadDiscoveredMunicipalCouncilsSync,
  loadDiscoveredSchoolAndSpecialDistrictsSync,
} from '../../lib/exa-discovered.ts';
import { loadNewEnglandBoardPagesSync } from '../../lib/new-england-boards.ts';

let cachedExcludedHosts: Promise<ReadonlySet<string>> | null = null;

/** Cached set of forbidden or `link_only` hosts from `data/sources.yaml`. */
export function loadExcludedDiscoveredHosts(): Promise<ReadonlySet<string>> {
  cachedExcludedHosts ??= loadSources()
    .then((sources) => {
      const excluded = new Set<string>();
      for (const entry of sources) {
        const isLinkOnly = 'link_only' in entry && entry.link_only === true;
        if (!entry.forbidden && !isLinkOnly) continue;
        for (const host of sourceHosts(entry)) {
          const clean = host
            .trim()
            .toLowerCase()
            .replace(/^www\./u, '');
          if (clean !== '') {
            excluded.add(clean);
            excluded.add(`www.${clean}`);
          }
        }
      }
      return excluded;
    })
    .catch(() => new Set<string>());
  return cachedExcludedHosts;
}

const MUNICIPAL_BUCKETS: ReadonlySet<string> = new Set([
  'muni_council',
  'city',
  'muni_council_rest',
  'township_or_town',
  'muni_mn_al_wv',
  'city_rest',
  'muni_council_national',
  'pa_township_borough',
  'new_england_towns',
  'ma_towns',
  'vt_selectboard',
  'mi_township',
]);

const TOWNSHIP_BUCKETS: ReadonlySet<string> = new Set([
  'township_or_town',
  'pa_township_borough',
  'new_england_towns',
  'ma_towns',
  'vt_selectboard',
  'mi_township',
]);

const SCHOOL_BUCKETS: ReadonlySet<string> = new Set([
  'school_board',
  'school_open',
  'school_dead_host',
  'school_ca_mn_wi',
  'school_no_route',
]);

const SPECIAL_DISTRICT_BUCKETS: ReadonlySet<string> = new Set([
  'ny_fire_district',
  'il_special_district',
  'il_elected_districts',
  'ca_special_district',
  'wa_special_district',
]);

const CONDITIONED_VOTE_DISTRICT_RE =
  /\b(?:drainage|levee|irrigation|reclamation|water[- ]user|landowner|livestock|utility[- ]member|business\s+improvement|tourism\s+improvement|special\s+assessment|community\s+facilities|mello[- ]roos|bid|tid|waterway|rural\s+water|public\s+water|water\s+service|water\s+district)\b/iu;

const NON_OFFICIAL_SPECIAL_DISTRICT_HOSTS: ReadonlySet<string> = new Set([
  'buildtrust.us',
  'firedeptfinder.com',
  'jurisdictional.org',
  'newyorkbids.net',
  'neris.fsri.org',
  'utilitydocket.com',
  'mytapwater.us',
  'shawlocal.com',
  'vermilioncountyfirst.com',
  'beardstownnewspapers.com',
]);

const RESIDENT_FIRE_DISTRICT_RE = /\bfire(?:\s+(?:and\s+ambulance\s+)?protection)?\s+district\b/iu;
const RESIDENT_HOSPITAL_DISTRICT_RE = /\b(?:hospital|healthcare)\s+district\b/iu;
const RESIDENT_CIVIC_DISTRICT_RE =
  /\b(?:park|forest\s+preserve|library|sanitary|sanitation)\s+district\b/iu;

/**
 * Returns true when a special district's name or URL path indicates a conditioned-vote district
 * (landowner, water-user, utility-member, livestock, drainage, levee, irrigation, reclamation,
 * BID, or TID) that must stay strictly excluded from resident-voter governing bodies.
 */
export function isConditionedVoteDistrict(name: string, url?: string): boolean {
  if (CONDITIONED_VOTE_DISTRICT_RE.test(name)) return true;
  if (url !== undefined && url.trim() !== '') {
    try {
      const pathname = decodeURIComponent(new URL(url).pathname).replace(/[-_]+/gu, ' ');
      if (CONDITIONED_VOTE_DISTRICT_RE.test(pathname)) return true;
    } catch {
      if (CONDITIONED_VOTE_DISTRICT_RE.test(url)) return true;
    }
  }
  return false;
}

function classifyResidentSpecialDistrict(
  bucket: string,
  name: string,
  url: string,
  host: string,
): { readonly officeTypeIds: readonly string[]; readonly fallbackSuffix: string } | null {
  if (!SPECIAL_DISTRICT_BUCKETS.has(bucket)) return null;
  const cleanHost = host
    .trim()
    .toLowerCase()
    .replace(/^www\./u, '');
  if (
    NON_OFFICIAL_SPECIAL_DISTRICT_HOSTS.has(cleanHost) ||
    [...NON_OFFICIAL_SPECIAL_DISTRICT_HOSTS].some((bad) => cleanHost.endsWith(`.${bad}`))
  ) {
    return null;
  }
  if (isConditionedVoteDistrict(name, url)) return null;
  if (bucket === 'ny_fire_district' || RESIDENT_FIRE_DISTRICT_RE.test(name)) {
    return { officeTypeIds: ['fire-district-board'], fallbackSuffix: 'Fire District Board' };
  }
  if (RESIDENT_HOSPITAL_DISTRICT_RE.test(name)) {
    return {
      officeTypeIds: ['hospital-district-board'],
      fallbackSuffix: 'Hospital District Board',
    };
  }
  if (RESIDENT_CIVIC_DISTRICT_RE.test(name)) {
    return { officeTypeIds: ['special-district-other'], fallbackSuffix: 'District Board' };
  }
  return null;
}

const NON_ROSTER_PATH_RE =
  /\/(?:story|stories|news|article|articles|blog|press-releases?|events?|calendar|agendas?|minutes|jobs?|careers?|bids?|rfps?|archive|documentcenter|wp-content\/uploads|forms?)\//iu;

const ROSTER_URL_HINT_RE =
  /(?:council|board|alderm|trustee|select|commission|supervisor|official|officer|elected|mayor|member|director|govern|directory|district|school|about|leadership|town|city|village|borough|township|civicweb|diligent|municode|revize|granicus|legistar|finalsite|apptegy|simbli|boardbook)/iu;

function safeHttps(raw: string): string | null {
  try {
    const url = new URL(raw.trim());
    if (url.protocol === 'http:') url.protocol = 'https:';
    if (url.protocol !== 'https:') return null;
    url.hash = '';
    const href = url.href;
    if (!SafeUrlSchema.safeParse(href).success) return null;
    if (personalMatch(href) !== null) return null;
    if (forbiddenPlatformOfUrl(href) !== null) return null;
    return href;
  } catch {
    return null;
  }
}

function siteRootOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return safeHttps(`${parsed.origin}/`);
  } catch {
    return null;
  }
}

function inferPlatform(url: string, host: string): BodyPlatform {
  const lowerHost = host.toLowerCase();
  const lowerUrl = url.toLowerCase();
  if (lowerHost.endsWith('.civicweb.net')) return 'civicweb';
  if (lowerHost.endsWith('.granicus.com')) return 'granicus';
  if (lowerHost.endsWith('.legistar.com')) return 'legistar';
  if (lowerHost.endsWith('.primegov.com')) return 'primegov';
  if (lowerHost.endsWith('.escribemeetings.com')) return 'escribe';
  if (lowerHost.endsWith('.municode.com')) return 'municode';
  if (lowerHost.endsWith('.revize.com') || lowerUrl.includes('/revize/')) return 'revize';
  if (lowerHost.endsWith('.civicclerk.com')) return 'civicclerk';
  if (lowerHost.endsWith('.finalsite.com')) return 'finalsite';
  if (lowerHost.endsWith('.apptegy.com')) return 'apptegy';
  if (lowerHost.endsWith('.townweb.com')) return 'townweb';
  if (lowerUrl.includes('/m/directory') || lowerUrl.includes('/directory.aspx')) return 'civicplus';
  return 'other';
}

function validBodyName(raw: string, fallbackSuffix: string): string {
  const collapsed = raw.replace(/\s+/gu, ' ').trim();
  const safe = collapsed !== '' && personalMatch(collapsed) === null ? collapsed : '';
  if (safe !== '' && BODY_NAME_WORD.test(safe)) {
    return safe.slice(0, 200);
  }
  const combined = safe !== '' ? `${safe} ${fallbackSuffix}` : fallbackSuffix;
  return combined.slice(0, 200);
}

function isUsableRosterUrl(
  url: string,
  host: string,
  excludedHosts: ReadonlySet<string>,
): string | null {
  const safe = safeHttps(url);
  if (safe === null || looksLikePdf(safe)) return null;
  const normalizedHost = host
    .trim()
    .toLowerCase()
    .replace(/^www\./u, '');
  if (
    normalizedHost === '' ||
    isForbiddenDiscoveredHost(normalizedHost) ||
    excludedHosts.has(normalizedHost) ||
    excludedHosts.has(`www.${normalizedHost}`)
  ) {
    return null;
  }
  if (NON_ROSTER_PATH_RE.test(safe)) return null;
  if (!ROSTER_URL_HINT_RE.test(safe)) return null;
  return safe;
}

export type DiscoveredBodiesOptions = {
  /** Forbidden or link-only hosts from `data/sources.yaml` to skip. */
  readonly excludedHosts?: ReadonlySet<string>;
  /** ISO calendar date (`YYYY-MM-DD`) stamped as `read_on`; defaults to current UTC day. */
  readonly readOn?: string;
};

/**
 * Returns synthesized `GoverningBodyRow` entries for `state` from committed official HTML roster
 * registries in `data/discovered/`. Every row is validated against `GoverningBodyRowSchema`.
 */
export function discoveredBodiesForState(
  state: string,
  options: DiscoveredBodiesOptions = {},
): readonly GoverningBodyRow[] {
  const upper = state.toUpperCase();
  const excludedHosts = options.excludedHosts ?? new Set<string>();
  const readOn = options.readOn ?? new Date().toISOString().slice(0, 10);

  type Acc = {
    readonly unitKey: string;
    readonly officeTypeIds: Set<string>;
    readonly name: string;
    readonly site: string;
    readonly platform: BodyPlatform;
    readonly urls: string[];
    readonly seenUrls: Set<string>;
    readonly foundVia: 'exa_search' | 'registry';
  };
  const byUnit = new Map<string, Acc>();

  const record = (input: {
    readonly unitKey: string;
    readonly officeTypeIds: readonly string[];
    readonly name: string;
    readonly url: string;
    readonly host: string;
    readonly foundVia: 'exa_search' | 'registry';
  }): void => {
    const safeUrl = isUsableRosterUrl(input.url, input.host, excludedHosts);
    if (safeUrl === null) return;
    const site = siteRootOf(safeUrl);
    if (site === null) return;
    const existing = byUnit.get(input.unitKey);
    if (existing !== undefined) {
      for (const id of input.officeTypeIds) existing.officeTypeIds.add(id);
      if (!existing.seenUrls.has(safeUrl) && existing.urls.length < REGISTRY_PAGES_MAX) {
        existing.seenUrls.add(safeUrl);
        existing.urls.push(safeUrl);
      }
      return;
    }
    byUnit.set(input.unitKey, {
      unitKey: input.unitKey,
      officeTypeIds: new Set(input.officeTypeIds),
      name: input.name,
      site,
      platform: inferPlatform(safeUrl, input.host),
      urls: [safeUrl],
      seenUrls: new Set([safeUrl]),
      foundVia: input.foundVia,
    });
  };

  for (const entry of loadDiscoveredMunicipalCouncilsSync()) {
    if (entry.state !== upper || entry.isPdf) continue;
    if (!MUNICIPAL_BUCKETS.has(entry.bucket)) continue;
    if (!isOfficialDiscoveredEntry(entry)) continue;
    const unitKey = canonicalDiscoveredUnitKey(entry);
    if (unitKey === null) continue;
    const entryName = entry.name ?? '';
    const isTownship =
      TOWNSHIP_BUCKETS.has(entry.bucket) || /\b(?:township|twp\.?)\b/iu.test(entryName);
    const officeTypeIds = isTownship ? ['township-board', 'city-council'] : ['city-council'];
    record({
      unitKey,
      officeTypeIds,
      name: validBodyName(entryName, isTownship ? 'Township Board' : 'City Council'),
      url: entry.url,
      host: entry.host,
      foundVia: 'exa_search',
    });
  }

  for (const entry of loadDiscoveredSchoolAndSpecialDistrictsSync()) {
    if (entry.state !== upper || entry.isPdf) continue;
    if (!isOfficialDiscoveredEntry(entry)) continue;
    const unitKey = canonicalDiscoveredUnitKey(entry);
    if (unitKey === null) continue;
    if (SCHOOL_BUCKETS.has(entry.bucket)) {
      record({
        unitKey,
        officeTypeIds: ['school-board'],
        name: validBodyName(entry.name ?? '', 'School Board'),
        url: entry.url,
        host: entry.host,
        foundVia: 'exa_search',
      });
      continue;
    }
    const special = classifyResidentSpecialDistrict(
      entry.bucket,
      entry.name ?? '',
      entry.url,
      entry.host,
    );
    if (special !== null) {
      record({
        unitKey,
        officeTypeIds: special.officeTypeIds,
        name: validBodyName(entry.name ?? '', special.fallbackSuffix),
        url: entry.url,
        host: entry.host,
        foundVia: 'exa_search',
      });
    }
  }

  const newEngland = loadNewEnglandBoardPagesSync();
  for (const entry of newEngland.school_boards) {
    if (entry.state !== upper) continue;
    let host = '';
    try {
      host = new URL(entry.url).hostname;
    } catch {
      continue;
    }
    record({
      unitKey: entry.unit_key,
      officeTypeIds: ['school-board'],
      name: validBodyName(entry.body, 'School Board'),
      url: entry.url,
      host,
      foundVia: 'registry',
    });
  }
  for (const entry of newEngland.town_officer_pages) {
    if (entry.state !== upper) continue;
    let host = '';
    try {
      host = new URL(entry.url).hostname;
    } catch {
      continue;
    }
    record({
      unitKey: entry.unit_key,
      officeTypeIds: ['township-board', 'city-council'],
      name: validBodyName(entry.town, 'Select Board'),
      url: entry.url,
      host,
      foundVia: 'registry',
    });
  }
  for (const entry of newEngland.elected_board_pages) {
    if (entry.state !== upper || entry.unit_key === undefined) continue;
    let host = '';
    try {
      host = new URL(entry.url).hostname;
    } catch {
      continue;
    }
    const isSchool = /school/iu.test(entry.board_kind);
    record({
      unitKey: entry.unit_key,
      officeTypeIds: isSchool ? ['school-board'] : ['township-board', 'city-council'],
      name: validBodyName(entry.town, isSchool ? 'School Committee' : 'Select Board'),
      url: entry.url,
      host,
      foundVia: 'registry',
    });
  }

  const rows: GoverningBodyRow[] = [];
  for (const acc of byUnit.values()) {
    const parsed = GoverningBodyRowSchema.safeParse({
      unit_key: acc.unitKey,
      office_type_ids: [...acc.officeTypeIds].slice(0, 10),
      name: acc.name,
      site: acc.site,
      platform: acc.platform,
      pages: acc.urls.map((url) => ({
        url,
        page_kind: 'roster' as const,
        role: 'members' as const,
      })),
      found_via: acc.foundVia,
      read_on: readOn,
      terms: {
        url: null,
        read_on: readOn,
        decision: 'no_terms_found' as const,
      },
    });
    if (parsed.success) {
      rows.push(parsed.data);
    }
  }
  rows.sort((a, b) => (a.unit_key < b.unit_key ? -1 : a.unit_key > b.unit_key ? 1 : 0));
  return rows;
}
