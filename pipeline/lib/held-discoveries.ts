// Typed schemas and loaders for address-only discovered URL registries under `data/discovered/`.
// Every registry stores official addresses and geographic metadata ONLY — never personal names,
// emails, or phone numbers. Used by the free discovery pipeline and the pre-search gate so no
// paid search ever runs for a board that still has an unread held address.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SlugSchema, StateCodeSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from './paths.ts';

export const DISCOVERED_DIR = 'discovered';
export const HELD_BOARD_ADDRESSES_FILE = 'held-board-addresses.json';
export const SINGLE_BOARD_WATCHES_FILE = 'single-board-watches.json';
export const COUNCIL_MINUTES_URLS_FILE = 'council-minutes-urls.json';
export const COUNTY_LOCAL_VOTE_PAPERS_FILE = 'county-local-vote-papers.json';
export const OTHER_LANE_URLS_FILE = 'other-lane-urls.json';
export const VACANCY_NEWSPAPER_RSS_FEEDS_FILE = 'vacancy-newspaper-rss-feeds.json';
export const CO_DIRECT_NOTICE_URLS_FILE = 'co-direct-notice-urls.json';

function isValidHttpUrl(raw: string): boolean {
  if (raw.length === 0 || raw.length > 2000 || /\s/u.test(raw)) return false;
  if (/@|\b(?:mailto|tel):/iu.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username !== '' || parsed.password !== '') return false;
    return parsed.hostname.includes('.');
  } catch {
    return false;
  }
}

const DiscoveredUrlSchema = z
  .string()
  .min(8)
  .max(2000)
  .refine(isValidHttpUrl, 'must be a valid contact-free http or https URL');

const CleanLabelSchema = z
  .string()
  .min(1)
  .max(300)
  .refine((value) => !looksPersonal(value), 'must not contain personal contact data');

export const HeldBoardAddressEntrySchema = z.strictObject({
  state: StateCodeSchema,
  kind: z.enum(['city', 'county', 'township', 'school_district', 'special_district']),
  body: CleanLabelSchema,
  county: z
    .string()
    .max(160)
    .refine((value) => !looksPersonal(value)),
  office_slugs: z.array(SlugSchema).min(1).max(100),
  seats_open: z.int().min(1).max(500).nullable(),
  url: DiscoveredUrlSchema,
  origin: z.enum(['weekly_sweep', 'named_registry', 'office_list', 'saved_registry']),
  unit_key: z
    .string()
    .regex(/^census:\d{6}$/u)
    .optional(),
});
export type HeldBoardAddressEntry = z.infer<typeof HeldBoardAddressEntrySchema>;

export const HeldBoardAddressesFileSchema = z.strictObject({
  schema_version: z.literal(1),
  entries: z.array(HeldBoardAddressEntrySchema).max(20_000),
});
export type HeldBoardAddressesFile = z.infer<typeof HeldBoardAddressesFileSchema>;

export const SingleBoardWatchEntrySchema = z.strictObject({
  unit_key: z.string().regex(/^census:\d{6}$/u),
  state: StateCodeSchema,
  kind: z.enum(['city', 'county', 'township', 'school_district', 'special_district']),
  county: z
    .string()
    .max(160)
    .refine((value) => !looksPersonal(value)),
  url: DiscoveredUrlSchema,
  page_kind: z.enum([
    'board_page',
    'static_pdf',
    'county_or_region_list',
    'vote_or_filing_paper',
    'minutes_or_agenda',
    'news_or_notice',
    'login_walled_news',
  ]),
  address_status: z.enum(['new_site', 'new_page_on_held_site', 'held_address']),
  page_date_hint: z
    .string()
    .max(40)
    .refine((value) => !looksPersonal(value))
    .nullable(),
  check_verdict: z.enum([
    'unchecked_search_snippet',
    'verified_current_complete',
    'verified_current_partial',
    'stale_pre_turnover',
    'undated_wait',
    'no_answer',
    'refused',
    'gone_404',
    'scan_no_text',
  ]),
  free_recurring: z.boolean(),
  seats_in_table: z.int().min(1).max(500).nullable(),
});
export type SingleBoardWatchEntry = z.infer<typeof SingleBoardWatchEntrySchema>;

export const SingleBoardWatchesFileSchema = z.strictObject({
  schema_version: z.literal(1),
  entries: z.array(SingleBoardWatchEntrySchema).max(20_000),
});
export type SingleBoardWatchesFile = z.infer<typeof SingleBoardWatchesFileSchema>;

export const CouncilMinutesUrlEntrySchema = z.strictObject({
  state: StateCodeSchema,
  kind: z.enum(['city', 'county', 'township', 'school_district', 'special_district']),
  body: CleanLabelSchema,
  unit_key: z.string().regex(/^census:\d{6}$/u),
  url: DiscoveredUrlSchema,
  page_type: z.enum(['minutes_with_votes', 'meeting_list', 'official_minutes']),
  votes_printed: z.enum(['names', 'count_or_unanimous']).nullable(),
});
export type CouncilMinutesUrlEntry = z.infer<typeof CouncilMinutesUrlEntrySchema>;

export const CouncilMinutesUrlsFileSchema = z.strictObject({
  schema_version: z.literal(1),
  entries: z.array(CouncilMinutesUrlEntrySchema).max(5000),
});
export type CouncilMinutesUrlsFile = z.infer<typeof CouncilMinutesUrlsFileSchema>;

export const CountyVotePaperEntrySchema = z.strictObject({
  state: StateCodeSchema,
  county: CleanLabelSchema,
  county_geoid: z.string().regex(/^\d{5}$/u),
  url: DiscoveredUrlSchema,
  opened: z.boolean(),
  paper_year: z.int().min(2020).max(2035).nullable(),
  bodies_named: z.int().min(0).max(5000).nullable(),
  open_seats_reached: z.int().min(0).max(50_000).nullable(),
  exclusion_reason: z
    .enum(['wrong_county_link', 'clerk_refused', 'did_not_open'])
    .nullable()
    .optional(),
  county_header_verified: z.boolean().optional(),
  is_unofficial: z.boolean().optional(),
  watch_next_elections: z
    .array(z.string().regex(/^\d{4}-\d{2}$/u))
    .max(8)
    .optional(),
});
export type CountyVotePaperEntry = z.infer<typeof CountyVotePaperEntrySchema>;

export const MultiBoardDirectoryEntrySchema = z.strictObject({
  state: StateCodeSchema,
  county: CleanLabelSchema,
  kind: CleanLabelSchema,
  description: CleanLabelSchema,
  url: DiscoveredUrlSchema,
  open_bodies_named: z.int().min(0).max(10_000).nullable(),
  seats_covered: z.int().min(0).max(100_000).nullable(),
  recurring_free_read: z.boolean(),
});
export type MultiBoardDirectoryEntry = z.infer<typeof MultiBoardDirectoryEntrySchema>;

export const CountyLocalVotePapersFileSchema = z.strictObject({
  schema_version: z.literal(1),
  county_papers: z.array(CountyVotePaperEntrySchema).max(5000),
  multi_board_directories: z.array(MultiBoardDirectoryEntrySchema).max(1000),
});
export type CountyLocalVotePapersFile = z.infer<typeof CountyLocalVotePapersFileSchema>;

export const OtherLaneUrlEntrySchema = z.strictObject({
  lane: z.enum([
    'results',
    'pay',
    'how_to_run',
    'term_and_next_vote',
    'campaign_money',
    'district_lines',
    'ballot_measures',
    'sample_ballots',
    'candidates_and_notices',
  ]),
  state: StateCodeSchema,
  kind: CleanLabelSchema,
  body: CleanLabelSchema,
  unit_key: CleanLabelSchema,
  url: DiscoveredUrlSchema,
});
export type OtherLaneUrlEntry = z.infer<typeof OtherLaneUrlEntrySchema>;

export const OtherLaneUrlsFileSchema = z.strictObject({
  schema_version: z.literal(1),
  entries: z.array(OtherLaneUrlEntrySchema).max(5000),
});
export type OtherLaneUrlsFile = z.infer<typeof OtherLaneUrlsFileSchema>;

export const VacancyNewspaperRssFeedSchema = z.strictObject({
  host: z
    .string()
    .min(3)
    .max(255)
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/u),
  states: z.array(StateCodeSchema).max(51),
  feed_url: DiscoveredUrlSchema,
});
export type VacancyNewspaperRssFeed = z.infer<typeof VacancyNewspaperRssFeedSchema>;

export const VacancyNewspaperCandidateHostSchema = z.strictObject({
  host: z
    .string()
    .min(3)
    .max(255)
    .regex(/^[a-z0-9.-]+\.[a-z]{2,}$/u),
  states: z.array(StateCodeSchema).max(51),
  host_status: z.enum(['new', 'held']),
  probe_status: z.enum(['untested', 'no_feed', 'working_feed']),
  events_seen_december: z.int().min(0).max(10_000),
});
export type VacancyNewspaperCandidateHost = z.infer<typeof VacancyNewspaperCandidateHostSchema>;

export const VacancyNewspaperRssFeedsFileSchema = z.strictObject({
  schema_version: z.literal(1),
  feeds: z.array(VacancyNewspaperRssFeedSchema).max(5000),
  candidate_hosts: z.array(VacancyNewspaperCandidateHostSchema).max(5000).optional(),
});
export type VacancyNewspaperRssFeedsFile = z.infer<typeof VacancyNewspaperRssFeedsFileSchema>;

export const CoDirectNoticeUrlEntrySchema = z.strictObject({
  unit_key: z.string().regex(/^census:\d{6}$/u),
  district: CleanLabelSchema,
  county: CleanLabelSchema,
  url: DiscoveredUrlSchema,
  notice_year: z.int().min(2024).max(2035),
});
export type CoDirectNoticeUrlEntry = z.infer<typeof CoDirectNoticeUrlEntrySchema>;

export const CoDirectNoticeUrlsFileSchema = z.strictObject({
  schema_version: z.literal(1),
  entries: z.array(CoDirectNoticeUrlEntrySchema).max(1000),
});
export type CoDirectNoticeUrlsFile = z.infer<typeof CoDirectNoticeUrlsFileSchema>;

export type HeldDiscoveries = {
  readonly heldBoards: HeldBoardAddressesFile;
  readonly singleBoardWatches: SingleBoardWatchesFile;
  readonly councilMinutes: CouncilMinutesUrlsFile;
  readonly countyPapers: CountyLocalVotePapersFile;
  readonly otherLanes: OtherLaneUrlsFile;
  readonly vacancyRssFeeds: VacancyNewspaperRssFeedsFile;
  readonly coDirectNotices: CoDirectNoticeUrlsFile;
};

export type HeldDiscoveriesIndex = HeldDiscoveries & {
  /** Maps any `unit_key` (`census:NNNNNN`) or office `slug` to all held free URLs for it. */
  readonly urlsByKey: ReadonlyMap<string, readonly string[]>;
};

function discoveredPath(file: string, dir: string = dataDir()): string {
  return join(dir, DISCOVERED_DIR, file);
}

async function readJsonWith<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const raw: unknown = JSON.parse(await readFile(path, 'utf8'));
  return schema.parse(raw);
}

function readJsonSyncWith<T>(path: string, schema: z.ZodType<T>): T {
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'));
  return schema.parse(raw);
}

export function loadHeldBoardAddresses(dir: string = dataDir()): Promise<HeldBoardAddressesFile> {
  return readJsonWith(discoveredPath(HELD_BOARD_ADDRESSES_FILE, dir), HeldBoardAddressesFileSchema);
}

export async function loadSingleBoardWatches(
  dir: string = dataDir(),
): Promise<SingleBoardWatchesFile> {
  try {
    return await readJsonWith(
      discoveredPath(SINGLE_BOARD_WATCHES_FILE, dir),
      SingleBoardWatchesFileSchema,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { schema_version: 1, entries: [] };
    }
    throw error;
  }
}

export function loadSingleBoardWatchesSync(dir: string = dataDir()): SingleBoardWatchesFile {
  try {
    return readJsonSyncWith(
      discoveredPath(SINGLE_BOARD_WATCHES_FILE, dir),
      SingleBoardWatchesFileSchema,
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { schema_version: 1, entries: [] };
    }
    throw error;
  }
}

export function loadCouncilMinutesUrls(dir: string = dataDir()): Promise<CouncilMinutesUrlsFile> {
  return readJsonWith(discoveredPath(COUNCIL_MINUTES_URLS_FILE, dir), CouncilMinutesUrlsFileSchema);
}

export function loadCountyLocalVotePapers(
  dir: string = dataDir(),
): Promise<CountyLocalVotePapersFile> {
  return readJsonWith(
    discoveredPath(COUNTY_LOCAL_VOTE_PAPERS_FILE, dir),
    CountyLocalVotePapersFileSchema,
  );
}

export function loadOtherLaneUrls(dir: string = dataDir()): Promise<OtherLaneUrlsFile> {
  return readJsonWith(discoveredPath(OTHER_LANE_URLS_FILE, dir), OtherLaneUrlsFileSchema);
}

export function loadVacancyNewspaperRssFeeds(
  dir: string = dataDir(),
): Promise<VacancyNewspaperRssFeedsFile> {
  return readJsonWith(
    discoveredPath(VACANCY_NEWSPAPER_RSS_FEEDS_FILE, dir),
    VacancyNewspaperRssFeedsFileSchema,
  );
}

export function loadCoDirectNoticeUrls(dir: string = dataDir()): Promise<CoDirectNoticeUrlsFile> {
  return readJsonWith(
    discoveredPath(CO_DIRECT_NOTICE_URLS_FILE, dir),
    CoDirectNoticeUrlsFileSchema,
  );
}

export function loadCoDirectNoticeUrlsSync(dir: string = dataDir()): CoDirectNoticeUrlsFile {
  return readJsonSyncWith(
    discoveredPath(CO_DIRECT_NOTICE_URLS_FILE, dir),
    CoDirectNoticeUrlsFileSchema,
  );
}

/** Builds a fast key -> URLs lookup index over loaded held-discovery registries. */
export function buildHeldDiscoveriesIndex(data: HeldDiscoveries): HeldDiscoveriesIndex {
  const byKey = new Map<string, Set<string>>();
  const add = (key: string, url: string) => {
    const trimmed = key.trim();
    if (trimmed === '') return;
    let set = byKey.get(trimmed);
    if (set === undefined) {
      set = new Set<string>();
      byKey.set(trimmed, set);
    }
    set.add(url);
  };

  for (const entry of data.heldBoards.entries) {
    if (entry.unit_key !== undefined) add(entry.unit_key, entry.url);
    for (const slug of entry.office_slugs) add(slug, entry.url);
  }
  for (const entry of data.singleBoardWatches.entries) {
    if (
      entry.free_recurring &&
      entry.check_verdict !== 'refused' &&
      entry.check_verdict !== 'gone_404'
    ) {
      add(entry.unit_key, entry.url);
    }
  }
  for (const entry of data.councilMinutes.entries) {
    add(entry.unit_key, entry.url);
  }
  for (const entry of data.otherLanes.entries) {
    add(entry.unit_key, entry.url);
  }
  for (const entry of data.coDirectNotices.entries) {
    add(entry.unit_key, entry.url);
  }

  const urlsByKey = new Map<string, readonly string[]>();
  for (const [k, set] of byKey) {
    urlsByKey.set(k, [...set].sort());
  }
  return { ...data, urlsByKey };
}

let cachedDefaultIndex: HeldDiscoveriesIndex | null = null;

/** Loads all discovered free-URL registries synchronously (cached for default `data/`). */
export function loadHeldDiscoveriesSync(dir: string = dataDir()): HeldDiscoveriesIndex {
  if (dir === dataDir() && cachedDefaultIndex !== null) {
    return cachedDefaultIndex;
  }
  const index = buildHeldDiscoveriesIndex({
    heldBoards: readJsonSyncWith(
      discoveredPath(HELD_BOARD_ADDRESSES_FILE, dir),
      HeldBoardAddressesFileSchema,
    ),
    singleBoardWatches: loadSingleBoardWatchesSync(dir),
    councilMinutes: readJsonSyncWith(
      discoveredPath(COUNCIL_MINUTES_URLS_FILE, dir),
      CouncilMinutesUrlsFileSchema,
    ),
    countyPapers: readJsonSyncWith(
      discoveredPath(COUNTY_LOCAL_VOTE_PAPERS_FILE, dir),
      CountyLocalVotePapersFileSchema,
    ),
    otherLanes: readJsonSyncWith(
      discoveredPath(OTHER_LANE_URLS_FILE, dir),
      OtherLaneUrlsFileSchema,
    ),
    vacancyRssFeeds: readJsonSyncWith(
      discoveredPath(VACANCY_NEWSPAPER_RSS_FEEDS_FILE, dir),
      VacancyNewspaperRssFeedsFileSchema,
    ),
    coDirectNotices: readJsonSyncWith(
      discoveredPath(CO_DIRECT_NOTICE_URLS_FILE, dir),
      CoDirectNoticeUrlsFileSchema,
    ),
  });
  if (dir === dataDir()) cachedDefaultIndex = index;
  return index;
}

/** Loads all discovered free-URL registries asynchronously. */
export async function loadHeldDiscoveries(dir: string = dataDir()): Promise<HeldDiscoveriesIndex> {
  const [
    heldBoards,
    singleBoardWatches,
    councilMinutes,
    countyPapers,
    otherLanes,
    vacancyRssFeeds,
    coDirectNotices,
  ] = await Promise.all([
    loadHeldBoardAddresses(dir),
    loadSingleBoardWatches(dir),
    loadCouncilMinutesUrls(dir),
    loadCountyLocalVotePapers(dir),
    loadOtherLaneUrls(dir),
    loadVacancyNewspaperRssFeeds(dir),
    loadCoDirectNoticeUrls(dir),
  ]);
  return buildHeldDiscoveriesIndex({
    heldBoards,
    singleBoardWatches,
    councilMinutes,
    countyPapers,
    otherLanes,
    vacancyRssFeeds,
    coDirectNotices,
  });
}

/**
 * True when `unitKeyOrSlug` has at least one held free address that has not yet been read.
 * Paid search gates must refuse to run for any board where this returns `true`.
 */
export function hasUnreadHeldAddress(
  unitKeyOrSlug: string,
  readUrlsOrKeys?: ReadonlySet<string>,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): boolean {
  const urls = index.urlsByKey.get(unitKeyOrSlug.trim());
  if (urls === undefined || urls.length === 0) return false;
  if (readUrlsOrKeys === undefined) return true;
  if (readUrlsOrKeys.has(unitKeyOrSlug.trim())) return false;
  return urls.some((url) => !readUrlsOrKeys.has(url));
}

/** Returns all held free discovery URLs registered for `unitKeyOrSlug`. */
export function heldUrlsForKey(
  unitKeyOrSlug: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): readonly string[] {
  return index.urlsByKey.get(unitKeyOrSlug.trim()) ?? [];
}

/** Returns verified free newspaper RSS feeds covering `state` (plus multi-state/untagged feeds when requested). */
export function vacancyRssFeedsForState(
  state: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
  includeUntagged = false,
): readonly VacancyNewspaperRssFeed[] {
  const upper = state.trim().toUpperCase();
  return index.vacancyRssFeeds.feeds.filter(
    (feed) => feed.states.includes(upper) || (includeUntagged && feed.states.length === 0),
  );
}

/** Returns county local-vote papers and recurring multi-board directories for `state`. */
export function countyPapersForState(
  state: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): {
  readonly countyPapers: readonly CountyVotePaperEntry[];
  readonly multiBoardDirectories: readonly MultiBoardDirectoryEntry[];
} {
  const upper = state.trim().toUpperCase();
  return {
    countyPapers: index.countyPapers.county_papers.filter((p) => p.state === upper),
    multiBoardDirectories: index.countyPapers.multi_board_directories.filter(
      (d) => d.state === upper,
    ),
  };
}

/**
 * Returns only verified, open, non-excluded official county local-vote papers (filtering out
 * wrong-county links, clerk refusals, unopened links, and unofficial election-night tallies).
 */
export function eligibleCountyVotePapers(
  state?: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): readonly CountyVotePaperEntry[] {
  const upper = state?.trim().toUpperCase();
  return index.countyPapers.county_papers.filter(
    (paper) =>
      (upper === undefined || paper.state === upper) &&
      paper.opened &&
      (paper.exclusion_reason === undefined || paper.exclusion_reason === null) &&
      paper.is_unofficial !== true,
  );
}

/** Returns all newspaper hosts (verified feeds + candidate hosts awaiting/completed feed probing). */
export function allVacancyNewspaperHosts(
  state?: string,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): {
  readonly feeds: readonly VacancyNewspaperRssFeed[];
  readonly candidateHosts: readonly VacancyNewspaperCandidateHost[];
} {
  const upper = state?.trim().toUpperCase();
  const feeds =
    upper === undefined
      ? index.vacancyRssFeeds.feeds
      : index.vacancyRssFeeds.feeds.filter((f) => f.states.includes(upper));
  const rawCandidates = index.vacancyRssFeeds.candidate_hosts ?? [];
  const candidateHosts =
    upper === undefined ? rawCandidates : rawCandidates.filter((c) => c.states.includes(upper));
  return { feeds, candidateHosts };
}

const CANONICAL_CENSUS_UNIT_KEY_RE = /^census:\d{6}$/u;

export type HeldBoardJurisdictionRef = {
  readonly source_key: string;
  readonly state: string;
  readonly kind: string;
  readonly name: string;
  readonly county?: string | null;
};

export type HeldBoardUnitKeyResolverInput = {
  /** Map of office slug -> canonical `census:<PID6>` jurisdiction_key from loaded offices/refs. */
  readonly unitKeyByOfficeSlug?: ReadonlyMap<string, string>;
  /** Optional fallback list of jurisdictions for unambiguous (state, kind, body[, county]) matching. */
  readonly jurisdictions?: readonly HeldBoardJurisdictionRef[];
};

export type HeldBoardUnitKeyIndex = {
  readonly unitKeyByOfficeSlug: ReadonlyMap<string, string>;
  readonly byStateKindName: ReadonlyMap<string, readonly HeldBoardJurisdictionRef[]>;
  readonly byStateKindNameCounty: ReadonlyMap<string, readonly HeldBoardJurisdictionRef[]>;
};

function normalizeLookupName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normalizeCountyLookup(raw: string): string {
  return normalizeLookupName(raw)
    .replace(/\s+(?:county|parish|borough|census area|municipality)$/u, '')
    .trim();
}

/**
 * Builds an O(1) lookup index for resolving `held-board-addresses.json` entries (which carry
 * `office_slugs`, `body`, `county`, `kind`, and `state` rather than a literal `unit_key`) to
 * canonical `census:<PID6>` unit keys.
 */
export function buildHeldBoardUnitKeyIndex(
  input: HeldBoardUnitKeyResolverInput = {},
): HeldBoardUnitKeyIndex {
  const unitKeyByOfficeSlug = new Map<string, string>();
  if (input.unitKeyByOfficeSlug !== undefined) {
    for (const [slug, unitKey] of input.unitKeyByOfficeSlug.entries()) {
      const cleanSlug = slug.trim();
      const cleanKey = unitKey.trim();
      if (cleanSlug !== '' && CANONICAL_CENSUS_UNIT_KEY_RE.test(cleanKey)) {
        unitKeyByOfficeSlug.set(cleanSlug, cleanKey);
      }
    }
  }

  const byStateKindName = new Map<string, HeldBoardJurisdictionRef[]>();
  const byStateKindNameCounty = new Map<string, HeldBoardJurisdictionRef[]>();
  for (const unit of input.jurisdictions ?? []) {
    if (!CANONICAL_CENSUS_UNIT_KEY_RE.test(unit.source_key)) continue;
    const state = unit.state.trim().toUpperCase();
    const kind = unit.kind.trim().toLowerCase();
    const normName = normalizeLookupName(unit.name);
    if (state === '' || kind === '' || normName === '') continue;

    const baseKey = `${state}|${kind}|${normName}`;
    const list = byStateKindName.get(baseKey);
    if (list === undefined) {
      byStateKindName.set(baseKey, [unit]);
    } else if (!list.some((item) => item.source_key === unit.source_key)) {
      list.push(unit);
    }

    if (unit.county !== undefined && unit.county !== null && unit.county.trim() !== '') {
      const normCounty = normalizeCountyLookup(unit.county);
      if (normCounty !== '') {
        const countyKey = `${baseKey}|${normCounty}`;
        const countyList = byStateKindNameCounty.get(countyKey);
        if (countyList === undefined) {
          byStateKindNameCounty.set(countyKey, [unit]);
        } else if (!countyList.some((item) => item.source_key === unit.source_key)) {
          countyList.push(unit);
        }
      }
    }
  }

  return {
    unitKeyByOfficeSlug,
    byStateKindName,
    byStateKindNameCounty,
  };
}

/**
 * Resolves the canonical `census:<PID6>` unit key for a `held-board-addresses.json` entry:
 * 1. Uses a literal `entry.unit_key` when present.
 * 2. Resolves from `entry.office_slugs` via loaded offices/refs when all matched slugs agree on
 *    one unambiguous canonical unit key.
 * 3. Falls back to an unambiguous `(state, kind, body[, county])` match against loaded
 *    jurisdictions, refusing to guess when multiple same-name units remain ambiguous.
 */
export function resolveHeldBoardUnitKey(
  entry: Pick<
    HeldBoardAddressEntry,
    'state' | 'kind' | 'body' | 'county' | 'office_slugs' | 'unit_key'
  >,
  index?: HeldBoardUnitKeyIndex,
): string | null {
  if (entry.unit_key !== undefined && CANONICAL_CENSUS_UNIT_KEY_RE.test(entry.unit_key)) {
    return entry.unit_key;
  }
  if (index === undefined) return null;

  const matchedFromSlugs = new Set<string>();
  for (const slug of entry.office_slugs) {
    const resolved = index.unitKeyByOfficeSlug.get(slug.trim());
    if (resolved !== undefined) {
      matchedFromSlugs.add(resolved);
    }
  }
  if (matchedFromSlugs.size === 1) {
    return [...matchedFromSlugs][0] ?? null;
  }
  if (matchedFromSlugs.size > 1) {
    return null;
  }

  const state = entry.state.trim().toUpperCase();
  const kind = entry.kind.trim().toLowerCase();
  const normName = normalizeLookupName(entry.body);
  if (state === '' || kind === '' || normName === '') return null;

  const baseKey = `${state}|${kind}|${normName}`;
  const stateMatches = index.byStateKindName.get(baseKey);
  if (stateMatches === undefined || stateMatches.length === 0) return null;
  if (stateMatches.length === 1) {
    return stateMatches[0]?.source_key ?? null;
  }

  const normCounty = normalizeCountyLookup(entry.county);
  if (normCounty === '') return null;
  const countyMatches = index.byStateKindNameCounty.get(`${baseKey}|${normCounty}`);
  if (countyMatches !== undefined && countyMatches.length === 1) {
    return countyMatches[0]?.source_key ?? null;
  }
  return null;
}
