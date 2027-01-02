// Free county document-center walker (`DocumentCenter`, `AgendaCenter`, `ArchiveCenter`,
// `/wp-content/uploads/`, and clerk pages) for county sites we already hold.
//
// Walks once per county site after post-election / turnover windows:
// - February 15 (`02-15` .. `03-15`): annual county officer directories, yearbooks, and oaths
// - April 20 (`04-20` .. `05-10`): spring local election canvass/result PDFs (3-15 days post-vote)
// - December 1 (`12-01` .. `12-31`): November election canvass/result PDFs (15-36 days post-vote)
//
// Strict guardrails:
// 1. NEVER enumerates sequential numeric IDs (e.g., `/DocumentCenter/View/100`, `101`, ...).
//    Discovers ONLY links explicitly published on the county's document center or clerk pages.
// 2. Keeps ONLY files naming directory, yearbook, officials, roster, handbook, oath, results,
//    canvass, summary, abstract, township, municipal, school, or special district.
// 3. Strictly excludes appointed-board lists ("appointed boards", "boards and commissions",
//    "advisory board") — never a source for elected seats!
// 4. Strictly excludes candidate-on-the-ballot / filing articles ("who is running", "on the ballot",
//    "sample ballot") — never a source for holders!
// 5. Detects HTTP 200 bot challenges and isolates per-county errors cleanly.
import { createHash } from 'node:crypto';
import { load } from 'cheerio';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { forbiddenPlatformOfUrl } from '../crawl/registry-schema.ts';
import {
  loadCountyLocalDirectoriesSync,
  type CountyLocalDirectoryEntry,
} from '../lib/data-files.ts';
import {
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  loadDiscoveredCountyDirectoriesSync,
  loadDiscoveredMeetingPortalsSync,
  type DiscoveredCountyDirectory,
  type DiscoveredMeetingPortal,
} from '../lib/exa-discovered.ts';
import { loadHeldDiscoveriesSync, type HeldDiscoveriesIndex } from '../lib/held-discoveries.ts';
import { detectBotChallenge } from '../stages/local/watched-board-freshness.ts';
import { containsAnyPii } from './audit-rosters/officer-page-extract.ts';

export type CountyDocCenterWindowKind =
  'feb_officer_lists' | 'apr_spring_results' | 'dec_november_results' | 'monthly_refresh';

export const COUNTY_DOC_CENTER_WINDOWS: readonly {
  readonly kind: Exclude<CountyDocCenterWindowKind, 'monthly_refresh'>;
  readonly startMmDd: string;
  readonly endMmDd: string;
  readonly purpose: string;
}[] = Object.freeze([
  {
    kind: 'feb_officer_lists',
    startMmDd: '02-15',
    endMmDd: '03-15',
    purpose: 'annual county officer directories, yearbooks, and oaths',
  },
  {
    kind: 'apr_spring_results',
    startMmDd: '04-20',
    endMmDd: '05-10',
    purpose: 'spring local election canvass and summary results',
  },
  {
    kind: 'dec_november_results',
    startMmDd: '12-01',
    endMmDd: '12-31',
    purpose: 'November general/local election canvass and summary results',
  },
]);

export type CountyDocCenterPlatform =
  | 'civicplus_document_center'
  | 'civicplus_agenda_center'
  | 'civicplus_archive_center'
  | 'wordpress_uploads'
  | 'clerk_page';

export type CountyDocCategory =
  'roster_directory' | 'oath_of_office' | 'canvass_results' | 'minutes_agenda';

export type HeldCountySite = {
  readonly state: string;
  readonly county: string;
  readonly geoid: string | null;
  readonly host: string;
  readonly seedUrls: readonly string[];
};

export type CountyDocCenterFile = {
  readonly url: string;
  readonly label: string;
  readonly normalizedName: string;
  readonly platform: CountyDocCenterPlatform;
  readonly category: CountyDocCategory;
  readonly isUnofficial: boolean;
  readonly yearHint: number | null;
};

export type CountyDocCenterSnapshot = {
  readonly state: string;
  readonly county: string;
  readonly host: string;
  readonly walkedOn: string;
  readonly pageHash: string;
  readonly files: readonly CountyDocCenterFile[];
};

export type CountyDocCenterDiff = {
  readonly host: string;
  readonly changed: boolean;
  readonly newFiles: readonly CountyDocCenterFile[];
  readonly removedUrls: readonly string[];
};

export type CountyDocWalkResponse = {
  readonly status: number;
  readonly body: string;
  readonly finalUrl?: string;
};

export type CountyDocFetcher = (url: string) => Promise<CountyDocWalkResponse>;

export type CountyDocWalkOutcome = {
  readonly site: HeldCountySite;
  readonly status: 'ok' | 'refused' | 'http_error' | 'network_error';
  readonly snapshot: CountyDocCenterSnapshot | null;
  readonly diff: CountyDocCenterDiff | null;
  readonly excludedAppointed: number;
  readonly excludedBallotArticle: number;
  readonly error?: string;
};

export const DEFAULT_MAX_REVIZE_DIR_LEADS_PER_STATE = 15;

export type RevizeDirectoryLead = {
  readonly state: string;
  readonly url: string;
  readonly host: string;
  readonly bucket: 'mirror_revize_dir';
  readonly platform: 'revize';
  readonly isPdf: true;
  readonly slug: string | null;
  readonly yearHint: number | null;
  readonly verified: false;
};

export type RotatingRevizeDirectoryLeadsSlice = {
  readonly leads: readonly RevizeDirectoryLead[];
  readonly totalEligible: number;
  readonly sliceIndex: number;
  readonly totalSlices: number;
};

const DOC_CENTER_PATH_RE =
  /\/(?:DocumentCenter\/(?:View|Index)\/|AgendaCenter\/(?:ViewFile|Index)?|ArchiveCenter\/ViewFile\/|wp-content\/uploads\/|files\/|media\/|uploads\/|downloads\/)/iu;

const RELEVANT_DOC_RE =
  /\b(?:directory|yearbook|handbook|officials?|elected\s+officials?|rosters?|oaths?(?:\s+of\s+office)?|results?|canvass|abstract|summary\s+report|township|municipal(?:it(?:y|ies))?|school\s+board|special\s+district|board\s+members?|minutes)\b/iu;

const APPOINTED_BOARD_TRAP_RE =
  /\b(?:appointed\s+boards?|boards?\s+(?:and|&)\s+commissions?|advisory\s+(?:board|committee|commission)|volunteer\s+boards?|committee\s+appointments?|citizen\s+advisory|planning\s+(?:and|&)\s+zoning\s+appointments?|apply\s+to\s+serve\s+on\s+a\s+board)\b/iu;

const BALLOT_ARTICLE_TRAP_RE =
  /\b(?:who(?:'s|\s+is)\s+(?:running|on\s+the\s+ballot)|candidates?\s+(?:on\s+the\s+ballot|who\s+filed|filed\s+for)|sample\s+ballot|ballot\s+guide|voter\s+guide|candidate\s+filing\s+packet|filing\s+instructions|how\s+to\s+file)\b/iu;

const OATH_RE = /\b(?:oaths?(?:\s+of\s+office)?|sworn\s+in|certificate\s+of\s+election)\b/iu;
const CANVASS_RE =
  /\b(?:canvass|election\s+results?|official\s+results?|summary\s+report|abstract\s+of\s+votes|cumulative\s+results?)\b/iu;
const MINUTES_RE = /\b(?:minutes|agendacenter|proceedings)\b/iu;
const UNOFFICIAL_RE = /\b(?:unofficial|election\s+night|preliminary|enight)\b/iu;
const YEAR_RE = /\b(202[0-9]|203[0-5])\b/u;

/**
 * Determines whether a county site is due for a document-center walk on `today` (`YYYY-MM-DD`).
 * Enforces walking at most once per active post-turnover/election window (`feb_officer_lists`,
 * `apr_spring_results`, `dec_november_results`) or monthly (>30 days since last walk).
 */
export function isCountyDocCenterWalkDue(
  today: string,
  lastWalkedOn: string | null,
): { readonly due: boolean; readonly window: CountyDocCenterWindowKind | null } {
  if (!IsoDateSchema.safeParse(today).success) {
    return { due: false, window: null };
  }
  const year = today.slice(0, 4);
  const mmdd = today.slice(5, 10);

  for (const w of COUNTY_DOC_CENTER_WINDOWS) {
    if (mmdd >= w.startMmDd && mmdd <= w.endMmDd) {
      const windowStart = `${year}-${w.startMmDd}`;
      if (lastWalkedOn === null || lastWalkedOn < windowStart) {
        return { due: true, window: w.kind };
      }
      return { due: false, window: w.kind };
    }
  }

  if (lastWalkedOn === null) {
    return { due: true, window: 'monthly_refresh' };
  }
  const diffDays =
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${lastWalkedOn}T00:00:00Z`)) / 86_400_000;
  return diffDays >= 30 ? { due: true, window: 'monthly_refresh' } : { due: false, window: null };
}

function classifyPlatform(url: string): CountyDocCenterPlatform {
  if (/\/DocumentCenter\//iu.test(url)) return 'civicplus_document_center';
  if (/\/AgendaCenter\b/iu.test(url)) return 'civicplus_agenda_center';
  if (/\/ArchiveCenter\//iu.test(url)) return 'civicplus_archive_center';
  if (/\/wp-content\/uploads\//iu.test(url)) return 'wordpress_uploads';
  return 'clerk_page';
}

function classifyCategory(text: string, url: string): CountyDocCategory {
  const combined = `${text} ${url}`;
  if (OATH_RE.test(combined)) return 'oath_of_office';
  if (CANVASS_RE.test(combined)) return 'canvass_results';
  if (MINUTES_RE.test(combined)) return 'minutes_agenda';
  return 'roster_directory';
}

function normalizeDocName(label: string, url: string): string {
  const base = label.trim() !== '' ? label : (url.split('/').pop() ?? url);
  return base
    .toLowerCase()
    .replace(/%20/gu, ' ')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/**
 * Extracts eligible county directory, yearbook, oath, and canvass document links from an HTML
 * county document-center or clerk page. Strictly excludes appointed-board lists and candidate
 * ballot articles, and never enumerates sequential numeric document IDs.
 */
export function extractCountyDocCenterFiles(
  html: string,
  pageUrl: string,
): {
  readonly files: readonly CountyDocCenterFile[];
  readonly pageHash: string;
  readonly excludedAppointed: number;
  readonly excludedBallotArticle: number;
} {
  const $ = load(html);
  const pageOrigin = (() => {
    try {
      return new URL(pageUrl).hostname.toLowerCase().replace(/^www\./u, '');
    } catch {
      return '';
    }
  })();

  const seenUrls = new Set<string>();
  const files: CountyDocCenterFile[] = [];
  let excludedAppointed = 0;
  let excludedBallotArticle = 0;

  $('a[href]').each((_, el) => {
    const rawHref = ($(el).attr('href') ?? '').trim();
    if (
      rawHref === '' ||
      rawHref.startsWith('#') ||
      /^(?:mailto|tel|javascript):/iu.test(rawHref)
    ) {
      return;
    }
    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl);
    } catch {
      return;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return;
    resolved.hash = '';
    const linkHost = resolved.hostname.toLowerCase().replace(/^www\./u, '');
    // Stay strictly on the county's own domain (or subdomains of it).
    if (
      pageOrigin !== '' &&
      linkHost !== pageOrigin &&
      !linkHost.endsWith(`.${pageOrigin}`) &&
      !pageOrigin.endsWith(`.${linkHost}`)
    ) {
      return;
    }
    if (forbiddenPlatformOfUrl(resolved.href) !== null) return;

    const url = resolved.href;
    if (seenUrls.has(url)) return;

    const anchorText = $(el).text().replace(/\s+/gu, ' ').trim();
    const titleAttr = ($(el).attr('title') ?? '').replace(/\s+/gu, ' ').trim();
    const decodedPath = (() => {
      try {
        return decodeURIComponent(resolved.pathname);
      } catch {
        return resolved.pathname;
      }
    })();
    const label = anchorText !== '' ? anchorText : titleAttr !== '' ? titleAttr : decodedPath;
    const combined = `${label} ${decodedPath}`;

    // Must look like a document-center / uploads / PDF / roster/canvass link.
    const isDocOrPdf = DOC_CENTER_PATH_RE.test(decodedPath) || /\.pdf(?:\?|$)/iu.test(url);
    const isRelevant = RELEVANT_DOC_RE.test(combined);
    if (!isDocOrPdf && !isRelevant) return;

    // Trap 1: appointed boards list is NEVER a source for elected seats.
    if (APPOINTED_BOARD_TRAP_RE.test(combined)) {
      excludedAppointed += 1;
      return;
    }
    // Trap 2: article about who stands on the ballot is NEVER a source for holders.
    if (BALLOT_ARTICLE_TRAP_RE.test(combined)) {
      excludedBallotArticle += 1;
      return;
    }
    if (!isRelevant) return;

    seenUrls.add(url);
    const yearMatch = YEAR_RE.exec(combined);
    files.push({
      url,
      label: label.slice(0, 240),
      normalizedName: normalizeDocName(label, decodedPath),
      platform: classifyPlatform(url),
      category: classifyCategory(label, decodedPath),
      isUnofficial: UNOFFICIAL_RE.test(combined),
      yearHint: yearMatch?.[1] !== undefined ? Number(yearMatch[1]) : null,
    });
  });

  files.sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  const canonicalText = files.map((f) => `${f.url}|${f.normalizedName}`).join('\n');
  const pageHash = createHash('sha256').update(canonicalText).digest('hex');

  return { files, pageHash, excludedAppointed, excludedBallotArticle };
}

/** Compares two county document-center snapshots and reports newly added or removed files. */
export function diffCountyDocCenterSnapshots(
  previous: CountyDocCenterSnapshot | null,
  current: CountyDocCenterSnapshot,
): CountyDocCenterDiff {
  if (previous === null) {
    return {
      host: current.host,
      changed: current.files.length > 0,
      newFiles: current.files,
      removedUrls: [],
    };
  }
  const prevUrls = new Set(previous.files.map((f) => f.url));
  const prevNames = new Set(previous.files.map((f) => f.normalizedName));
  const currUrls = new Set(current.files.map((f) => f.url));

  const newFiles = current.files.filter(
    (f) => !prevUrls.has(f.url) || !prevNames.has(f.normalizedName),
  );
  const removedUrls = previous.files.filter((f) => !currUrls.has(f.url)).map((f) => f.url);
  const changed =
    previous.pageHash !== current.pageHash || newFiles.length > 0 || removedUrls.length > 0;

  return { host: current.host, changed, newFiles, removedUrls };
}

/**
 * Builds the deduplicated inventory of held county sites from `data/discovered/exa-county-directories.json`
 * and `data/discovered/county-local-vote-papers.json` so every known county site can be walked for free.
 */
export function collectHeldCountySites(
  opts: {
    readonly state?: string;
    readonly countyDirectories?: readonly DiscoveredCountyDirectory[];
    readonly heldIndex?: HeldDiscoveriesIndex;
  } = {},
): readonly HeldCountySite[] {
  const stateFilter = opts.state?.trim().toUpperCase();
  const dirs = opts.countyDirectories ?? loadDiscoveredCountyDirectoriesSync();
  const held = opts.heldIndex ?? loadHeldDiscoveriesSync();

  const byHost = new Map<
    string,
    { state: string; county: string; geoid: string | null; urls: Set<string> }
  >();

  const addSite = (state: string, county: string, geoid: string | null, url: string) => {
    if (stateFilter !== undefined && state !== stateFilter) return;
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return;
    const host = parsed.hostname.toLowerCase().replace(/\.+$/u, '');
    if (isForbiddenDiscoveredHost(host) || forbiddenPlatformOfUrl(url) !== null) return;

    let entry = byHost.get(host);
    if (entry === undefined) {
      entry = { state, county, geoid, urls: new Set<string>() };
      byHost.set(host, entry);
    }
    // Seed the origin's DocumentCenter / AgendaCenter / clerk page (up to 4 seed URLs per host).
    if (/\/DocumentCenter\//iu.test(parsed.pathname)) {
      entry.urls.add(`${parsed.origin}/DocumentCenter`);
    } else if (/\/AgendaCenter\b/iu.test(parsed.pathname)) {
      entry.urls.add(`${parsed.origin}/AgendaCenter`);
    } else if (entry.urls.size < 4) {
      entry.urls.add(parsed.href);
    }
  };

  for (const row of dirs) {
    if (!isOfficialDiscoveredEntry(row)) continue;
    addSite(row.state, row.name ?? row.host, row.geoid ?? null, row.url);
  }
  for (const paper of held.countyPapers.county_papers) {
    if (
      !paper.opened ||
      paper.exclusion_reason === 'wrong_county_link' ||
      paper.exclusion_reason === 'clerk_refused'
    ) {
      continue;
    }
    addSite(paper.state, paper.county, paper.county_geoid, paper.url);
  }

  return [...byHost.entries()]
    .map(([host, info]) => ({
      state: info.state,
      county: info.county,
      geoid: info.geoid,
      host,
      seedUrls: [...info.urls].sort().slice(0, 4),
    }))
    .filter((site) => site.seedUrls.length > 0)
    .sort((a, b) => (a.state < b.state ? -1 : a.state > b.state ? 1 : a.host < b.host ? -1 : 1));
}

function canonicalHttpsUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') {
      return null;
    }
    parsed.hash = '';
    const host = parsed.hostname.toLowerCase().replace(/\.+$/u, '');
    const pathname =
      parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/u, '') : parsed.pathname;
    return `https://${host}${parsed.port !== '' ? `:${parsed.port}` : ''}${pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

function extractRevizeSlug(url: string, explicitSlug?: string): string | null {
  const candidate = explicitSlug?.trim().toLowerCase();
  if (candidate !== undefined && /^[a-z0-9][a-z0-9-]{0,100}$/u.test(candidate)) {
    return candidate;
  }
  try {
    const match = /\/revize\/([a-z0-9][a-z0-9_-]{0,100})\//iu.exec(new URL(url).pathname);
    if (match?.[1] !== undefined) {
      const normalized = match[1].toLowerCase().replace(/_/gu, '-');
      if (!looksPersonal(normalized) && !containsAnyPii(normalized)) {
        return normalized.slice(0, 100);
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Collects canonicalized URLs from `data/county-local-directories.yaml` (`landing_url` and
 * `edition_link.direct_url`) so discovered `mirror_revize_dir` PDFs never duplicate configured
 * county directory entries.
 */
export function collectCuratedCountyDirectoryUrlsSync(
  entries: readonly CountyLocalDirectoryEntry[] = loadCountyLocalDirectoriesSync(),
): ReadonlySet<string> {
  const urls = new Set<string>();
  const add = (raw: string | null | undefined) => {
    if (raw === undefined || raw === null || raw === '') return;
    const key = canonicalHttpsUrl(raw);
    if (key !== null) urls.add(key);
  };
  for (const entry of entries) {
    add(entry.landing_url);
    add(entry.edition_link.direct_url);
  }
  return urls;
}

/**
 * Collects verified, official, zero-PII `mirror_revize_dir` PDF leads from
 * `data/discovered/exa-vendor-mirrors-and-portals.json`, deduplicated against existing
 * `data/county-local-directories.yaml` entries and excluding appointed-board / ballot traps.
 */
export function collectMirrorRevizeDirectoryLeads(
  opts: {
    readonly state?: string;
    readonly meetingPortals?: readonly DiscoveredMeetingPortal[];
    readonly countyDirectoryEntries?: readonly CountyLocalDirectoryEntry[];
    readonly curatedUrls?: ReadonlySet<string>;
    readonly excludedHosts?: ReadonlySet<string>;
  } = {},
): readonly RevizeDirectoryLead[] {
  const stateFilter = opts.state?.trim().toUpperCase();
  const portals = opts.meetingPortals ?? loadDiscoveredMeetingPortalsSync();
  const curated = collectCuratedCountyDirectoryUrlsSync(opts.countyDirectoryEntries);
  const extraCurated = new Set<string>();
  if (opts.curatedUrls !== undefined) {
    for (const raw of opts.curatedUrls) {
      const key = canonicalHttpsUrl(raw);
      if (key !== null) extraCurated.add(key);
    }
  }
  const excludedHosts = new Set(
    [...(opts.excludedHosts ?? [])].map((h) => h.trim().toLowerCase().replace(/\.+$/u, '')),
  );

  const seenUrls = new Set<string>();
  const leads: RevizeDirectoryLead[] = [];

  for (const row of portals) {
    if (
      row.bucket !== 'mirror_revize_dir' ||
      row.platform !== 'revize' ||
      !row.isPdf ||
      !row.crawlable ||
      row.state === null
    ) {
      continue;
    }
    if (stateFilter !== undefined && row.state !== stateFilter) continue;
    if (!isOfficialDiscoveredEntry(row)) continue;

    const lowerHost = row.host.trim().toLowerCase().replace(/\.+$/u, '');
    if (
      excludedHosts.has(lowerHost) ||
      isForbiddenDiscoveredHost(lowerHost) ||
      forbiddenPlatformOfUrl(row.url) !== null
    ) {
      continue;
    }
    const canonical = canonicalHttpsUrl(row.url);
    if (canonical === null) continue;
    if (curated.has(canonical) || extraCurated.has(canonical) || seenUrls.has(canonical)) continue;
    if (looksPersonal(row.url) || containsAnyPii(row.url)) continue;

    const decodedUrl = (() => {
      try {
        return decodeURIComponent(row.url);
      } catch {
        return row.url;
      }
    })();
    const trapText = decodedUrl.replace(/[-_]+/gu, ' ');
    if (APPOINTED_BOARD_TRAP_RE.test(trapText) || BALLOT_ARTICLE_TRAP_RE.test(trapText)) {
      continue;
    }
    seenUrls.add(canonical);

    const yearMatch = YEAR_RE.exec(decodedUrl);
    leads.push({
      state: row.state,
      url: row.url,
      host: lowerHost,
      bucket: 'mirror_revize_dir',
      platform: 'revize',
      isPdf: true,
      slug: extractRevizeSlug(row.url, row.slug),
      yearHint: yearMatch?.[1] !== undefined ? Number(yearMatch[1]) : null,
      verified: false,
    });
  }

  leads.sort((a, b) =>
    a.state < b.state ? -1 : a.state > b.state ? 1 : a.url < b.url ? -1 : a.url > b.url ? 1 : 0,
  );
  return leads;
}

/**
 * Selects a bounded, deterministic nightly/weekly rotating slice of zero-PII `mirror_revize_dir`
 * county directory PDF leads (per state or nationwide when `state` is omitted).
 */
export function selectRotatingRevizeDirectoryLeads(opts: {
  readonly today: string;
  readonly state?: string;
  readonly maxPerState?: number;
  readonly cadence?: 'nightly' | 'weekly';
  readonly leads?: readonly RevizeDirectoryLead[];
  readonly meetingPortals?: readonly DiscoveredMeetingPortal[];
  readonly countyDirectoryEntries?: readonly CountyLocalDirectoryEntry[];
  readonly curatedUrls?: ReadonlySet<string>;
  readonly excludedHosts?: ReadonlySet<string>;
}): RotatingRevizeDirectoryLeadsSlice {
  const maxPerState = Math.max(
    1,
    Math.floor(opts.maxPerState ?? DEFAULT_MAX_REVIZE_DIR_LEADS_PER_STATE),
  );
  const allLeads =
    opts.leads ??
    collectMirrorRevizeDirectoryLeads({
      ...(opts.state !== undefined ? { state: opts.state } : {}),
      ...(opts.meetingPortals !== undefined ? { meetingPortals: opts.meetingPortals } : {}),
      ...(opts.countyDirectoryEntries !== undefined
        ? { countyDirectoryEntries: opts.countyDirectoryEntries }
        : {}),
      ...(opts.curatedUrls !== undefined ? { curatedUrls: opts.curatedUrls } : {}),
      ...(opts.excludedHosts !== undefined ? { excludedHosts: opts.excludedHosts } : {}),
    });

  const parsedMs = Date.parse(`${opts.today}T00:00:00Z`);
  const daySlot = Number.isFinite(parsedMs) ? Math.floor(parsedMs / 86_400_000) : 0;
  const slot = opts.cadence === 'weekly' ? Math.floor(daySlot / 7) : daySlot;

  if (opts.state !== undefined) {
    const totalEligible = allLeads.length;
    if (totalEligible === 0) {
      return { leads: [], totalEligible: 0, sliceIndex: 0, totalSlices: 0 };
    }
    if (totalEligible <= maxPerState) {
      return { leads: [...allLeads], totalEligible, sliceIndex: 0, totalSlices: 1 };
    }
    const totalSlices = Math.ceil(totalEligible / maxPerState);
    const sliceIndex = ((slot % totalSlices) + totalSlices) % totalSlices;
    const start = sliceIndex * maxPerState;
    return {
      leads: allLeads.slice(start, start + maxPerState),
      totalEligible,
      sliceIndex,
      totalSlices,
    };
  }

  // Nationwide: apply per-state rotating slices deterministically so every state stays bounded.
  const byState = new Map<string, RevizeDirectoryLead[]>();
  for (const lead of allLeads) {
    const list = byState.get(lead.state);
    if (list === undefined) byState.set(lead.state, [lead]);
    else list.push(lead);
  }
  const picked: RevizeDirectoryLead[] = [];
  let maxSlices = 0;
  for (const state of [...byState.keys()].sort()) {
    const group = byState.get(state) ?? [];
    const totalSlices = Math.ceil(group.length / maxPerState);
    if (totalSlices > maxSlices) maxSlices = totalSlices;
    const sliceIndex = totalSlices <= 1 ? 0 : ((slot % totalSlices) + totalSlices) % totalSlices;
    const start = sliceIndex * maxPerState;
    picked.push(...group.slice(start, start + maxPerState));
  }
  return {
    leads: picked,
    totalEligible: allLeads.length,
    sliceIndex: maxSlices <= 1 ? 0 : ((slot % maxSlices) + maxSlices) % maxSlices,
    totalSlices: maxSlices,
  };
}

/**
 * Walks each due county site once, capturing its document-center snapshot and diffing against
 * `previousSnapshots` with full per-county non-blocking error and bot-challenge isolation.
 */
export async function walkCountyDocCenters(
  sites: readonly HeldCountySite[],
  fetchFn: CountyDocFetcher,
  opts: {
    readonly today: string;
    readonly previousSnapshots?: ReadonlyMap<string, CountyDocCenterSnapshot>;
  },
): Promise<readonly CountyDocWalkOutcome[]> {
  const outcomes: CountyDocWalkOutcome[] = [];

  for (const site of sites) {
    const prev = opts.previousSnapshots?.get(site.host) ?? null;
    const mergedFiles = new Map<string, CountyDocCenterFile>();
    let excludedAppointed = 0;
    let excludedBallotArticle = 0;
    let refused = false;
    let anyOk = false;
    let lastError: string | undefined;

    for (const seedUrl of site.seedUrls) {
      try {
        const res = await fetchFn(seedUrl);
        if (detectBotChallenge(res.body, res.status)) {
          refused = true;
          lastError = `refused_or_challenge_http_${String(res.status)}`;
          break;
        }
        if (res.status < 200 || res.status >= 300) {
          lastError = `http_${String(res.status)}`;
          continue;
        }
        anyOk = true;
        const extracted = extractCountyDocCenterFiles(res.body, res.finalUrl ?? seedUrl);
        excludedAppointed += extracted.excludedAppointed;
        excludedBallotArticle += extracted.excludedBallotArticle;
        for (const f of extracted.files) {
          if (!mergedFiles.has(f.url)) mergedFiles.set(f.url, f);
        }
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
    }

    if (refused) {
      outcomes.push({
        site,
        status: 'refused',
        snapshot: null,
        diff: null,
        excludedAppointed,
        excludedBallotArticle,
        ...(lastError !== undefined ? { error: lastError } : {}),
      });
      continue;
    }

    if (!anyOk) {
      outcomes.push({
        site,
        status: lastError?.startsWith('http_') ? 'http_error' : 'network_error',
        snapshot: null,
        diff: null,
        excludedAppointed,
        excludedBallotArticle,
        ...(lastError !== undefined ? { error: lastError } : {}),
      });
      continue;
    }

    const files = [...mergedFiles.values()].sort((a, b) =>
      a.url < b.url ? -1 : a.url > b.url ? 1 : 0,
    );
    const pageHash = createHash('sha256')
      .update(files.map((f) => `${f.url}|${f.normalizedName}`).join('\n'))
      .digest('hex');
    const snapshot: CountyDocCenterSnapshot = {
      state: site.state,
      county: site.county,
      host: site.host,
      walkedOn: opts.today,
      pageHash,
      files,
    };
    const diff = diffCountyDocCenterSnapshots(prev, snapshot);
    outcomes.push({
      site,
      status: 'ok',
      snapshot,
      diff,
      excludedAppointed,
      excludedBallotArticle,
    });
  }

  return outcomes;
}
