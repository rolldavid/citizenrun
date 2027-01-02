// Live local-seating promotion gate for four-check-verified `routeAndCheckPages` outputs.
//
// Connects verified governing-body roster rows from `routeAndCheckPages` into `bodyFacts` (and
// through `s09-local`) for cities, towns, villages, counties, and school boards where the unit
// already exists and seats are open or corroborate an official list.
//
// Every promoted row must pass:
// 1. Unit-kind eligibility (general-purpose local governments & school boards; never special districts).
// 2. Official same-host URL verification (pages must match `body.site`'s host; forbidden/social hosts refused).
// 3. All four `routeAndCheckPages` checks (`government`, `body`, `staff`, `appointed` all null).
// 4. Zero menu/navigation boilerplate words and zero PII (email, phone, street address strictly stripped/rejected).
// 5. Seat-count and office-title plausibility (never over-seats modeled board capacity).
// 6. Dated/official-source confirmation (official host/authority + multi-member board roster or corroboration).
import { EMAIL, PHONE, STREET_ADDRESS, looksPersonal, nameKey } from '@citizenrun/shared';
import { forbiddenPlatformOfUrl } from '../../crawl/registry-schema.ts';
import type {
  BodyFoundVia,
  GoverningBodyPage,
  GoverningBodyRow,
} from '../../crawl/registry-schema.ts';
import type { BodyMember, MemberFamily } from '../../crawlers/parsers/bodies/index.ts';
import { routeAndCheckPages } from '../../crawlers/parsers/bodies/page-router.ts';
import type {
  DownloadedPage,
  RouterLaw,
  RouterLawOffice,
  RouterUnit,
  RouterUnitKind,
} from '../../crawlers/parsers/bodies/page-router.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { BodyOffice, StoredBodyPage } from './bodies.ts';

/** Eligible governing-body office types for live `routeAndCheckPages` seating promotion. */
export const PAGE_ROUTER_ELIGIBLE_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'city-council',
  'township-board',
  'county-commission',
  'school-board',
]);

/** Single-seat executive office types eligible when explicitly titled on the official body site. */
export const PAGE_ROUTER_EXECUTIVE_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'mayor',
  'county-executive',
]);

/** Official discovery origins eligible for uncorroborated open-seat board promotion. */
const OFFICIAL_FOUND_VIA: ReadonlySet<BodyFoundVia> = new Set([
  'unit_website',
  'census_listing',
  'registry',
  'nces',
  'state_directory',
  'dotgov',
]);

/** Non-official aggregator, social, or directory hosts never accepted for live roster seating. */
const BLOCKED_AGGREGATOR_HOSTS: ReadonlySet<string> = new Set([
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'wikipedia.org',
  'ballotpedia.org',
  'nextdoor.com',
  'yelp.com',
  'mapquest.com',
]);

/** Navigation, menu, and UI boilerplate phrases that must never be seated as person names. */
const MENU_OR_NAV_WORD_RE =
  /^(?:home|about(?:\s+us)?|contact(?:\s+us)?|agendas?(?:\s+(?:&|and)\s+minutes)?|minutes|departments?|services?|quick\s+links?|search|log\s*in|sign\s*in|calendar|directory|staff\s+directory|forms?(?:\s+(?:&|and)\s+downloads?)?|downloads?|news(?:\s+(?:&|and)\s+events?)?|events?|site\s*map|privacy\s+policy|accessibility|submit|back\s+to\s+top|skip\s+to\s+(?:main\s+)?content|government|residents?|visitors?|business(?:es)?|how\s+do\s+i|meetings?|public\s+notices?|elected\s+officials?|city\s+council|town\s+board|county\s+board|school\s+board|board\s+members?|read\s+more|learn\s+more|view\s+all|click\s+here|main\s+menu|navigation|footer|header)$/iu;

const MENU_TOKEN_RE =
  /\b(?:home\s+page|quick\s+links|skip\s+to|main\s+menu|site\s*map|privacy\s+policy|accessibility|contact\s+us|log\s*in|sign\s*in|read\s+more|click\s+here|view\s+all|back\s+to\s+top|downloads?|agendas?\s+and\s+minutes)\b/iu;

const EXPLICIT_SEAT_RE =
  /\b((?:ward|district|dist\.?|seat|position|pos\.?|post|zone|place|area|precinct|division)\s*(?:#\s*)?(?:\d{1,2}[A-Za-z]?|[A-H]\b|one|two|three|four|five|six|seven|eight|nine|ten)|at[-\s]large)\b/iu;

const MAYOR_ROLE_RE = /^(?:city\s+|town\s+|village\s+|borough\s+)?mayor$/iu;
const MAYOR_PRO_TEM_RE = /\b(?:pro\s+tem|vice\s+mayor|deputy\s+mayor|assistant\s+mayor)\b/iu;
const COUNTY_EXEC_ROLE_RE = /^(?:county\s+executive|parish\s+president)$/iu;

export type PageRouterSeatingDiagnostics = {
  readonly eligible: boolean;
  readonly pagesSent: number;
  readonly rowsExtracted: number;
  readonly rowsKept: number;
  readonly promoted: number;
  readonly corroboratedCount: number;
  readonly rejectedHost: number;
  readonly rejectedPii: number;
  readonly rejectedMenu: number;
  readonly rejectedOverSeats: number;
  readonly rejectedUnconfirmed: number;
};

export type PromotedRouterMember = {
  readonly member: BodyMember;
  readonly stored: StoredBodyPage;
  readonly corroborated: boolean;
};

export type PageRouterSeatingResult = {
  readonly members: readonly PromotedRouterMember[];
  readonly diagnostics: PageRouterSeatingDiagnostics;
};

export type PageRouterSeatingInput = {
  readonly body: GoverningBodyRow;
  readonly state: string;
  readonly bodyOffices: readonly BodyOffice[];
  readonly unitOffices: readonly BodyOffice[];
  readonly storedPages: readonly {
    readonly page: GoverningBodyPage;
    readonly stored: StoredBodyPage;
  }[];
  readonly siteHomePage?: StoredBodyPage | undefined;
  readonly county?: string | null | undefined;
  readonly sameNameElsewhere?: boolean | undefined;
  readonly corroboratedNames?: readonly string[] | undefined;
  readonly isPlaceholder?: boolean | undefined;
  readonly placeholderMaxSeats?: number | undefined;
  readonly safePlaceholderHtml?: ((html: string, officeTypeId: string) => boolean) | undefined;
};

function normalizedHost(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname
      .toLowerCase()
      .replace(/\.$/, '')
      .replace(/^www\./, '');
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

/**
 * True when `pageUrl` belongs to the same official host (or subdomain) as `siteUrl` and is not on
 * a forbidden meeting platform or third-party social/aggregator domain.
 */
export function isOfficialSameHostUrl(pageUrl: string, siteUrl: string): boolean {
  if (forbiddenPlatformOfUrl(pageUrl) !== null || forbiddenPlatformOfUrl(siteUrl) !== null) {
    return false;
  }
  const pageHost = normalizedHost(pageUrl);
  const siteHost = normalizedHost(siteUrl);
  if (pageHost === null || siteHost === null) return false;
  for (const blocked of BLOCKED_AGGREGATOR_HOSTS) {
    if (
      pageHost === blocked ||
      pageHost.endsWith(`.${blocked}`) ||
      siteHost === blocked ||
      siteHost.endsWith(`.${blocked}`)
    ) {
      return false;
    }
  }
  return pageHost === siteHost || pageHost.endsWith(`.${siteHost}`);
}

/** True when a string contains personal contact data (email, phone, or street address). */
export function containsContactPii(text: string): boolean {
  return EMAIL.test(text) || PHONE.test(text) || STREET_ADDRESS.test(text) || looksPersonal(text);
}

/** True when a string looks like a website navigation/menu item rather than a person's name. */
export function isMenuOrNavigationText(value: string): boolean {
  const cleaned = value.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return true;
  return MENU_OR_NAV_WORD_RE.test(cleaned) || MENU_TOKEN_RE.test(cleaned);
}

/** Strips any incidental contact tokens from a short quote string before returning it. */
export function stripContactPiiFromQuote(text: string): string {
  return text
    .replace(new RegExp(EMAIL.source, 'giu'), '')
    .replace(new RegExp(PHONE.source, 'giu'), '')
    .replace(new RegExp(STREET_ADDRESS.source, 'giu'), '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Maps a body's modeled office types to the `RouterUnitKind` eligible for live promotion.
 * Special districts and mixed/unsupported types return `null` so they are never seated here.
 */
export function inferRouterUnitKind(officeTypeIds: readonly string[]): RouterUnitKind | null {
  const kinds = new Set<RouterUnitKind>();
  for (const id of officeTypeIds) {
    if (id === 'city-council' || id === 'mayor') kinds.add('city');
    else if (id === 'township-board') kinds.add('township');
    else if (id === 'county-commission' || id === 'county-executive') kinds.add('county');
    else if (id === 'school-board') kinds.add('school_district');
    else return null;
  }
  return kinds.size === 1 ? ([...kinds][0] ?? null) : null;
}

/** Builds a `RouterLaw` record from the unit's already-modeled elected offices. */
export function buildRouterLaw(unitOffices: readonly BodyOffice[]): RouterLaw {
  const offices: RouterLawOffice[] = unitOffices.map((office) => ({
    slug: office.slug,
    officeType: office.officeTypeId,
    electedBoard: PAGE_ROUTER_ELIGIBLE_OFFICE_TYPES.has(office.officeTypeId),
    elected:
      PAGE_ROUTER_ELIGIBLE_OFFICE_TYPES.has(office.officeTypeId) ||
      PAGE_ROUTER_EXECUTIVE_OFFICE_TYPES.has(office.officeTypeId),
  }));
  return { outcome: 'offices', offices };
}

function memberFamilyOf(kind: RouterUnitKind): MemberFamily {
  if (kind === 'school_district') return 'school_board';
  return 'council_roster';
}

function extractSeatFromRole(role: string): string | null {
  const match = EXPLICIT_SEAT_RE.exec(role);
  if (match?.[1] === undefined) return null;
  return match[1].replace(/\s+/gu, ' ').trim();
}

function titleCaseToken(token: string): string {
  return token
    .split(/([-'])/u)
    .map((part) => {
      if (part === '-' || part === "'" || part === '') return part;
      return `${part.slice(0, 1).toUpperCase()}${part.slice(1).toLowerCase()}`;
    })
    .join('');
}

function formatRouterPersonName(person: readonly [string, string]): string {
  const raw = `${person[0]} ${person[1]}`.replace(/\s+/gu, ' ').trim();
  if (raw === '') return '';
  return raw.split(' ').map(titleCaseToken).join(' ');
}

function emptyDiagnostics(eligible: boolean, rejectedHost = 0): PageRouterSeatingDiagnostics {
  return {
    eligible,
    pagesSent: 0,
    rowsExtracted: 0,
    rowsKept: 0,
    promoted: 0,
    corroboratedCount: 0,
    rejectedHost,
    rejectedPii: 0,
    rejectedMenu: 0,
    rejectedOverSeats: 0,
    rejectedUnconfirmed: 0,
  };
}

/**
 * Runs `routeAndCheckPages` over a governing body's confirmed official-host stored pages and
 * returns only rows that pass all four content checks plus official-host, zero-PII, zero-menu,
 * seat-capacity plausibility, and official-source confirmation gates.
 */
export function extractVerifiedPageRouterMembers(
  input: PageRouterSeatingInput,
): PageRouterSeatingResult {
  const eligibleBodyOffices = input.bodyOffices.filter((o) =>
    PAGE_ROUTER_ELIGIBLE_OFFICE_TYPES.has(o.officeTypeId),
  );
  if (eligibleBodyOffices.length === 0) {
    return { members: [], diagnostics: emptyDiagnostics(false) };
  }

  const officeTypeIds = [...new Set(eligibleBodyOffices.map((o) => o.officeTypeId))];
  const unitKind = inferRouterUnitKind(officeTypeIds);
  if (unitKind === null) {
    return { members: [], diagnostics: emptyDiagnostics(false) };
  }

  // Collect official-host pages with the home page first (required by `routeAndCheckPages`).
  const downloaded: DownloadedPage[] = [];
  const storedByUrl = new Map<string, StoredBodyPage>();
  let rejectedHost = 0;
  let hasHomePage = false;

  const addPage = (stored: StoredBodyPage): boolean => {
    if (storedByUrl.has(stored.url)) return false;
    if (!isOfficialSameHostUrl(stored.url, input.body.site)) {
      rejectedHost += 1;
      return false;
    }
    storedByUrl.set(stored.url, stored);
    downloaded.push({ url: stored.url, html: stored.html });
    return true;
  };

  if (input.siteHomePage !== undefined && addPage(input.siteHomePage)) {
    hasHomePage = true;
  }
  for (const { page, stored } of input.storedPages) {
    if (page.role === 'home' && addPage(stored)) hasHomePage = true;
  }
  for (const { page, stored } of input.storedPages) {
    if (page.role === 'members') addPage(stored);
  }
  for (const { page, stored } of input.storedPages) {
    if (page.role !== 'home' && page.role !== 'members') addPage(stored);
  }

  // `routeAndCheckPages` requires the official home page first so check 1 (`checkRightGovernment`)
  // and home-boilerplate stripping run cleanly; without a home page, require corroboration.
  if (downloaded.length === 0 || (!hasHomePage && (input.corroboratedNames?.length ?? 0) === 0)) {
    return { members: [], diagnostics: emptyDiagnostics(true, rejectedHost) };
  }

  const routerUnit: RouterUnit = {
    name: input.body.name,
    kind: unitKind,
    state: input.state,
    county: input.county ?? null,
  };
  const law = buildRouterLaw(input.unitOffices);
  const checked = routeAndCheckPages(routerUnit, downloaded, {
    law,
    sameNameElsewhere: input.sameNameElsewhere === true,
    cap: 2,
  });

  const corroboratedKeys = new Set<string>();
  for (const rawName of input.corroboratedNames ?? []) {
    const parsed = holderName(rawName);
    if (parsed !== null && parsed.first !== null && parsed.last !== null) {
      const key = nameKey(parsed.first, parsed.last);
      if (key !== null) corroboratedKeys.add(key);
    }
  }

  const hasMayorOffice = input.unitOffices.some((o) => o.officeTypeId === 'mayor');
  const hasCountyExecOffice = input.unitOffices.some((o) => o.officeTypeId === 'county-executive');

  let rejectedPii = 0;
  let rejectedMenu = 0;
  let rejectedOverSeats = 0;
  let rejectedUnconfirmed = 0;

  const boardCandidates: PromotedRouterMember[] = [];
  const execCandidates: PromotedRouterMember[] = [];
  const seenPeople = new Set<string>();

  for (const row of checked.kept) {
    const rawFull = formatRouterPersonName(row.person);
    if (
      containsContactPii(rawFull) ||
      containsContactPii(row.role) ||
      containsContactPii(row.heading)
    ) {
      rejectedPii += 1;
      continue;
    }
    if (isMenuOrNavigationText(rawFull)) {
      rejectedMenu += 1;
      continue;
    }
    const parsedName = holderName(rawFull);
    if (parsedName === null || parsedName.first === null || parsedName.last === null) {
      rejectedMenu += 1;
      continue;
    }
    const personKey = nameKey(parsedName.first, parsedName.last);
    if (personKey === null || seenPeople.has(personKey)) continue;

    const stored = storedByUrl.get(row.url);
    if (stored === undefined) continue;

    const cleanRole = stripContactPiiFromQuote(row.role);
    const cleanHeading = stripContactPiiFromQuote(row.heading);
    const isMayor =
      hasMayorOffice && MAYOR_ROLE_RE.test(cleanRole) && !MAYOR_PRO_TEM_RE.test(cleanRole);
    const isCountyExec = hasCountyExecOffice && COUNTY_EXEC_ROLE_RE.test(cleanRole);
    const role: BodyMember['role'] = isMayor ? 'mayor' : isCountyExec ? 'executive' : 'member';
    const seat = role === 'member' ? extractSeatFromRole(cleanRole) : null;

    const quoteParts = [cleanHeading, cleanRole, parsedName.full].filter((p) => p !== '');
    const quote = stripContactPiiFromQuote(quoteParts.join(' — ')) || parsedName.full;
    if (containsContactPii(quote)) {
      rejectedPii += 1;
      continue;
    }

    const member: BodyMember = {
      name: parsedName,
      role,
      title: cleanRole !== '' ? cleanRole : cleanHeading !== '' ? cleanHeading : null,
      seat,
      termStart: null,
      termEnd: null,
      memberPage: null,
      quote,
      termQuote: null,
      family: memberFamilyOf(unitKind),
    };

    const corroborated = corroboratedKeys.has(personKey);
    seenPeople.add(personKey);

    if (role === 'member') {
      boardCandidates.push({ member, stored, corroborated });
    } else {
      execCandidates.push({ member, stored, corroborated });
    }
  }

  // Plausibility & seat-capacity gate for board members.
  const modeledSeatSum = eligibleBodyOffices.reduce((sum, office) => sum + office.seats, 0);
  const onlyOffice = eligibleBodyOffices.length === 1 ? eligibleBodyOffices[0] : undefined;
  const placeholderMax = input.placeholderMaxSeats ?? 45;
  const placeholderAllowed =
    input.isPlaceholder === true &&
    onlyOffice !== undefined &&
    onlyOffice.seats === 1 &&
    (input.safePlaceholderHtml === undefined ||
      boardCandidates.every(
        (c) => input.safePlaceholderHtml?.(c.stored.html, onlyOffice.officeTypeId) === true,
      ));
  const seatCap = placeholderAllowed ? placeholderMax : modeledSeatSum;

  let acceptedBoard: PromotedRouterMember[] = [];
  if (boardCandidates.length > 0) {
    if (seatCap > 0 && boardCandidates.length > seatCap) {
      rejectedOverSeats += boardCandidates.length;
    } else {
      // Dated/official-source confirmation gate:
      // Accept multi-member board rosters when backed by an official host/origin with at least 2
      // board members (or 1 on a 1-seat office) OR corroborated by a known official winner/list.
      const hasCorroboration = boardCandidates.some((c) => c.corroborated);
      const isOfficialOrigin = OFFICIAL_FOUND_VIA.has(input.body.found_via);
      const meetsRosterDepth =
        boardCandidates.length >= 2 || (seatCap === 1 && boardCandidates.length === 1);
      if (hasCorroboration || (isOfficialOrigin && meetsRosterDepth)) {
        acceptedBoard = boardCandidates;
      } else {
        rejectedUnconfirmed += boardCandidates.length;
      }
    }
  }

  // Single-seat executive plausibility gate: at most 1 Mayor and at most 1 County Executive.
  const acceptedExec: PromotedRouterMember[] = [];
  const mayors = execCandidates.filter((c) => c.member.role === 'mayor');
  const countyExecs = execCandidates.filter((c) => c.member.role === 'executive');
  const isOfficialOrigin = OFFICIAL_FOUND_VIA.has(input.body.found_via);
  if (mayors.length === 1 && mayors[0] !== undefined) {
    if (isOfficialOrigin || mayors[0].corroborated) acceptedExec.push(mayors[0]);
    else rejectedUnconfirmed += 1;
  } else if (mayors.length > 1) {
    rejectedOverSeats += mayors.length;
  }
  if (countyExecs.length === 1 && countyExecs[0] !== undefined) {
    if (isOfficialOrigin || countyExecs[0].corroborated) acceptedExec.push(countyExecs[0]);
    else rejectedUnconfirmed += 1;
  } else if (countyExecs.length > 1) {
    rejectedOverSeats += countyExecs.length;
  }

  const promoted = [...acceptedBoard, ...acceptedExec];
  return {
    members: promoted,
    diagnostics: {
      eligible: true,
      pagesSent: checked.send.length,
      rowsExtracted: checked.rows.length,
      rowsKept: checked.kept.length,
      promoted: promoted.length,
      corroboratedCount: promoted.filter((m) => m.corroborated).length,
      rejectedHost,
      rejectedPii,
      rejectedMenu,
      rejectedOverSeats,
      rejectedUnconfirmed,
    },
  };
}
