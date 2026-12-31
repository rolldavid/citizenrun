// Multi-page Minnesota county township directory profiles and reader for counties publishing one
// HTML page per township (Otter Tail, Aitkin, McLeod, Grant, Todd, and Stearns).
// Enforces zero-PII in-memory streaming (stripping home addresses, phone numbers, and emails),
// March-only filtering for counties whose November towns come from state election files,
// chair-and-clerk-only filtering for Todd County, post-2024 sitemap freshness filtering for
// Stearns County, and the March 9, 2027 Minnesota township election turnover hold.
import { MN_NOVEMBER_TOWNS } from '@citizenrun/rules/states/mn/november-towns';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  isTermCurrentForElection,
  normalizeTermEndIso,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  normalizeCase,
  streamTransient,
} from './batch23-shared.ts';
import type { CountyScopedJurisdiction } from './county-directory-block-readers.ts';
import {
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

export type MnTownPageAllowedRoles = 'all_elected' | 'chair_and_clerk';

export type MnCountyTownPageProfile = {
  readonly directory: string;
  readonly county: string;
  readonly countyGeoid: string;
  readonly indexUrl: string;
  readonly indexKind: 'html' | 'sitemap_xml';
  readonly marchTownsOnly: boolean;
  readonly allowedRoles: MnTownPageAllowedRoles;
  /** Minimum `<lastmod>` ISO date required on sitemap entries (e.g. Stearns skips stale 2023 pages). */
  readonly minLastMod: string | null;
  readonly turnoverHoldOn: string;
  /** Verified November-election township names (normalized lowercase) in this county. */
  readonly novemberTowns: ReadonlySet<string>;
  /** Known township names in this county when discovering top-level sitemap slugs. */
  readonly knownTowns: ReadonlySet<string> | null;
};

function normalizeTownKey(raw: string): string {
  return words(raw)
    .replace(/^(?:town(?:ship)?\s+of)\s+/iu, '')
    .replace(/\s+(?:township|twp\.?)$/iu, '')
    .replace(/\b(?:st)\.?\s+/giu, 'st ')
    .replace(/[-_]+/gu, ' ')
    .replace(/[.,':;]+/gu, '')
    .replace(/\s+\d{3}\s\d{2}$/u, '') // `Delaware 128-43`: the survey numbers of the town
    .toLowerCase()
    .trim();
}

function townSet(names: readonly string[]): ReadonlySet<string> {
  return new Set(names.map(normalizeTownKey));
}

const AITKIN_NOVEMBER_TOWNS = townSet([
  'Aitkin',
  'Ball Bluff',
  'Balsam',
  'Beaver',
  'Clark',
  'Cornish',
  'Glen',
  'Haugen',
  'Hill Lake',
  'Idun',
  'Kimberly',
  'Lee',
  'Libby',
  'Logan',
  'Macville',
  'Millward',
  'Morrison',
  'Nordland',
  'Pliny',
  'Seavey',
  'Spencer',
  'Verdon',
  'Wagner',
  'Waukenabo',
  'Williams',
  'Workman',
]);

const MCLEOD_NOVEMBER_TOWNS = townSet([
  'Acoma',
  'Bergen',
  'Glencoe',
  'Helen',
  'Rich Valley',
  'Sumter',
  'Winsted',
]);

const GRANT_NOVEMBER_TOWNS = townSet([
  'Elbow Lake',
  'Elk Lake',
  'Erdahl',
  'Land',
  'Lawrence',
  'Lien',
  'North Ottawa',
  'Pelican Lake',
  'Pomme de Terre',
  'Roseville',
  'Sanford',
  'Stony Brook',
]);

const TODD_NOVEMBER_TOWNS = townSet([
  'Bruce',
  'Germania',
  'Grey Eagle',
  'Leslie',
  'Little Elk',
  'Villard',
  'Ward',
]);

const STEARNS_NOVEMBER_TOWNS = townSet([
  'Crow Lake',
  'Crow River',
  'Getty',
  'Lake George',
  'Le Sauk',
  'Millwood',
  'North Fork',
  'Paynesville',
]);

const STEARNS_ALL_TOWNS = townSet([
  'Albany',
  'Ashley',
  'Avon',
  'Brockway',
  'Collegeville',
  'Crow Lake',
  'Crow River',
  'Eden Lake',
  'Fair Haven',
  'Farming',
  'Getty',
  'Grove',
  'Holding',
  'Krain',
  'Lake George',
  'Lake Henry',
  'Le Sauk',
  'Luxemburg',
  'Lynden',
  'Maine Prairie',
  'Melrose',
  'Millwood',
  'Munson',
  'North Fork',
  'Oak',
  'Paynesville',
  'Raymond',
  'Sauk Centre',
  'Spring Hill',
  'St. Joseph',
  'St. Martin',
  'St. Wendel',
  'Wakefield',
  'Zion',
]);

const OTTER_TAIL_NOVEMBER_TOWNS = townSet([
  'Buse',
  'Butler',
  'Dane Prairie',
  'Dunn',
  'Folden',
  'Newton',
  'Oscar',
  'Pelican',
  'Perham',
  'Rush Lake',
  'Scambler',
  'Trondhjem',
]);

const WADENA_ALL_TOWNS = townSet([
  'Aldrich',
  'Blueberry',
  'Bullard',
  'Huntersville',
  'Leaf River',
  'Lyons',
  'Meadow',
  'North Germany',
  'Orton',
  'Red Eye',
  'Rockwood',
  'Shell River',
  'Thomastown',
  'Wadena',
  'Wing River',
]);

const WADENA_NOVEMBER_TOWNS = townSet([]);

const COTTONWOOD_NOVEMBER_TOWNS = townSet([
  'Amboy',
  'Amo',
  'Ann',
  'Dale',
  'Germantown',
  'Great Bend',
  'Highwater',
  'Lakeside',
  'Midway',
  'Mountain Lake',
  'Southbrook',
  'Springfield',
  'Storden',
  'Westbrook',
]);
export const MN_COUNTY_TOWN_PAGE_PROFILES: Readonly<Record<string, MnCountyTownPageProfile>> = {
  'mn-otter-tail-townships-directory': {
    directory: 'mn-otter-tail-townships-directory',
    county: 'Otter Tail',
    countyGeoid: '27111',
    indexUrl: 'https://ottertailcounty.gov/townships/',
    indexKind: 'html',
    marchTownsOnly: false,
    allowedRoles: 'all_elected',
    minLastMod: null,
    turnoverHoldOn: '2027-03-09',
    novemberTowns: OTTER_TAIL_NOVEMBER_TOWNS,
    knownTowns: null,
  },
  'mn-aitkin-townships-directory': {
    directory: 'mn-aitkin-townships-directory',
    county: 'Aitkin',
    countyGeoid: '27001',
    indexUrl: 'https://www.aitkincountymn.gov/towns/',
    indexKind: 'html',
    marchTownsOnly: true,
    allowedRoles: 'all_elected',
    minLastMod: null,
    turnoverHoldOn: '2027-03-09',
    novemberTowns: AITKIN_NOVEMBER_TOWNS,
    knownTowns: null,
  },
  'mn-mcleod-townships-directory': {
    directory: 'mn-mcleod-townships-directory',
    county: 'McLeod',
    countyGeoid: '27085',
    indexUrl:
      'https://www.mcleodcountymn.gov/departments/administration/county_directory/township_offices.php',
    indexKind: 'html',
    marchTownsOnly: true,
    allowedRoles: 'all_elected',
    minLastMod: null,
    turnoverHoldOn: '2027-03-09',
    novemberTowns: MCLEOD_NOVEMBER_TOWNS,
    knownTowns: null,
  },
  'mn-grant-townships-directory': {
    directory: 'mn-grant-townships-directory',
    county: 'Grant',
    countyGeoid: '27051',
    indexUrl: 'https://www.grantcountymn.gov/580/County-Township-Boards',
    indexKind: 'html',
    marchTownsOnly: true,
    allowedRoles: 'all_elected',
    minLastMod: null,
    turnoverHoldOn: '2027-03-09',
    novemberTowns: GRANT_NOVEMBER_TOWNS,
    knownTowns: null,
  },
  'mn-todd-townships-directory': {
    directory: 'mn-todd-townships-directory',
    county: 'Todd',
    countyGeoid: '27153',
    indexUrl: 'https://www.toddcountymn.gov/about_us/cities_townships/townships/index.php',
    indexKind: 'html',
    marchTownsOnly: true,
    allowedRoles: 'chair_and_clerk',
    minLastMod: null,
    turnoverHoldOn: '2027-03-09',
    novemberTowns: TODD_NOVEMBER_TOWNS,
    knownTowns: null,
  },
  'mn-stearns-townships-directory': {
    directory: 'mn-stearns-townships-directory',
    county: 'Stearns',
    countyGeoid: '27145',
    indexUrl: 'https://www.stearnscountymn.gov/sitemap.xml',
    indexKind: 'sitemap_xml',
    marchTownsOnly: true,
    allowedRoles: 'all_elected',
    minLastMod: '2025-01-01',
    turnoverHoldOn: '2027-03-09',
    novemberTowns: STEARNS_NOVEMBER_TOWNS,
    knownTowns: STEARNS_ALL_TOWNS,
  },
  'mn-wadena-townships-directory': {
    directory: 'mn-wadena-townships-directory',
    county: 'Wadena',
    countyGeoid: '27159',
    indexUrl: 'https://www.wadenacounty.gov/273/Wadena-County-Townships',
    indexKind: 'html',
    marchTownsOnly: false,
    allowedRoles: 'all_elected',
    minLastMod: null,
    turnoverHoldOn: '2027-03-09',
    novemberTowns: WADENA_NOVEMBER_TOWNS,
    knownTowns: WADENA_ALL_TOWNS,
  },
  'mn-cottonwood-townships-directory': {
    directory: 'mn-cottonwood-townships-directory',
    county: 'Cottonwood',
    countyGeoid: '27033',
    indexUrl: 'https://www.cottonwoodcountymn.gov/government/township_officials/',
    indexKind: 'html',
    marchTownsOnly: false,
    allowedRoles: 'all_elected',
    minLastMod: null,
    turnoverHoldOn: '2027-03-09',
    novemberTowns: COTTONWOOD_NOVEMBER_TOWNS,
    knownTowns: null,
  },
};

export function getMnCountyTownPageProfile(directory: string): MnCountyTownPageProfile | null {
  return MN_COUNTY_TOWN_PAGE_PROFILES[directory] ?? null;
}

/**
 * Resolves a Minnesota township jurisdiction strictly within township unit context (`kind === 'township'`)
 * and the profile's county (`county:<FIPS>`), preventing same-named townships (e.g. Aldrich, Wadena)
 * from colliding with same-named cities.
 */
export function resolveMnTownshipUnit(
  units: readonly BJurisdiction[],
  profile: MnCountyTownPageProfile,
  townName: string,
): BJurisdiction | null {
  const norm = normalizeTownKey(townName);
  if (norm === '') return null;
  const countyParent = `county:${profile.countyGeoid}`;
  return (
    units.find(
      (u) =>
        u.state === 'MN' &&
        u.census_active &&
        u.kind === 'township' &&
        u.parent_key === countyParent &&
        normalizeTownKey(u.name) === norm,
    ) ?? null
  );
}

/**
 * True when a township in `profile.county` votes in November of even years rather than March.
 * Checks both the authoritative `MN_NOVEMBER_TOWNS` Census-key set (when `units` are provided)
 * and the verified county November-town table.
 */
export function isMnNovemberTown(
  profile: MnCountyTownPageProfile,
  townName: string,
  units: readonly CountyScopedJurisdiction[] = [],
): boolean {
  const norm = normalizeTownKey(townName);
  if (norm === '') return false;
  if (units.length > 0) {
    const matched = resolveMnTownshipUnit(units, profile, townName);
    if (matched !== null) {
      return MN_NOVEMBER_TOWNS.has(matched.source_key);
    }
  }
  return profile.novemberTowns.has(norm);
}

export type DiscoveredMnTownLink = {
  readonly townName: string;
  readonly url: string;
  readonly lastMod: string | null;
};

export type DiscoverMnTownLinksResult = {
  readonly links: readonly DiscoveredMnTownLink[];
  readonly skippedNovemberTowns: readonly string[];
  readonly skippedStalePages: readonly string[];
  readonly skippedNonTownLinks: number;
};

function formatTownDisplayName(raw: string): string {
  const cleaned = words(raw)
    .replace(/^(?:town(?:ship)?\s+of)\s+/iu, '')
    .replace(/\s+(?:township|twp\.?)(?:\s+(?:board|officers?|officials?|government))?$/iu, '')
    .replace(/[-_]+/gu, ' ')
    .replace(/\s+\d{3}\s\d{2}$/u, '')
    .trim();
  const cased =
    cleaned === cleaned.toLowerCase()
      ? cleaned.replace(/\b([a-z])([a-z']*)/gu, (word, first: string, rest: string) =>
          word === 'de' || word === 'of' ? word : `${first.toUpperCase()}${rest}`,
        )
      : normalizeCase(cleaned);
  return cased.replace(/^St\s+/u, 'St. ');
}

function extractIsoDatePrefix(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/u.exec(raw);
  return m?.[1] ?? null;
}

function parseTownNameFromLink(
  profile: MnCountyTownPageProfile,
  href: string,
  resolvedUrl: string,
  anchorText: string,
): string | null {
  let pathname: string;
  try {
    pathname = new URL(resolvedUrl).pathname;
  } catch {
    return null;
  }
  const lowerPath = pathname.toLowerCase();
  const cleanText = words(anchorText);

  if (profile.directory === 'mn-aitkin-townships-directory') {
    if (/-city\.php$/iu.test(lowerPath) || /\bcity\b/iu.test(cleanText)) return null;
    const m = /\/towns\/towns-([a-z0-9-]+)-twp\.php$/iu.exec(lowerPath);
    if (!m?.[1]) return null;
    return formatTownDisplayName(cleanText !== '' ? cleanText : m[1]);
  }

  if (profile.directory === 'mn-otter-tail-townships-directory') {
    if (lowerPath === '/townships/' || lowerPath === '/townships') return null;
    const m = /\/townships?\/([a-z0-9-]+)\/?$/iu.exec(lowerPath);
    if (!m?.[1]) return null;
    const slug = m[1];
    if (/^(?:index|elections?|meetings?|contact|calendar|news|page)$/iu.test(slug)) return null;
    return formatTownDisplayName(cleanText !== '' ? cleanText : slug);
  }

  if (profile.directory === 'mn-cottonwood-townships-directory') {
    if (
      lowerPath === '/government/township_officials/' ||
      lowerPath === '/government/township_officials/index.php'
    ) {
      return null;
    }
    const m = /\/government\/township_officials\/([a-z0-9_-]+?)(?:\.php|\.html?)?\/?$/iu.exec(
      lowerPath,
    );
    if (!m?.[1]) return null;
    const slug = m[1];
    if (/^(?:index|elections?|meetings?|contact|calendar|news|page|city_officials)$/iu.test(slug)) {
      return null;
    }
    return formatTownDisplayName(cleanText !== '' ? cleanText : slug);
  }

  if (profile.directory === 'mn-mcleod-townships-directory') {
    if (
      /township_offices\.php$|city_offices\.php$|school_districts?\.php$|index\.php$/iu.test(
        lowerPath,
      )
    ) {
      return null;
    }
    if (!lowerPath.includes('county_directory') && !/\btownship\b|\btwp\b/iu.test(cleanText)) {
      return null;
    }
    if (/\b(?:city|school\s+district)\b/iu.test(cleanText) || /city_|school_/iu.test(lowerPath)) {
      return null;
    }
    const slugMatch = /\/([a-z0-9_-]+?)(?:_township|_twp)?\.php$/iu.exec(lowerPath);
    const candidate = cleanText !== '' ? cleanText : (slugMatch?.[1] ?? '');
    if (candidate === '' || /^(?:township\s+offices|county\s+directory|home)$/iu.test(candidate)) {
      return null;
    }
    return formatTownDisplayName(candidate);
  }

  if (profile.directory === 'mn-grant-townships-directory') {
    if (lowerPath.startsWith('/580/') || /\/(?:62[1-9]|63\d)\//u.test(lowerPath)) return null;
    if (/\bcity\b/iu.test(cleanText) || /city/iu.test(lowerPath)) return null;
    const numMatch = /^\/(\d{3,4})\/([a-z0-9_-]+)\/?$/iu.exec(lowerPath);
    if (!numMatch?.[1] || !numMatch[2]) return null;
    const pageId = Number(numMatch[1]);
    const isTownId = pageId >= 595 && pageId <= 620;
    const isTownText =
      /\btownship\b|\btwp\b/iu.test(cleanText) || /township|twp/iu.test(numMatch[2]);
    if (!isTownId && !isTownText) return null;
    return formatTownDisplayName(cleanText !== '' ? cleanText : numMatch[2]);
  }

  if (profile.directory === 'mn-todd-townships-directory') {
    if (/\/index\.php$/iu.test(lowerPath) || lowerPath.endsWith('/townships/')) return null;
    if (!lowerPath.includes('/townships/') && !/\btownship\b|\btwp\b/iu.test(cleanText)) {
      return null;
    }
    if (/\bcities\b|\bcity\b/iu.test(cleanText) || /\/cities\//iu.test(lowerPath)) return null;
    const slugMatch = /\/([a-z0-9_-]+?)(?:_township|_twp)?(?:\.php|\.html)?$/iu.exec(lowerPath);
    const candidate = cleanText !== '' ? cleanText : (slugMatch?.[1] ?? href);
    if (candidate === '' || /^(?:townships|home|back)$/iu.test(candidate)) return null;
    return formatTownDisplayName(candidate);
  }

  if (profile.directory === 'mn-wadena-townships-directory') {
    if (lowerPath.startsWith('/273/')) return null;
    if (/\b(?:city|cities)\b/iu.test(cleanText) || /\bcity\b/iu.test(lowerPath)) return null;
    const numMatch = /^\/(\d{2,5})\/([a-z0-9_-]+)\/?$/iu.exec(lowerPath);
    const slugCandidate = numMatch?.[2] ?? lowerPath.split('/').filter(Boolean).at(-1) ?? '';
    const candidate = cleanText !== '' ? cleanText : slugCandidate;
    const norm = normalizeTownKey(candidate);
    if (norm === '' || !WADENA_ALL_TOWNS.has(norm)) {
      const slugNorm = normalizeTownKey(slugCandidate);
      if (slugNorm === '' || !WADENA_ALL_TOWNS.has(slugNorm)) return null;
      return formatTownDisplayName(slugCandidate);
    }
    return formatTownDisplayName(candidate);
  }

  return null;
}

/**
 * Discovers individual township page URLs from a county index HTML page or XML sitemap, enforcing
 * Stearns County's post-2024 `<lastmod>` freshness threshold and March-only filtering where set.
 */
export function discoverMnCountyTownLinks(
  profile: MnCountyTownPageProfile,
  indexBody: string,
  baseUrl: string,
  units: readonly BJurisdiction[] = [],
): DiscoverMnTownLinksResult {
  const links: DiscoveredMnTownLink[] = [];
  const skippedNovemberTowns: string[] = [];
  const skippedStalePages: string[] = [];
  let skippedNonTownLinks = 0;
  const seenTowns = new Set<string>();

  if (profile.indexKind === 'sitemap_xml') {
    const urlBlocks = [...indexBody.matchAll(/<url\b[^>]*>([\s\S]*?)<\/url>/giu)];
    const known = profile.knownTowns ?? new Set<string>();

    for (const block of urlBlocks) {
      const inner = block[1] ?? '';
      const locMatch = /<loc\b[^>]*>([\s\S]*?)<\/loc>/iu.exec(inner);
      const lastModMatch = /<lastmod\b[^>]*>([\s\S]*?)<\/lastmod>/iu.exec(inner);
      const rawLoc = words(locMatch?.[1] ?? '');
      const safe = officialUrl(rawLoc);
      if (safe === null) {
        skippedNonTownLinks += 1;
        continue;
      }
      let pathname: string;
      try {
        pathname = new URL(safe).pathname;
      } catch {
        skippedNonTownLinks += 1;
        continue;
      }
      const segments = pathname.split('/').filter((s) => s !== '');
      if (segments.length === 0 || segments.length > 2) {
        skippedNonTownLinks += 1;
        continue;
      }
      const rawSlug = segments.at(-1) ?? '';
      const slugNorm = normalizeTownKey(rawSlug.replace(/\.html?|\.php$/iu, ''));
      if (!known.has(slugNorm)) {
        skippedNonTownLinks += 1;
        continue;
      }

      const townName = formatTownDisplayName(rawSlug.replace(/\.html?|\.php$/iu, ''));
      const lastMod = extractIsoDatePrefix(lastModMatch?.[1]);

      // Skip stale pages (e.g. the 21 Stearns pages last changed in 2023 whose terms are over).
      if (profile.minLastMod !== null && (lastMod === null || lastMod < profile.minLastMod)) {
        skippedStalePages.push(townName);
        continue;
      }

      if (profile.marchTownsOnly && isMnNovemberTown(profile, townName, units)) {
        skippedNovemberTowns.push(townName);
        continue;
      }

      if (seenTowns.has(slugNorm)) continue;
      seenTowns.add(slugNorm);
      links.push({ townName, url: safe, lastMod });
    }

    return { links, skippedNovemberTowns, skippedStalePages, skippedNonTownLinks };
  }

  const $ = load(indexBody);
  $('script, style, noscript').remove();

  $('a[href]').each((_idx, el) => {
    const rawHref = $(el).attr('href')?.trim();
    if (!rawHref || rawHref.startsWith('#') || /^(?:javascript|mailto|tel):/iu.test(rawHref)) {
      skippedNonTownLinks += 1;
      return;
    }
    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      skippedNonTownLinks += 1;
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null) {
      skippedNonTownLinks += 1;
      return;
    }
    const townName = parseTownNameFromLink(profile, rawHref, safe, $(el).text());
    if (townName === null) {
      skippedNonTownLinks += 1;
      return;
    }

    const norm = normalizeTownKey(townName);
    if (norm === '' || seenTowns.has(norm)) return;

    if (profile.marchTownsOnly && isMnNovemberTown(profile, townName, units)) {
      seenTowns.add(norm);
      skippedNovemberTowns.push(townName);
      return;
    }

    seenTowns.add(norm);
    links.push({ townName, url: safe, lastMod: null });
  });

  return { links, skippedNovemberTowns, skippedStalePages, skippedNonTownLinks };
}

// --- Town page HTML parsing with strict zero-PII stripping ---

type ParsedTownRole = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
};

const EXCLUDED_TOWN_ROLE_RE =
  /\b(?:appointed|appt\.?|deputy|assistant|asst\.?|assessor|road\s+(?:supervisor|overseer|maintenance|foreman)|maintenance|planning|zoning|fire\s+(?:chief|warden)|weed\s+inspector|attorney|lawyer|engineer|administrator|building\s+inspector|constable|cemetery|hall\s+(?:rental|contact|manager)|webmaster)\b/iu;

const INLINE_PII_CUT_RE =
  /(?:\b(?:p\.?\s*o\.?\s*box|box\s+\d+|r\.?\s*r\.?\s*#?\d+|h\.?\s*c\.?\s*#?\d+|address|mailing|home|cell|phone|tel|fax|email|e-mail)\s*:?|\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b|\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b|\S+@\S+|\b\d{1,5}\s+(?:[NSEW]\.?\s+)?[A-Za-z0-9.'-]+(?:\s+[A-Za-z0-9.'-]+){0,4}\s+\b(?:st\.?|street|rd\.?|road|ave\.?|avenue|blvd\.?|boulevard|dr\.?|drive|ln\.?|lane|way|ct\.?|court|pl\.?|place|cir\.?|circle|hwy\.?|highway|trl\.?|trail|loop|cr|co\.?\s*rd\.?)\b|\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b|\b\d{5}(?:-\d{4})?\b)/iu;

const INLINE_NAME_ROLE_SUFFIX_RE =
  /^([A-Z][A-Za-z'.-]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][A-Za-z'.-]+){1,3})\s+((?:town(?:ship)?\s+)?(?:vice[\s-]+chair(?:person|man|woman)?|(?:town\s+board\s+)?chair(?:person|man|woman)?|supervisor(?:\s+(?:seat\s+)?(?:[A-E]|[1-5]))?|clerk\s*[-/&]\s*treasurer|clerk|treasurer))$/iu;

function classifyMnTownRole(
  rawRole: string,
  allowedRoles: MnTownPageAllowedRoles,
): ParsedTownRole | null {
  const text = words(rawRole)
    .replace(/[:\-–—•*]+$/u, '')
    .trim();
  if (text === '' || text.length > 90) return null;
  if (EXCLUDED_TOWN_ROLE_RE.test(text)) return null;

  const seatMatch = /\b(?:seat|position|pos\.?|district|supervisor)\s+([A-E]|[1-5])\b/iu.exec(text);
  const seat = seatMatch?.[1] !== undefined ? `Seat ${seatMatch[1].toUpperCase()}` : null;

  const isChair =
    /\b(?:town\s+board\s+)?chair(?:person|man|woman)?\b/iu.test(text) &&
    !/\bvice[\s-]+chair\b/iu.test(text);
  const isViceChair = /\bvice[\s-]+chair(?:person|man|woman)?\b/iu.test(text);
  const isSupervisor = /\bsupervisor\b/iu.test(text);
  const isClerkTreasurer = /\bclerk\s*[-/&]\s*treasurer\b/iu.test(text);
  const isClerk = !isClerkTreasurer && /\b(?:town(?:ship)?\s+)?clerk\b/iu.test(text);
  const isTreasurer = !isClerkTreasurer && /\b(?:town(?:ship)?\s+)?treasurer\b/iu.test(text);

  if (allowedRoles === 'chair_and_clerk') {
    if (isChair) {
      return {
        officeTitle: 'Town Board Chair',
        bodyName: 'Town Board',
        seat,
        role: 'Chair',
      };
    }
    if (isClerk) {
      return {
        officeTitle: 'Clerk',
        bodyName: null,
        seat: null,
        role: null,
      };
    }
    return null;
  }

  if (isChair) {
    return {
      officeTitle: 'Town Board Chair',
      bodyName: 'Town Board',
      seat,
      role: 'Chair',
    };
  }
  if (isViceChair) {
    return {
      officeTitle: 'Supervisor',
      bodyName: 'Town Board',
      seat,
      role: 'Vice Chair',
    };
  }
  if (isSupervisor) {
    return {
      officeTitle: 'Supervisor',
      bodyName: 'Town Board',
      seat,
      role: null,
    };
  }
  if (isClerkTreasurer) {
    return {
      officeTitle: 'Clerk-Treasurer',
      bodyName: null,
      seat: null,
      role: null,
    };
  }
  if (isClerk) {
    return {
      officeTitle: 'Clerk',
      bodyName: null,
      seat: null,
      role: null,
    };
  }
  if (isTreasurer) {
    return {
      officeTitle: 'Treasurer',
      bodyName: null,
      seat: null,
      role: null,
    };
  }
  return null;
}

function stripPiiAndExtractTerm(rawValue: string): {
  readonly nameText: string;
  readonly termEnd: string | null;
  readonly appointed: boolean;
} {
  const appointed = /\b(?:appointed|appt\.?)\b/iu.test(rawValue);
  const withoutPhonesZip = rawValue
    .replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b/gu, ' ')
    .replace(/\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b/gu, ' ')
    .replace(/\b\d{5}(?:-\d{4})?\b/gu, ' ');

  let termEnd: string | null = null;
  const isoMatch = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/u.exec(
    withoutPhonesZip,
  );
  const rangeMatch = /\b20\d{2}\s*[-–—]\s*(20[2-3]\d)\b/u.exec(withoutPhonesZip);
  const yearMatch = /\b(?:term|expires?|exp\.?|thru|through|ends?)\s*:?\s*(20[2-3]\d)\b/iu.exec(
    withoutPhonesZip,
  );
  const bareYears = [...withoutPhonesZip.matchAll(/\b(20[2-3]\d)\b/gu)]
    .map((m) => m[1])
    .filter((y): y is string => y !== undefined);
  const lastBareYear = bareYears.at(-1);
  if (isoMatch?.[1] !== undefined) {
    termEnd = isoMatch[1];
  } else if (rangeMatch?.[1] !== undefined) {
    termEnd = rangeMatch[1];
  } else if (yearMatch?.[1] !== undefined) {
    termEnd = yearMatch[1];
  } else if (lastBareYear !== undefined) {
    termEnd = lastBareYear;
  }

  let cut = rawValue;
  const pii = INLINE_PII_CUT_RE.exec(cut);
  if (pii !== null) {
    cut = cut.slice(0, pii.index);
  }
  // Cut at comma followed by digits/street/PO Box or role note.
  const commaParts = cut.split(',');
  if (commaParts.length > 1) {
    const second = words(commaParts[1] ?? '');
    if (!/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(second)) {
      cut = commaParts[0] ?? cut;
    }
  }

  const nameText = words(
    cut
      .replace(/\b20\d{2}\s*[-–—]\s*20\d{2}\b/gu, ' ')
      .replace(/\b(?:term|expires?|exp\.?|thru|through|ends?)\s*:?\s*20\d{2}\b/giu, ' ')
      .replace(/\b20[2-3]\d\b/gu, ' ')
      .replace(/\([^)]*\)/gu, ' ')
      .replace(/\s*[-–—|•*]+\s*$/u, '')
      .replace(/^\s*[-–—|•*:]+\s*/u, ''),
  );
  return { nameText, termEnd, appointed };
}

export type ParseMnTownPageResult = {
  readonly rows: readonly DirectoryRow[];
  readonly skippedRoles: readonly string[];
  readonly heldTurnoverRows: number;
  readonly refusedPlaceNames: readonly string[];
};

/**
 * Parses one Minnesota county township officer HTML page strictly in memory, stripping all home
 * addresses, phone numbers, and hidden emails so every returned row satisfies
 * `rowCarriesContact(row) === false`.
 */
export function parseMnCountyTownPage(
  profile: MnCountyTownPageProfile,
  townName: string,
  html: string,
  sourceUrl: string,
  readOn: string,
  lastMod: string | null = null,
  extraPlaceNames: readonly string[] = [],
): ParseMnTownPageResult {
  const $ = load(html);
  // Drop scripts, nav chrome, mailto/tel links, and hidden contact elements before reading text.
  $('script, style, noscript, nav, header, footer, a[href^="mailto:"], a[href^="tel:"]').remove();
  $('[style*="display:none"], [style*="display: none"], .hidden, [aria-hidden="true"]').remove();

  const placeNames = new Set<string>([
    normalizeTownKey(townName),
    normalizeTownKey(profile.county),
    ...extraPlaceNames.map(normalizeTownKey),
  ]);

  const pairs: { readonly roleRaw: string; readonly valueRaw: string }[] = [];

  // 1. Structured `<p><span>Role</span> Name</p>` / `<p><strong>Role</strong> Name</p>` (Aitkin, Stearns, Todd).
  $('p, li, div').each((_idx, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'div' && $(el).children('p, li, table, div').length > 0) return;
    const labelEl = $(el).children('span, strong, b').first();
    if (labelEl.length === 0) return;
    const roleRaw = words(labelEl.text());
    if (roleRaw === '' || roleRaw.length > 80) return;
    const clone = $(el).clone();
    clone.children('span, strong, b').first().remove();
    const valueRaw = words(clone.text());
    if (valueRaw !== '') {
      pairs.push({ roleRaw, valueRaw });
    }
  });

  // 2. Definition lists (`<dt>Role</dt><dd>Name</dd>`).
  $('dt').each((_idx, el) => {
    const roleRaw = words($(el).text());
    const dd = $(el).next('dd');
    const valueRaw = words(dd.text());
    if (roleRaw !== '' && valueRaw !== '') {
      pairs.push({ roleRaw, valueRaw });
    }
  });

  // 3. HTML tables (`<tr><td>Role</td><td>Name</td>[<td>Term</td>]</tr>`) — ignore address/phone/email columns.
  $('table').each((_tIdx, table) => {
    let roleCol = 0;
    let nameCol = 1;
    let termCol = -1;
    const headers = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((c) => words($(c).text()).toLowerCase());
    const hasHeader = headers.some((h) => /\b(?:office|title|position|role)\b/u.test(h));
    if (hasHeader) {
      roleCol = headers.findIndex((h) => /\b(?:office|title|position|role)\b/u.test(h));
      nameCol = headers.findIndex((h) => /\b(?:name|official|officer|member|incumbent)\b/u.test(h));
      termCol = headers.findIndex((h) => /\b(?:term|expir|ends?)\b/u.test(h));
      if (roleCol < 0) roleCol = 0;
      if (nameCol < 0) nameCol = roleCol === 0 ? 1 : 0;
    }

    const trs = $(table).find('tr').toArray();
    for (let rIdx = hasHeader ? 1 : 0; rIdx < trs.length; rIdx++) {
      const cells = $(trs[rIdx])
        .children('td, th')
        .toArray()
        .map((c) => words($(c).text()));
      if (cells.length < 2) continue;
      const roleRaw = cells[roleCol] ?? '';
      const nameRaw = cells[nameCol] ?? '';
      const termRaw = termCol >= 0 ? (cells[termCol] ?? '') : '';
      if (roleRaw !== '' && nameRaw !== '') {
        pairs.push({ roleRaw, valueRaw: termRaw !== '' ? `${nameRaw} ${termRaw}` : nameRaw });
      }
    }
  });

  // 4. Plain text lines (`Role: Name`, `Role - Name`, or `Role` line followed by `Name` line).
  // A `<br>` and the edge of a block end a line, also when the name is the block's own text.
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, p, li, div, tr, table').before('\n').after('\n');
  const textLines = $.root()
    .text()
    .split(/\r?\n/u)
    .map(words)
    .filter((line) => line !== '');

  for (let i = 0; i < textLines.length; i++) {
    const line = textLines[i] ?? '';
    const colon = /^([^:]{2,70}):\s*(.+)$/u.exec(line);
    if (colon?.[1] !== undefined && colon[2] !== undefined) {
      const left = words(colon[1]);
      const right = words(colon[2]);
      if (
        classifyMnTownRole(left, 'all_elected') === null &&
        classifyMnTownRole(right, 'all_elected') !== null
      ) {
        pairs.push({ roleRaw: right, valueRaw: left });
      } else {
        pairs.push({ roleRaw: left, valueRaw: right });
      }
      continue;
    }
    const glued =
      /^(Town\s+Board\s+Chair(?:person|man|woman)?|Vice[\s-]+Chair(?:person|man|woman)?|Chair(?:person|man|woman)?|Supervisor(?:\s*(?:Seat\s*)?[A-E1-5])?|Clerk\s*[-/&]\s*Treasurer|Clerk|Treasurer)(?=[A-Z][a-z])(.+)$/u.exec(
        line,
      );
    if (glued?.[1] !== undefined && glued[2] !== undefined) {
      pairs.push({ roleRaw: words(glued[1]), valueRaw: words(glued[2]) });
      continue;
    }
    const dash = /^([A-Za-z][A-Za-z0-9 ./'-]{2,55}?)\s+[-–—]\s+(.+)$/u.exec(line);
    if (dash?.[1] !== undefined && dash[2] !== undefined) {
      const left = words(dash[1]);
      const right = words(dash[2]);
      if (
        classifyMnTownRole(left, 'all_elected') === null &&
        classifyMnTownRole(right, 'all_elected') !== null
      ) {
        pairs.push({ roleRaw: right, valueRaw: left });
      } else {
        pairs.push({ roleRaw: left, valueRaw: right });
      }
      continue;
    }
    const standalone = classifyMnTownRole(line, 'all_elected');
    if (standalone !== null && i + 1 < textLines.length) {
      const next = textLines[i + 1] ?? '';
      if (classifyMnTownRole(next, 'all_elected') === null && !EXCLUDED_TOWN_ROLE_RE.test(next)) {
        pairs.push({ roleRaw: line, valueRaw: next });
        i += 1;
        continue;
      }
    }
    // Name-before-Role on adjacent lines (`Name` on line i, `Role` on line i+1).
    if (standalone === null && !EXCLUDED_TOWN_ROLE_RE.test(line) && i + 1 < textLines.length) {
      const next = textLines[i + 1] ?? '';
      const nextRole = classifyMnTownRole(next, 'all_elected');
      if (nextRole !== null) {
        const candidate = stripPiiAndExtractTerm(line).nameText;
        if (
          candidate !== '' &&
          (cleanHolder(candidate) !== null || holderName(normalizeCase(candidate)) !== null)
        ) {
          pairs.push({ roleRaw: next, valueRaw: line });
          i += 1;
          continue;
        }
      }
    }
    // Inline `Name Role` without colon or dash (e.g. `Jordan Averill Supervisor`, `Avery Quill Chair`).
    const inlineNoSep = INLINE_NAME_ROLE_SUFFIX_RE.exec(
      stripPiiAndExtractTerm(line).nameText !== ''
        ? line.replace(INLINE_PII_CUT_RE, '').trim()
        : line,
    );
    if (inlineNoSep?.[1] !== undefined && inlineNoSep[2] !== undefined) {
      const roleCandidate = words(inlineNoSep[2]);
      if (classifyMnTownRole(roleCandidate, 'all_elected') !== null) {
        pairs.push({ roleRaw: roleCandidate, valueRaw: words(inlineNoSep[1]) });
      }
    }
  }

  const turnoverHoldActive =
    readOn >= profile.turnoverHoldOn && (lastMod === null || lastMod < profile.turnoverHoldOn);

  const rows: DirectoryRow[] = [];
  const skippedRoles: string[] = [];
  const refusedPlaceNames: string[] = [];
  let heldTurnoverRows = 0;
  const seenRowKeys = new Set<string>();
  const boardMemberIndexByName = new Map<string, number>();
  let boardSeatCount = 0;
  const hasFiveSeatMarker = pairs.some((p) =>
    /\b(?:seat|position|supervisor)\s+[DE45]\b/iu.test(p.roleRaw),
  );
  const maxBoardSeats = hasFiveSeatMarker ? 5 : 3;

  for (const pair of pairs) {
    const classified = classifyMnTownRole(pair.roleRaw, profile.allowedRoles);
    if (classified === null) {
      if (
        classifyMnTownRole(pair.roleRaw, 'all_elected') !== null ||
        EXCLUDED_TOWN_ROLE_RE.test(pair.roleRaw)
      ) {
        skippedRoles.push(pair.roleRaw);
      }
      continue;
    }

    const { nameText, termEnd, appointed } = stripPiiAndExtractTerm(pair.valueRaw);
    if (appointed || nameText === '') continue;

    if (termEnd !== null && !isTermCurrentForElection(termEnd, null, readOn)) {
      continue;
    }

    const rowTermIso =
      termEnd !== null ? normalizeTermEndIso(termEnd, { state: 'MN', unitKind: 'township' }) : null;
    const survivesTurnover = rowTermIso !== null && rowTermIso > profile.turnoverHoldOn;
    if (turnoverHoldActive && !survivesTurnover) {
      heldTurnoverRows += 1;
      continue;
    }

    const normCandidate = normalizeTownKey(nameText);
    if (placeNames.has(normCandidate)) {
      refusedPlaceNames.push(nameText);
      continue;
    }

    const holder = cleanHolder(nameText) ?? holderName(normalizeCase(nameText));
    if (holder === null) continue;
    if (placeNames.has(normalizeTownKey(holder.full))) {
      refusedPlaceNames.push(holder.full);
      continue;
    }

    const dedupKey = `${classified.officeTitle.toLowerCase()}|${(classified.seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seenRowKeys.has(dedupKey)) continue;

    // Keep Chairperson/Chairman as 1 of the 3 board supervisors (never add a 4th seat):
    // deduplicate the same person across Town Board Chair / Vice Chair / Supervisor, and never
    // emit more Town Board rows than the board size.
    const isBoardRow = classified.bodyName === 'Town Board';
    if (isBoardRow) {
      const personKey = holder.full.toLowerCase();
      const existingIdx = boardMemberIndexByName.get(personKey);
      if (existingIdx !== undefined) {
        const existing = rows[existingIdx];
        if (existing !== undefined && existing.role === null && classified.role !== null) {
          rows[existingIdx] = directoryRow({
            directory: profile.directory,
            unit: {
              state: 'MN',
              name: townName,
              kind: 'township',
              county: profile.county,
            },
            officeTitle: classified.officeTitle,
            bodyName: classified.bodyName,
            seat: classified.seat ?? existing.seat,
            holder,
            role: classified.role,
            termEnd: termEnd ?? existing.termEnd,
            selection: 'elected',
            sourceUrl,
            quote: existing.quote,
            readOn,
            asOf: lastMod,
          });
        }
        seenRowKeys.add(dedupKey);
        continue;
      }
      if (boardSeatCount >= maxBoardSeats) continue;
      boardSeatCount += 1;
    }

    seenRowKeys.add(dedupKey);

    const quoteParts = [
      `${townName} Township`,
      classified.officeTitle,
      classified.seat,
      holder.full,
      termEnd ? `term ends ${termEnd}` : null,
    ].filter((p): p is string => p !== null && p !== '');

    const built = directoryRow({
      directory: profile.directory,
      unit: {
        state: 'MN',
        name: townName,
        kind: 'township',
        county: profile.county,
      },
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      seat: classified.seat,
      holder,
      role: classified.role,
      termEnd,
      selection: 'elected',
      sourceUrl,
      quote: words(quoteParts.join(' | ')),
      readOn,
      asOf: lastMod,
    });
    if (!rowCarriesContact(built)) {
      if (isBoardRow) {
        boardMemberIndexByName.set(holder.full.toLowerCase(), rows.length);
      }
      rows.push(built);
    }
  }

  return { rows, skippedRoles, heldTurnoverRows, refusedPlaceNames };
}

export type ReadMnTownPagesOptions = {
  readonly units?: readonly BJurisdiction[];
};

/**
 * Networked reader for multi-page Minnesota county township directories. Streams the county index
 * (or XML sitemap) and each eligible township page transiently in memory with zero PII retained.
 */
export async function readMnCountyTownPages(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
  options: ReadMnTownPagesOptions = {},
): Promise<DirectoryRead> {
  const profile = getMnCountyTownPageProfile(entry.directory);
  if (profile === null) {
    return { kind: 'format', directory: entry.directory, url: entry.landing_url };
  }

  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }

  const indexFetch = await streamTransient(
    ctx,
    profile.indexUrl,
    'MN',
    entry.max_bytes ?? undefined,
  );
  if (indexFetch.kind !== 'ok') return readFailure(entry.directory, indexFetch);

  const discovered = discoverMnCountyTownLinks(
    profile,
    indexFetch.bytes.toString('utf8'),
    indexFetch.finalUrl,
    options.units,
  );
  if (discovered.links.length === 0) {
    return { kind: 'not_found', directory: entry.directory, url: indexFetch.finalUrl };
  }

  const rows: DirectoryRow[] = [];
  let documents = 1;
  for (const link of discovered.links) {
    const pageFetch = await streamTransient(ctx, link.url, 'MN');
    if (pageFetch.kind !== 'ok') continue;
    documents += 1;
    const parsed = parseMnCountyTownPage(
      profile,
      link.townName,
      pageFetch.bytes.toString('utf8'),
      pageFetch.finalUrl,
      readOn,
      link.lastMod,
    );
    rows.push(...parsed.rows);
  }

  if (rows.length === 0) {
    return { kind: 'format', directory: entry.directory, url: indexFetch.finalUrl };
  }

  return finalizeDirectoryRead(entry.directory, indexFetch.finalUrl, rows, documents);
}
