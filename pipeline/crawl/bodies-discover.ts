// Discovery of the governing bodies of a state's counties, cities, townships, school districts and
// special districts, and of their pages (the `governing_body` crawl category; D-1016). For
// each unit it tries the candidate sites in order (the website stage 1 validated, the Census
// listing's WEB_ADDRESS, the state directories, the unit's Legistar client, NCES and the civic
// platform surveys), keeps the first whose home page names the unit and whose terms were screened
// (D-331 rule 6), follows same-site links to depth 2 and picks the body's pages by anchor text,
// title and path: at most 12, each with its role. A forbidden platform (BoardDocs, CivicWeb,
// CivicClerk) is recorded and never requested (D-331). Every request is a crawl-class call through
// the run's fetcher; nothing passes a challenge or a sign-in page. Rows hold no person's name,
// email address, phone number or street address; logs hold counts only.
import {
  activeDirectoryEntries,
  directoryPathForKind,
  directorySiteKey,
  directorySiteRoot,
  isVerifiedOfficialBodyPath,
  matchesProofWords,
} from '../lib/body-paths.ts';
import { load } from 'cheerio';
import { BJurisdictionSchema, IsoDateSchema, SafeUrlSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import {
  MAX_FETCHES_PER_JURISDICTION,
  looksLikePdf,
  pageTitle,
  registrableDomain,
} from '../crawlers/discover.ts';
import { isRefusalRedirectUrl } from '../crawlers/parsers/bodies/held-block.ts';
import {
  MUNICIPAL_GOVERNANCE_SLUG_VARIANTS,
  fetchAndHydrateNinjaTables,
  hasEmptyNinjaTable,
  isBlankRosterPage,
  routeAndCheckPages,
  routeContentPages,
} from '../crawlers/parsers/bodies/index.ts';
import type { DownloadedPage, RouterUnit } from '../crawlers/parsers/bodies/index.ts';
import { decodeHtml } from '../crawlers/text-decode.ts';
import { evaluateSiteIdentity } from '../crawlers/website-confirm.ts';
import type { SiteIdentityUnit } from '../crawlers/website-confirm.ts';
import {
  fallbackRequestUrls,
  isSameSiteHost,
  websiteRequestUrl,
} from '../crawlers/website-validate.ts';
import { BucketKeyError } from '../lib/bucket.ts';
import {
  loadDiscoveredLegistarClients,
  loadLegistarDiscovery,
  resolveDiscoveredLegistarClientsForState,
} from '../lib/data-files-local.ts';
import type { DiscoveredLegistarClient, LegistarDiscoveryClient } from '../lib/data-files-local.ts';
import { loadSources, sourceHosts } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import {
  extractDiscoveredPaySources,
  isOfficialDiscoveredEntry,
  loadAllDiscoveredRegistries,
  routeDiscoveredRegistriesForState,
} from '../lib/exa-discovered.ts';
import type {
  AllDiscoveredRegistries,
  DiscoveredCountyDirectory,
  DiscoveredMeetingPortal,
} from '../lib/exa-discovered.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import { officialSiteTableCandidatesForState } from '../lib/official-site-tables.ts';
import {
  buildHeldBoardUnitKeyIndex,
  loadHeldDiscoveriesSync,
  resolveHeldBoardUnitKey,
  type HeldBoardUnitKeyIndex,
  type HeldBoardUnitKeyResolverInput,
  type HeldDiscoveriesIndex,
} from '../lib/held-discoveries.ts';
import {
  loadNewEnglandBoardPagesSync,
  newEnglandElectedBoardKindsForState,
  type NewEnglandBoardPagesFile,
} from '../lib/new-england-boards.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult, StateCode } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { readDiscovery } from '../ops/collection/discovery.ts';
import {
  NEW_ENGLAND_TOWN_STATES,
  extractBoardSitemapUrls,
  extractSitemapIndexUrls,
  isBrowserChallengeHtml,
} from '../ops/collection/site-vendor.ts';
import { prioritizeBodies } from '../ops/office-priority.ts';
import { LISTING_DATASET, readParsedListing } from '../sources/census-gus.ts';
import { DatasetFileMissingError, datasetEntry } from '../sources/dataset.ts';
import { DOTGOV_DATASET, storedUnitDomains } from '../sources/dotgov.ts';
import { unitDomains } from './unit-domains.ts';
import { baseSchoolAgencies } from '../sources/school-agencies.ts';
import type { SchoolAgencies } from '../sources/school-agencies.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import { listStageStates, loadStageRows } from '../stages/shared/stage-io.ts';
import { inBounds, isSignInUrl } from './bounds.ts';
import type { SiteBounds } from './bounds.ts';
import { mainText } from './daily.ts';
import {
  BODIES_FILE,
  BODIES_STAGE,
  BODY_FOUND_VIA,
  BODY_NAME_WORD,
  BODY_PLATFORMS,
  BODY_ROLE_PAGE_KIND,
  BODY_UNITS_FILE,
  BodyUnitKeySchema,
  FORBIDDEN_BODY_PLATFORMS,
  GOVERNING_BODY_ROLES,
  GoverningBodyPageSchema,
  GoverningBodyRowSchema,
  REGISTRY_PAGES_MAX,
  forbiddenPlatformOf,
  forbiddenPlatformOfUrl,
  loadCrawlRegistries,
  loadGoverningBodies,
  personalMatch,
} from './registry-schema.ts';
import { loadStoredBodies } from './stored-bodies.ts';
import type {
  BodyFoundVia,
  BodyPlatform,
  GoverningBodyPage,
  GoverningBodyRole,
  GoverningBodyRow,
} from './registry-schema.ts';
import { findTermsLink, screenTerms } from './terms-screen.ts';

/** The unit kinds whose governing bodies are discovered. */
export const BODY_UNIT_KINDS = [
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
] as const;
export type BodyUnitKind = (typeof BODY_UNIT_KINDS)[number];

/** Requests one unit may make in a run, every candidate together (P8-40). */
export const BODY_REQUESTS_MAX = MAX_FETCHES_PER_JURISDICTION;
/** A unit read this many days ago or less keeps its result; an older one is read again. */
export const BODY_REFRESH_DAYS = 30;
/** Units worked at once; the fetcher spaces requests to each host (08 7.1 rule 3). */
export const BODY_UNITS_IN_FLIGHT = 8;
/** The most pages of one role a body lists; together they make at most REGISTRY_PAGES_MAX. */
export const BODY_ROLE_CAPS: Readonly<Record<GoverningBodyRole, number>> = Object.freeze({
  home: 2,
  members: 3,
  meetings: 4,
  compensation: 2,
  contact: 1,
});
const TRIES_MAX = 10;
const ANCHOR_MAX = 300;
const HUB_SCORE = 0.5;
const DAY_MS = 86_400_000;

/** What one candidate site came to. */
export const TRY_RESULTS = [
  'kept',
  'not_unit',
  'not_html',
  'unreachable',
  'challenged',
  'blocked',
  'deferred',
  'excluded',
  'terms_refused',
  'terms_held',
  'terms_unread',
  'forbidden_platform',
] as const;
export type TryResult = (typeof TRY_RESULTS)[number];

/**
 * What discovery found for a unit: a body with its pages; a kept site with no body page; no site
 * (`tried` says what was tried); only a forbidden platform; a host held by its terms; a request put
 * off (the host's day was spent, or its terms could not be read); a verified entry in
 * `governing-bodies.yaml` (no request made); or not reached in this run.
 */
export const UNIT_OUTCOMES = [
  'body',
  'no_body_pages',
  'no_site',
  'forbidden_platform',
  'terms_held',
  'deferred',
  'registry',
  'not_reached',
] as const;
export type UnitOutcome = (typeof UNIT_OUTCOMES)[number];

export const BodyTrySchema = z.strictObject({
  found_via: z.enum(BODY_FOUND_VIA),
  url: SafeUrlSchema,
  result: z.enum(TRY_RESULTS),
  // A rejected page already checked with the reconciled district names.
  school_names: z.literal('district-v1').optional(),
});
export type BodyTry = z.infer<typeof BodyTrySchema>;

/** One row of `stage-out/s09-bodies/<ST>/units.ndjson.gz`. */
export const BodyUnitRowSchema = z.strictObject({
  unit_key: BodyUnitKeySchema,
  kind: z.enum(BODY_UNIT_KINDS),
  outcome: z.enum(UNIT_OUTCOMES),
  platform: z.enum(BODY_PLATFORMS).nullable(),
  tried: z.array(BodyTrySchema).max(TRIES_MAX),
  // A path already reviewed this walk cycle, including unsuccessful checks.
  directory_review: z.strictObject({ url: SafeUrlSchema, read_on: IsoDateSchema }).optional(),
  /** The day the unit was read; null when it was not reached or has a verified entry. */
  read_on: IsoDateSchema.nullable(),
});
export type BodyUnitRow = z.infer<typeof BodyUnitRowSchema>;

/** A page a candidate's source names for the body. */
export type CandidatePage = { readonly url: string; readonly role: GoverningBodyRole };

/** A site that may be the unit's, with where it was found. */
export type SiteCandidate = {
  readonly url: string;
  readonly found_via: BodyFoundVia;
  /** Optional navigation hint for a verified, unique unit website. Never a named page. */
  readonly directory?: string;
  /** ISO date when `directory` was checked against the live site. */
  readonly directoryCheckedOn?: string;
  /** Checked proof phrase required on the live site to confirm `directory` without `namesUnit`. */
  readonly directoryProofWords?: string;
  /** Pages the source names for the body; each joins a kept site's body when its host may. */
  readonly pages?: readonly CandidatePage[];
  /**
   * True when this address came from an unverified web guess (e.g. AI, domain-name guess, or
   * filing mail domain) rather than an official curated list; requires strict `confirmSiteIdentity`.
   */
  readonly requireStrictIdentity?: boolean;
};

type SchoolSite = { readonly name: string; readonly url: string; readonly host: string };

/** In-memory identity evidence for strict site verification; never persisted or logged. */
export type BodyUnitIdentity = Pick<
  SiteIdentityUnit,
  'city' | 'county' | 'zip' | 'address1' | 'address2'
>;

/** A unit to discover. */
export type BodyUnit = {
  readonly key: string;
  readonly kind: BodyUnitKind;
  readonly name: string;
  readonly state?: string;
  readonly city?: string | null;
  readonly county?: string | null;
  readonly zip?: string | null;
  readonly population: number | null;
  readonly officeTypeIds: readonly string[];
  readonly school?: SchoolSite;
  readonly duplicateNameInState?: boolean;
  /** In-memory place/ZIP evidence for strict site confirmation; never persisted or logged. */
  readonly identity?: BodyUnitIdentity;
  /** In the order they are tried. */
  readonly candidates: readonly SiteCandidate[];
  /** The pages of the unit's verified Legistar client, joined to any body found. */
  readonly legistarPages: readonly CandidatePage[];
  /** Official body pages named by state/county directories, joined when on the kept site. */
  readonly directoryPages?: readonly CandidatePage[];
  /** Verified elected board kinds for New England town sitemap discovery (never guessed). */
  readonly electedBoardKinds?: readonly string[];
};

/** The listing columns discovery reads. */
export type ListingFacts = {
  readonly web_address: string | null;
  readonly function_name: string | null;
  readonly school_level_description: string | null;
  readonly school?: SchoolSite;
  readonly city?: string | null;
  readonly county?: string | null;
  readonly county_geoid?: string | null;
  readonly zip?: string | null;
};

// ---------------------------------------------------------------------------------------------
// Units and their candidates

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const UNIT_KINDS: ReadonlySet<string> = new Set(BODY_UNIT_KINDS);

function isBodyUnitKind(kind: string): kind is BodyUnitKind {
  return UNIT_KINDS.has(kind);
}

/** Office types a special district's governing board can hold, by its function or name. */
const SPECIAL_DISTRICT_TYPES: readonly (readonly [RegExp, string])[] = [
  [/\bsoil\b|\bresource\s+conservation\b/i, 'soil-water-conservation-board'],
  [/\bfire\b/i, 'fire-district-board'],
  [/\b(?:water|sewer|sanitat\w*|irrigat\w*|drainage|flood|reclamation)\b/i, 'water-district-board'],
  [/\b(?:hospital|health)\b/i, 'hospital-district-board'],
  [/\b(?:transit|transportation)\b/i, 'transit-board'],
  [/\b(?:electric\w*|power)\b/i, 'public-power-board'],
  [/\bconservation\b/i, 'soil-water-conservation-board'],
];

/** The office types of the unit's governing body. */
export function bodyOfficeTypeIds(
  kind: BodyUnitKind,
  name: string,
  facts: ListingFacts | null,
): readonly string[] {
  switch (kind) {
    case 'county':
      return ['county-commission'];
    case 'city':
      return ['city-council'];
    case 'township':
      return ['township-board'];
    case 'school_district':
      return /\b(?:community|junior)\s+college\b/i.test(
        `${name} ${facts?.school_level_description ?? ''}`,
      )
        ? ['community-college-board']
        : ['school-board'];
    case 'special_district': {
      const text = `${facts?.function_name ?? ''} ${name}`;
      return [
        SPECIAL_DISTRICT_TYPES.find(([pattern]) => pattern.test(text))?.[1] ??
          'special-district-other',
      ];
    }
  }
}

/** The URL as discovery compares candidates: https, no fragment, no trailing slash on a path. */
function urlIdentity(url: string): string {
  const parsed = new URL(url);
  parsed.hash = '';
  if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  }
  return parsed.href;
}

/** The URL in its `https:` form when it is a safe URL with no personal data, else null. */
export function safeHttpsUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol === 'http:') url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return null;
  url.hash = '';
  const out = url.href;
  return SafeUrlSchema.safeParse(out).success && personalMatch(out) === null ? out : null;
}

function onRegisteredHost(url: string, domain: string) {
  const host = hostOf(url);
  return host === domain || host.endsWith('.' + domain);
}

function safePrior(attempt: BodyTry) {
  return ['not_unit', 'not_html', 'unreachable'].includes(attempt.result);
}

function schoolHost(url: string): string {
  return hostOf(url).replace(/^www\./, '');
}

/**
 * True when an HTML response is an empty script-only shell (contains `<script>` tags with
 * fewer than 40 characters of visible text outside script/style/noscript/template elements).
 */
export function isScriptOnlyHtml(html: string): boolean {
  if (!/<script\b/iu.test(html)) return false;
  const $ = load(html);
  $('script, style, noscript, template').remove();
  const visible = $.root().text().replace(/\s+/gu, ' ').trim();
  return visible.length < 40;
}

/**
 * Returns the `www.` alternate HTTPS URL for a bare domain (e.g. `https://example.org/` ->
 * `https://www.example.org/`), or `null` if the URL already starts with `www.` or is not a
 * standard HTTPS domain.
 */
export function wwwAlternateUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host.startsWith('www.') || host === 'localhost' || /^\d+(?:\.\d+){3}$/u.test(host)) {
      return null;
    }
    parsed.hostname = `www.${host}`;
    return parsed.href;
  } catch {
    return null;
  }
}

const CA_BOARD_CLERK_STAFF_RE =
  /\b(?:clerk\s+(?:of|to)\s+(?:the\s+)?(?:board|district|school|council|city|town|village)|(?:board|district|school|deputy|assistant|asst\.?|recording|administrative|executive|confidential|staff|office|city|town|village|county)\s+clerk)\b/iu;

const CA_BOARD_CLERK_ELECTED_RE = /\bclerk\b/iu;

const SHORT_TERM_RANGE_RE = /\b(20\d{2})\s*[-–—]\s*(?:(20\d{2})|(\d{2}))\b/u;

const VACANT_TOKEN_RE = /\b(?:vacant|vacancy|open\s+(?:seat|position)|unfilled)\b/iu;

const VACANT_PROSE_STOP_RE =
  /\b(?:apply|application|applications|interested|submit|letter\s+of\s+interest|seeking|accepting|lot|land|property|building|parcel)\b/iu;

const VACANT_TITLE_HINT_RE =
  /\b(?:trustee|area|district|dist\.?|seat|position|pos\.?|ward|zone|division|div\.?|member|director|board|president|vice\s+president|clerk|at[- ]large)\b/iu;

/**
 * Parses a short-form board term range such as `2024-28` or `2024–2028` into its 4-digit end
 * year (`2028`), or null when no valid term range is present.
 */
export function parseShortTermRangeEndYear(raw: string): number | null {
  const match = SHORT_TERM_RANGE_RE.exec(raw);
  if (match?.[1] === undefined) return null;
  const startYear = Number(match[1]);
  const endYear =
    match[2] !== undefined
      ? Number(match[2])
      : match[3] !== undefined
        ? Math.floor(startYear / 100) * 100 + Number(match[3])
        : null;
  if (endYear === null || endYear < startYear || endYear - startYear > 12) return null;
  return endYear;
}

/**
 * True when a California school-board or special-district board title names an elected member
 * serving as board `Clerk` (non-staff), strictly excluding `Clerk of the Board` and other hired
 * staff clerk titles (`Deputy Clerk`, `Board Clerk`, `District Clerk`, `Recording Clerk`, etc.).
 */
export function isCaSchoolBoardNonStaffClerkTitle(title: string): boolean {
  const cleaned = title.replace(/\s+/gu, ' ').trim();
  if (cleaned === '') return false;
  if (CA_BOARD_CLERK_STAFF_RE.test(cleaned)) return false;
  return CA_BOARD_CLERK_ELECTED_RE.test(cleaned);
}

/**
 * Parses a board-list vacant line carrying a seat or role title (e.g. `Trustee Area 5 - Vacant`,
 * `Vacant - Area 3 (2024-28)`, `Seat 4: Vacant`, `Board Member, Vacant`), rejecting narrative
 * prose lines about vacancy applications or vacant land.
 */
export function parseVacantLineWithTitle(line: string): {
  readonly vacant: true;
  readonly title: string;
  readonly termEndYear: number | null;
} | null {
  const cleaned = line.replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || cleaned.length > 120) return null;
  if (!VACANT_TOKEN_RE.test(cleaned) || VACANT_PROSE_STOP_RE.test(cleaned)) return null;
  if (!VACANT_TITLE_HINT_RE.test(cleaned)) return null;
  const termEndYear = parseShortTermRangeEndYear(cleaned);
  const title = cleaned
    .replace(/\([^)]*\)/gu, ' ')
    .replace(SHORT_TERM_RANGE_RE, ' ')
    .replace(VACANT_TOKEN_RE, ' ')
    .replace(/^[:.,;\-–—|/\s]+|[:.,;\-–—|/\s]+$/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (title === '') return null;
  return { vacant: true, title, termEndYear };
}

export type BoardMemberGateEntry = {
  readonly name: string | null;
  readonly title: string;
  readonly rawLine?: string;
};

export type BoardMemberGateResult = {
  readonly accepted: boolean;
  readonly members: readonly BoardMemberGateEntry[];
  readonly includedClerks: readonly BoardMemberGateEntry[];
  readonly vacantSeats: readonly { readonly title: string; readonly termEndYear: number | null }[];
  readonly rejectedStaff: readonly BoardMemberGateEntry[];
};

/**
 * Evaluates a governing-body member roster against the board's verified seat count:
 * - On California school and special-district boards, a non-staff `Clerk` entry is included as a
 *   voting board member ONLY when `namedMembers + vacantSeats + clerk === boardSize`, while
 *   `Clerk of the Board` and other staff clerk titles are always excluded.
 * - Explicit vacant lines carrying a seat/role title (`Trustee Area 5 - Vacant`) count toward the
 *   board size so a board with 4 seated members and 1 printed vacancy on 5 seats passes cleanly.
 */
export function evaluateBoardMemberRosterGate(input: {
  readonly state: string;
  readonly kind: BodyUnitKind;
  readonly boardSize: number;
  readonly entries: readonly BoardMemberGateEntry[];
}): BoardMemberGateResult {
  const isCaSchoolOrDistrict =
    input.state.toUpperCase() === 'CA' &&
    (input.kind === 'school_district' || input.kind === 'special_district');

  const regularMembers: BoardMemberGateEntry[] = [];
  const candidateClerks: BoardMemberGateEntry[] = [];
  const vacantSeats: { readonly title: string; readonly termEndYear: number | null }[] = [];
  const rejectedStaff: BoardMemberGateEntry[] = [];

  for (const entry of input.entries) {
    const lineForVacancy =
      entry.rawLine ??
      (entry.name === null || VACANT_TOKEN_RE.test(entry.name)
        ? `${entry.title} - ${entry.name ?? 'Vacant'}`
        : '');
    if ((entry.name === null || VACANT_TOKEN_RE.test(entry.name)) && lineForVacancy !== '') {
      const parsedVacant = parseVacantLineWithTitle(lineForVacancy);
      if (parsedVacant !== null) {
        vacantSeats.push({ title: parsedVacant.title, termEndYear: parsedVacant.termEndYear });
        continue;
      }
      continue;
    }

    const title = entry.title.trim();
    if (CA_BOARD_CLERK_STAFF_RE.test(title)) {
      rejectedStaff.push(entry);
      continue;
    }
    if (CA_BOARD_CLERK_ELECTED_RE.test(title)) {
      if (isCaSchoolOrDistrict && isCaSchoolBoardNonStaffClerkTitle(title)) {
        candidateClerks.push(entry);
      } else {
        rejectedStaff.push(entry);
      }
      continue;
    }
    regularMembers.push(entry);
  }

  const includeClerks =
    isCaSchoolOrDistrict &&
    candidateClerks.length > 0 &&
    regularMembers.length + vacantSeats.length + candidateClerks.length === input.boardSize;

  const includedClerks = includeClerks ? candidateClerks : [];
  if (!includeClerks && candidateClerks.length > 0) {
    rejectedStaff.push(...candidateClerks);
  }

  const members = [...regularMembers, ...includedClerks];
  const accepted =
    input.boardSize > 0 &&
    members.length > 0 &&
    members.length + vacantSeats.length === input.boardSize;

  return {
    accepted,
    members,
    includedClerks,
    vacantSeats,
    rejectedStaff,
  };
}

/** One agency per host across the entire directory, including inactive and charter rows.
 * Schools sharing a site by path, port or www alias cannot prove an exclusive district site.
 * A stored CCD address is a lead only, never a validated body or a roster. */
export function schoolSites(agencies: SchoolAgencies): ReadonlyMap<string, SchoolSite> {
  const hosts = new Set<string>();
  const shared = new Set<string>();
  const sites = new Map<string, SchoolSite>();
  for (const agency of agencies.directory.values()) {
    const raw = agency.website && websiteRequestUrl(agency.website);
    if (!raw) continue;
    const host = schoolHost(raw);
    if (hosts.has(host)) shared.add(host);
    hosts.add(host);
    const url = safeHttpsUrl(raw);
    if (!url || isSignInUrl(url)) continue;
    const parsed = new URL(url);
    if (
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.port ||
      !host.includes('.') ||
      !/[a-z]/.test(host)
    )
      continue;
    const core = unitNameRule({ name: agency.name, kind: 'school_district' }).core;
    if (!/[a-z]{3}/.test(core) || !normalise(agency.name).trim().includes(' ')) continue;
    sites.set(agency.leaid, { name: agency.name, url, host });
  }
  const byPid6 = new Map<string, SchoolSite>();
  for (const [pid6, agency] of agencies.byPid6) {
    const site = sites.get(agency.leaid);
    if (site && !shared.has(site.host)) byPid6.set(pid6, site);
  }
  return byPid6;
}

const schoolSiteCache = new WeakMap<SchoolAgencies, ReadonlyMap<string, SchoolSite>>();

/** The public pages of a Legistar client: its people page and its calendar. */
export function legistarClientPages(client: string): readonly CandidatePage[] {
  return [
    { url: `https://${client}.legistar.com/People.aspx`, role: 'members' },
    { url: `https://${client}.legistar.com/Calendar.aspx`, role: 'meetings' },
  ];
}

/**
 * The state's units with their candidates in the order they are tried: the validated website, the
 * listing's address, then the other sources' candidates in BODY_FOUND_VIA order (state directories,
 * the Legistar client's calendar, NCES, civic platform surveys). A candidate that is not a safe
 * https URL, or repeats an earlier one, is left out. Units by key.
 */
export function planBodyUnits(
  state: string,
  jurisdictions: readonly BJurisdiction[],
  listing: ReadonlyMap<string, ListingFacts>,
  legistar: readonly LegistarDiscoveryClient[],
  extra: ReadonlyMap<string, readonly SiteCandidate[]>,
  registered: ReadonlyMap<string, string> = new Map(),
  discoveredLegistar: readonly DiscoveredLegistarClient[] = [],
): readonly BodyUnit[] {
  const paths = activeDirectoryEntries(state, jurisdictions);
  const newEnglandElectedKinds = NEW_ENGLAND_TOWN_STATES.has(state.toUpperCase())
    ? newEnglandElectedBoardKindsForState(state)
    : new Map<string, readonly string[]>();
  const clients = new Map<string, string>();
  for (const client of legistar) {
    if (client.state === state && client.answer === 'ok' && !clients.has(client.jurisdiction)) {
      clients.set(client.jurisdiction, client.client);
    }
  }
  if (discoveredLegistar.length > 0) {
    const resolvedDiscovered = resolveDiscoveredLegistarClientsForState(
      state,
      discoveredLegistar,
      jurisdictions,
      legistar,
    );
    for (const client of resolvedDiscovered) {
      if (!clients.has(client.jurisdiction)) {
        clients.set(client.jurisdiction, client.client);
      }
    }
  }
  const order = (via: BodyFoundVia): number => BODY_FOUND_VIA.indexOf(via);
  const units: BodyUnit[] = [];
  for (const unit of jurisdictions) {
    if (unit.state !== state || !isBodyUnitKind(unit.kind)) continue;
    if (!BodyUnitKeySchema.safeParse(unit.source_key).success) continue;
    const facts = listing.get(unit.source_key.slice('census:'.length)) ?? null;
    const raw: SiteCandidate[] = [];
    const directoryEntry = paths.get(unit.source_key);
    const directory = directoryEntry?.url;
    const proofMeta =
      directoryEntry?.checkedOn !== undefined && directoryEntry.proofWords !== undefined
        ? {
            directoryCheckedOn: directoryEntry.checkedOn,
            directoryProofWords: directoryEntry.proofWords,
          }
        : undefined;
    if (unit.website !== null) {
      const sameHostDirectory =
        directory !== undefined && hostOf(directory) === hostOf(unit.website)
          ? directory
          : undefined;
      raw.push({
        url: unit.website,
        found_via: 'unit_website',
        ...(sameHostDirectory ? { directory: sameHostDirectory, ...proofMeta } : {}),
      });
    }
    if (
      directory !== undefined &&
      (unit.kind === 'school_district' ||
        unit.kind === 'special_district' ||
        proofMeta !== undefined) &&
      (unit.website === null || hostOf(directory) !== hostOf(unit.website))
    ) {
      raw.push({
        url: directorySiteRoot(directory),
        found_via: 'registry',
        directory,
        ...proofMeta,
      });
    }
    const listed = facts?.web_address == null ? null : websiteRequestUrl(facts.web_address);
    if (listed !== null) raw.push({ url: listed, found_via: 'census_listing' });
    const client = clients.get(unit.source_key);
    const legistarPages = client === undefined ? [] : legistarClientPages(client);
    if (client !== undefined) {
      raw.push({
        url: `https://${client}.legistar.com/Calendar.aspx`,
        found_via: 'legistar',
        pages: legistarPages,
      });
    }
    raw.push(...(extra.get(unit.source_key) ?? []));
    const byIdentity = new Map<string, number>();
    const candidates: SiteCandidate[] = [];
    const directoryPages: CandidatePage[] = [];
    const seenDirectoryPage = new Set<string>();
    const sanitizePages = (pages: readonly CandidatePage[] | undefined): CandidatePage[] => {
      if (pages === undefined || pages.length === 0) return [];
      const out: CandidatePage[] = [];
      const localSeen = new Set<string>();
      for (const page of pages) {
        const safe = safeHttpsUrl(page.url);
        if (safe === null) continue;
        const pageId = urlIdentity(safe);
        if (localSeen.has(pageId)) continue;
        localSeen.add(pageId);
        out.push({ url: safe, role: page.role });
      }
      return out;
    };
    for (const candidate of [...raw].sort((a, b) => order(a.found_via) - order(b.found_via))) {
      const url = safeHttpsUrl(candidate.url);
      if (url === null) continue;
      const safePages = sanitizePages(candidate.pages);
      if (candidate.found_via === 'state_directory') {
        for (const page of safePages) {
          const pageId = urlIdentity(page.url);
          if (seenDirectoryPage.has(pageId)) continue;
          seenDirectoryPage.add(pageId);
          directoryPages.push(page);
        }
      }
      const identity = urlIdentity(url);
      const existingIdx = byIdentity.get(identity);
      if (existingIdx !== undefined) {
        const existing = candidates[existingIdx];
        if (existing !== undefined) {
          let updated = existing;
          if (safePages.length > 0) {
            const merged = [...(updated.pages ?? [])];
            const existingIds = new Set(merged.map((p) => urlIdentity(p.url)));
            for (const page of safePages) {
              const pageId = urlIdentity(page.url);
              if (existingIds.has(pageId)) continue;
              existingIds.add(pageId);
              merged.push(page);
            }
            updated = { ...updated, pages: merged };
          }
          if (updated.directory === undefined && candidate.directory !== undefined) {
            updated = {
              ...updated,
              directory: candidate.directory,
              ...(candidate.directoryCheckedOn !== undefined &&
              candidate.directoryProofWords !== undefined
                ? {
                    directoryCheckedOn: candidate.directoryCheckedOn,
                    directoryProofWords: candidate.directoryProofWords,
                  }
                : {}),
            };
          }
          candidates[existingIdx] = updated;
        }
        continue;
      }
      byIdentity.set(identity, candidates.length);
      candidates.push({
        ...candidate,
        url,
        ...(safePages.length > 0 ? { pages: safePages } : {}),
      });
    }
    const officeTypeIds = bodyOfficeTypeIds(unit.kind, unit.name, facts);
    const school =
      unit.census_active &&
      unit.census_id !== null &&
      unit.source_key === 'census:' + unit.census_id &&
      officeTypeIds.includes('school-board')
        ? facts?.school
        : undefined;
    // Keep an earlier source's URL and attribution on the same host. Do not
    // retry a refusal via a www variant or displace an existing candidate.
    if (
      school &&
      candidates.length < TRIES_MAX &&
      !candidates.some((candidate) => schoolHost(candidate.url) === school.host)
    ) {
      candidates.push({ url: school.url, found_via: 'nces' });
      candidates.sort((a, b) => order(a.found_via) - order(b.found_via));
    }
    const gov = registered.get(unit.source_key);
    if (
      gov &&
      candidates.length < TRIES_MAX &&
      !candidates.some((c) => onRegisteredHost(c.url, hostOf(gov)))
    ) {
      candidates.push({ url: gov, found_via: 'dotgov' });
    }
    const identity: BodyUnitIdentity | undefined =
      facts !== null && (facts.city != null || facts.county != null || facts.zip != null)
        ? {
            city: facts.city ?? null,
            county: facts.county ?? null,
            zip: facts.zip ?? null,
          }
        : undefined;
    const electedBoardKinds = newEnglandElectedKinds.get(unit.source_key);
    units.push({
      key: unit.source_key,
      kind: unit.kind,
      name: unit.name,
      state,
      ...(facts?.city !== undefined ? { city: facts.city } : {}),
      ...(facts?.county !== undefined ? { county: facts.county } : {}),
      ...(facts?.zip !== undefined ? { zip: facts.zip } : {}),
      population: unit.population,
      officeTypeIds,
      ...(school ? { school } : {}),
      ...(identity ? { identity } : {}),
      candidates,
      legistarPages,
      ...(directoryPages.length > 0 ? { directoryPages } : {}),
      ...(electedBoardKinds !== undefined ? { electedBoardKinds } : {}),
    });
  }
  const countiesByName = new Map<string, Set<string>>();
  for (const u of units) {
    const key = normalise(u.name).trim();
    if (key === '') continue;
    const set = countiesByName.get(key) ?? new Set<string>();
    set.add(u.identity?.county ? normalise(u.identity.county).trim() : u.key);
    countiesByName.set(key, set);
  }
  return units
    .map((u) =>
      (countiesByName.get(normalise(u.name).trim())?.size ?? 0) > 1
        ? { ...u, duplicateNameInState: true }
        : u,
    )
    .sort((a, b) => byString(a.key, b.key));
}

// ---------------------------------------------------------------------------------------------
// Does the page name the unit?

function normalise(value: string): string {
  return ` ${value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\bsaint\b/g, 'st')
    .replace(/\bmount\b/g, 'mt')
    .replace(/\bfort\b/g, 'ft')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;
}

const LEADING_KIND =
  /^(?:the|city|town|village|borough|township|county|parish|municipality)\s+of\s+/;
const TRAILING_GENERAL = new Set([
  'city',
  'town',
  'village',
  'borough',
  'township',
  'charter',
  'municipality',
  'cdp',
  'plantation',
  'county',
  'parish',
]);
const TRAILING_SCHOOL = new Set([
  'school',
  'schools',
  'sch',
  'schl',
  'district',
  'dist',
  'system',
  'corporation',
  'corp',
  'unified',
  'unif',
  'independent',
  'ind',
  'consolidated',
  'community',
  'public',
  'isd',
  'usd',
  'cusd',
  'ccsd',
  'chsd',
  'ufsd',
  'hsd',
  'esd',
  'csd',
  'sd',
  'joint',
  'union',
  'elementary',
  'elem',
  'high',
  'regional',
  'central',
  'ctl',
  'co',
  'city',
  'area',
  'r',
  'c',
  're',
  'no',
  'number',
]);
const SCHOOL_CODE_WORD =
  /^(?:\d+[a-z]{0,2}|(?:r|c|re|j|jt|k|u|s|d)\d+[a-z]?|i|ii|iii|iv|v|vi|vii|viii|ix|x|xi|xii)$/;
const TRAILING_SPECIAL = new Set(['district', 'dist', 'authority', 'no', 'number']);

/** What a page must say to name the unit. */
type NameRule = { readonly core: string; readonly needs: RegExp | null };

/** The unit's name without its kind words, and the kind word a county or school must show. */
export function unitNameRule(unit: {
  readonly kind: BodyUnitKind;
  readonly name: string;
}): NameRule {
  let words = normalise(unit.name).trim().replace(LEADING_KIND, '').split(' ');
  const strip = (set: ReadonlySet<string>, codePattern: RegExp = /^\d+$/) => {
    while (words.length > 1) {
      const last = words[words.length - 1] ?? '';
      if (set.has(last) || codePattern.test(last)) {
        words = words.slice(0, -1);
      } else {
        break;
      }
    }
  };
  let needs: RegExp | null = null;
  switch (unit.kind) {
    case 'county':
      strip(TRAILING_GENERAL);
      needs = /\b(?:county|parish|borough)\b/;
      break;
    case 'city':
    case 'township':
      strip(TRAILING_GENERAL);
      break;
    case 'school_district':
      strip(TRAILING_SCHOOL, SCHOOL_CODE_WORD);
      needs = /\b(?:school|schools|district|isd|usd|education|academy|board)\b/;
      break;
    case 'special_district':
      strip(TRAILING_SPECIAL);
      break;
  }
  return { core: words.join(' ').trim(), needs };
}

/** The parts of a home page that name its owner: title, site name, headings, logo text, header and footer. */
function namingTexts(html: string) {
  const $ = load(html);
  const texts: string[] = [];
  const add = (value: string | undefined) => {
    if (value !== undefined && value.trim() !== '') texts.push(value);
  };
  add($('title').first().text());
  $('meta[property="og:site_name"], meta[name="application-name"]').each((_, el) => {
    add($(el).attr('content'));
  });
  add($('h1').first().text());
  const ownerCount = texts.length;
  $('h1')
    .slice(1)
    .each((_, el) => {
      add($(el).text());
    });
  $('h2, header, footer, [class*="logo"], [id*="logo"]').each((_, el) => {
    add($(el).text());
  });
  $('img[alt]').each((_, el) => {
    add($(el).attr('alt'));
  });
  return { texts, ownerCount };
}

// A directory's abbreviation is usable only when spelling it out gives
// the independently joined Census name. Keep every qualifier and number.
// No city, elementary school or subsidiary name is a district alias.
function schoolAliases(unitName: string, agencyName: string): ReadonlySet<string> {
  const census = normalise(unitName).trim(),
    agency = normalise(agencyName).trim();
  const expanded = agency
    .replace(/\btwp\b/g, 'township')
    .replace(/\bco\b/g, 'county')
    .replace(/\bcomm school district\b/, 'community school district')
    .replace(/\bs d\b/, 'school district')
    .replace(/\bccsd\b/, 'community consolidated school district')
    .replace(/\bcusd\b/, 'community unit school district')
    .replace(/\bchsd\b/, 'community high school district')
    .replace(/\bufsd\b/, 'union free school district')
    .replace(/\bhsd\b/, 'high school district')
    .replace(/\besd\b/, 'elementary school district')
    .replace(/\bisd\b/, 'independent school district')
    .replace(/\busd\b/, 'unified school district')
    .replace(/\bcsc\b/, 'community school corporation')
    .replace(/\bsd\b/, 'school district')
    .replace(/\bsch dist\b/, 'school district')
    .replace(/\bdist\b/, 'district');
  const names = new Set<string>();
  if (
    (expanded !== census && expanded + ' school district' !== census) ||
    !/^[a-z0-9 ].+ school (?:district|corporation)(?: \d+[a-z]?)?$/.test(census)
  )
    return names;
  names.add(census);
  if (/\b(?:ccsd|cusd|chsd|ufsd|hsd|esd|isd|usd|csc|sd)\b/.test(agency)) names.add(agency);
  // "Local Schools" and "Local School District" retain the local
  // qualifier. Do not turn a specific district into "Town Schools".
  if (
    / (?:local|city|exempted village|central|area|union free|community|public|[rc] [ivx0-9]+) school district$/.test(
      census,
    )
  ) {
    names.add(census.replace(/ school district$/, ' schools'));
  }
  if (/ school district \d+[a-z]?$/.test(census)) {
    names.add(census.replace(' school district ', ' school district no '));
  }
  // An exact agency title and its customary suffixes already passed
  // the old owner check. Do not retry when there is no new evidence.
  if (/\b(?:school|schools|district|isd|usd|education|academy|board)\b/.test(agency))
    names.delete(agency);
  names.delete(agency + ' school district');
  names.delete(agency + ' public schools');
  return names;
}

const HOST_NAME = /\b[a-z0-9][a-z0-9.-]*\.(?:com|org|net|gov|us|info|biz|edu|io|co)\b/gi;

function foldUnitPlurals(value: string): string {
  return value
    .replace(/\bservices\b/gu, 'service')
    .replace(/\butilities\b/gu, 'utility')
    .replace(/\bschools\b/gu, 'school')
    .replace(/\bdistricts\b/gu, 'district');
}

/** True when the page's title, site name, headings, logo, header or footer name the unit. */
export function namesUnit(
  html: string,
  unit: { readonly kind: BodyUnitKind; readonly name: string },
  schoolName?: string,
  requireSchoolName = false,
): boolean {
  const rule = unitNameRule(unit);
  const agency =
    unit.kind === 'school_district' && schoolName ? normalise(schoolName).trim() : null;
  if (rule.core.length < 3 && !agency) return false;
  const core = ` ${rule.core} `;
  const foldedCore = ` ${foldUnitPlurals(rule.core)} `;
  const { texts, ownerCount } = namingTexts(html);
  const aliases = requireSchoolName && agency ? schoolAliases(unit.name, agency) : null;
  if (aliases?.size) {
    // A conflicting number in any ownership field defeats that exact join.
    const number = / school district (\d+[a-z]?)$/.exec(normalise(unit.name).trim())?.[1];
    const numbered = /\b(?:district|[a-z]{0,3}sd) (?:no |number )?(\d+[a-z]?)\b/g;
    for (const field of texts.slice(0, ownerCount)) {
      for (const match of normalise(field).matchAll(numbered))
        if (match[1] !== number) return false;
    }
  }
  return texts.some((text, index) => {
    // A host name is not a name: a parked domain's page repeats the domain it sits on.
    const value = normalise(text.replace(HOST_NAME, ' '));
    const title = value
      .trim()
      .replace(/^(?:home|welcome to) /, '')
      .replace(/ home$/, '');
    if (index < ownerCount && aliases?.has(title)) return true;
    if (rule.needs !== null && !rule.needs.test(value)) return false;
    if (
      !requireSchoolName &&
      rule.core.length >= 3 &&
      (value.includes(core) || foldUnitPlurals(value).includes(foldedCore))
    ) {
      return true;
    }
    // Match the full agency name, including every district number. An
    // incidental mention, a different district or a single school isn't enough.
    if (!agency || index >= ownerCount) return false;
    return (
      title === agency ||
      title === agency + ' school district' ||
      title === agency + ' public schools'
    );
  });
}

// ---------------------------------------------------------------------------------------------
// Links, roles and platforms

export type Link = { readonly url: string; readonly anchor: string };

const DROPPED_SCHEMES = /^(?:mailto|tel|sms|javascript|data|fax):/i;

/** Every link and frame of the page on any host, `https`, without its fragment, unique by URL. */
export function pageLinks(html: string, pageUrl: string): readonly Link[] {
  const $ = load(html);
  const seen = new Set<string>();
  const links: Link[] = [];
  const add = (href: string | undefined, anchor: string) => {
    if (href === undefined || DROPPED_SCHEMES.test(href.trim())) return;
    let absolute: string;
    try {
      absolute = new URL(href.trim(), pageUrl).href;
    } catch {
      return;
    }
    const url = safeHttpsUrl(absolute);
    if (url === null || seen.has(url)) return;
    seen.add(url);
    links.push({ url, anchor: anchor.replace(/\s+/g, ' ').trim().slice(0, ANCHOR_MAX) });
  };
  $('a[href]').each((_, el) => {
    const anchor =
      $(el).text().trim() || ($(el).attr('title') ?? '') || ($(el).find('img').attr('alt') ?? '');
    add($(el).attr('href'), anchor);
  });
  $('iframe[src]').each((_, el) => {
    add($(el).attr('src'), $(el).attr('title') ?? '');
  });
  return links;
}

const STRONG_BODY =
  /\b(?:board\s+of\s+(?:(?:county|city|town|village|township|borough|municipal|district|school|fire|water|park|chosen)\s+)?(?:supervisors|commissioners|education|directors|trustees|regents|alder(?:m[ae]n|wom[ae]n|persons?)|select(?:m[ae]n|wom[ae]n|persons?)|freeholders|school\s+(?:directors|trustees|commissioners|committee)|legislators|representatives|burgesses|governors)|board\s+of\s+mayor\s+(?:and|&)\s+(?:alder(?:m[ae]n|wom[ae]n|persons?)|commissioners|council|burgesses|trustees)|(?:city|town|village|borough|township|county|common|municipal|metropolitan|metro|parish|tribal|district|consolidated)\s+council|(?:county|town|township|village|city|parish|borough|municipal|district)\s+(?:board|commission|commissioners|legislature|trustees|supervisors|assembly|alder(?:m[ae]n|wom[ae]n|persons?)|council(?:l)?ors|select(?:m[ae]n|wom[ae]n|persons?))|township\s+committee|school\s+(?:board|committee)|select\s?board|fiscal\s+court|commissioners'?\s+court|quorum\s+court|police\s+jury|governing\s+(?:board|body)|county\s+legislature|warden\s+(?:and|&)\s+burgesses|mayor\s*(?:and|&|\/)\s*(?:(?:city|town|village|borough|common|municipal)\s+)?(?:council|board(?:\s+of\s+(?:alder(?:m[ae]n|wom[ae]n|persons?)|trustees|commissioners|burgesses))?|commission(?:ers)?|alder(?:m[ae]n|wom[ae]n|persons?)|trustees|burgesses))\b/i;
const WEAK_BODY =
  /\b(?:council(?:l)?ors?|councilmembers?|council|commissioners?|supervisors?|trustees?|regents?|directors|alder(?:m[ae]n|wom[ae]n|persons?)|select(?:m[ae]n|wom[ae]n|persons?)|legislators?|freeholders?|burgesses?|police\s+jurors?|board)\b/i;
/** A word that names a body, not one of its members. */
const BODY_NOUN = /\b(?:council|board|commission)\b/i;
const NOT_THE_BODY =
  /\b(?:polic(?:y|ies)|bylaws?|scholarships?|foundation|planning|zoning|historic|preservation|parks?|recreation|library|housing|appeals?|adjustment|ethics|advisory|arts?|tree|airport|personnel|civil\s+service|human\s+relations|youth|seniors?|beautification|design|tourism|economic|redevelopment|cemetery|health|review|equalization|elections?|canvass\w*|realtors?|chamber|funeral|nursing|medical|pharmacy|licens\w*|examiners|boards\s+(?:and|&)\s+commissions|staff|employment|jobs?|careers?)\b/i;
const MEMBERSHIP =
  /\b(?:members?|meet\s+(?:the|your|our)|roster|elected\s+(?:officials|officers)|directory\s+of\s+(?:elected\s+)?officials|(?:elected\s+)?officials\s+directory|council\s?members?|council(?:l)?ors?|alder(?:m[ae]n|wom[ae]n|persons?)|board\s+members?|commissioners|supervisors|trustees|regents|directors|legislators|select(?:m[ae]n|wom[ae]n|persons)|freeholders|burgesses|police\s+jurors)\b/i;
const BODY_DIRECTORY =
  /\b(?:board|council|commission|trustee|regent|supervisor|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?|board)|governing\s+body)\s+(?:directory|bios|biographies|profiles)\b/i;
const TITLE_PLURALS =
  /\b(?:council\s?members|council(?:l)?ors|alder(?:m[ae]n|wom[ae]n|persons?)|board\s+members|commissioners|supervisors|trustees|regents|directors|legislators|select(?:m[ae]n|wom[ae]n|persons)|freeholders|burgesses|police\s+jurors)\b/i;
const OFFICIALS_LIST =
  /\b(?:elected\s+(?:(?:and|&)\s+appointed\s+)?officials|directory\s+of\s+(?:(?:elected|town|city|village|county|borough|township|municipal|public|local)\s+)?officials|(?:town|city|village|county|borough|township|parish|municipal|public|local)\s+(?:officials|office)|officials\s+directory|officials\s+(?:and|&)\s+staff)\b/iu;
const NOT_CURRENT_OFFICIALS =
  /\b(?:former|past|prior|historical|candidates?|archive|legislation|recall|lobbying|guide|training|handbook|ethics)\b/iu;
const MEETINGS_STRONG =
  /\b(?:agendas?|minutes|agenda\s?center|meeting\s+(?:schedule|calendar|dates?|times?|packets?|materials?|notices?|videos?|portal|archive|broadcasts?|livestreams?|recordings?|info(?:rmation)?))\b/i;
const MEETINGS_WEAK = /\b(?:meetings?|calendar|hearings?|sessions?)\b/i;
const COMPENSATION =
  /\b(?:compensation|stipends?|salary|salaries|per\s+diem|pay\s+(?:rates?|schedule))\b/i;
const CONTACT = /\bcontact\b/i;
/** Side pages that must never be picked as a governing body's `home` or `members` page. */
const SIDE_PAGE_STOP =
  /\b(?:news|articles?|events?|calendars?|faqs?|histor(?:y|ic(?:al)?)|goals?|bids?|audits?|polic(?:y|ies)|minutes|agendas?|videos?|streaming|opportunit(?:y|ies)|vacanc(?:y|ies)|become|resolutions?|schedules?|manuals?|nominations?|strategic\s+plans?|bulletins?|pensions?|water\s+board|sewer\s+board|utilit(?:y|ies)|youth|planning|zoning|disabilit(?:y|ies)|tourism|watershed|harbor|ambulance|retirement|student)\b/i;
/** News-item query or path markers (`CivicAlerts`, `AID=`) that never represent a body page. */
const NEWS_URL_STOP = /(?:\/civicalerts\b|[?&]aid=\d+)/i;
/** Date path segment (`/2025/04/...` or `/2025-04-12/...`) typical of news, events, or minutes. */
const DATE_PATH_STOP = /\/(?:19|20)\d{2}(?:[-/]\d{1,2}(?:[-/]\d{1,2})?)?(?:\/|$)/;
/** School-board phrases rejected as municipal/county/township governing body pages. */
const SCHOOL_BOARD_STOP = /\b(?:school\s+board|board\s+of\s+education)\b/i;
/** Plain site-wide contact link anchor phrases accepted when a unit has no board-specific contact page. */
const SITE_CONTACT_ANCHOR =
  /^(?:contact(?:\s+us|\s+info(?:rmation)?|\s+form)?|get\s+in\s+touch|contact\s+the\s+(?:city|town|village|borough|township|county|parish|district|school\s+district|municipality|government|board|council|office|commission)\b.*)$/i;
/** Last path segments that identify a government's own contact page. */
const SITE_CONTACT_PATH = /^(?:contact|contact[-_]?us|contact[-_]?info(?:rmation)?)$/i;
/** Department or non-general contact links excluded from the site-wide contact fallback. */
const SITE_CONTACT_DEPARTMENT_STOP =
  /\b(?:police|fire|utilit(?:y|ies)|billing|webmaster|jobs?|parks?|news|media|legislators?|congress|tourism|student|health|tips?|safety)\b/i;
/** Directory pages are accepted as a site-wide contact fallback only when no dedicated contact link exists. */
const SITE_CONTACT_DIRECTORY = /\bdirectory\b/i;
/** Default governing-body label used only when a confirmed site has a contact page but prints no board name. */
const DEFAULT_UNIT_BODY_NAME: Readonly<Record<BodyUnitKind, string>> = Object.freeze({
  county: 'County Board',
  city: 'City Council',
  township: 'Township Board',
  school_district: 'School Board',
  special_district: 'District Board',
});
/** Pages worth opening to reach the body's pages one level further. */
const HUB =
  /\b(?:government|elected\s+officials|officials|directory|leadership|governance|our\s+(?:district|town|city|village|county|borough|township|parish|government|community)|about(?:\s+(?:us|the\s+(?:town|city|village|county|borough|township|parish|district)|our\s+(?:town|city|village|county|district)))?|administration|departments?|town\s+(?:hall|office)|city\s+(?:hall|office)|village\s+(?:hall|office|contacts?)|borough\s+(?:hall|office)|township\s+(?:hall|office)|municipal\s+building|boards?\s+(?:and|&)\s+(?:commissions?|committees?)|who\s+we\s+are)\b/i;
const NOT_HUB =
  /\b(?:staff\s+directory|jobs?|careers?|employment|parks?|recreation|library|police\s+department|fire\s+department|public\s+works|utilities|billing|pay\s+(?:online|bill|your\s+bill)|permits?|forms?|calendar|news|events?)\b/i;

/** The path as words: decoded, lower case, separators as spaces. */
function pathWords(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return '';
  }
  try {
    path = decodeURIComponent(path);
  } catch {
    // the encoded form is kept
  }
  return path
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/\.(?:aspx?|php|html?|jsp|cfm)$/, '')
    .replace(/[^a-z0-9']+/g, ' ')
    .trim();
}

function isBody(text: string): boolean {
  return STRONG_BODY.test(text) || (WEAK_BODY.test(text) && !NOT_THE_BODY.test(text));
}

function lastPathSegment(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const segments = pathname.split('/').filter((s) => s !== '');
    const tail = segments[segments.length - 1] ?? '';
    let decoded = tail;
    try {
      decoded = decodeURIComponent(tail);
    } catch {
      // keep encoded form
    }
    return decoded
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .replace(/\.(?:aspx?|php|html?|jsp|cfm)$/, '')
      .replace(/[^a-z0-9'_ -]+/g, ' ')
      .trim();
  } catch {
    return '';
  }
}

function isSidePage(
  page: { readonly anchor: string; readonly title: string | null; readonly url: string },
  unitKind?: BodyUnitKind,
): boolean {
  if (NEWS_URL_STOP.test(page.url)) return true;
  try {
    if (DATE_PATH_STOP.test(new URL(page.url).pathname)) return true;
  } catch {
    // ignore malformed URL
  }
  const tail = lastPathSegment(page.url);
  const check = `${page.anchor} | ${page.title ?? ''} | ${tail}`;
  if (SIDE_PAGE_STOP.test(check)) return true;
  if (
    (unitKind === 'city' || unitKind === 'township' || unitKind === 'county') &&
    SCHOOL_BOARD_STOP.test(check)
  ) {
    return true;
  }
  return false;
}

/** A page's role from its anchor, title and path, with its score; null when it is none of the body's. */
export function classifyPage(
  page: {
    readonly anchor: string;
    readonly title: string | null;
    readonly url: string;
  },
  unitKind?: BodyUnitKind,
): { readonly role: GoverningBodyRole; readonly score: number } | null {
  const text = `${page.anchor} | ${page.title ?? ''} | ${pathWords(page.url)}`;
  const body = isBody(text);
  const stripped = text.replace(new RegExp(STRONG_BODY.source, 'gi'), ' ');
  const member = MEMBERSHIP.test(stripped) || BODY_DIRECTORY.test(text);
  const officials = OFFICIALS_LIST.test(text);
  const score =
    (STRONG_BODY.test(text) ? 2 : body ? 1 : 0) +
    (member || officials ? 1 : 0) +
    (MEETINGS_STRONG.test(text) || MEETINGS_WEAK.test(text) ? 1 : 0) +
    (COMPENSATION.test(text) ? 1 : 0) +
    (CONTACT.test(text) ? 1 : 0);
  if (COMPENSATION.test(text) && (body || member)) return { role: 'compensation', score };
  if (CONTACT.test(text) && (body || member)) return { role: 'contact', score };
  const other = NOT_THE_BODY.test(text);
  if ((MEETINGS_STRONG.test(text) && !other) || (MEETINGS_WEAK.test(text) && body)) {
    return { role: 'meetings', score };
  }
  if (isSidePage(page, unitKind)) return null;
  if (
    !NOT_CURRENT_OFFICIALS.test(text) &&
    ((member && body) || (TITLE_PLURALS.test(stripped) && !other) || (!other && officials))
  ) {
    return { role: 'members', score };
  }
  // A member's title alone ("Commissioner <name>") is not the body's page.
  if (STRONG_BODY.test(text) || (BODY_NOUN.test(text) && !other)) return { role: 'home', score };
  return null;
}

function normalizedHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * Picks one site-wide "Contact us" link from a confirmed unit's stored home page when no
 * board-specific contact page was discovered. Prefers dedicated contact pages over directories,
 * stays on the same host, drops department links, mailto/tel/PDFs, and email-protection paths.
 */
export function findSiteContactPage(home: {
  readonly url: string;
  readonly html: string;
}): GoverningBodyPage | null {
  const siteHost = normalizedHost(home.url);
  if (siteHost === null) return null;
  let bestDirect: GoverningBodyPage | null = null;
  let bestDirectory: GoverningBodyPage | null = null;
  for (const link of pageLinks(home.html, home.url)) {
    if (looksLikePdf(link.url) || /\/cdn-cgi\/l\/email-protection/i.test(link.url)) continue;
    const linkHost = normalizedHost(link.url);
    if (linkHost === null || linkHost !== siteHost) continue;
    if (forbiddenPlatformOf(hostOf(link.url)) !== null) continue;
    const anchor = link.anchor.replace(/\s+/g, ' ').trim();
    const tail = lastPathSegment(link.url);
    const tailRaw = (() => {
      try {
        const segs = new URL(link.url).pathname.split('/').filter((s) => s !== '');
        return (segs[segs.length - 1] ?? '')
          .toLowerCase()
          .replace(/\.(?:aspx?|php|html?|jsp|cfm)$/, '');
      } catch {
        return '';
      }
    })();
    const anchorMatches = SITE_CONTACT_ANCHOR.test(anchor);
    const pathMatches = SITE_CONTACT_PATH.test(tailRaw);
    if (!anchorMatches && !pathMatches) continue;
    const combined = `${anchor} ${pathWords(link.url)}`;
    if (SITE_CONTACT_DEPARTMENT_STOP.test(combined)) continue;
    const parsed = GoverningBodyPageSchema.safeParse({
      url: link.url,
      page_kind: BODY_ROLE_PAGE_KIND.contact,
      role: 'contact',
    });
    if (!parsed.success) continue;
    if (SITE_CONTACT_DIRECTORY.test(tail) || SITE_CONTACT_DIRECTORY.test(anchor)) {
      bestDirectory ??= parsed.data;
    } else {
      bestDirect ??= parsed.data;
      break;
    }
  }
  return bestDirect ?? bestDirectory;
}

/** The meeting platforms whose pages a body may list though they are not on its site. */
const MEETING_PLATFORM_DOMAINS: readonly (readonly [string, BodyPlatform])[] = [
  ['legistar.com', 'legistar'],
  ['primegov.com', 'primegov'],
  ['escribemeetings.com', 'escribe'],
  ['granicus.com', 'granicus'],
  ['civicclerk.com', 'civicclerk'],
];

/** The meeting platform a host belongs to, or null. */
export function meetingPlatformOf(host: string): BodyPlatform | null {
  const lower = host.toLowerCase();
  for (const [domain, platform] of MEETING_PLATFORM_DOMAINS) {
    if (lower === domain || lower.endsWith(`.${domain}`)) return platform;
  }
  return null;
}

/** The site platforms known by a marker in a page's markup, in order of preference. */
const SITE_PLATFORM_MARKERS: readonly (readonly [BodyPlatform, RegExp])[] = [
  ['civicplus', /civicplus|\/agendacenter\b|\/documentcenter\/view\//i],
  ['granicus', /granicus\.com|govaccess/i],
  ['revize', /revize/i],
  ['finalsite', /finalsite|fsConstituentItem|fsElementContent/i],
  ['edlio', /edlio/i],
  ['apptegy', /apptegy|thrillshare/i],
  ['blackboard', /schoolwires|blackboard\.com/i],
  ['schoolmessenger', /schoolmessenger|sharpschool/i],
  ['parentsquare', /parentsquare|smartsiteshost|\bdata-ps-|\bps-staff-card\b/i],
  [
    'ruralwaterimpact',
    /ruralwaterimpact|(?:powered|website)\s+by\s+rural\s+water\s+impact|\brwi-(?:board|director|member|content|container|table)\b/i,
  ],
  ['townweb', /townweb/i],
  ['municode', /municodeweb\.com/i],
  ['wordpress', /\/wp-content\/|\/wp-includes\//i],
  ['drupal', /drupal/i],
];

/** The site's platform by the markers in its home page's markup, or null. */
export function sitePlatform(html: string): BodyPlatform | null {
  return SITE_PLATFORM_MARKERS.find(([, pattern]) => pattern.test(html))?.[0] ?? null;
}

/**
 * The body's platform: a forbidden platform any page links to; else the meeting platform the body's
 * pages link to; else the site's own by its markers; else `other`.
 */
export function choosePlatform(input: {
  readonly linkHosts: Iterable<string>;
  readonly homeHtml: string;
}): BodyPlatform {
  const forbidden = new Set<BodyPlatform>();
  const meeting = new Set<BodyPlatform>();
  for (const host of input.linkHosts) {
    const blocked = forbiddenPlatformOf(host);
    if (blocked !== null) forbidden.add(blocked);
    const platform = meetingPlatformOf(host);
    if (platform !== null) meeting.add(platform);
  }
  const firstForbidden = FORBIDDEN_BODY_PLATFORMS.find((platform) => forbidden.has(platform));
  if (firstForbidden !== undefined) return firstForbidden;
  const firstMeeting = MEETING_PLATFORM_DOMAINS.map(([, p]) => p).find((p) => meeting.has(p));
  if (firstMeeting !== undefined) return firstMeeting;
  return sitePlatform(input.homeHtml) ?? 'other';
}

/** The body's name as the site writes it: the first full body name, else the first part naming one. */
export function findBodyName(texts: readonly string[]): string | null {
  for (const text of texts) {
    const match = STRONG_BODY.exec(text);
    if (match !== null) return match[0].replace(/\s+/g, ' ').trim();
  }
  for (const text of texts) {
    for (const part of text.split(/\s+[|–—:-]\s+|\s*\|\s*/)) {
      const value = part.replace(/\s+/g, ' ').trim();
      if (
        value.length > 0 &&
        value.length <= 80 &&
        WEAK_BODY.test(value) &&
        !NOT_THE_BODY.test(value) &&
        BODY_NAME_WORD.test(value) &&
        personalMatch(value) === null
      ) {
        return value;
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Requests

/** Whether discovery may ask for `url`: a host read only in another fetch class is never walked. */
function crawlable(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  const cls = RECORD_HOST_CLASSES[host];
  return cls === undefined || cls === 'crawl';
}

function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

type Answer =
  | {
      readonly kind: 'page';
      readonly finalUrl: string;
      readonly status: number;
      readonly html: string | null;
      readonly bytes: Uint8Array | null;
      readonly contentType: string | null;
    }
  | { readonly kind: 'refused'; readonly result: TryResult; readonly recoverable?: boolean };

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\b/i;

function isRecoverableFailure(result: Exclude<FetchResult, { kind: 'ok' }>): boolean {
  if (result.kind === 'disallowed') return result.reason === 'not_https';
  if (result.kind === 'error') {
    return (
      (result.status === null && (result.reason === 'network' || result.reason === 'timeout')) ||
      result.status === 404
    );
  }
  return false;
}

function refusal(result: Exclude<FetchResult, { kind: 'ok' }>): TryResult {
  switch (result.kind) {
    case 'challenge':
      return 'challenged';
    case 'not_modified':
    case 'error':
      return 'unreachable';
    case 'disallowed':
      switch (result.reason) {
        case 'blocked_host':
        case 'needs_browser':
        case 'local_only':
        case 'terms_unread':
          return 'blocked';
        case 'daily_cap':
        case 'retry_later':
        case 'host_cap':
          return 'deferred';
        case 'election_night':
        case 'election_night_pace':
        case 'not_https':
          return 'unreachable';
      }
  }
}

/** One crawl-class request; a redirect is followed only to a URL `follow` accepts. */
async function request(
  ctx: RunContext,
  state: string,
  url: string,
  follow: (url: string) => boolean,
  allowHttpToHttpsRedirect?: true,
): Promise<Answer> {
  let result: FetchResult;
  try {
    result = await ctx.fetcher.fetch({
      url,
      class: 'crawl',
      state,
      followRedirect: follow,
      ...(allowHttpToHttpsRedirect === true ? { allowHttpToHttpsRedirect: true as const } : {}),
    });
  } catch (error) {
    if (error instanceof ForbiddenHostError) return { kind: 'refused', result: 'excluded' };
    if (error instanceof BucketKeyError) return { kind: 'refused', result: 'unreachable' };
    throw error;
  }
  if (result.kind !== 'ok') {
    return { kind: 'refused', result: refusal(result), recoverable: isRecoverableFailure(result) };
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  let html =
    bytes !== null && HTML_TYPE.test(result.contentType?.trim() ?? '')
      ? decodeHtml(bytes, result.contentType)
      : null;
  if (html !== null && hasEmptyNinjaTable(html)) {
    const hydrated = await fetchAndHydrateNinjaTables(ctx, html, result.finalUrl, state);
    if (hydrated.hydratedRows > 0) {
      html = hydrated.html;
    }
  }
  return {
    kind: 'page',
    status: result.status,
    finalUrl: result.finalUrl,
    html,
    bytes,
    contentType: result.contentType,
  };
}

/** What discovery reads besides the units. */
export type BodiesRegisters = {
  /** `terms-decisions.yaml` by host. */
  readonly termsDecisions: ReadonlyMap<string, 'allow' | 'refuse'>;
  /** Hosts `forbidden` or `link_only` in `data/sources.yaml`. */
  readonly excludedHosts: ReadonlySet<string>;
  /** Units with an entry in `governing-bodies.yaml`: they are not discovered. */
  readonly verifiedUnits: ReadonlySet<string>;
  /** `data/legistar-discovery.yaml`'s clients. */
  readonly legistarClients: readonly LegistarDiscoveryClient[];
  /** Net-new US Legistar clients discovered in `data/discovered/exa-vendor-mirrors-and-portals.json`. */
  readonly discoveredLegistarClients?: readonly DiscoveredLegistarClient[];
  /** Live-verified vendor mirrors & portals from `data/discovered/exa-vendor-mirrors-and-portals.json`. */
  readonly discoveredPortals?: readonly DiscoveredMeetingPortal[];
  /** Live-verified county directories from `data/discovered/exa-county-directories.json`. */
  readonly discoveredCountyDirectories?: readonly DiscoveredCountyDirectory[];
  /** All 7 live-verified discovered registries from `data/discovered/exa-*.json`. */
  readonly discoveredRegistries?: AllDiscoveredRegistries;
};

function isLinkOnly(entry: SourceEntry): boolean {
  return 'link_only' in entry && entry.link_only === true;
}

/**
 * Returns crawlable official discovered meeting portal URLs matching a state code.
 * CivicClerk portals are metadata-only (`crawlable: false`) and are never returned as crawl targets.
 */
export function discoveredCrawlablePortalsForState(
  state: string,
  portals: readonly DiscoveredMeetingPortal[],
): readonly DiscoveredMeetingPortal[] {
  const code = state.toUpperCase();
  return portals.filter(
    (portal) => portal.crawlable && portal.state === code && isOfficialDiscoveredEntry(portal),
  );
}

/** The registers from `data/`. */
export async function loadBodiesRegisters(): Promise<BodiesRegisters> {
  const [sources, registries, verified, legistar, discoveredRegistries, discoveredLegistarClients] =
    await Promise.all([
      loadSources(),
      loadCrawlRegistries(),
      loadGoverningBodies(),
      loadLegistarDiscovery(),
      loadAllDiscoveredRegistries(),
      loadDiscoveredLegistarClients().catch(() => [] as readonly DiscoveredLegistarClient[]),
    ]);
  return {
    termsDecisions: new Map(registries.termsDecisions.map((row) => [row.host, row.decision])),
    excludedHosts: new Set(
      sources.filter((entry) => entry.forbidden || isLinkOnly(entry)).flatMap(sourceHosts),
    ),
    verifiedUnits: new Set(verified.map((entry) => entry.unit_key)),
    legistarClients: legistar.clients,
    discoveredLegistarClients,
    discoveredPortals: discoveredRegistries.meetingPortals,
    discoveredCountyDirectories: discoveredRegistries.countyDirectories,
    discoveredRegistries,
  };
}

// ---------------------------------------------------------------------------------------------
// One unit

type Budget = { remaining: number };

type FoundPage = {
  readonly url: string;
  readonly anchor: string;
  readonly title: string | null;
  readonly headings?: readonly string[];
  readonly html?: string;
  readonly depth: number;
};

function pageHeadings(html: string): readonly string[] {
  const $ = load(html);
  const out: string[] = [];
  $('h1, h2, h3').each((_, el) => {
    if (out.length >= 12) return;
    const value = $(el).text().replace(/\s+/g, ' ').trim();
    if (value !== '' && value.length <= 120 && personalMatch(value) === null) out.push(value);
  });
  return out;
}

type TermsRead =
  | {
      readonly kind: 'read';
      readonly terms: GoverningBodyRow['terms'];
      readonly termsNote?: string | null;
    }
  | {
      readonly kind: 'refused';
      readonly result: 'excluded' | 'challenged' | 'blocked' | 'deferred';
    };

/**
 * Reads a public site's terms page when reachable on the site and records any automation-prohibition
 * sentence as a note without blocking crawling. A terms page that fails to open or lies off-site
 * never holds back a site; only a technical refusal (block, challenge, login, forbidden host, or
 * daily cap) stops the read.
 */
async function readTerms(
  ctx: RunContext,
  state: string,
  home: { readonly url: string; readonly html: string },
  decision: 'allow' | 'refuse' | undefined,
  budget: Budget,
  follow: (url: string) => boolean,
  sameHostOnly: boolean,
): Promise<TermsRead> {
  const link = findTermsLink(home.html, home.url);
  const found = link === null ? null : safeHttpsUrl(link);
  const noTerms = { url: null, read_on: ctx.today, decision: 'no_terms_found' as const };
  // Never follow an off-site terms link from a newly discovered school site; proceed on-site.
  if (sameHostOnly && link !== null && (!found || !follow(found))) {
    return { kind: 'read', terms: noTerms, termsNote: null };
  }
  if (decision === 'allow') {
    return {
      kind: 'read',
      terms: found === null ? noTerms : { url: found, read_on: ctx.today, decision: 'allow' },
      termsNote: null,
    };
  }
  if (found === null) return { kind: 'read', terms: noTerms, termsNote: null };
  if (budget.remaining < 1) {
    return {
      kind: 'read',
      terms: { url: found, read_on: ctx.today, decision: 'allow' },
      termsNote: null,
    };
  }
  budget.remaining -= 1;
  const answer = await request(ctx, state, found, follow);
  if (answer.kind !== 'page') {
    if (
      answer.result === 'excluded' ||
      answer.result === 'challenged' ||
      answer.result === 'blocked' ||
      answer.result === 'deferred'
    ) {
      return { kind: 'refused', result: answer.result };
    }
    return {
      kind: 'read',
      terms: { url: found, read_on: ctx.today, decision: 'allow' },
      termsNote: null,
    };
  }
  if (answer.bytes === null) {
    return {
      kind: 'read',
      terms: { url: found, read_on: ctx.today, decision: 'allow' },
      termsNote: null,
    };
  }
  const text = await mainText(answer.contentType, found, answer.bytes);
  const termsNote = text === null ? null : screenTerms(text, { hold: false }).sentence;
  return {
    kind: 'read',
    terms: { url: found, read_on: ctx.today, decision: 'allow' },
    termsNote,
  };
}

type Ranked = FoundPage & { readonly role: GoverningBodyRole; readonly score: number };

function byRank(a: { score: number; depth: number; url: string }, b: typeof a): number {
  return (
    b.score - a.score || a.depth - b.depth || a.url.length - b.url.length || byString(a.url, b.url)
  );
}

/**
 * The walk of a kept site: the home page's links that look like the body's pages (then its hub
 * links), opened in rank order; the matching links of those pages one level further; at most the
 * unit's remaining requests. A refusal that is about the host (a block, a challenge, the host's day)
 * ends the walk. Pages on a meeting platform are not opened; they are picked by their anchor.
 */
async function walkSite(
  ctx: RunContext,
  state: string,
  home: { readonly url: string; readonly html: string },
  bounds: SiteBounds,
  budget: Budget,
  directory?: string,
  directoryOnly = false,
  unitKind?: BodyUnitKind,
  prefetchedDirectory?: { readonly url: string; readonly html: string },
  electedBoardKinds?: readonly string[],
): Promise<{
  readonly directoryReviewed: boolean;
  readonly pages: readonly FoundPage[];
  readonly platformLinks: readonly FoundPage[];
  readonly linkHosts: ReadonlySet<string>;
}> {
  const pages: FoundPage[] = [];
  const platformLinks: FoundPage[] = [];
  const linkHosts = new Set<string>();
  const seen = new Set<string>([home.url]);
  if (prefetchedDirectory !== undefined) {
    seen.add(prefetchedDirectory.url);
  }
  const follow = (url: string): boolean =>
    inBounds(url, bounds) && crawlable(url) && forbiddenPlatformOf(hostOf(url)) === null;
  const queue = (links: readonly Link[], depth: number, hubs: boolean) => {
    const out: (Link & { score: number; depth: number })[] = [];
    for (const link of links) {
      const host = hostOf(link.url);
      linkHosts.add(host);
      if (seen.has(link.url)) continue;
      seen.add(link.url);
      if (forbiddenPlatformOf(host) !== null) continue;
      const classified = classifyPage(
        { anchor: link.anchor, title: null, url: link.url },
        unitKind,
      );
      if (!inBounds(link.url, bounds)) {
        if (meetingPlatformOf(host) !== null && classified !== null) {
          platformLinks.push({ url: link.url, anchor: link.anchor, title: null, depth });
        }
        continue;
      }
      if (!crawlable(link.url) || looksLikePdf(link.url)) continue;
      if (classified !== null) {
        out.push({ ...link, score: classified.score, depth });
      } else if (
        hubs &&
        (HUB.test(link.anchor) || HUB.test(pathWords(link.url))) &&
        !NOT_HUB.test(`${link.anchor} ${pathWords(link.url)}`)
      ) {
        out.push({ ...link, score: HUB_SCORE, depth });
      }
    }
    return out.sort(byRank);
  };
  const walk = { stopped: false };
  const attempted = new Set<string>([home.url]);
  const open = async (link: Link & { depth: number }) => {
    budget.remaining -= 1;
    attempted.add(link.url);
    const answer = await request(ctx, state, link.url, follow);
    if (answer.kind === 'refused') {
      if (answer.result !== 'unreachable' && answer.result !== 'excluded') walk.stopped = true;
      return null;
    }
    if (answer.html === null) return null;
    if (isBrowserChallengeHtml(answer.html)) {
      walk.stopped = true;
      return null;
    }
    const finalUrl = safeHttpsUrl(answer.finalUrl) ?? link.url;
    pages.push({
      url: finalUrl,
      anchor: link.anchor,
      title: pageTitle(answer.html),
      headings: pageHeadings(answer.html),
      html: answer.html,
      depth: link.depth,
    });
    return { url: finalUrl, html: answer.html };
  };
  const depth2: (Link & { score: number; depth: number })[] = [];
  const initial = directoryOnly ? [] : queue(pageLinks(home.html, home.url), 1, true);
  for (const link of initial) {
    if (budget.remaining < 1 || walk.stopped) break;
    const opened = await open(link);
    if (opened !== null) depth2.push(...queue(pageLinks(opened.html, opened.url), 2, false));
  }
  for (const link of depth2.sort(byRank)) {
    if (budget.remaining < 1 || walk.stopped) break;
    await open(link);
  }
  const evaluateDirectoryHtml = (pageUrl: string, html: string) => {
    const header = load(html)('h1')
      .first()
      .text()
      .replace(/\s+/gu, ' ')
      .trim()
      .slice(0, ANCHOR_MAX);
    const title = pageTitle(html);
    const words = header + ' ' + (title ?? '');
    // Establish the page role from live, visible publishing context alone.
    const visible = classifyPage(
      { title, anchor: header, url: new URL('/', pageUrl).href },
      unitKind,
    );
    if (
      !NOT_THE_BODY.test(words) &&
      !/\b(?:archive|former|history|past|candidate|sign in|not found|login|error|404)\b/iu.test(
        words,
      ) &&
      (visible?.role === 'members' || visible?.role === 'home')
    ) {
      const page = {
        url: pageUrl,
        title,
        anchor: header,
        headings: pageHeadings(html),
        html,
        depth: 2,
      };
      if (classifyPage(page, unitKind)?.role === visible.role) pages.push(page);
    }
  };
  if (
    prefetchedDirectory !== undefined &&
    directory &&
    !pages.some(
      (p) => p.url === prefetchedDirectory.url || classifyPage(p, unitKind)?.role === 'members',
    )
  ) {
    attempted.add(directory);
    evaluateDirectoryHtml(prefetchedDirectory.url, prefetchedDirectory.html);
  }
  // A validated home sometimes hides its roster behind script navigation. Only use
  // spare requests, never repeat a failed visit or trust a suggested path as a role.
  if (
    directory &&
    !walk.stopped &&
    budget.remaining >= 1 &&
    !attempted.has(directory) &&
    !pages.some((p) => p.url === directory || classifyPage(p, unitKind)?.role === 'members') &&
    (directoryPathForKind(directory, unitKind) || isVerifiedOfficialBodyPath(directory)) &&
    follow(directory) &&
    (new URL(directory).origin === new URL(home.url).origin ||
      (prefetchedDirectory !== undefined &&
        directorySiteKey(directory) === directorySiteKey(home.url)))
  ) {
    budget.remaining--;
    attempted.add(directory);
    const found = await request(ctx, state, directory, () => false);
    if (
      found.kind === 'page' &&
      found.status === 200 &&
      found.finalUrl === directory &&
      found.html
    ) {
      evaluateDirectoryHtml(directory, found.html);
    }
  }
  // When the ordinary HTML walk found no members page (or for New England towns with verified
  // elected board lists, even after finding the select board), run sitemap board-page discovery
  // using spare budget strictly within site bounds. Supports one child sitemap when `/sitemap.xml`
  // is a `<sitemapindex>` and lifts the 3-page cap for New England elected boards.
  const hasNewEnglandElectedBoards =
    NEW_ENGLAND_TOWN_STATES.has(state.toUpperCase()) && (electedBoardKinds?.length ?? 0) > 0;
  if (
    (directory === undefined || hasNewEnglandElectedBoards) &&
    !directoryOnly &&
    !walk.stopped &&
    budget.remaining >= 2 &&
    (!pages.some((p) => classifyPage(p, unitKind)?.role === 'members') ||
      hasNewEnglandElectedBoards)
  ) {
    let sitemapUrl: string | null = null;
    try {
      sitemapUrl = new URL('/sitemap.xml', home.url).href;
    } catch {
      sitemapUrl = null;
    }
    if (
      sitemapUrl !== null &&
      !attempted.has(sitemapUrl) &&
      follow(sitemapUrl) &&
      crawlable(sitemapUrl)
    ) {
      budget.remaining -= 1;
      attempted.add(sitemapUrl);
      const sitemapAnswer = await request(ctx, state, sitemapUrl, follow);
      if (
        sitemapAnswer.kind === 'page' &&
        sitemapAnswer.status === 200 &&
        sitemapAnswer.bytes !== null
      ) {
        let xml = new TextDecoder('utf-8', { fatal: false }).decode(sitemapAnswer.bytes);
        if (!isBrowserChallengeHtml(xml)) {
          const indexChildren = extractSitemapIndexUrls(xml, hostOf(home.url));
          if (indexChildren.length > 0 && budget.remaining >= 2) {
            const childSitemap = indexChildren[0];
            if (
              childSitemap !== undefined &&
              !attempted.has(childSitemap) &&
              follow(childSitemap) &&
              crawlable(childSitemap)
            ) {
              budget.remaining -= 1;
              attempted.add(childSitemap);
              const childAnswer = await request(ctx, state, childSitemap, follow);
              if (
                childAnswer.kind === 'page' &&
                childAnswer.status === 200 &&
                childAnswer.bytes !== null
              ) {
                const childXml = new TextDecoder('utf-8', { fatal: false }).decode(
                  childAnswer.bytes,
                );
                if (!isBrowserChallengeHtml(childXml)) {
                  xml = childXml;
                }
              }
            }
          }
          const sitemapCandidates = extractBoardSitemapUrls(
            xml,
            hostOf(home.url),
            null,
            hasNewEnglandElectedBoards && electedBoardKinds !== undefined
              ? { electedBoardKinds }
              : undefined,
          );
          const maxSitemapOpens = hasNewEnglandElectedBoards ? 12 : 3;
          let openedFromSitemap = 0;
          const isWalkStopped = (): boolean => walk.stopped;
          for (const candidate of sitemapCandidates) {
            if (budget.remaining < 1 || isWalkStopped() || openedFromSitemap >= maxSitemapOpens) {
              break;
            }
            const safeUrl = safeHttpsUrl(candidate.url);
            if (
              safeUrl === null ||
              seen.has(safeUrl) ||
              attempted.has(safeUrl) ||
              !follow(safeUrl) ||
              !crawlable(safeUrl) ||
              looksLikePdf(safeUrl)
            ) {
              continue;
            }
            seen.add(safeUrl);
            openedFromSitemap += 1;
            await open({ url: safeUrl, anchor: '', depth: 1 });
          }
        }
      }
    }
  }
  // When a municipal site still has no members/home board page (or every discovered roster page
  // is blank of names), probe singular/plural municipal governance slug variants and `/agendas-minutes/`
  // within spare request budget strictly on the same site.
  const hasBoardPage = pages.some((p) => {
    const role = classifyPage(p, unitKind)?.role;
    return role === 'members' || role === 'home';
  });
  const hasBlankBoardPage =
    hasBoardPage &&
    pages.some((p) => {
      const role = classifyPage(p, unitKind)?.role;
      return (
        (role === 'members' || role === 'home') &&
        p.html !== undefined &&
        isBlankRosterPage(p.html, p.url)
      );
    });
  if (
    unitKind === 'city' &&
    directory === undefined &&
    !directoryOnly &&
    !walk.stopped &&
    budget.remaining >= 1 &&
    !hasBoardPage
  ) {
    let probedVariants = 0;
    const isWalkStopped = (): boolean => walk.stopped;
    for (const slug of MUNICIPAL_GOVERNANCE_SLUG_VARIANTS) {
      if (budget.remaining < 1 || isWalkStopped() || probedVariants >= 3) break;
      let candidateUrl: string | null = null;
      try {
        candidateUrl = safeHttpsUrl(new URL(slug, home.url).href);
      } catch {
        candidateUrl = null;
      }
      if (
        candidateUrl === null ||
        seen.has(candidateUrl) ||
        attempted.has(candidateUrl) ||
        !follow(candidateUrl) ||
        !crawlable(candidateUrl)
      ) {
        continue;
      }
      seen.add(candidateUrl);
      probedVariants += 1;
      const opened = await open({ url: candidateUrl, anchor: '', depth: 1 });
      if (opened !== null) break;
    }
  }
  if (
    unitKind === 'city' &&
    !directoryOnly &&
    !walk.stopped &&
    budget.remaining >= 1 &&
    hasBlankBoardPage &&
    !pages.some((p) => classifyPage(p, unitKind)?.role === 'meetings')
  ) {
    let minutesUrl: string | null = null;
    try {
      minutesUrl = safeHttpsUrl(new URL('/agendas-minutes/', home.url).href);
    } catch {
      minutesUrl = null;
    }
    if (
      minutesUrl !== null &&
      !seen.has(minutesUrl) &&
      !attempted.has(minutesUrl) &&
      follow(minutesUrl) &&
      crawlable(minutesUrl)
    ) {
      seen.add(minutesUrl);
      await open({ url: minutesUrl, anchor: 'Agendas & Minutes', depth: 1 });
    }
  }
  return {
    pages,
    platformLinks,
    linkHosts,
    // A challenge or policy stop on the ordinary walk is not an invitation
    // to open another path when the next incremental pass runs.
    directoryReviewed: !!directory && (walk.stopped || attempted.has(directory)),
  };
}

/** The body's pages: each role's best pages up to its cap, at most REGISTRY_PAGES_MAX, roles in order. */
export function selectBodyPages(
  found: readonly FoundPage[],
  named: readonly CandidatePage[],
  contentRouting?: {
    readonly home: { readonly url: string; readonly html: string };
    readonly unit: { readonly name: string; readonly kind: BodyUnitKind; readonly state: string };
  },
): readonly GoverningBodyPage[] {
  const ranked: Ranked[] = [];
  const unitKind = contentRouting?.unit.kind;
  for (const page of found) {
    const classified = classifyPage(page, unitKind);
    if (classified !== null) ranked.push({ ...page, ...classified });
  }
  // A page a source names keeps its role and goes before the pages found by their words.
  for (const page of named) {
    ranked.push({ url: page.url, anchor: '', title: null, depth: 0, role: page.role, score: 100 });
  }
  const byUrl = new Map<string, Ranked>();
  for (const page of ranked.sort(byRank)) {
    if (!byUrl.has(page.url)) byUrl.set(page.url, page);
  }
  const out: GoverningBodyPage[] = [];
  for (const role of GOVERNING_BODY_ROLES) {
    const pages = [...byUrl.values()].filter((page) => page.role === role).sort(byRank);
    let taken = 0;
    for (const page of pages) {
      if (taken >= BODY_ROLE_CAPS[role] || out.length >= REGISTRY_PAGES_MAX) break;
      const row = { url: page.url, page_kind: BODY_ROLE_PAGE_KIND[role], role };
      if (!GoverningBodyPageSchema.safeParse(row).success) continue;
      out.push(row);
      taken += 1;
    }
  }
  if (contentRouting !== undefined) {
    let membersCount = out.filter((p) => p.role === 'members').length;
    if (membersCount < BODY_ROLE_CAPS.members) {
      const downloaded: { readonly url: string; readonly html: string }[] = [contentRouting.home];
      const seenDownloaded = new Set<string>([contentRouting.home.url]);
      for (const page of found) {
        if (page.html === undefined || seenDownloaded.has(page.url)) continue;
        seenDownloaded.add(page.url);
        downloaded.push({ url: page.url, html: page.html });
      }
      const routed = routeContentPages(downloaded, contentRouting.unit, { cap: 2 });
      const selectedUrls = new Set(out.map((p) => p.url));
      for (const idx of routed.selectedIndices) {
        if (membersCount >= BODY_ROLE_CAPS.members || out.length >= REGISTRY_PAGES_MAX) break;
        const picked = downloaded[idx];
        if (picked === undefined || selectedUrls.has(picked.url)) continue;
        const row = {
          url: picked.url,
          page_kind: BODY_ROLE_PAGE_KIND.members,
          role: 'members' as const,
        };
        if (!GoverningBodyPageSchema.safeParse(row).success) continue;
        out.push(row);
        selectedUrls.add(picked.url);
        membersCount += 1;
      }
    }
    if (!out.some((p) => p.role === 'contact') && out.length < REGISTRY_PAGES_MAX) {
      const siteContact = findSiteContactPage(contentRouting.home);
      if (siteContact !== null && !out.some((p) => p.url === siteContact.url)) {
        out.push(siteContact);
      }
    }
  }
  return out;
}

/** The texts a body's name is read from: its pages' anchors and titles, then the home page's links and headings. */
function nameTexts(
  pages: readonly FoundPage[],
  chosen: readonly GoverningBodyPage[],
  homeHtml: string,
): string[] {
  const texts: string[] = [];
  for (const role of GOVERNING_BODY_ROLES) {
    for (const page of chosen.filter((p) => p.role === role)) {
      for (const found of pages.filter((p) => p.url === page.url)) {
        texts.push(found.anchor);
        if (found.title !== null) texts.push(found.title);
        if (found.headings !== undefined) texts.push(...found.headings);
      }
    }
  }
  const $ = load(homeHtml);
  $('h1, h2, h3, a, option').each((_, el) => {
    texts.push($(el).text());
  });
  return texts.filter((text) => text.trim() !== '');
}

export type PageGateShadowCounts = {
  readonly unitsEvaluated: number;
  readonly pagesSent: number;
  readonly rowsExtracted: number;
  readonly rowsKept: number;
  readonly droppedGovernment: number;
  readonly droppedBoard: number;
  readonly droppedStaff: number;
  readonly droppedAppointed: number;
};

export type PageGateShadowSummary = PageGateShadowCounts & {
  readonly byKind: Readonly<
    Record<
      BodyUnitKind,
      {
        readonly units: number;
        readonly rowsExtracted: number;
        readonly rowsKept: number;
      }
    >
  >;
};

function emptyPageGateShadowSummary(): PageGateShadowSummary {
  const byKind = Object.fromEntries(
    BODY_UNIT_KINDS.map((kind) => [kind, { units: 0, rowsExtracted: 0, rowsKept: 0 }]),
  ) as Record<BodyUnitKind, { units: number; rowsExtracted: number; rowsKept: number }>;
  return {
    unitsEvaluated: 0,
    pagesSent: 0,
    rowsExtracted: 0,
    rowsKept: 0,
    droppedGovernment: 0,
    droppedBoard: 0,
    droppedStaff: 0,
    droppedAppointed: 0,
    byKind,
  };
}

/**
 * Runs the end-to-end page gate and four-check judge (`routeAndCheckPages`) in shadow mode over a
 * confirmed unit's downloaded site pages (home page first). Returns count-only diagnostics with no
 * person names, URLs, or contact details so shadow logging remains strictly zero-PII.
 */
export function evaluatePageGateShadow(
  unit: Pick<
    BodyUnit,
    'name' | 'kind' | 'state' | 'county' | 'zip' | 'identity' | 'duplicateNameInState'
  >,
  state: string,
  home: DownloadedPage,
  found: readonly FoundPage[],
): PageGateShadowCounts {
  const downloaded: DownloadedPage[] = [home];
  const seen = new Set<string>([home.url]);
  for (const page of found) {
    if (page.html === undefined || seen.has(page.url)) continue;
    seen.add(page.url);
    downloaded.push({ url: page.url, html: page.html });
  }
  const routerUnit: RouterUnit = {
    name: unit.name,
    kind: unit.kind,
    state: unit.state ?? state,
    county: unit.identity?.county ?? unit.county ?? null,
  };
  const checked = routeAndCheckPages(routerUnit, downloaded, {
    sameNameElsewhere: unit.duplicateNameInState === true,
    cap: 2,
  });
  let droppedGovernment = 0;
  let droppedBoard = 0;
  let droppedStaff = 0;
  let droppedAppointed = 0;
  for (const row of checked.rows) {
    if (row.government !== null) droppedGovernment += 1;
    if (row.body !== null) droppedBoard += 1;
    if (row.staff !== null) droppedStaff += 1;
    if (row.appointed !== null) droppedAppointed += 1;
  }
  return {
    unitsEvaluated: 1,
    pagesSent: checked.send.length,
    rowsExtracted: checked.rows.length,
    rowsKept: checked.kept.length,
    droppedGovernment,
    droppedBoard,
    droppedStaff,
    droppedAppointed,
  };
}

export type UnitResult = {
  readonly body: GoverningBodyRow | null;
  readonly unit: BodyUnitRow;
  /** Set when a checked page-table row's proof words were absent on both home and board pages. */
  readonly proofWordsMissing?: true;
  /** Count-only shadow diagnostics from `routeAndCheckPages` on walked site pages. */
  readonly pageGateShadow?: PageGateShadowCounts;
};

/** The unit's outcome when no site was kept, from what its tries came to. */
function outcomeOfTries(tried: readonly BodyTry[]): UnitOutcome {
  if (tried.some((t) => t.result === 'terms_held')) return 'terms_held';
  if (tried.some((t) => t.result === 'deferred' || t.result === 'terms_unread')) return 'deferred';
  if (tried.length > 0 && tried.every((t) => t.result === 'forbidden_platform')) {
    return 'forbidden_platform';
  }
  return 'no_site';
}

/**
 * One unit: its candidates in order until one is kept, then the kept site's body. A candidate on a
 * forbidden platform, an excluded host or a host refused by its terms decision is recorded with no
 * request.
 */
export async function discoverUnit(
  ctx: RunContext,
  state: string,
  unit: BodyUnit,
  registers: Pick<BodiesRegisters, 'termsDecisions' | 'excludedHosts'>,
  review?: { readonly previousName: string | null },
): Promise<UnitResult> {
  const directoryOnly = !!review;
  const budget: Budget = { remaining: BODY_REQUESTS_MAX };
  const tried: BodyTry[] = [];
  const note = (candidate: SiteCandidate, result: TryResult) => {
    if (tried.length < TRIES_MAX)
      tried.push({
        found_via: candidate.found_via,
        url: candidate.url,
        result,
        ...(candidate.found_via === 'nces' && result === 'not_unit'
          ? { school_names: 'district-v1' as const }
          : {}),
      });
  };
  let forbiddenSeen: BodyPlatform | null = null;
  let proofWordsMissing = false;
  for (const candidate of unit.candidates) {
    if (budget.remaining < 1) break;
    const host = hostOf(candidate.url);
    const registry = candidate.found_via === 'dotgov';
    // This last resort is restricted to the exact HTTPS root named in
    // the directory. A held or deferred source stops the supplement.
    if (
      registry &&
      (!/^https:\/\/[a-z0-9][a-z0-9-]*\.gov\/$/u.test(candidate.url) ||
        tried.some((t) => !safePrior(t) || onRegisteredHost(t.url, host)))
    )
      continue;
    const blocked = forbiddenPlatformOf(host);
    if (blocked !== null) {
      forbiddenSeen ??= blocked;
      note(candidate, 'forbidden_platform');
      continue;
    }
    const schoolSite = unit.school;
    const fromDirectory =
      schoolSite !== undefined &&
      candidate.found_via === 'nces' &&
      candidate.url === schoolSite.url;
    const alias = registry
      ? 'www.' + host
      : fromDirectory
        ? host === schoolSite.host
          ? 'www.' + host
          : schoolSite.host
        : null;
    if (registers.excludedHosts.has(host) || (alias && registers.excludedHosts.has(alias))) {
      note(candidate, 'excluded');
      continue;
    }
    if (
      registers.termsDecisions.get(host) === 'refuse' ||
      (alias && registers.termsDecisions.get(alias) === 'refuse')
    ) {
      note(candidate, 'terms_refused');
      continue;
    }
    budget.remaining -= 1;
    const homeFollow = (url: string): boolean =>
      !isSignInUrl(url) &&
      crawlable(url) &&
      (!directoryOnly || new URL(url).origin === new URL(candidate.url).origin) &&
      (!registry ||
        (new URL(url).protocol === 'https:' &&
          !new URL(url).port &&
          safeHttpsUrl(url) !== null &&
          schoolHost(url) === host)) &&
      forbiddenPlatformOf(hostOf(url)) === null &&
      (!fromDirectory ||
        (schoolHost(url) === schoolSite.host &&
          !registers.excludedHosts.has(hostOf(url)) &&
          registers.termsDecisions.get(hostOf(url)) !== 'refuse'));
    let answer = await request(ctx, state, candidate.url, homeFollow);
    let recoveredViaFallback = false;
    if (
      !fromDirectory &&
      !registry &&
      !directoryOnly &&
      ((answer.kind === 'refused' && answer.recoverable === true) ||
        (answer.kind === 'page' && answer.status === 404))
    ) {
      for (const fallback of fallbackRequestUrls(candidate.url)) {
        if (budget.remaining < 1) break;
        const fbHost = hostOf(fallback.url);
        if (
          forbiddenPlatformOf(fbHost) !== null ||
          registers.excludedHosts.has(fbHost) ||
          registers.termsDecisions.get(fbHost) === 'refuse'
        ) {
          continue;
        }
        budget.remaining -= 1;
        const fbFollow =
          fallback.allowHttpToHttpsRedirect === true
            ? (url: string): boolean => {
                if (!homeFollow(url)) return false;
                try {
                  const parsed = new URL(url);
                  return parsed.protocol === 'https:' && isSameSiteHost(host, parsed.hostname);
                } catch {
                  return false;
                }
              }
            : homeFollow;
        const probe = await request(
          ctx,
          state,
          fallback.url,
          fbFollow,
          fallback.allowHttpToHttpsRedirect,
        );
        if (probe.kind === 'page') {
          if (fallback.allowHttpToHttpsRedirect === true) {
            try {
              const finalParsed = new URL(probe.finalUrl);
              if (
                finalParsed.protocol !== 'https:' ||
                !isSameSiteHost(host, finalParsed.hostname)
              ) {
                continue;
              }
            } catch {
              continue;
            }
          }
          if (probe.status !== 404 && probe.html !== null) {
            answer = probe;
            recoveredViaFallback = true;
            break;
          }
        } else if (probe.result !== 'unreachable') {
          answer = probe;
          break;
        }
      }
    }
    if (answer.kind === 'refused') {
      note(candidate, answer.result);
      continue;
    }
    if (
      answer.html === null ||
      (registry && (answer.status !== 200 || !homeFollow(answer.finalUrl))) ||
      (directoryOnly &&
        (answer.status !== 200 ||
          safeHttpsUrl(answer.finalUrl) === null ||
          new URL(answer.finalUrl).origin !== new URL(candidate.url).origin))
    ) {
      note(candidate, 'not_html');
      continue;
    }
    // When a listed bare-domain address answers 200 with a script-only HTML shell (no visible
    // text), try the `www.` form of the same domain once before giving up on the site.
    if (
      !directoryOnly &&
      answer.status === 200 &&
      isScriptOnlyHtml(answer.html) &&
      budget.remaining >= 1
    ) {
      const wwwUrl = wwwAlternateUrl(safeHttpsUrl(answer.finalUrl) ?? candidate.url);
      if (wwwUrl !== null) {
        const wwwHost = hostOf(wwwUrl);
        if (
          !registers.excludedHosts.has(wwwHost) &&
          registers.termsDecisions.get(wwwHost) !== 'refuse' &&
          forbiddenPlatformOf(wwwHost) === null
        ) {
          budget.remaining -= 1;
          const wwwAnswer = await request(ctx, state, wwwUrl, homeFollow);
          if (
            wwwAnswer.kind === 'page' &&
            wwwAnswer.status === 200 &&
            wwwAnswer.html !== null &&
            !isScriptOnlyHtml(wwwAnswer.html)
          ) {
            answer = wwwAnswer;
          }
        }
      }
    }
    if (answer.html === null) {
      note(candidate, 'not_html');
      continue;
    }
    const finalUrl = safeHttpsUrl(answer.finalUrl) ?? candidate.url;
    if (isRefusalRedirectUrl(candidate.url, finalUrl)) {
      note(candidate, 'blocked');
      continue;
    }
    const finalHost = hostOf(finalUrl);
    if (registers.excludedHosts.has(finalHost)) {
      note(candidate, 'excluded');
      continue;
    }
    const decision = registers.termsDecisions.get(finalHost);
    if (decision === 'refuse') {
      note(candidate, 'terms_refused');
      continue;
    }
    const agency =
      schoolSite &&
      schoolHost(candidate.url) === schoolSite.host &&
      safeHttpsUrl(answer.finalUrl) !== null &&
      schoolHost(finalUrl) === schoolSite.host
        ? schoolSite.name
        : undefined;
    const proofTarget =
      candidate.directory !== undefined &&
      candidate.directoryCheckedOn !== undefined &&
      candidate.directoryProofWords !== undefined &&
      directoryPathForKind(candidate.directory, unit.kind) &&
      directorySiteKey(finalUrl) !== '' &&
      directorySiteKey(finalUrl) === directorySiteKey(candidate.directory)
        ? {
            directory: candidate.directory,
            checkedOn: candidate.directoryCheckedOn,
            proofWords: candidate.directoryProofWords,
          }
        : null;
    const nameOk = namesUnit(answer.html, unit, agency, fromDirectory);
    const homeNamed = !(fromDirectory && !agency) && nameOk;
    const homeProved =
      !homeNamed && proofTarget !== null && matchesProofWords(answer.html, proofTarget.proofWords);
    const origin =
      candidate.requireStrictIdentity === true || candidate.found_via === 'name_rule'
        ? 'unverified_guess'
        : 'official_list';
    const identityVerdict = evaluateSiteIdentity({
      unit: {
        id: unit.key,
        name: unit.name,
        kind: unit.kind,
        state: unit.state ?? state,
        city: unit.identity?.city ?? unit.city ?? null,
        county: unit.identity?.county ?? unit.county ?? null,
        zip: unit.identity?.zip ?? unit.zip ?? null,
        address1: unit.identity?.address1 ?? null,
        address2: unit.identity?.address2 ?? null,
      },
      finalUrl,
      homeHtml: answer.html,
      engineNameOk: nameOk,
      ...(unit.duplicateNameInState === true ? { duplicateNameInState: true } : {}),
      origin,
    });
    const accepted = fromDirectory
      ? homeNamed || homeProved || proofTarget !== null
      : identityVerdict.accept || homeProved || proofTarget !== null;
    if (!accepted) {
      note(candidate, 'not_unit');
      continue;
    }
    const bounds: SiteBounds = {
      hosts: new Set([finalHost, host]),
      domains: new Set(
        fromDirectory || registry ? [] : [registrableDomain(finalHost), registrableDomain(host)],
      ),
    };
    const follow = (url: string): boolean =>
      inBounds(url, bounds) && crawlable(url) && forbiddenPlatformOf(hostOf(url)) === null;
    const home = { url: finalUrl, html: answer.html };
    const terms = await readTerms(
      ctx,
      state,
      home,
      decision,
      budget,
      directoryOnly ? (url) => homeFollow(url) && follow(url) : follow,
      fromDirectory || directoryOnly,
    );
    if (terms.kind === 'refused') {
      note(candidate, terms.result);
      continue;
    }
    let prefetchedDirectory: { readonly url: string; readonly html: string } | undefined;
    if (!homeNamed && !homeProved && proofTarget !== null) {
      const targetDirectory = proofTarget.directory;
      const targetSiteKey = directorySiteKey(targetDirectory);
      if (budget.remaining < 1 || !follow(targetDirectory)) {
        proofWordsMissing = true;
        ctx.log.warn('bodies.proof_words_missing', {
          state,
          unit_key: unit.key,
          checked_on: proofTarget.checkedOn,
        });
        note(candidate, 'not_unit');
        continue;
      }
      budget.remaining -= 1;
      const boardAnswer = await request(
        ctx,
        state,
        targetDirectory,
        (u) => follow(u) && directorySiteKey(u) === targetSiteKey,
      );
      const boardUrl =
        boardAnswer.kind === 'page'
          ? (safeHttpsUrl(boardAnswer.finalUrl) ?? targetDirectory)
          : null;
      if (
        boardAnswer.kind !== 'page' ||
        boardAnswer.status !== 200 ||
        boardAnswer.html === null ||
        boardUrl === null ||
        directorySiteKey(boardUrl) !== targetSiteKey ||
        !matchesProofWords(boardAnswer.html, proofTarget.proofWords)
      ) {
        proofWordsMissing = true;
        ctx.log.warn('bodies.proof_words_missing', {
          state,
          unit_key: unit.key,
          checked_on: proofTarget.checkedOn,
        });
        note(candidate, 'not_unit');
        continue;
      }
      prefetchedDirectory = { url: boardUrl, html: boardAnswer.html };
    }
    note(candidate, 'kept');
    const verifiedDirectory =
      candidate.directory !== undefined &&
      (candidate.found_via === 'unit_website' ||
        candidate.found_via === 'registry' ||
        proofTarget !== null)
        ? candidate.directory
        : undefined;
    // A Legistar client's own site has no body pages to walk: its people and calendar pages are the body's.
    const walked =
      candidate.found_via === 'legistar'
        ? {
            pages: [],
            platformLinks: [],
            linkHosts: new Set<string>([host]),
            directoryReviewed: false,
          }
        : await walkSite(
            ctx,
            state,
            home,
            bounds,
            budget,
            verifiedDirectory,
            directoryOnly,
            unit.kind,
            prefetchedDirectory,
            unit.electedBoardKinds,
          );
    const sameSiteDirectoryPages = (unit.directoryPages ?? []).filter((page) => {
      const pageHost = safeHttpsUrl(page.url) === null ? null : hostOf(page.url);
      if (
        pageHost === null ||
        isSignInUrl(page.url) ||
        forbiddenPlatformOf(pageHost) !== null ||
        registers.excludedHosts.has(pageHost)
      ) {
        return false;
      }
      const normalized = schoolHost(page.url);
      return normalized === schoolHost(finalUrl) || normalized === schoolHost(candidate.url);
    });
    const named = registry
      ? []
      : [
          ...[...(candidate.pages ?? []), ...unit.legistarPages].filter((page) => {
            const pageHost = safeHttpsUrl(page.url) === null ? null : hostOf(page.url);
            return (
              pageHost !== null &&
              forbiddenPlatformOf(pageHost) === null &&
              !registers.excludedHosts.has(pageHost) &&
              (inBounds(page.url, bounds) || meetingPlatformOf(pageHost) !== null)
            );
          }),
          ...sameSiteDirectoryPages,
        ];
    const found = [...walked.pages, ...walked.platformLinks];
    const pages = selectBodyPages(
      found,
      named,
      directoryOnly ? undefined : { home, unit: { name: unit.name, kind: unit.kind, state } },
    );
    const pageGateShadow =
      directoryOnly || candidate.found_via === 'legistar'
        ? undefined
        : evaluatePageGateShadow(unit, state, home, found);
    const linkHosts = new Set(walked.linkHosts);
    for (const page of named) linkHosts.add(hostOf(page.url));
    const platform = choosePlatform({ linkHosts, homeHtml: answer.html });
    // The supplement can add a members page headed only "Elected Officials"
    // to an already named body. The prior name keeps its original read date.
    // A confirmed site with only a contact page still gets a row using the unit kind's board label.
    const foundName = review?.previousName ?? findBodyName(nameTexts(found, pages, answer.html));
    const name =
      foundName ??
      (pages.some((p) => p.role === 'contact') ? DEFAULT_UNIT_BODY_NAME[unit.kind] : null);
    const site =
      candidate.found_via === 'unit_website' && !recoveredViaFallback ? candidate.url : finalUrl;
    const row =
      name === null || pages.length === 0
        ? null
        : GoverningBodyRowSchema.safeParse({
            unit_key: unit.key,
            office_type_ids: unit.officeTypeIds,
            name,
            site,
            platform,
            pages,
            found_via: candidate.found_via,
            read_on: ctx.today,
            terms: terms.terms,
          });
    const body = row?.success === true ? row.data : null;
    return {
      body,
      unit: {
        unit_key: unit.key,
        kind: unit.kind,
        outcome: body === null ? 'no_body_pages' : 'body',
        ...(walked.directoryReviewed && candidate.directory
          ? { directory_review: { url: candidate.directory, read_on: ctx.today } }
          : {}),
        platform,
        tried,
        read_on: ctx.today,
      },
      ...(pageGateShadow !== undefined ? { pageGateShadow } : {}),
    };
  }
  const outcome = outcomeOfTries(tried);
  return {
    body: null,
    unit: {
      unit_key: unit.key,
      kind: unit.kind,
      outcome,
      platform: outcome === 'forbidden_platform' ? forbiddenSeen : null,
      tried,
      read_on: ctx.today,
    },
    ...(proofWordsMissing ? { proofWordsMissing: true as const } : {}),
  };
}

// ---------------------------------------------------------------------------------------------
// A state

export type DiscoverOptions = {
  readonly registers: BodiesRegisters;
  /** The previous complete output's rows; units not read in this run keep them. */
  readonly previous: {
    readonly bodies: readonly GoverningBodyRow[];
    readonly units: readonly BodyUnitRow[];
  };
  /** Minutes this run may spend starting units; null for no limit. */
  readonly budgetMinutes: number | null;
  readonly unitsInFlight: number;
  readonly refreshDays: number;
  readonly clock: () => number;
};

export type DiscoverCounts = {
  readonly units: number;
  readonly read: number;
  readonly kept: number;
  readonly byOutcome: Readonly<Record<UnitOutcome, number>>;
  readonly byPlatform: Readonly<Partial<Record<BodyPlatform, number>>>;
  readonly byRole: Readonly<Record<GoverningBodyRole, number>>;
  readonly pageGateShadow: PageGateShadowSummary;
};

/** Runs `work` over `items` with at most `size` at once. */
async function pool<T>(
  items: readonly T[],
  size: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const runner = async () => {
    while (next < items.length) {
      const item = items[next] as T;
      next += 1;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(size, items.length)) }, runner));
}

function ageDays(today: string, day: string): number {
  return (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${day}T00:00:00.000Z`)) / DAY_MS;
}

// A new directory path can arrive between normal site walks. Only supplement
// the same, still-current, exclusively owned website. Never retry a rejection,
// take a slot from an existing roster or expand a stale site without a full walk.
function pendingDirectory(
  unit: BodyUnit,
  before: BodyUnitRow,
  body: GoverningBodyRow | undefined,
  owners: ReadonlyMap<string, string | null>,
  today: string,
): SiteCandidate | null {
  const kept = before.tried[0],
    site = unit.candidates[0];
  if (
    !site?.directory ||
    site.found_via !== 'unit_website' ||
    !isBodyUnitKind(unit.kind) ||
    before.kind !== unit.kind ||
    before.directory_review ||
    !before.read_on ||
    before.read_on >= today ||
    before.tried.length !== 1 ||
    kept?.result !== 'kept' ||
    kept.found_via !== site.found_via ||
    kept.url !== site.url ||
    owners.get(schoolHost(site.url)) !== unit.key ||
    (!directoryPathForKind(site.directory, unit.kind) &&
      !isVerifiedOfficialBodyPath(site.directory)) ||
    new URL(site.directory).origin !== new URL(site.url).origin ||
    urlIdentity(site.directory) === urlIdentity(site.url)
  )
    return null;
  if (!body) return before.outcome === 'no_body_pages' ? site : null;
  const target = urlIdentity(site.directory);
  if (
    before.outcome !== 'body' ||
    body.found_via !== site.found_via ||
    body.site !== site.url ||
    body.read_on !== before.read_on ||
    body.platform !== before.platform ||
    body.office_type_ids.join() !== unit.officeTypeIds.join() ||
    body.pages.length >= REGISTRY_PAGES_MAX ||
    body.pages.some((p) => p.role === 'members' || urlIdentity(p.url) === target)
  )
    return null;
  return site;
}

// Do not let the narrow pass replace the site's other pages or reset its
// normal refresh clock. A new refusal of the site or its terms still wins.
function supplementDirectory(
  earlier: BodyUnitRow,
  prior: GoverningBodyRow | undefined,
  result: UnitResult,
  directory: string,
  today: string,
): UnitResult {
  const attempt = result.unit.tried[0];
  if (attempt?.result === 'deferred') return { body: prior ?? null, unit: earlier };
  const review = { url: directory, read_on: today };
  const unchanged = { body: prior ?? null, unit: { ...earlier, directory_review: review } };
  if (attempt?.result === 'unreachable') return unchanged;
  if (attempt?.result !== 'kept') return result;
  if (!prior)
    return result.body
      ? { ...result, unit: { ...result.unit, directory_review: review } }
      : unchanged;
  const page = result.body?.pages.find((p) => p.url === directory);
  if (
    !page ||
    !result.body ||
    (page.role !== 'members' && page.role !== 'home') ||
    (prior.terms.url !== null && result.body.terms.url === null) ||
    prior.pages.filter((p) => p.role === page.role).length >= BODY_ROLE_CAPS[page.role]
  )
    return unchanged;
  const body = GoverningBodyRowSchema.safeParse({
    ...prior,
    pages: [...prior.pages, page],
    terms: result.body.terms,
  });
  return body.success ? { ...unchanged, body: body.data } : unchanged;
}

/**
 * A district site can receive a first visit or a single identity recheck
 * after the name rule changes. Keep refusals, challenges, conflicting
 * addresses and saturated try logs on the normal cycle.
 */
function newSchoolSite(unit: BodyUnit, before: BodyUnitRow, retry: boolean): BodyUnit | null {
  const site = unit.school;
  if (
    !site ||
    unit.kind !== 'school_district' ||
    before.kind !== unit.kind ||
    !unit.officeTypeIds.includes('school-board') ||
    before.outcome !== 'no_site' ||
    !before.tried.length ||
    before.tried.length >= TRIES_MAX
  )
    return null;
  const candidate = unit.candidates.find((c) => c.found_via === 'nces' && c.url === site.url);
  if (!candidate) return null;
  const previous = before.tried.filter((t) => t.found_via === 'nces');
  const rejected = previous[0];
  if (
    retry &&
    (!rejected ||
      previous.length !== 1 ||
      rejected.result !== 'not_unit' ||
      rejected.school_names !== undefined ||
      rejected.url !== site.url ||
      !schoolAliases(unit.name, site.name).size)
  )
    return null;
  for (const attempt of before.tried) {
    if (retry && attempt === rejected) continue;
    if (
      attempt.found_via === 'nces' ||
      !['not_unit', 'not_html', 'unreachable'].includes(attempt.result)
    )
      return null;
    const host = schoolHost(attempt.url);
    if (
      registrableDomain(host) === registrableDomain(site.host) ||
      host.endsWith('.' + site.host) ||
      site.host.endsWith('.' + host)
    )
      return null;
  }
  // Never revisit another source or follow one of its ancillary links.
  return { ...unit, candidates: [{ url: site.url, found_via: 'nces' }], legistarPages: [] };
}

/**
 * The state's bodies and unit rows. A unit with a verified entry is not read. A unit read within
 * `refreshDays` with a lasting outcome keeps its previous rows except that a missing school
 * site can gain a first visit or qualify for a one-time name recheck. The others are read, those never
 * read first. Each tier alternates evidence gaps with population order. Deferred units and units
 * left unread by the time budget keep their previous rows when available.
 */
export async function discoverBodies(
  ctx: RunContext,
  state: string,
  units: readonly BodyUnit[],
  opts: DiscoverOptions,
): Promise<{
  readonly bodies: readonly GoverningBodyRow[];
  readonly units: readonly BodyUnitRow[];
  readonly counts: DiscoverCounts;
}> {
  const started = opts.clock();
  const previousBody = new Map(opts.previous.bodies.map((row) => [row.unit_key, row]));
  // A cached success cannot stand when all of its pages were retired. Retry the unit.
  const previousUnit = new Map(
    opts.previous.units
      .filter((row) => row.outcome !== 'body' || previousBody.has(row.unit_key))
      .map((row) => [row.unit_key, row]),
  );
  const results = new Map<string, { body: GoverningBodyRow | null; unit: BodyUnitRow }>();
  const keep = (unit: BodyUnit, fallback: UnitOutcome) => {
    const before = previousUnit.get(unit.key);
    results.set(unit.key, {
      body: previousBody.get(unit.key) ?? null,
      unit: before ?? {
        unit_key: unit.key,
        kind: unit.kind,
        outcome: fallback,
        platform: null,
        tried: [],
        read_on: null,
      },
    });
  };
  const due: BodyUnit[] = [];
  const supplement = new Map<string, BodyUnitRow>();
  const directories = new Map<string, { url: string; before: BodyUnitRow }>();
  // A district site may have been tried for a different unit, especially
  // on a shared county site. Never schedule that host as a new visit.
  const recentHosts = new Map<string, string | null>();
  const markHost = (url: string, owner: string) => {
    const host = schoolHost(url);
    if (!recentHosts.has(host)) recentHosts.set(host, owner);
    else if (recentHosts.get(host) !== owner) recentHosts.set(host, null);
  };
  const rechecked = new Set<string>();
  const registeredSupplements = new Set<string>();
  for (const row of opts.previous.units) {
    if (row.read_on !== null && ageDays(ctx.today, row.read_on) > opts.refreshDays) continue;
    for (const attempt of row.tried) markHost(attempt.url, row.unit_key);
  }
  for (const body of opts.previous.bodies) {
    if (ageDays(ctx.today, body.read_on) > opts.refreshDays) continue;
    markHost(body.site, body.unit_key);
    if (body.terms.url) markHost(body.terms.url, body.unit_key);
    for (const page of body.pages) markHost(page.url, body.unit_key);
  }
  // Check all prior uses (including subdomains) and namesake candidates
  // before starting parallel work. An existing host cannot be a first visit.
  const otherHosts = new Map<string, string | null>();
  const remember = (name: string, owner: string | null) => {
    const domain = name.split('.').slice(-2).join('.');
    if (!otherHosts.has(domain)) otherHosts.set(domain, owner);
    else if (otherHosts.get(domain) !== owner) otherHosts.set(domain, null);
  };
  for (const [host, owner] of recentHosts) remember(host, owner);
  for (const u of units) for (const c of u.candidates) remember(hostOf(c.url), u.key);
  for (const original of units) {
    const unit = {
      ...original,
      candidates: original.candidates.filter(
        (c) => c.found_via !== 'dotgov' || otherHosts.get(hostOf(c.url)) === original.key,
      ),
    };
    if (opts.registers.verifiedUnits.has(unit.key)) {
      results.set(unit.key, {
        body: null,
        unit: {
          unit_key: unit.key,
          kind: unit.kind,
          outcome: 'registry',
          platform: null,
          tried: [],
          read_on: null,
        },
      });
      continue;
    }
    const before = previousUnit.get(unit.key);
    const lasting =
      before !== undefined &&
      before.read_on !== null &&
      before.outcome !== 'deferred' &&
      before.outcome !== 'not_reached' &&
      before.outcome !== 'registry' &&
      // The last pass had no address to check. Run the normal source and terms checks as
      // soon as a candidate arrives. Keep every actual attempt on its usual refresh cycle.
      !(before.outcome === 'no_site' && before.tried.length === 0 && unit.candidates.length > 0) &&
      ageDays(ctx.today, before.read_on) <= opts.refreshDays;
    if (lasting) {
      const candidate = pendingDirectory(
        unit,
        before,
        previousBody.get(unit.key),
        recentHosts,
        ctx.today,
      );
      if (candidate?.directory) {
        directories.set(unit.key, { url: candidate.directory, before });
        due.push({
          ...unit,
          candidates: [
            { url: candidate.url, found_via: 'unit_website', directory: candidate.directory },
          ],
          legistarPages: [],
        });
        continue;
      }
      const owner = unit.school ? recentHosts.get(unit.school.host) : undefined;
      const firstSite =
        unit.school &&
        (owner === undefined || owner === unit.key) &&
        !previousBody.has(unit.key) &&
        before.read_on !== null &&
        before.read_on <= ctx.today
          ? newSchoolSite(unit, before, owner === unit.key)
          : null;
      if (firstSite) {
        if (owner === unit.key) rechecked.add(unit.key);
        supplement.set(unit.key, before);
        due.push(firstSite);
      } else {
        const gov = unit.candidates.find((c) => c.found_via === 'dotgov');
        if (
          gov &&
          before.outcome === 'no_site' &&
          !previousBody.has(unit.key) &&
          before.kind === unit.kind &&
          before.read_on !== null &&
          before.read_on <= ctx.today &&
          before.tried.length < TRIES_MAX &&
          before.tried.every((t) => safePrior(t) && !onRegisteredHost(t.url, hostOf(gov.url)))
        ) {
          registeredSupplements.add(unit.key);
          supplement.set(unit.key, before);
          due.push({ ...unit, candidates: [gov], legistarPages: [] });
        } else keep(unit, 'not_reached');
      }
    } else {
      due.push(unit);
    }
  }
  due.sort(
    (a, b) =>
      Number(previousUnit.has(a.key)) - Number(previousUnit.has(b.key)) ||
      (b.population ?? -1) - (a.population ?? -1) ||
      byString(a.key, b.key),
  );
  const stopAt = opts.budgetMinutes === null ? null : started + opts.budgetMinutes * 60_000;
  const ranks =
    due.length > 1 ? await readDiscovery(ctx.bucket, state, ctx.today) : new Map<string, number>();
  const scheduled = !ranks.size
    ? due
    : [false, true].flatMap((seen) => {
        const tier = due
          .filter((u) => previousUnit.has(u.key) === seen)
          .map((unit) => ({ unit_key: unit.key, unit }));
        return prioritizeBodies(tier, ranks).map((row) => row.unit);
      });
  let govReads = 0,
    govBodies = 0,
    govKept = 0,
    govMembers = 0;
  let read = 0;
  let priorityRead = 0,
    directoryReads = 0,
    directoryAdded = 0;
  let schoolSitesRead = 0,
    schoolNameRechecks = 0;
  const shadowByKind = Object.fromEntries(
    BODY_UNIT_KINDS.map((kind) => [kind, { units: 0, rowsExtracted: 0, rowsKept: 0 }]),
  ) as Record<BodyUnitKind, { units: number; rowsExtracted: number; rowsKept: number }>;
  let shadowUnitsEvaluated = 0;
  let shadowPagesSent = 0;
  let shadowRowsExtracted = 0;
  let shadowRowsKept = 0;
  let shadowDroppedGovernment = 0;
  let shadowDroppedBoard = 0;
  let shadowDroppedStaff = 0;
  let shadowDroppedAppointed = 0;
  const recordShadow = (kind: BodyUnitKind, shadow: PageGateShadowCounts | undefined) => {
    if (shadow === undefined) return;
    shadowUnitsEvaluated += shadow.unitsEvaluated;
    shadowPagesSent += shadow.pagesSent;
    shadowRowsExtracted += shadow.rowsExtracted;
    shadowRowsKept += shadow.rowsKept;
    shadowDroppedGovernment += shadow.droppedGovernment;
    shadowDroppedBoard += shadow.droppedBoard;
    shadowDroppedStaff += shadow.droppedStaff;
    shadowDroppedAppointed += shadow.droppedAppointed;
    const bucket = shadowByKind[kind];
    bucket.units += shadow.unitsEvaluated;
    bucket.rowsExtracted += shadow.rowsExtracted;
    bucket.rowsKept += shadow.rowsKept;
  };
  await pool(scheduled, opts.unitsInFlight, async (unit) => {
    if (stopAt !== null && opts.clock() >= stopAt) {
      keep(unit, 'not_reached');
      return;
    }
    read += 1;
    if (ranks.has(unit.key)) priorityRead++;
    const directory = directories.get(unit.key);
    const result = await discoverUnit(
      ctx,
      state,
      unit,
      opts.registers,
      directory ? { previousName: previousBody.get(unit.key)?.name ?? null } : undefined,
    );
    recordShadow(unit.kind, result.pageGateShadow);
    if (directory) {
      directoryReads++;
      const joined = supplementDirectory(
        directory.before,
        previousBody.get(unit.key),
        result,
        directory.url,
        ctx.today,
      );
      if (joined.body?.pages.some((p) => p.url === directory.url)) directoryAdded++;
      results.set(unit.key, joined);
      return;
    }
    const receipt = result.unit.tried.find((t) => t.found_via === 'dotgov');
    if (receipt) {
      govReads++;
      if (receipt.result === 'kept') govKept++;
      if (result.body?.found_via === 'dotgov') {
        govBodies++;
        if (result.body.pages.some((page) => page.role === 'members')) govMembers++;
      }
    }
    const earlier = supplement.get(unit.key);
    // A rate deferral before a visit retains the prior result. If the new
    // home page answered but its terms did not, retain no_site and record
    // terms_unread, so the already requested site cannot re-enter as new.
    const termsUnread = earlier && result.unit.tried.some((t) => t.result === 'terms_unread');
    if (result.proofWordsMissing && previousBody.has(unit.key)) {
      keep(unit, 'no_site');
      return;
    }
    if (result.unit.outcome === 'deferred' && previousUnit.has(unit.key) && !termsUnread) {
      keep(unit, 'deferred');
      return;
    }
    if (earlier) {
      if (rechecked.has(unit.key)) schoolNameRechecks++;
      else if (!registeredSupplements.has(unit.key)) schoolSitesRead++;
      // read_on is the day the unit was last checked. The older attempts
      // remain in the history so even a negative result is not re-requested.
      results.set(unit.key, {
        ...result,
        unit: {
          ...result.unit,
          outcome: termsUnread ? earlier.outcome : result.unit.outcome,
          tried: [...earlier.tried, ...result.unit.tried],
        },
      });
    } else results.set(unit.key, result);
  });
  ctx.log.info('bodies.registered_domains', {
    state,
    candidate_units: units.filter((u) => u.candidates.some((c) => c.found_via === 'dotgov')).length,
    supplemental_units: registeredSupplements.size,
    tried: govReads,
    kept: govKept,
    bodies: govBodies,
    with_members: govMembers,
  });
  ctx.log.info('bodies.priority', {
    directory_reviews_due: directories.size,
    directory_reviews_started: directoryReads,
    directory_pages_added: directoryAdded,
    school_name_rechecks_due: rechecked.size,
    school_name_rechecks: schoolNameRechecks,
    new_school_sites_due: supplement.size - rechecked.size - registeredSupplements.size,
    new_school_sites_checked: schoolSitesRead,
    state,
    requested: ranks.size,
    due: due.filter((unit) => ranks.has(unit.key)).length,
    started: priorityRead,
  });
  const pageGateShadow: PageGateShadowSummary =
    shadowUnitsEvaluated === 0
      ? emptyPageGateShadowSummary()
      : {
          unitsEvaluated: shadowUnitsEvaluated,
          pagesSent: shadowPagesSent,
          rowsExtracted: shadowRowsExtracted,
          rowsKept: shadowRowsKept,
          droppedGovernment: shadowDroppedGovernment,
          droppedBoard: shadowDroppedBoard,
          droppedStaff: shadowDroppedStaff,
          droppedAppointed: shadowDroppedAppointed,
          byKind: shadowByKind,
        };
  ctx.log.info('bodies.page_gate_shadow', {
    state,
    units_evaluated: pageGateShadow.unitsEvaluated,
    pages_sent: pageGateShadow.pagesSent,
    rows_extracted: pageGateShadow.rowsExtracted,
    rows_kept: pageGateShadow.rowsKept,
    dropped_government: pageGateShadow.droppedGovernment,
    dropped_board: pageGateShadow.droppedBoard,
    dropped_staff: pageGateShadow.droppedStaff,
    dropped_appointed: pageGateShadow.droppedAppointed,
    ...Object.fromEntries(
      BODY_UNIT_KINDS.flatMap((kind) => [
        [`kind_${kind}_units`, pageGateShadow.byKind[kind].units],
        [`kind_${kind}_extracted`, pageGateShadow.byKind[kind].rowsExtracted],
        [`kind_${kind}_kept`, pageGateShadow.byKind[kind].rowsKept],
      ]),
    ),
  });
  const ordered = [...results.entries()].sort(([a], [b]) => byString(a, b));
  const bodies = ordered.flatMap(([, r]) => (r.body === null ? [] : [r.body]));
  const unitRows = ordered.map(([, r]) => r.unit);
  const byOutcome = Object.fromEntries(UNIT_OUTCOMES.map((o) => [o, 0])) as Record<
    UnitOutcome,
    number
  >;
  for (const row of unitRows) byOutcome[row.outcome] += 1;
  const byPlatform: Partial<Record<BodyPlatform, number>> = {};
  const byRole = Object.fromEntries(GOVERNING_BODY_ROLES.map((r) => [r, 0])) as Record<
    GoverningBodyRole,
    number
  >;
  for (const body of bodies) {
    byPlatform[body.platform] = (byPlatform[body.platform] ?? 0) + 1;
    for (const page of body.pages) byRole[page.role] += 1;
  }
  return {
    bodies,
    units: unitRows,
    counts: {
      units: units.length,
      read,
      kept: bodies.length,
      byOutcome,
      byPlatform,
      byRole,
      pageGateShadow,
    },
  };
}

/** The listing columns of the state's units by PID6, from the edition stage 1 read; empty without one. */
export async function stateListing(
  ctx: RunContext,
  state: string,
): Promise<ReadonlyMap<string, ListingFacts>> {
  const out = new Map<string, ListingFacts>();
  const meta = await readStageMeta(ctx.bucket, 's01-base', state);
  const edition = meta?.datasets[LISTING_DATASET]?.edition;
  if (edition === undefined) return out;
  try {
    const fips = PIPELINE_STATES.find((s) => s.code === state)?.fips;
    const districts = new Set<string>();
    for await (const row of readParsedListing(ctx, edition)) {
      if (row.state !== state) continue;
      if (
        row.active &&
        row.fips_state === fips &&
        row.tab === 'School District' &&
        !out.has(row.pid6)
      )
        districts.add(row.pid6);
      else districts.delete(row.pid6);
      out.set(row.pid6, {
        web_address: row.web_address,
        function_name: row.function_name,
        school_level_description: row.school_level_description,
        city: row.city,
        county: row.county_area_name,
        county_geoid: row.fips_county !== null ? `${row.fips_state}${row.fips_county}` : null,
        zip: row.zip,
      });
    }
    if (districts.size) {
      try {
        const agencies = await baseSchoolAgencies(ctx, meta);
        if (agencies) {
          const sites = schoolSiteCache.get(agencies) ?? schoolSites(agencies);
          schoolSiteCache.set(agencies, sites);
          for (const pid6 of districts) {
            const facts = out.get(pid6);
            const school = sites.get(pid6);
            if (facts && school && agencies.byPid6.get(pid6)?.fips === fips)
              out.set(pid6, { ...facts, school });
          }
        }
      } catch {
        // Optional discovery evidence cannot disable the existing sources.
        ctx.log.warn('bodies.school_sites_unavailable', { state });
      }
    }
  } catch (error) {
    if (error instanceof DatasetFileMissingError) return new Map();
    throw error;
  }
  return out;
}

/** Merges two candidate maps by unit key without mutating either input. */
export function mergeExtraCandidates(
  primary: ReadonlyMap<string, readonly SiteCandidate[]>,
  secondary: ReadonlyMap<string, readonly SiteCandidate[]>,
): ReadonlyMap<string, readonly SiteCandidate[]> {
  if (secondary.size === 0) return primary;
  if (primary.size === 0) return secondary;
  const merged = new Map<string, SiteCandidate[]>();
  for (const [key, list] of primary) merged.set(key, [...list]);
  for (const [key, list] of secondary) {
    const existing = merged.get(key);
    if (existing === undefined) merged.set(key, [...list]);
    else existing.push(...list);
  }
  return merged;
}

/**
 * Returns discovery `SiteCandidate` entries for `state` derived from the address-only held
 * discovery registries under `data/discovered/` (held board addresses, council minutes URLs,
 * and census-keyed other-lane URLs), filtering out non-HTTPS and forbidden platform URLs.
 */
export function heldDiscoveryCandidatesForState(
  state: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
  newEnglandBoards: NewEnglandBoardPagesFile = loadNewEnglandBoardPagesSync(),
  resolver?: HeldBoardUnitKeyResolverInput | HeldBoardUnitKeyIndex,
): ReadonlyMap<string, readonly SiteCandidate[]> {
  const upper = state.trim().toUpperCase();
  const byUnit = new Map<string, SiteCandidate[]>();
  const unitKeyIndex: HeldBoardUnitKeyIndex | undefined =
    resolver === undefined
      ? undefined
      : 'byStateKindName' in resolver
        ? resolver
        : buildHeldBoardUnitKeyIndex(resolver);
  const addCandidate = (unitKey: string, url: string, pages?: readonly CandidatePage[]) => {
    if (!url.startsWith('https://') || forbiddenPlatformOfUrl(url) !== null) return;
    let list = byUnit.get(unitKey);
    if (list === undefined) {
      list = [];
      byUnit.set(unitKey, list);
    }
    const existingIdx = list.findIndex((c) => c.url === url);
    if (existingIdx >= 0) {
      const existing = list[existingIdx];
      if (existing !== undefined && pages !== undefined && pages.length > 0) {
        const merged = [...(existing.pages ?? [])];
        for (const page of pages) {
          if (!merged.some((p) => p.url === page.url && p.role === page.role)) {
            merged.push(page);
          }
        }
        list[existingIdx] = { ...existing, pages: merged };
      }
      return;
    }
    list.push({
      url,
      found_via: 'site_table',
      ...(pages !== undefined && pages.length > 0 ? { pages } : {}),
    });
  };

  for (const entry of index.heldBoards.entries) {
    if (entry.state !== upper) continue;
    const unitKey = resolveHeldBoardUnitKey(entry, unitKeyIndex);
    if (unitKey === null) continue;
    const safe = safeHttpsUrl(entry.url);
    if (safe !== null) {
      addCandidate(unitKey, safe);
    }
  }
  for (const entry of index.singleBoardWatches.entries) {
    if (
      entry.state === upper &&
      entry.free_recurring &&
      entry.check_verdict !== 'refused' &&
      entry.check_verdict !== 'gone_404' &&
      entry.page_kind !== 'login_walled_news'
    ) {
      const role = entry.page_kind === 'minutes_or_agenda' ? 'meetings' : 'members';
      addCandidate(entry.unit_key, entry.url, [{ url: entry.url, role }]);
    }
  }
  for (const entry of index.councilMinutes.entries) {
    if (entry.state === upper) {
      addCandidate(entry.unit_key, entry.url, [{ url: entry.url, role: 'meetings' }]);
    }
  }
  for (const entry of index.otherLanes.entries) {
    if (entry.state === upper && /^census:\d{6}$/u.test(entry.unit_key)) {
      addCandidate(entry.unit_key, entry.url);
    }
  }
  for (const entry of newEnglandBoards.school_boards) {
    if (entry.state === upper) {
      const safe = safeHttpsUrl(entry.url);
      if (safe !== null) {
        addCandidate(entry.unit_key, safe, [{ url: safe, role: 'members' }]);
      }
    }
  }
  for (const entry of newEnglandBoards.town_officer_pages) {
    if (entry.state === upper) {
      const safe = safeHttpsUrl(entry.url);
      if (safe !== null) {
        addCandidate(entry.unit_key, safe, [{ url: safe, role: 'members' }]);
      }
    }
  }
  for (const entry of newEnglandBoards.elected_board_pages) {
    if (entry.state === upper && entry.unit_key !== undefined) {
      const safe = safeHttpsUrl(entry.url);
      if (safe !== null) {
        addCandidate(entry.unit_key, safe, [{ url: safe, role: 'members' }]);
      }
    }
  }
  return byUnit;
}

export type BodiesStageOptions = {
  readonly registers?: () => Promise<BodiesRegisters>;
  /**
   * Candidates from the other sources, by unit key: the state directories' unit and body pages, the
   * special-district rosters' websites, NCES district websites and the civic platform surveys, each
   * with its `found_via`. None when absent.
   */
  readonly extraCandidates?: (
    ctx: RunContext,
    state: string,
  ) => Promise<ReadonlyMap<string, readonly SiteCandidate[]>>;
  /**
   * Independent official site-table candidates by state (stored outside stage 9's `site_candidates`
   * so stage 9 refreshes never overwrite them). Defaults to `data/official-site-tables.json`.
   */
  readonly officialSiteTables?: (state: string) => ReadonlyMap<string, readonly SiteCandidate[]>;
  /**
   * Held address-only discovery candidates by state (`data/discovered/*.json`). Defaults to
   * `heldDiscoveryCandidatesForState`.
   */
  readonly heldDiscoveries?: (state: string) => ReadonlyMap<string, readonly SiteCandidate[]>;
  readonly budgetMinutes?: number | null;
  readonly unitsInFlight?: number;
  readonly refreshDays?: number;
  readonly clock?: () => number;
};

/**
 * The body discovery stage, `s09-bodies`: per state, from stage 1's units, writes `bodies` (one row
 * per body) and `units` (what was found for each unit). A state with no stage 1 output is skipped.
 */
export function bodiesDiscoverStage(options: BodiesStageOptions = {}): StageModule {
  return {
    id: BODIES_STAGE,
    milestone: 3,
    blockingChecks: [],
    async states(ctx: RunContext): Promise<readonly StateCode[]> {
      return (await listStageStates(ctx, 's01-base')).filter((code) => code !== 'US');
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const jurisdictions = await loadStageRows(
        ctx,
        's01-base',
        state,
        'jurisdictions',
        BJurisdictionSchema,
      );
      if (jurisdictions === null) {
        return { skipped: true, files: [], checks: [], datasets: {} };
      }
      const registers = await (options.registers ?? loadBodiesRegisters)();
      const listing = await stateListing(ctx, state);
      const fromExtra =
        options.extraCandidates === undefined
          ? new Map<string, readonly SiteCandidate[]>()
          : await options.extraCandidates(ctx, state);
      const fromSiteTables = (options.officialSiteTables ?? officialSiteTableCandidatesForState)(
        state,
      );
      let fromHeldDiscoveries: ReadonlyMap<string, readonly SiteCandidate[]>;
      if (options.heldDiscoveries !== undefined) {
        fromHeldDiscoveries = options.heldDiscoveries(state);
      } else {
        const [expandedRefs, knownRefs] = await Promise.all([
          loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema).catch(
            () => null,
          ),
          loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema).catch(
            () => null,
          ),
        ]);
        const unitKeyByOfficeSlug = new Map<string, string>();
        for (const ref of [...(expandedRefs ?? []), ...(knownRefs ?? [])]) {
          if (!unitKeyByOfficeSlug.has(ref.slug)) {
            unitKeyByOfficeSlug.set(ref.slug, ref.jurisdiction_key);
          }
        }
        const countyNameByKey = new Map<string, string>();
        const countyNameByGeoid = new Map<string, string>();
        for (const unit of jurisdictions) {
          if (unit.state !== state || unit.kind !== 'county') continue;
          countyNameByKey.set(unit.source_key, unit.name);
          if (unit.source_key.startsWith('census:')) {
            const geoid =
              listing.get(unit.source_key.slice('census:'.length))?.county_geoid ?? null;
            if (geoid !== null && !countyNameByGeoid.has(geoid)) {
              countyNameByGeoid.set(geoid, unit.name);
            }
          }
        }
        const heldResolver = buildHeldBoardUnitKeyIndex({
          unitKeyByOfficeSlug,
          jurisdictions: jurisdictions.map((unit) => {
            const geoid = unit.source_key.startsWith('census:')
              ? (listing.get(unit.source_key.slice('census:'.length))?.county_geoid ?? null)
              : null;
            const county =
              (unit.parent_key !== null ? countyNameByKey.get(unit.parent_key) : undefined) ??
              (geoid !== null ? countyNameByGeoid.get(geoid) : undefined) ??
              null;
            return {
              source_key: unit.source_key,
              state: unit.state,
              kind: unit.kind,
              name: unit.name,
              county,
            };
          }),
        });
        fromHeldDiscoveries = heldDiscoveryCandidatesForState(
          state,
          undefined,
          undefined,
          heldResolver,
        );
      }
      let extra = mergeExtraCandidates(
        mergeExtraCandidates(fromExtra, fromSiteTables),
        fromHeldDiscoveries,
      );
      const discovered = registers.discoveredRegistries;
      if (discovered !== undefined) {
        const countyUnitByGeoid = new Map<string, string>();
        for (const unit of jurisdictions) {
          if (unit.state !== state || unit.kind !== 'county') continue;
          if (!unit.source_key.startsWith('census:')) continue;
          const geoid = listing.get(unit.source_key.slice('census:'.length))?.county_geoid ?? null;
          if (geoid !== null && !countyUnitByGeoid.has(geoid)) {
            countyUnitByGeoid.set(geoid, unit.source_key);
          }
        }
        const routed = routeDiscoveredRegistriesForState(state, discovered, {
          countyUnitByGeoid,
          excludedHosts: registers.excludedHosts,
        });
        const crawlablePortalsAll = discoveredCrawlablePortalsForState(
          state,
          registers.discoveredPortals ?? discovered.meetingPortals,
        );
        extra = mergeExtraCandidates(extra, routed.bodyCandidatesByUnit);
        const blockedByReason = new Map<string, number>();
        for (const item of routed.blockedUnitKeys) {
          blockedByReason.set(item.reason, (blockedByReason.get(item.reason) ?? 0) + 1);
        }
        const paySources = extractDiscoveredPaySources(discovered, {
          state,
          excludedHosts: registers.excludedHosts,
        });
        const compensationSchedulePdfs = paySources.filter(
          (entry) => entry.isPdf && entry.lane !== 'bulk_afr_payroll',
        ).length;
        const afrPayrollPortals = paySources.filter(
          (entry) => entry.lane === 'bulk_afr_payroll',
        ).length;
        ctx.log.info('bodies.discovered_registries', {
          state,
          body_candidate_units: routed.bodyCandidatesByUnit.size,
          county_directories: routed.countyDirectories.length,
          election_notices: routed.electionNotices.length,
          unverified_cancellation_leads: routed.unverifiedCancellationLeads.length,
          minutes_and_votes: routed.minutesAndVotes.length,
          compensation_schedules: routed.compensationSchedules.length,
          compensation_schedule_pdfs: compensationSchedulePdfs,
          afr_payroll_portals: afrPayrollPortals,
          ballot_measures: routed.ballotMeasures.length,
          campaign_finance: routed.campaignFinance.length,
          how_to_run: routed.howToRun.length,
          party_precincts: routed.partyPrecincts.length,
          crawlable_portals: routed.crawlablePortals.length,
          crawlable_portals_total: crawlablePortalsAll.length,
          vendor_mirrors: routed.vendorMirrors.length,
          metadata_only_portals: routed.metadataOnlyPortals.length,
          gis_boundary_layers: routed.gisBoundaryLayers.length,
          blocked_unit_keys: routed.blockedUnitKeys.length,
          unofficial_skipped: routed.unofficialSkipped,
          ...Object.fromEntries(
            [...blockedByReason.entries()].map(([reason, count]) => [`blocked_${reason}`, count]),
          ),
        });
      }
      const directory = await storedUnitDomains(ctx);
      const registered = directory
        ? unitDomains(state, jurisdictions, directory.rows)
        : new Map<string, string>();
      const units = planBodyUnits(
        state,
        jurisdictions,
        listing,
        registers.legistarClients,
        extra,
        registered,
        registers.discoveredLegistarClients ?? [],
      );
      const previous = {
        bodies: (await loadStoredBodies(ctx, state)) ?? [],
        units:
          (await loadStageRows(ctx, BODIES_STAGE, state, BODY_UNITS_FILE, BodyUnitRowSchema)) ?? [],
      };
      const found = await discoverBodies(ctx, state, units, {
        registers,
        previous,
        budgetMinutes: options.budgetMinutes ?? null,
        unitsInFlight: options.unitsInFlight ?? BODY_UNITS_IN_FLIGHT,
        refreshDays: options.refreshDays ?? BODY_REFRESH_DAYS,
        clock: options.clock ?? (() => Date.now()),
      });
      const files = [
        await opts.out.writeRows(BODIES_FILE, found.bodies),
        await opts.out.writeRows(BODY_UNITS_FILE, found.units),
      ];
      ctx.log.info('bodies.discover', {
        state,
        units: found.counts.units,
        read: found.counts.read,
        bodies: found.counts.kept,
        ...Object.fromEntries(
          Object.entries(found.counts.byOutcome).map(([key, value]) => [`outcome_${key}`, value]),
        ),
        ...Object.fromEntries(
          Object.entries(found.counts.byRole).map(([key, value]) => [`pages_${key}`, value]),
        ),
        ...Object.fromEntries(
          Object.entries(found.counts.byPlatform).map(([key, value]) => [`platform_${key}`, value]),
        ),
      });
      return {
        files,
        checks: [],
        datasets:
          directory && registered.size
            ? { [DOTGOV_DATASET]: datasetEntry(ctx, DOTGOV_DATASET, directory.edition) }
            : {},
      };
    },
  };
}
