// Multi-page county-hosted town/township directory reader and Green County Wisconsin single-PDF
// directory parser.
//
// Covers counties that publish one HTML page per town, township, village, or city on the county's
// own site:
// - Wisconsin: Douglas (19 municipalities), Buffalo (19), Sawyer (10), and Iron (including the
//   four towns not covered by other lists: Kimball, Knight, Mercer, and Sherman = 18 seats).
// - Arkansas: Crittenden County (13 cities/towns).
// - Illinois: Warren County (18 townships).
// - Michigan second-source county directories (corroborating/fallback when the township
//   association removes names): Osceola (15), Missaukee (16), and Sanilac (19).
// - Wisconsin Green County 2026-2027 single PDF directory (replacing 24 single pages, including
//   page-break handling where County Board District 24 splits across pages).
//
// Explicit stale-source exclusion: Grundy County, Missouri town pages (`grundycountymo.com`,
// last updated February 2024, stale past later elections) are explicitly refused and never loaded.
//
// Privacy and freshness invariants:
// - All HTML and PDF responses are streamed transiently in memory (`transientStream: true`).
// - Street addresses, PO boxes, telephone numbers, and email addresses are stripped at parse time.
// - Names appearing across the county site's shared navigation frame on multiple town pages are
//   automatically removed before emitting rows.
// - Wisconsin local/town seats enforce the April 20, 2027 spring election turnover hold while
//   keeping Green County Board supervisors (terms through April 2028) current.
import { load } from 'cheerio';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import { isHeldByWiSpringTurnover } from './mi-wi-county-books.ts';
import {
  directoryRow,
  holderName,
  officialUrl,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

/** Official Green County, Wisconsin 2026-2027 single-file county directory PDF (replaces 24 single pages). */
export const WI_GREEN_COUNTY_DIRECTORY_URL =
  'https://www.greencountywi.org/DocumentCenter/View/334/2026-2027-Green-County-Directory-PDF';

/** The four Iron County, Wisconsin towns not covered by other lists (18 open seats). */
export const WI_IRON_MISSING_TOWNS: readonly string[] = [
  'Kimball',
  'Knight',
  'Mercer',
  'Sherman',
] as const;

export type CountyTownPagesRole = 'primary' | 'corroborating_fallback';

export type CountyTownPageProfile = {
  readonly directory: string;
  readonly state: 'WI' | 'AR' | 'IL' | 'MI';
  readonly county: string;
  readonly countyGeoid: string;
  readonly indexUrl: string;
  readonly host: string;
  readonly pathPattern: RegExp;
  readonly defaultUnitKind: DirectoryUnitKind;
  readonly role: CountyTownPagesRole;
  readonly turnoverHoldOn: string | null;
  /** Optional explicit town focus list (e.g. Iron County's four missing towns). */
  readonly priorityTowns?: readonly string[];
  readonly expectedPages: number;
};

/**
 * Stale county town-page sources that MUST NOT be loaded.
 * Grundy County, Missouri town pages (`grundycountymo.com`) were last updated in February 2024,
 * before subsequent township elections, so loading them would emit stale officeholders.
 */
export const EXCLUDED_COUNTY_TOWN_PAGE_SOURCES: readonly {
  readonly host: string;
  readonly state: string;
  readonly county: string;
  readonly reason: string;
}[] = [
  {
    host: 'grundycountymo.com',
    state: 'MO',
    county: 'Grundy',
    reason: 'stale_pre_election_feb_2024',
  },
];

/** True when a URL points to an explicitly excluded stale county town-page host (e.g. Grundy County, MO). */
export function isExcludedCountyTownPageHost(rawUrl: string): boolean {
  let host: string;
  try {
    host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./u, '');
  } catch {
    return false;
  }
  return EXCLUDED_COUNTY_TOWN_PAGE_SOURCES.some(
    (entry) => host === entry.host || host.endsWith(`.${entry.host}`),
  );
}

/** True when a directory key or county/state pair is an excluded stale town-page source. */
export function isExcludedCountyTownPageDirectory(
  directory: string,
  state?: string,
  county?: string,
): boolean {
  const lowerDir = directory.toLowerCase();
  if (lowerDir.startsWith('mo-grundy')) return true;
  if (state !== undefined && county !== undefined) {
    const st = state.toUpperCase();
    const cty = county
      .toLowerCase()
      .replace(/\s+county$/u, '')
      .trim();
    return EXCLUDED_COUNTY_TOWN_PAGE_SOURCES.some(
      (entry) => entry.state === st && entry.county.toLowerCase() === cty,
    );
  }
  return false;
}

export const COUNTY_TOWN_PAGE_PROFILES: Readonly<Record<string, CountyTownPageProfile>> = {
  'wi-douglas-town-pages': {
    directory: 'wi-douglas-town-pages',
    state: 'WI',
    county: 'Douglas',
    countyGeoid: '55031',
    indexUrl: 'https://www.douglascountywi.gov/507/Town-Village-Officials',
    host: 'www.douglascountywi.gov',
    pathPattern: /^\/\d{2,5}\/[A-Za-z][A-Za-z0-9_-]*\/?$/u,
    defaultUnitKind: 'township',
    role: 'primary',
    turnoverHoldOn: '2027-04-20',
    expectedPages: 19,
  },
  'wi-buffalo-town-pages': {
    directory: 'wi-buffalo-town-pages',
    state: 'WI',
    county: 'Buffalo',
    countyGeoid: '55011',
    indexUrl: 'https://www.buffalocountywi.gov/',
    host: 'www.buffalocountywi.gov',
    pathPattern: /^\/municipality\/[A-Za-z0-9_-]+\/?$/iu,
    defaultUnitKind: 'township',
    role: 'primary',
    turnoverHoldOn: '2027-04-20',
    expectedPages: 19,
  },
  'wi-sawyer-town-pages': {
    directory: 'wi-sawyer-town-pages',
    state: 'WI',
    county: 'Sawyer',
    countyGeoid: '55113',
    indexUrl: 'https://www.sawyercounty.gov/314/Municipal-Govt-Contacts',
    host: 'www.sawyercounty.gov',
    pathPattern: /^\/\d{2,5}\/(?:Town|Village|City)-of-[A-Za-z0-9_-]+\/?$/iu,
    defaultUnitKind: 'township',
    role: 'primary',
    turnoverHoldOn: '2027-04-20',
    expectedPages: 10,
  },
  'wi-iron-town-pages': {
    directory: 'wi-iron-town-pages',
    state: 'WI',
    county: 'Iron',
    countyGeoid: '55051',
    indexUrl: 'https://www.co.iron.wi.gov/170/Municipalities',
    host: 'www.co.iron.wi.gov',
    pathPattern: /^\/\d{2,5}\/Town-of-[A-Za-z0-9_-]+\/?$/iu,
    defaultUnitKind: 'township',
    role: 'primary',
    turnoverHoldOn: '2027-04-20',
    priorityTowns: WI_IRON_MISSING_TOWNS,
    expectedPages: 10,
  },
  'ar-crittenden-town-pages': {
    directory: 'ar-crittenden-town-pages',
    state: 'AR',
    county: 'Crittenden',
    countyGeoid: '05035',
    indexUrl: 'https://www.crittendencountyar.org/',
    host: 'www.crittendencountyar.org',
    pathPattern: /^\/[A-Za-z0-9_-]{3,80}\/?$/u,
    defaultUnitKind: 'city',
    role: 'primary',
    turnoverHoldOn: null,
    expectedPages: 13,
  },
  'il-warren-town-pages': {
    directory: 'il-warren-town-pages',
    state: 'IL',
    county: 'Warren',
    countyGeoid: '17187',
    indexUrl: 'https://warrencountyil.gov/townships/',
    host: 'warrencountyil.gov',
    pathPattern: /^\/townships\/[A-Za-z0-9_-]+\/?$/iu,
    defaultUnitKind: 'township',
    role: 'primary',
    turnoverHoldOn: null,
    expectedPages: 18,
  },
  'mi-osceola-town-pages': {
    directory: 'mi-osceola-town-pages',
    state: 'MI',
    county: 'Osceola',
    countyGeoid: '26133',
    indexUrl: 'https://www.osceola-county.org/',
    host: 'www.osceola-county.org',
    pathPattern: /^\/residents\/townships\/[A-Za-z0-9_-]+\/(?:index\.php)?$/iu,
    defaultUnitKind: 'township',
    role: 'corroborating_fallback',
    turnoverHoldOn: null,
    expectedPages: 15,
  },
  'mi-missaukee-town-pages': {
    directory: 'mi-missaukee-town-pages',
    state: 'MI',
    county: 'Missaukee',
    countyGeoid: '26113',
    indexUrl: 'https://www.missaukee.org/',
    host: 'www.missaukee.org',
    pathPattern: /^\/government\/local_governments\/[A-Za-z0-9_-]+\/(?:index\.php)?$/iu,
    defaultUnitKind: 'township',
    role: 'corroborating_fallback',
    turnoverHoldOn: null,
    expectedPages: 16,
  },
  'mi-sanilac-town-pages': {
    directory: 'mi-sanilac-town-pages',
    state: 'MI',
    county: 'Sanilac',
    countyGeoid: '26151',
    indexUrl: 'https://www.sanilaccounty.gov/',
    host: 'www.sanilaccounty.gov',
    pathPattern: /^\/government\/townships\/[A-Za-z0-9_-]+\.php$/iu,
    defaultUnitKind: 'township',
    role: 'corroborating_fallback',
    turnoverHoldOn: null,
    expectedPages: 19,
  },
};

export function getCountyTownPageProfile(directory: string): CountyTownPageProfile | null {
  return COUNTY_TOWN_PAGE_PROFILES[directory] ?? null;
}

// --- Shared parsing helpers (zero-PII) ---

const VACANT_RE =
  /^(?:vacant|vacancy|open|none|n\/a|tbd|unfilled|pending|to\s+be\s+determined|appointment\s+in\s+process)$/iu;

const APPOINTED_OR_STAFF_ROLE_RE =
  /\b(?:appointed|deputy|assistant|asst\.?|administrator|manager|attorney|solicitor|engineer|zoning|planning|building\s+inspector|public\s+works|fire\s+chief|police\s+chief|marshal|superintendent|maintenance|sexton|cemetery|library|board\s+of\s+review|health\s+officer|road\s+crew|highway\s+foreman|animal\s+control|emergency\s+management|webmaster|staff|office\s+hours)\b/iu;

const FIRM_RE =
  /\b(?:llc|l\.l\.c\.?|llp|inc\.?|corp\.?|company|associates?|appraisal|assessing|assessment|consulting|services|bank|insurance)\b/iu;

function stripContactDetails(raw: string): string {
  return words(
    raw
      .replace(/[\u200b-\u200f\ufeff]/gu, ' ')
      .replace(/\[email\s*protected\]/giu, ' ')
      .replace(/\S+@\S+/gu, ' ')
      .replace(
        /\b(?:e-?mail|phone|ph\.?|cell|home|work|office|fax|tel\.?|hall|address)\s*:?.*$/iu,
        '',
      )
      .replace(/\.?\s*\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b\d{3}\s*[-–—.]\s*\d{4}\b.*$/u, '')
      .replace(/\.?\s*\b(?:p\.?\s*o\.?\s*box|box\s+\d+)\b.*$/iu, '')
      .replace(/\.?\s*\b(?:[NSEW]\d{2,6}|\d{2,6}[NSEW])\s+[A-Za-z0-9.'#-]+.*$/u, '')
      .replace(
        /\.?\s*\b\d{1,5}\s+(?:(?:N|S|E|W|North|South|East|West)\.?\s+)?[A-Za-z0-9.'#-]+(?:\s+[A-Za-z0-9.'#-]+){0,4}\s+(?:st(?:reet)?|rd|road|ave(?:nue)?|blvd|dr(?:ive)?|ln|lane|way|ct|court|pl|place|cir|circle|hwy|highway|trl|trail|pkwy|wi\b|mi\b|il\b|ar\b)\b.*$/iu,
        '',
      )
      .replace(/\b\d{5}(?:-\d{4})?\b.*$/u, '')
      .replace(/[,;:\-–—]+$/u, '')
      .replace(/^[,;:\-–—]+/u, ''),
  );
}

function parsePerson(raw: string): HolderName | null {
  let cleaned = stripContactDetails(raw)
    .replace(/[“”"]/gu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\b([A-Z])\.([A-Z][a-z])/gu, '$1. $2')
    .trim();
  if (!/\b(?:jr|sr)\.$/iu.test(cleaned)) {
    cleaned = cleaned.replace(/\.+$/u, '').trim();
  }
  if (cleaned === '' || /\d/u.test(cleaned) || VACANT_RE.test(cleaned) || FIRM_RE.test(cleaned)) {
    return null;
  }
  if (
    /^(?:city|town|village|township|county|district|board|chair|chairman|chairperson|supervisor|clerk|treasurer|assessor|trustee|mayor|alderman|council|member|highway|constable|office|vacant)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }
  const normalized = /^[A-Z\s.'-]+$/u.test(cleaned) ? normalizeCase(cleaned) : cleaned;
  const parsed = cleanHolder(normalized) ?? holderName(normalized);
  if (parsed === null || FIRM_RE.test(parsed.full)) return null;
  return parsed;
}

function normalizeUnitSlug(raw: string): string {
  return words(raw)
    .replace(/,\s*(?:town(?:ship)?|village|city)\s+of$/iu, '')
    .replace(/^(?:town(?:ship)?|village|city)\s+of\s+/iu, '')
    .replace(/\s+(?:township|twp\.?|town|village|city)$/iu, '')
    .replace(/[-_]+/gu, ' ')
    .replace(/[.,':;]+/gu, '')
    .toLowerCase()
    .trim();
}

function inferUnitKind(
  label: string,
  url: string,
  defaultKind: DirectoryUnitKind,
): DirectoryUnitKind {
  const combined = `${label} ${url}`.toLowerCase();
  if (/\bvillage\b/u.test(combined)) return 'village';
  if (/\bcity\b/u.test(combined)) return 'city';
  if (/\btownship\b|\btwp\b/u.test(combined)) return 'township';
  if (/\btown\b/u.test(combined)) {
    return defaultKind === 'city' ? 'city' : 'township';
  }
  return defaultKind;
}

function formatUnitDisplayName(rawLabel: string, kind: DirectoryUnitKind): string {
  const stripped = words(rawLabel)
    .replace(/,\s*(?:town(?:ship)?|village|city)\s+of$/iu, '')
    .replace(/^(?:town(?:ship)?|village|city)\s+of\s+/iu, '')
    .replace(/\s+(?:township|twp\.?|town|village|city)$/iu, '')
    .trim();
  const base = /^[A-Z\s.'-]+$/u.test(stripped) ? normalizeCase(stripped) : stripped;
  if (kind === 'village') return `${base} village`;
  if (kind === 'city') return `${base} city`;
  return `${base} town`;
}

type RoleResolution = {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
};

/** Maps a printed municipal/township officer title to canonical officeTitle and bodyName. */
function resolveLocalTownOffice(
  rawRole: string,
  state: 'WI' | 'AR' | 'IL' | 'MI',
  unitKind: DirectoryUnitKind,
): RoleResolution | null {
  let role = words(rawRole)
    .replace(/[,:\-–—]+$/u, '')
    .trim();
  if (role === '' || APPOINTED_OR_STAFF_ROLE_RE.test(role)) return null;
  if (state === 'IL') {
    const prefixedTwp = /^[A-Za-z][A-Za-z .'-]{1,35}\s+(?:twp\.?|township)\s+(.+)$/iu.exec(role);
    if (prefixedTwp?.[1] !== undefined) {
      role = words(prefixedTwp[1]);
    }
  }

  if (/^(?:town\s+)?chair(?:man|woman|person)?$/iu.test(role)) {
    return { officeTitle: 'Town Chair', bodyName: 'Town Board', seat: 'Chair' };
  }
  if (/^(?:village\s+)?president$/iu.test(role)) {
    return {
      officeTitle: unitKind === 'village' ? 'Village President' : 'President',
      bodyName: unitKind === 'village' ? 'Village Board' : 'Town Board',
      seat: 'President',
    };
  }
  if (/^mayor$/iu.test(role)) {
    return { officeTitle: 'Mayor', bodyName: 'Mayor', seat: null };
  }
  const supNum = /^(?:town\s+)?supervisor(?:\s*(?:#|no\.?|seat|district)?\s*(\d+|[a-z]))?$/iu.exec(
    role,
  );
  if (supNum !== null) {
    if (state === 'MI' || state === 'IL') {
      return {
        officeTitle: 'Township Supervisor',
        bodyName: 'Township Board',
        seat: supNum[1] ? `Seat ${supNum[1]}` : null,
      };
    }
    return {
      officeTitle: 'Town Supervisor',
      bodyName: 'Town Board',
      seat: supNum[1] ? `Supervisor ${supNum[1]}` : null,
    };
  }
  const trusteeMatch =
    /^(?:(?:township|village|town)\s+)?trustee(?:\s*(?:#|no\.?|seat|ward|district)?\s*(\d+))?$/iu.exec(
      role,
    );
  if (trusteeMatch !== null) {
    const bodyName =
      unitKind === 'village'
        ? 'Village Board'
        : state === 'MI' || state === 'IL'
          ? 'Township Board'
          : 'Town Board';
    return {
      officeTitle: unitKind === 'village' ? 'Village Trustee' : 'Township Trustee',
      bodyName,
      seat: trusteeMatch[1] ? `Seat ${trusteeMatch[1]}` : null,
    };
  }
  const alderMatch =
    /^(?:alder(?:man|woman|person)|council\s*(?:member|man|woman|person))(?:\s*,?\s*(?:ward|district|position|pos\.?|seat)?\s*(\d+|[a-z]))?$/iu.exec(
      role,
    );
  if (alderMatch !== null) {
    return {
      officeTitle: state === 'AR' ? 'Alderman' : 'Council Member',
      bodyName: 'City Council',
      seat: alderMatch[1] ? `Ward ${alderMatch[1]}` : null,
    };
  }
  if (/^(?:(?:town|township|village|city)\s+)?clerk\s*(?:\/|&|and|-)\s*treasurer$/iu.test(role)) {
    return { officeTitle: 'Clerk-Treasurer', bodyName: 'Clerk-Treasurer', seat: null };
  }
  if (/^(?:(?:town|township|village|city)\s+)?clerk$/iu.test(role)) {
    const prefix =
      state === 'MI' || state === 'IL'
        ? 'Township'
        : unitKind === 'village'
          ? 'Village'
          : unitKind === 'city'
            ? 'City'
            : 'Town';
    return { officeTitle: `${prefix} Clerk`, bodyName: `${prefix} Clerk`, seat: null };
  }
  if (/^(?:(?:town|township|village|city)\s+)?treasurer$/iu.test(role)) {
    const prefix =
      state === 'MI' || state === 'IL'
        ? 'Township'
        : unitKind === 'village'
          ? 'Village'
          : unitKind === 'city'
            ? 'City'
            : 'Town';
    return { officeTitle: `${prefix} Treasurer`, bodyName: `${prefix} Treasurer`, seat: null };
  }
  if (/^(?:recorder|city\s+recorder|recorder\s*\/\s*treasurer)$/iu.test(role) && state === 'AR') {
    return { officeTitle: 'Recorder-Treasurer', bodyName: 'Recorder-Treasurer', seat: null };
  }
  if (
    /^(?:highway\s+commissioner|road\s+commissioner|rd\.?\s*comm\.?)$/iu.test(role) &&
    state === 'IL'
  ) {
    return { officeTitle: 'Highway Commissioner', bodyName: 'Highway Commissioner', seat: null };
  }
  if (/^(?:township\s+)?assessor$/iu.test(role) && state === 'IL') {
    return { officeTitle: 'Township Assessor', bodyName: 'Township Assessor', seat: null };
  }
  if (/^(?:town\s+)?constable$/iu.test(role) && state === 'WI') {
    return { officeTitle: 'Constable', bodyName: 'Constable', seat: null };
  }
  return null;
}

export type DiscoveredTownPageLink = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly url: string;
};

/**
 * Discovers per-town/per-municipality links on a county index HTML page matching `profile.host`
 * and `profile.pathPattern`. Refuses excluded stale hosts such as `grundycountymo.com`.
 */
export function discoverCountyTownPageLinks(
  indexHtml: string,
  profile: CountyTownPageProfile,
  opts: { readonly onlyPriorityTowns?: boolean } = {},
): readonly DiscoveredTownPageLink[] {
  if (
    isExcludedCountyTownPageHost(profile.indexUrl) ||
    isExcludedCountyTownPageDirectory(profile.directory, profile.state, profile.county)
  ) {
    return [];
  }
  const $ = load(indexHtml);
  const prioritySet =
    opts.onlyPriorityTowns && profile.priorityTowns !== undefined
      ? new Set(profile.priorityTowns.map(normalizeUnitSlug))
      : null;

  const seenUrls = new Set<string>();
  const out: DiscoveredTownPageLink[] = [];
  const expectedHost = profile.host.toLowerCase().replace(/^www\./u, '');
  let normalizedIndexUrl = profile.indexUrl;
  try {
    const idxParsed = new URL(profile.indexUrl);
    idxParsed.hash = '';
    idxParsed.search = '';
    normalizedIndexUrl = idxParsed.href;
  } catch {
    // keep raw
  }

  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    if (!href || href.trim().startsWith('#')) return;
    let parsed: URL;
    try {
      parsed = new URL(href.trim(), profile.indexUrl);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    if (isExcludedCountyTownPageHost(parsed.href)) return;
    const host = parsed.hostname.toLowerCase().replace(/^www\./u, '');
    if (host !== expectedHost) return;
    if (!profile.pathPattern.test(parsed.pathname)) return;

    parsed.hash = '';
    parsed.search = '';
    const hrefClean = parsed.href;
    if (hrefClean === normalizedIndexUrl || seenUrls.has(hrefClean)) return;

    const rawText = words($(el).text());
    if (rawText === '' || rawText.length > 80) return;
    if (
      /\b(?:home|contact|calendar|minutes|agendas?|news|departments?|directory|search|government|how\s+do\s+i|taxes?|land\s+sales?|maps?|gis|campgrounds?|privacy|about\s+us|services|residents|business|community|officials|municipalities|townships?|skip\s+to)\b/iu.test(
        rawText,
      )
    ) {
      return;
    }
    const slug = normalizeUnitSlug(rawText);
    if (slug === '' || (prioritySet !== null && !prioritySet.has(slug))) return;

    const unitKind = inferUnitKind(rawText, parsed.pathname, profile.defaultUnitKind);
    const unitName = formatUnitDisplayName(rawText, unitKind);
    seenUrls.add(hrefClean);
    out.push({ unitName, unitKind, url: hrefClean });
  });

  return out;
}

export type TownPageInput = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly url: string;
  readonly html: string;
};

type RawTownCandidate = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly url: string;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly holder: HolderName;
};

const INLINE_ROLE_NAME_RE =
  /^([A-Za-z][A-Za-z0-9 /&'#-]{1,42}?)\s*(?::|\t|,\s+|\s+[-–—]\s*|\s*[-–—]\s+|\s{2,})\s*(.+)$/u;

function extractCandidatesFromTownHtml(
  page: TownPageInput,
  profile: CountyTownPageProfile,
): RawTownCandidate[] {
  const $ = load(page.html);
  $('script, style, noscript, svg, template').remove();
  $('br').replaceWith('\n');
  const candidates: RawTownCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (roleText: string, nameText: string) => {
    const resolved = resolveLocalTownOffice(roleText, profile.state, page.unitKind);
    if (resolved === null) return;
    const holder = parsePerson(nameText);
    if (holder === null) return;
    const key = `${resolved.officeTitle}|${resolved.seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({
      unitName: page.unitName,
      unitKind: page.unitKind,
      url: page.url,
      officeTitle: resolved.officeTitle,
      bodyName: resolved.bodyName,
      seat: resolved.seat,
      holder,
    });
  };

  // 1. Table rows: [Role, Name, ...]
  $('tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()))
      .filter((c) => c !== '');
    if (cells.length >= 2) {
      const first = cells[0] ?? '';
      const second = cells[1] ?? '';
      if (resolveLocalTownOffice(first, profile.state, page.unitKind) !== null) {
        pushCandidate(first, second);
      } else if (resolveLocalTownOffice(second, profile.state, page.unitKind) !== null) {
        pushCandidate(second, first);
      }
    }
  });

  const processLineList = (list: readonly string[]): void => {
    for (let i = 0; i < list.length; i += 1) {
      const line = list[i] ?? '';
      const inline = INLINE_ROLE_NAME_RE.exec(line);
      if (inline?.[1] && inline[2]) {
        if (resolveLocalTownOffice(inline[1], profile.state, page.unitKind) !== null) {
          pushCandidate(inline[1], inline[2]);
          continue;
        }
        // Single-line name-first layout: `Name, <Township> Twp <Role>, <address>`
        const afterFirstComma = inline[2].split(',')[0]?.trim() ?? '';
        if (
          afterFirstComma !== '' &&
          resolveLocalTownOffice(afterFirstComma, profile.state, page.unitKind) !== null &&
          parsePerson(inline[1]) !== null
        ) {
          pushCandidate(afterFirstComma, inline[1]);
          continue;
        }
      }
      // Two-line pattern: Role on line i (optionally ending with comma), Name on line i+1.
      if (resolveLocalTownOffice(line, profile.state, page.unitKind) !== null) {
        const next = list[i + 1] ?? '';
        if (next !== '' && resolveLocalTownOffice(next, profile.state, page.unitKind) === null) {
          pushCandidate(line, next);
        }
        continue;
      }
      // Two-line name-first pattern (e.g. Warren County IL): Name on line i,
      // `<Township> Twp <Role>, <address>` on line i+1.
      const next = list[i + 1] ?? '';
      if (next !== '' && parsePerson(line) !== null) {
        const roleBeforeComma = next.split(',')[0]?.trim() ?? '';
        if (
          roleBeforeComma !== '' &&
          resolveLocalTownOffice(roleBeforeComma, profile.state, page.unitKind) !== null
        ) {
          pushCandidate(roleBeforeComma, line);
        }
      }
    }
  };

  // 1b. Table cells whose own content stacks Role/Name across `<br>` lines (e.g. Douglas County WI)
  // are parsed strictly within each cell so lines never bleed across adjacent table rows/columns.
  $('td, th').each((_, el) => {
    if ($(el).children('p, li, div, table, tr, td, th, h1, h2, h3, h4, h5').length > 0) return;
    const cellLines = $(el)
      .text()
      .split(/\r?\n/u)
      .map((part) => part.trim())
      .filter((part) => part !== '');
    if (cellLines.length > 0) {
      processLineList(cellLines);
    }
  });

  // 2. Definition lists and labeled paragraphs / list items / headings.
  $('dt').each((_, dt) => {
    const roleText = words($(dt).text());
    const nameText = words($(dt).next('dd').text());
    if (roleText !== '' && nameText !== '') {
      pushCandidate(roleText, nameText);
    }
  });

  const lines: string[] = [];
  $('h1, h2, h3, h4, h5, p, li, div').each((_, el) => {
    if ($(el).children('p, li, div, table, tr, td, th, h1, h2, h3, h4, h5').length > 0) return;
    const text = $(el).text();
    for (const part of text.split(/\r?\n/u)) {
      const trimmed = part.trim();
      if (trimmed !== '') lines.push(trimmed);
    }
  });
  processLineList(lines);

  return candidates;
}

/**
 * Identifies person names repeated across a county site's shared navigation frame (appearing on
 * at least 3 pages and at least half of all parsed town pages) so frame names are stripped out.
 */
export function detectCountyFrameNames(
  perPageCandidates: readonly (readonly RawTownCandidate[])[],
): ReadonlySet<string> {
  if (perPageCandidates.length < 3) return new Set();
  const pageCountByName = new Map<string, number>();
  for (const list of perPageCandidates) {
    const uniqueOnPage = new Set(list.map((c) => c.holder.full.toLowerCase()));
    for (const name of uniqueOnPage) {
      pageCountByName.set(name, (pageCountByName.get(name) ?? 0) + 1);
    }
  }
  const threshold = Math.max(3, Math.ceil(perPageCandidates.length * 0.5));
  const frameNames = new Set<string>();
  for (const [name, count] of pageCountByName) {
    if (count >= threshold) {
      frameNames.add(name);
    }
  }
  return frameNames;
}

/**
 * Pure parser for a batch of county-hosted per-town HTML pages (Douglas, Buffalo, Sawyer, Iron
 * in WI; Crittenden in AR; Warren in IL; Osceola, Missaukee, Sanilac in MI).
 * Strips site-frame names, drops all contact PII, enforces WI spring turnover holds, and refuses
 * excluded stale county hosts such as Grundy County, Missouri.
 */
export function parseCountyTownPages(input: {
  readonly profile: CountyTownPageProfile;
  readonly pages: readonly TownPageInput[];
  readonly readOn: string;
  readonly onlyPriorityTowns?: boolean;
}): DirectoryRead {
  const { profile, pages, readOn } = input;
  if (
    isExcludedCountyTownPageHost(profile.indexUrl) ||
    isExcludedCountyTownPageDirectory(profile.directory, profile.state, profile.county)
  ) {
    return { kind: 'deferred', directory: profile.directory };
  }

  const prioritySet =
    input.onlyPriorityTowns && profile.priorityTowns !== undefined
      ? new Set(profile.priorityTowns.map(normalizeUnitSlug))
      : null;

  const eligiblePages = pages.filter((page) => {
    if (isExcludedCountyTownPageHost(page.url)) return false;
    if (prioritySet !== null && !prioritySet.has(normalizeUnitSlug(page.unitName))) return false;
    return true;
  });

  if (eligiblePages.length === 0) {
    return { kind: 'format', directory: profile.directory, url: profile.indexUrl };
  }

  const perPage = eligiblePages.map((page) => extractCandidatesFromTownHtml(page, profile));
  const frameNames = detectCountyFrameNames(perPage);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const list of perPage) {
    for (const candidate of list) {
      if (frameNames.has(candidate.holder.full.toLowerCase())) continue;
      if (
        isHeldByWiSpringTurnover({
          state: profile.state,
          unitKind: candidate.unitKind,
          termEnd: null,
          readOn,
          turnoverHoldOn: profile.turnoverHoldOn,
          editionDate: null,
        })
      ) {
        unread.push(`held_turnover | ${candidate.unitName} | ${candidate.officeTitle}`);
        continue;
      }
      const row = directoryRow({
        directory: profile.directory,
        unit: {
          state: profile.state,
          name: candidate.unitName,
          kind: candidate.unitKind,
          county: profile.county,
        },
        officeTitle: candidate.officeTitle,
        bodyName: candidate.bodyName,
        seat: candidate.seat,
        holder: candidate.holder,
        selection: 'elected',
        sourceUrl: officialUrl(candidate.url) ?? profile.indexUrl,
        quote: words(
          `${candidate.unitName} | ${candidate.officeTitle}${candidate.seat ? ` (${candidate.seat})` : ''} | ${candidate.holder.full}`,
        ),
        readOn,
      });
      if (!rowCarriesContact(row)) {
        rows.push(row);
      }
    }
  }

  if (rows.length === 0 && unread.length > 0) {
    return { kind: 'deferred', directory: profile.directory };
  }
  if (rows.length === 0) {
    return { kind: 'format', directory: profile.directory, url: profile.indexUrl };
  }

  return finalizeDirectoryRead(
    profile.directory,
    profile.indexUrl,
    rows,
    eligiblePages.length,
    withoutContact(unread),
  );
}

/** Networked reader for `shape: 'county_town_pages'` entries in `data/county-local-directories.yaml`. */
export async function readCountyTownPages(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  if (
    isExcludedCountyTownPageHost(entry.landing_url) ||
    isExcludedCountyTownPageDirectory(entry.directory, entry.state, entry.county)
  ) {
    return { kind: 'deferred', directory: entry.directory };
  }
  const profile = getCountyTownPageProfile(entry.directory);
  if (profile === null) {
    return { kind: 'format', directory: entry.directory, url: entry.landing_url };
  }
  const indexRes = await streamTransient(ctx, profile.indexUrl, profile.state);
  if (indexRes.kind !== 'ok') return readFailure(entry.directory, indexRes);

  const links = discoverCountyTownPageLinks(indexRes.bytes.toString('utf8'), profile);
  if (links.length === 0) {
    return { kind: 'format', directory: entry.directory, url: indexRes.finalUrl };
  }

  const pages: TownPageInput[] = [];
  for (const link of links) {
    const res = await streamTransient(ctx, link.url, profile.state);
    if (res.kind !== 'ok') continue;
    pages.push({
      unitName: link.unitName,
      unitKind: link.unitKind,
      url: res.finalUrl,
      html: res.bytes.toString('utf8'),
    });
  }

  return parseCountyTownPages({
    profile,
    pages,
    readOn: ctx.now.toISOString().slice(0, 10),
  });
}

// --- Green County, Wisconsin 2026-2027 single PDF directory parser ---

const GREEN_RUNNING_HEADER_RE =
  /^(?:green\s+county\s+directory|2026\s*[-–—]\s*2027\s+green\s+county|county\s+board\s+of\s+supervisors\s*\(continued\)|page\s+\d+(?:\s+of\s+\d+)?|\d{1,3})$/iu;

const GREEN_DISTRICT_HEADING_RE = /^District\s+(?:No\.?\s*)?(\d{1,2})\b(?:\s*[-–—:]\s*(.*))?$/iu;

const GREEN_MUNICIPAL_HEADING_RE = /^(Town|Village|City)\s+of\s+([A-Za-z][A-Za-z .'-]{1,40})$/iu;

const GREEN_COUNTY_BOARD_SECTION_RE =
  /^(?:Green\s+County\s+)?Board\s+of\s+Supervisors\b|^County\s+Supervisors\b/iu;

const GREEN_OFFICE_LINE_RE =
  /^(Chairman|Chairperson|Chair|Supervisor(?:\s*(?:#|No\.?)?\s*\d+)?|Clerk(?:\s*\/\s*Treasurer)?|Treasurer|Mayor|President|Alder(?:man|woman|person)(?:\s*(?:Ward|District|Dist\.?)?\s*\d+)?|Trustee(?:\s*\d+)?|Constable)\s*(?:\t|:|\s{2,})\s*(.+)$/iu;

/**
 * Pure parser for the 2026-2027 Green County, Wisconsin single PDF directory
 * (`https://www.greencountywi.org/DocumentCenter/View/334/2026-2027-Green-County-Directory-PDF`),
 * replacing 24 single pages.
 *
 * Explicitly preserves pending `District No. N` state across page breaks (so District 24 breaking
 * across a page boundary with running page headers/footers in between still pairs cleanly with
 * its supervisor name on the next page), strips all street addresses/phones/emails at parse time,
 * and applies Wisconsin's April 20, 2027 spring turnover hold to municipal/town rows while
 * keeping County Board supervisors (terms through April 2028) current.
 */
export function parseGreenCountyDirectoryPages(input: {
  readonly pages: readonly (readonly string[])[];
  readonly sourceUrl?: string;
  readonly readOn: string;
  readonly directory?: string;
}): DirectoryRead {
  const directory = input.directory ?? 'wi-green-local-directory';
  const sourceUrl = input.sourceUrl ?? WI_GREEN_COUNTY_DIRECTORY_URL;
  const { readOn } = input;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  type ActiveSection =
    | { readonly kind: 'none' }
    | { readonly kind: 'county_board' }
    | {
        readonly kind: 'municipality';
        readonly unitName: string;
        readonly unitKind: DirectoryUnitKind;
      };

  let section: ActiveSection = { kind: 'none' };
  // Persists across page boundaries so District 24 breaking across a page still pairs with its supervisor.
  let pendingDistrict: number | null = null;

  for (const pageLines of input.pages) {
    for (const rawLine of pageLines) {
      const trimmed = rawLine.trim();
      if (trimmed === '' || GREEN_RUNNING_HEADER_RE.test(trimmed)) continue;

      if (GREEN_COUNTY_BOARD_SECTION_RE.test(trimmed)) {
        section = { kind: 'county_board' };
        continue;
      }

      const muniHeading = GREEN_MUNICIPAL_HEADING_RE.exec(trimmed);
      if (muniHeading?.[1] && muniHeading[2]) {
        const rawType = muniHeading[1].toLowerCase();
        const unitKind: DirectoryUnitKind =
          rawType === 'city' ? 'city' : rawType === 'village' ? 'village' : 'township';
        const suffix = rawType === 'city' ? 'city' : rawType === 'village' ? 'village' : 'town';
        const cleanPlace = /^[A-Z\s.'-]+$/u.test(muniHeading[2].trim())
          ? normalizeCase(muniHeading[2].trim())
          : words(muniHeading[2]);
        section = { kind: 'municipality', unitName: `${cleanPlace} ${suffix}`, unitKind };
        pendingDistrict = null;
        continue;
      }

      const districtMatch = GREEN_DISTRICT_HEADING_RE.exec(trimmed);
      if (districtMatch?.[1]) {
        const distNum = Number(districtMatch[1]);
        if (distNum >= 1 && distNum <= 31) {
          section = { kind: 'county_board' };
          pendingDistrict = distNum;
          const rest = (districtMatch[2] ?? '').trim();
          if (rest !== '') {
            const inlineHolder = parsePerson(rest);
            if (inlineHolder !== null) {
              const key = `county|District ${String(distNum)}|${inlineHolder.full.toLowerCase()}`;
              if (!seen.has(key)) {
                seen.add(key);
                const row = directoryRow({
                  directory,
                  unit: { state: 'WI', name: 'Green County', kind: 'county', county: 'Green' },
                  officeTitle: 'County Supervisor',
                  bodyName: 'Board of Supervisors',
                  seat: `District ${String(distNum)}`,
                  holder: inlineHolder,
                  termEnd: '2028-04',
                  selection: 'elected',
                  sourceUrl,
                  quote: words(
                    `Green County Board | District ${String(distNum)} | ${inlineHolder.full}`,
                  ),
                  readOn,
                });
                if (!rowCarriesContact(row)) rows.push(row);
              }
              pendingDistrict = null;
            }
          }
          continue;
        }
      }

      if (section.kind === 'county_board' && pendingDistrict !== null) {
        // Skip ward descriptions ("Town of Monroe, Wards 1-2") before the supervisor's name.
        if (/\b(?:wards?|town\s+of|city\s+of|village\s+of)\b/iu.test(trimmed)) continue;
        const holder = parsePerson(trimmed);
        if (holder !== null) {
          const dist = pendingDistrict;
          const key = `county|District ${String(dist)}|${holder.full.toLowerCase()}`;
          if (!seen.has(key)) {
            seen.add(key);
            const row = directoryRow({
              directory,
              unit: { state: 'WI', name: 'Green County', kind: 'county', county: 'Green' },
              officeTitle: 'County Supervisor',
              bodyName: 'Board of Supervisors',
              seat: `District ${String(dist)}`,
              holder,
              termEnd: '2028-04',
              selection: 'elected',
              sourceUrl,
              quote: words(`Green County Board | District ${String(dist)} | ${holder.full}`),
              readOn,
            });
            if (!rowCarriesContact(row)) rows.push(row);
          }
          pendingDistrict = null;
        }
        continue;
      }

      if (section.kind === 'municipality') {
        const officeMatch = GREEN_OFFICE_LINE_RE.exec(trimmed);
        if (!officeMatch?.[1] || !officeMatch[2]) continue;
        const resolved = resolveLocalTownOffice(officeMatch[1], 'WI', section.unitKind);
        if (resolved === null) continue;
        const holder = parsePerson(officeMatch[2]);
        if (holder === null) continue;

        if (
          isHeldByWiSpringTurnover({
            state: 'WI',
            unitKind: section.unitKind,
            termEnd: null,
            readOn,
            turnoverHoldOn: '2027-04-20',
            editionDate: '2026-04-21',
          })
        ) {
          unread.push(`held_turnover | ${section.unitName} | ${resolved.officeTitle}`);
          continue;
        }

        const key = `${section.unitName}|${resolved.officeTitle}|${resolved.seat ?? ''}|${holder.full.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const row = directoryRow({
          directory,
          unit: {
            state: 'WI',
            name: section.unitName,
            kind: section.unitKind,
            county: 'Green',
          },
          officeTitle: resolved.officeTitle,
          bodyName: resolved.bodyName,
          seat: resolved.seat,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: words(
            `${section.unitName} | ${resolved.officeTitle}${resolved.seat ? ` (${resolved.seat})` : ''} | ${holder.full}`,
          ),
          readOn,
        });
        if (!rowCarriesContact(row)) rows.push(row);
      }
    }
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: sourceUrl };
  }

  return finalizeDirectoryRead(directory, sourceUrl, rows, 1, withoutContact(unread));
}

function pdfLinesToStrings(pages: readonly (readonly PdfLine[])[]): string[][] {
  return pages.map((page) =>
    page.map((line) =>
      [...line]
        .sort((a, b) => a.x - b.x)
        .map((item) => item.str)
        .join('\t'),
    ),
  );
}

/** Networked reader for `wi-green-local-directory` (2026-2027 Green County Directory PDF). */
export async function readWiGreenCountyDirectoryPdf(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const targetUrl =
    entry.edition_link.direct_url !== ''
      ? entry.edition_link.direct_url
      : WI_GREEN_COUNTY_DIRECTORY_URL;
  const fetched = await streamTransient(ctx, targetUrl, 'WI', entry.max_bytes ?? 12_000_000);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  if (!isPdfBytes(fetched.bytes)) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  const pdfPages = await pdfPageLines(fetched.bytes);
  return parseGreenCountyDirectoryPages({
    pages: pdfLinesToStrings(pdfPages),
    sourceUrl: fetched.finalUrl,
    readOn: ctx.now.toISOString().slice(0, 10),
    directory: entry.directory,
  });
}
