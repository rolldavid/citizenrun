// Discovered council/board minutes & votes collection registry:
// - `data/discovered/council-minutes-urls.json` (197 curated council/board minutes URLs)
// - `data/discovered/exa-civic-lanes.json` (canonical-unit-keyed official HTML minutes index
//   pages across `city_minutes_votes`, `county_minutes_votes`, `large500_minutes`, `minutes_votes`)
//
// Wires verified official minutes index pages into `s13-records-minutes`
// (`minutes-bodies/<ST>.json`) while enforcing two critical rules:
// 1. Meeting list vs single paper: a single minutes PDF/file URL misses all future meetings; derive
//    the parent meeting-list URL whenever possible (e.g., CivicPlus `/AgendaCenter/ViewFile/...` ->
//    `/AgendaCenter`) and exclude raw PDFs from HTML index seeding.
// 2. Roll-call member votes vs vote-count-only minutes: read individual member votes ONLY when the
//    paper prints how each member voted (`roll_call_names`) or when a vote is unanimous AND the
//    members present are printed (`unanimous_with_attendance`). When only a tally/count stands
//    (`count_only`), preserve the measure outcome and count with ZERO fabricated member votes.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { looksLikePdf } from '../crawlers/discover.ts';
import { decodeText } from '../crawlers/text-decode.ts';
import { appendAll } from '../lib/arrays.ts';
import {
  canonicalDiscoveredUnitKey,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  loadDiscoveredCivicLanesSync,
  loadDiscoveredMeetingPortalsSync,
  type DiscoveredAddressEntry,
  type DiscoveredMeetingPortal,
} from '../lib/exa-discovered.ts';
import { ForbiddenHostError } from '../lib/fetch/errors.ts';
import {
  loadHeldDiscoveriesSync,
  type CouncilMinutesUrlEntry,
  type HeldDiscoveriesIndex,
} from '../lib/held-discoveries.ts';
import { dataDir } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  civicplusCalendarFeedUrl,
  parseCivicPlusCalendarRss,
} from '../sources/civicplus-meetings.ts';
import { LocalSourceError } from '../sources/legistar.ts';
import {
  granicusHost,
  granicusMinutesDocuments,
  granicusViewOf,
  granicusViewUrl,
  isMunicodeMeetingsHost,
  readGranicusMinutesFeed,
  readGranicusView,
  type GranicusView,
} from '../sources/municode-peak.ts';
import { seedMinutesBodies, type MinutesBodySeed } from './minutes-index.ts';
import { isMinutesDeniedHost } from './minutes-policy.ts';

export type MinutesVoteRecordingMode =
  'roll_call_names' | 'unanimous_with_attendance' | 'count_only' | 'unknown';

export type DiscoveredMinutesLink = {
  readonly entry: CouncilMinutesUrlEntry;
  /** True when the discovered URL is already a recurring meeting index / portal list page. */
  readonly isMeetingListPage: boolean;
  /** Best recurring meeting-list URL to watch (derived parent list when `entry.url` is a single file). */
  readonly watchIndexUrl: string;
  /** Whether the body is known to print per-member roll-call votes vs count/unanimous only. */
  readonly voteMode: MinutesVoteRecordingMode;
  /** True when the host is blocked by `isMinutesDeniedHost` (e.g., BoardDocs). */
  readonly denied: boolean;
};

const OFFICE_TYPE_BY_KIND: Readonly<Record<CouncilMinutesUrlEntry['kind'], readonly string[]>> = {
  city: ['city-council'],
  county: ['county-commission'],
  township: ['township-board'],
  school_district: ['school-board'],
  special_district: ['water-district-board'],
};

const EXA_CIVIC_MINUTES_BUCKETS: ReadonlySet<string> = new Set([
  'city_minutes_votes',
  'county_minutes_votes',
  'large500_minutes',
  'minutes_votes',
]);

function normalizeSeedIdentityUrl(raw: string): string {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:') parsed.protocol = 'https:';
    parsed.hash = '';
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.replace(/\/+$/u, '');
    }
    return parsed.href.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

/**
 * Extracts canonical-unit-keyed official HTML minutes index seeds from
 * `data/discovered/exa-civic-lanes.json` (`city_minutes_votes`, `county_minutes_votes`,
 * `large500_minutes`, `minutes_votes`), strictly enforcing no-PDF HTML index seeding and
 * skipping unofficial, forbidden, denied, or blocked-unit-key entries.
 */
export function loadDiscoveredCivicLaneMinutesSeeds(
  opts: {
    readonly states?: readonly string[] | 'all';
    readonly civicLanes?: readonly DiscoveredAddressEntry[];
  } = {},
): ReadonlyMap<string, readonly MinutesBodySeed[]> {
  const targetStates =
    opts.states === undefined || opts.states === 'all'
      ? null
      : new Set(opts.states.map((s) => s.trim().toUpperCase()));
  const entries = opts.civicLanes ?? loadDiscoveredCivicLanesSync();
  const byState = new Map<string, MinutesBodySeed[]>();
  const seenUnitUrl = new Set<string>();
  const seenUnit = new Set<string>();

  for (const entry of entries) {
    if (!EXA_CIVIC_MINUTES_BUCKETS.has(entry.bucket)) continue;
    if (targetStates !== null && !targetStates.has(entry.state)) continue;
    if (entry.isPdf || looksLikePdf(entry.url)) continue;
    if (!isOfficialDiscoveredEntry(entry)) continue;
    const unitKey = canonicalDiscoveredUnitKey(entry);
    if (unitKey === null) continue;

    const { watchIndexUrl, isMeetingListPage } = deriveMeetingListUrl(entry.url, 'meeting_list');
    if (!isMeetingListPage || looksLikePdf(watchIndexUrl)) continue;

    let host: string;
    try {
      const parsed = new URL(watchIndexUrl);
      if (parsed.protocol !== 'https:') continue;
      host = parsed.hostname.toLowerCase();
    } catch {
      continue;
    }
    if (host === '' || isForbiddenDiscoveredHost(host) || isMinutesDeniedHost(host)) continue;

    const unitUrlKey = `${unitKey}|${normalizeSeedIdentityUrl(watchIndexUrl)}`;
    if (seenUnitUrl.has(unitUrlKey) || seenUnit.has(unitKey)) continue;
    seenUnitUrl.add(unitUrlKey);
    seenUnit.add(unitKey);

    const officeTypeIds =
      entry.bucket === 'county_minutes_votes' ? ['county-commission'] : ['city-council'];
    const unitName = entry.name?.trim() || unitKey;
    const list = byState.get(entry.state) ?? [];
    list.push({
      jurisdictionKey: unitKey,
      unitName,
      state: entry.state,
      officeTypeIds,
      minutesUrl: watchIndexUrl,
      officialHosts: [host],
    });
    byState.set(entry.state, list);
  }
  return byState;
}

const SINGLE_DOCUMENT_RE =
  /(?:\.pdf(?:\?|$)|\/ViewFile\/Minutes\/|\/DocumentCenter\/View\/|\/ArchiveCenter\/ViewFile\/|\/View\.ashx\?|\/GetFile\.ashx\?)/iu;

const ROLL_CALL_NAMES_RE =
  /\b(?:Roll\s+Call(?:\s+Vote)?|roll\s+call(?:\s+vote)?|(?:Ayes?|AYES?|Yeas?|YEAS?|Nays?|NAYS?)\s*[:-]\s*[A-Z][a-z]+|[Vv]oting\s+(?:aye|yea|yes|no|nay)\s*[:-]\s*[A-Z][a-z]+)/u;

const COUNT_ONLY_VOTE_RE =
  /\b(?:motion\s+(?:carried|passed|approved|adopted|failed)\s+(?:by\s+a\s+vote\s+of\s+)?\d+\s*[-–to]+\s*\d+|carried\s+\d+\s*[-–]\s*\d+|vote\s*:\s*\d+\s*[-–]\s*\d+|passed\s+unanimously|carried\s+unanimously|motion\s+carried\s+unanimously)\b/iu;

const UNANIMOUS_RE = /\b(?:unanimous(?:ly)?|all\s+ayes|all\s+in\s+favor)\b/iu;

/**
 * Derives a recurring meeting-list index URL from a discovered URL.
 * When `url` points to a single CivicPlus minutes file (`/AgendaCenter/ViewFile/Minutes/...`),
 * returns the parent `/AgendaCenter` index page so future meetings are never missed.
 */
export function deriveMeetingListUrl(
  url: string,
  pageType: CouncilMinutesUrlEntry['page_type'],
): { readonly watchIndexUrl: string; readonly isMeetingListPage: boolean } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { watchIndexUrl: url, isMeetingListPage: pageType === 'meeting_list' };
  }
  if (parsed.protocol === 'http:') parsed.protocol = 'https:';
  const path = parsed.pathname;

  // CivicPlus single minutes file -> parent AgendaCenter list
  if (/\/AgendaCenter\/ViewFile\/Minutes\//iu.test(path)) {
    return {
      watchIndexUrl: `${parsed.origin}/AgendaCenter`,
      isMeetingListPage: true,
    };
  }
  // Legistar single View.ashx document -> portal Calendar/Meeting list root
  if (/\/View\.ashx$/iu.test(path) && parsed.hostname.toLowerCase().includes('legistar')) {
    return {
      watchIndexUrl: `${parsed.origin}/Calendar.aspx`,
      isMeetingListPage: true,
    };
  }
  const isSingle = SINGLE_DOCUMENT_RE.test(`${path}${parsed.search}`);
  if (pageType === 'meeting_list' && !isSingle) {
    return { watchIndexUrl: parsed.href, isMeetingListPage: true };
  }
  return {
    watchIndexUrl: parsed.href,
    isMeetingListPage: !isSingle,
  };
}

/**
 * Classifies how a minutes body or document records votes:
 * - `roll_call_names`: prints each member's vote by name
 * - `unanimous_with_attendance`: unanimous vote with printed present/absent roster
 * - `count_only`: tally or "unanimous" without printed member breakdown (no member votes allowed)
 * - `unknown`: not yet verified
 */
export function classifyMinutesVoteMode(input: {
  readonly votesPrinted?: CouncilMinutesUrlEntry['votes_printed'];
  readonly documentText?: string;
  readonly hasPrintedAttendance?: boolean;
}): MinutesVoteRecordingMode {
  if (input.documentText !== undefined && input.documentText.trim() !== '') {
    if (ROLL_CALL_NAMES_RE.test(input.documentText)) {
      return 'roll_call_names';
    }
    if (UNANIMOUS_RE.test(input.documentText) && input.hasPrintedAttendance === true) {
      return 'unanimous_with_attendance';
    }
    if (COUNT_ONLY_VOTE_RE.test(input.documentText) || UNANIMOUS_RE.test(input.documentText)) {
      return 'count_only';
    }
  }
  if (input.votesPrinted === 'names') return 'roll_call_names';
  if (input.votesPrinted === 'count_or_unanimous') {
    return input.hasPrintedAttendance === true ? 'unanimous_with_attendance' : 'count_only';
  }
  return 'unknown';
}

export type MinutesVoteRecord = {
  readonly name: string;
  readonly option: 'yes' | 'no' | 'abstain' | 'absent';
};

export type FilteredMinutesOutcome = {
  readonly mode: MinutesVoteRecordingMode;
  readonly keepOutcome: boolean;
  readonly keepMemberVotes: boolean;
  readonly memberVotes: readonly MinutesVoteRecord[];
  readonly countSummary: { readonly yes: number; readonly no: number } | null;
};

/**
 * Enforces the roll-call vs vote-count-only rule:
 * - `roll_call_names` -> keep outcome AND individual member votes.
 * - `unanimous_with_attendance` -> keep outcome AND attendance-derived unanimous member votes.
 * - `count_only` -> keep ONLY the measure outcome and count summary; return ZERO member votes!
 */
export function enforceMinutesVoteMode(input: {
  readonly mode: MinutesVoteRecordingMode;
  readonly memberVotes: readonly MinutesVoteRecord[];
  readonly countSummary?: { readonly yes: number; readonly no: number } | null;
}): FilteredMinutesOutcome {
  if (input.mode === 'roll_call_names' || input.mode === 'unanimous_with_attendance') {
    return {
      mode: input.mode,
      keepOutcome: true,
      keepMemberVotes: input.memberVotes.length > 0,
      memberVotes: input.memberVotes,
      countSummary: input.countSummary ?? null,
    };
  }
  if (input.mode === 'count_only') {
    return {
      mode: 'count_only',
      keepOutcome: true,
      keepMemberVotes: false,
      memberVotes: [],
      countSummary: input.countSummary ?? null,
    };
  }
  return {
    mode: 'unknown',
    keepOutcome: true,
    keepMemberVotes: false,
    memberVotes: [],
    countSummary: input.countSummary ?? null,
  };
}

/**
 * Inspects all verified council/board minutes entries for `state` (or nationwide when omitted),
 * deriving recurring meeting-list URLs and classifying roll-call vs vote-count-only modes.
 */
export function loadDiscoveredMinutesLinks(
  opts: {
    readonly state?: string;
    readonly index?: HeldDiscoveriesIndex;
  } = {},
): readonly DiscoveredMinutesLink[] {
  const index = opts.index ?? loadHeldDiscoveriesSync();
  const stateFilter = opts.state?.trim().toUpperCase();
  const out: DiscoveredMinutesLink[] = [];

  for (const entry of index.councilMinutes.entries) {
    if (stateFilter !== undefined && entry.state !== stateFilter) continue;
    const { watchIndexUrl, isMeetingListPage } = deriveMeetingListUrl(entry.url, entry.page_type);
    let host = '';
    try {
      host = new URL(watchIndexUrl).hostname.toLowerCase();
    } catch {
      host = '';
    }
    const denied = host === '' || isMinutesDeniedHost(host);
    const voteMode = classifyMinutesVoteMode({ votesPrinted: entry.votes_printed });
    out.push({
      entry,
      isMeetingListPage,
      watchIndexUrl,
      voteMode,
      denied,
    });
  }
  return out;
}

/**
 * Converts discovered council/board minutes links (`council-minutes-urls.json` plus canonical
 * official HTML minutes index URLs from `exa-civic-lanes.json`) into deduplicated
 * `MinutesBodySeed` payloads grouped by state.
 */
export function discoveredMinutesBodySeedsByState(
  opts: {
    readonly states?: readonly string[] | 'all';
    readonly index?: HeldDiscoveriesIndex;
    readonly civicLanes?: readonly DiscoveredAddressEntry[];
    readonly includeCivicLanes?: boolean;
  } = {},
): ReadonlyMap<string, readonly MinutesBodySeed[]> {
  const targetStates =
    opts.states === undefined || opts.states === 'all'
      ? null
      : new Set(opts.states.map((s) => s.trim().toUpperCase()));
  const links = loadDiscoveredMinutesLinks({
    ...(opts.index !== undefined ? { index: opts.index } : {}),
  });
  const byState = new Map<string, MinutesBodySeed[]>();
  const seenUnitUrl = new Set<string>();
  const seenUnit = new Set<string>();

  for (const link of links) {
    if (link.denied) continue;
    if (targetStates !== null && !targetStates.has(link.entry.state)) continue;
    const officeTypeIds = OFFICE_TYPE_BY_KIND[link.entry.kind];
    let host: string;
    try {
      host = new URL(link.watchIndexUrl).hostname.toLowerCase();
    } catch {
      continue;
    }
    const unitUrlKey = `${link.entry.unit_key}|${normalizeSeedIdentityUrl(link.watchIndexUrl)}`;
    if (seenUnitUrl.has(unitUrlKey) || seenUnit.has(link.entry.unit_key)) continue;
    seenUnitUrl.add(unitUrlKey);
    seenUnit.add(link.entry.unit_key);

    const list = byState.get(link.entry.state) ?? [];
    list.push({
      jurisdictionKey: link.entry.unit_key,
      unitName: link.entry.body,
      state: link.entry.state,
      officeTypeIds,
      minutesUrl: link.watchIndexUrl,
      officialHosts: [host],
    });
    byState.set(link.entry.state, list);
  }

  if (opts.includeCivicLanes !== false) {
    const civicByState = loadDiscoveredCivicLaneMinutesSeeds({
      ...(opts.states !== undefined ? { states: opts.states } : {}),
      ...(opts.civicLanes !== undefined ? { civicLanes: opts.civicLanes } : {}),
    });
    for (const [state, seeds] of civicByState.entries()) {
      const additions: MinutesBodySeed[] = [];
      for (const seed of seeds) {
        const unitUrlKey = `${seed.jurisdictionKey}|${normalizeSeedIdentityUrl(seed.minutesUrl)}`;
        if (seenUnitUrl.has(unitUrlKey) || seenUnit.has(seed.jurisdictionKey)) continue;
        seenUnitUrl.add(unitUrlKey);
        seenUnit.add(seed.jurisdictionKey);
        additions.push(seed);
      }
      if (additions.length === 0) continue;
      const list = byState.get(state) ?? [];
      appendAll(list, additions);
      byState.set(state, list);
    }
  }

  return byState;
}

export type SeedDiscoveredMinutesResult = {
  readonly statesSeeded: number;
  readonly added: number;
  readonly updated: number;
  readonly skippedDenied: number;
  readonly rollCallCount: number;
  readonly countOnlyCount: number;
  readonly meetingListCount: number;
  readonly civicLaneSeededCount: number;
};

/**
 * Seeds `pipeline-state/records/minutes-bodies/<ST>.json` from
 * `data/discovered/council-minutes-urls.json` and canonical official HTML minutes index URLs in
 * `data/discovered/exa-civic-lanes.json`. Called automatically during `runMinutesDiscovery`
 * alongside ODW seeding.
 */
export async function seedMinutesBodiesFromDiscovered(
  ctx: RunContext,
  opts: {
    readonly states: readonly string[] | 'all';
    readonly index?: HeldDiscoveriesIndex;
    readonly civicLanes?: readonly DiscoveredAddressEntry[];
    readonly includeCivicLanes?: boolean;
  },
): Promise<SeedDiscoveredMinutesResult> {
  const index = opts.index ?? loadHeldDiscoveriesSync();
  const targetStates =
    opts.states === 'all'
      ? new Set(PIPELINE_STATES.map((s) => s.code))
      : new Set(opts.states.map((s) => s.trim().toUpperCase()));
  const allLinks = loadDiscoveredMinutesLinks({ index }).filter((l) =>
    targetStates.has(l.entry.state),
  );
  const councilSeedsByState = discoveredMinutesBodySeedsByState({
    states: [...targetStates],
    index,
    includeCivicLanes: false,
  });
  const seedsByState = discoveredMinutesBodySeedsByState({
    states: [...targetStates],
    index,
    ...(opts.civicLanes !== undefined ? { civicLanes: opts.civicLanes } : {}),
    ...(opts.includeCivicLanes !== undefined ? { includeCivicLanes: opts.includeCivicLanes } : {}),
  });

  let councilSeedCount = 0;
  for (const list of councilSeedsByState.values()) councilSeedCount += list.length;
  let totalSeedCount = 0;
  for (const list of seedsByState.values()) totalSeedCount += list.length;
  const civicLaneSeededCount = Math.max(0, totalSeedCount - councilSeedCount);

  let statesSeeded = 0;
  let added = 0;
  let updated = 0;
  let skippedDenied = allLinks.filter((l) => l.denied).length;

  for (const [state, seeds] of seedsByState.entries()) {
    if (seeds.length === 0) continue;
    const seeded = await seedMinutesBodies(ctx, state, seeds);
    statesSeeded += 1;
    added += seeded.added;
    updated += seeded.updated;
    skippedDenied += seeded.skippedDenied;
  }

  const rollCallCount = allLinks.filter((l) => l.voteMode === 'roll_call_names').length;
  const countOnlyCount = allLinks.filter((l) => l.voteMode === 'count_only').length;
  const meetingListCount =
    allLinks.filter((l) => l.isMeetingListPage).length + civicLaneSeededCount;

  ctx.log.info('minutes_discovered_seed.done', {
    statesSeeded,
    added,
    updated,
    skippedDenied,
    rollCallCount,
    countOnlyCount,
    meetingListCount,
    civicLaneSeededCount,
  });

  return {
    statesSeeded,
    added,
    updated,
    skippedDenied,
    rollCallCount,
    countOnlyCount,
    meetingListCount,
    civicLaneSeededCount,
  };
}

// ---------------------------------------------------------------------------------------------
// Rotating daily local meetings & minutes slices: CivicPlus Calendar RSS + Granicus Peak
// (strictly preserving Municode Meetings forbidden-host refusal, governing-body filters, and
// zero PII).

/** Default bounded number of CivicPlus hosts checked per UTC-day rotating slice. */
export const CIVICPLUS_MEETINGS_SLICE_LIMIT = 40;

/** Default bounded number of Granicus Peak views checked per UTC-day rotating slice. */
export const GRANICUS_PEAK_SLICE_LIMIT = 25;

const MS_PER_UTC_DAY = 86_400_000;

/**
 * Deterministically selects a rotating daily slice of at most `maxItems` from `items` based on
 * `todayIso` (`YYYY-MM-DD`). Wraps cleanly so every item is visited periodically without exceeding
 * the per-run budget.
 */
export function selectRotatingDailySlice<T>(
  items: readonly T[],
  todayIso: string,
  maxItems: number,
): T[] {
  if (items.length === 0 || maxItems <= 0) return [];
  const count = Math.min(items.length, Math.floor(maxItems));
  if (count >= items.length) return [...items];
  const parsedMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  const dayIndex = Number.isFinite(parsedMs) ? Math.floor(parsedMs / MS_PER_UTC_DAY) : 0;
  const start = (((dayIndex * count) % items.length) + items.length) % items.length;
  const out: T[] = [];
  for (let i = 0; i < count; i += 1) {
    const item = items[(start + i) % items.length];
    if (item !== undefined) out.push(item);
  }
  return out;
}

const CivicPlusDirectoryEntrySchema = z.object({
  host: z.string().min(3).max(253),
  state: StateCodeSchema,
  censusPid6: z.string().regex(/^\d{6}$/u),
  unit: z.string().min(1).max(200),
  governingBodyMembers: z.number().int().min(0).optional(),
  untitledMembers: z.number().int().min(0).optional(),
});

const CivicPlusDirectoriesFileSchema = z.object({
  entries: z.array(CivicPlusDirectoryEntrySchema),
});

export type CivicPlusDirectoryEntry = z.infer<typeof CivicPlusDirectoryEntrySchema>;

function byteCmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Loads verified CivicPlus municipal/county directory hosts from `data/civicplus-directories.json`,
 * excluding forbidden, denied, and Municode Meetings hosts, sorted deterministically.
 */
export function loadCivicPlusDirectoryEntriesSync(
  baseDataDir: string = dataDir(),
): readonly CivicPlusDirectoryEntry[] {
  const path = join(baseDataDir, 'civicplus-directories.json');
  if (!existsSync(path)) return [];
  const parsed = CivicPlusDirectoriesFileSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
  const seen = new Set<string>();
  const out: CivicPlusDirectoryEntry[] = [];
  for (const raw of parsed.entries) {
    const host = raw.host.trim().toLowerCase().replace(/\.+$/u, '');
    if (
      host === '' ||
      isMunicodeMeetingsHost(host) ||
      isMinutesDeniedHost(host) ||
      isForbiddenDiscoveredHost(host)
    ) {
      continue;
    }
    const key = `${raw.state}|${raw.censusPid6}|${host}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...raw, host });
  }
  return out.sort(
    (a, b) =>
      byteCmp(a.state, b.state) || byteCmp(a.censusPid6, b.censusPid6) || byteCmp(a.host, b.host),
  );
}

function officeTypesForUnitName(unitName: string): readonly string[] {
  const lower = unitName.toLowerCase();
  if (/\b(?:county|parish|borough)\b/u.test(lower)) return ['county-commission'];
  if (/\btownship\b/u.test(lower)) return ['township-board'];
  if (/\bschool\b/u.test(lower)) return ['school-board'];
  return ['city-council'];
}

export type CivicPlusHostMeetingSignal = {
  readonly state: string;
  readonly jurisdictionKey: string;
  readonly host: string;
  readonly feedUrl: string;
  readonly governingEvents: number;
  readonly latestMeetingDate: string | null;
};

export type RotatingCivicPlusSliceResult = {
  readonly sliceSize: number;
  readonly hostsTried: number;
  readonly hostsOk: number;
  readonly hostsFailed: number;
  readonly governingEvents: number;
  readonly seededAdded: number;
  readonly seededUpdated: number;
  readonly signals: readonly CivicPlusHostMeetingSignal[];
};

/**
 * Reads a bounded, UTC-day rotating slice of CivicPlus hosts from `data/civicplus-directories.json`
 * via `civicplusCalendarFeedUrl` and `parseCivicPlusCalendarRss`, preserving governing-body
 * filtering and zero PII. Hosts returning active governing-body meetings are seeded as CivicPlus
 * `/AgendaCenter` minutes bodies.
 */
export async function readRotatingCivicPlusMeetingsSlice(
  ctx: RunContext,
  opts: {
    readonly states?: readonly string[] | 'all';
    readonly entries?: readonly CivicPlusDirectoryEntry[];
    readonly maxHosts?: number;
    readonly seedBodies?: boolean;
    readonly deadlineMs?: number | null;
    readonly nowMs?: () => number;
  } = {},
): Promise<RotatingCivicPlusSliceResult> {
  const targetStates =
    opts.states === undefined || opts.states === 'all'
      ? null
      : new Set(opts.states.map((s) => s.trim().toUpperCase()));
  const allEntries = (opts.entries ?? loadCivicPlusDirectoryEntriesSync()).filter(
    (entry) =>
      (targetStates === null || targetStates.has(entry.state)) &&
      !isMunicodeMeetingsHost(entry.host) &&
      !isMinutesDeniedHost(entry.host) &&
      !isForbiddenDiscoveredHost(entry.host),
  );
  const slice = selectRotatingDailySlice(
    allEntries,
    ctx.today,
    opts.maxHosts ?? CIVICPLUS_MEETINGS_SLICE_LIMIT,
  );
  const nowMs = opts.nowMs ?? Date.now;

  let hostsTried = 0;
  let hostsOk = 0;
  let hostsFailed = 0;
  let governingEvents = 0;
  const signals: CivicPlusHostMeetingSignal[] = [];
  const seedsByState = new Map<string, MinutesBodySeed[]>();

  for (const entry of slice) {
    if (
      hostsTried > 0 &&
      opts.deadlineMs !== undefined &&
      opts.deadlineMs !== null &&
      nowMs() >= opts.deadlineMs
    ) {
      break;
    }
    let feedUrl: string;
    try {
      feedUrl = civicplusCalendarFeedUrl(entry.host);
    } catch {
      hostsFailed += 1;
      continue;
    }
    hostsTried += 1;
    const res = await ctx.fetcher.fetch({ url: feedUrl, class: 'crawl', state: entry.state });
    if (res.kind !== 'ok') {
      hostsFailed += 1;
      continue;
    }
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      hostsFailed += 1;
      continue;
    }
    hostsOk += 1;
    const xml = decodeText(bytes, res.contentType);
    const events = parseCivicPlusCalendarRss(xml, { dropCancelled: true });
    if (events.length === 0) continue;

    governingEvents += events.length;
    let latestMeetingDate: string | null = null;
    for (const ev of events) {
      if (ev.isoDate !== null && (latestMeetingDate === null || ev.isoDate > latestMeetingDate)) {
        latestMeetingDate = ev.isoDate;
      }
    }
    const jurisdictionKey = `census:${entry.censusPid6}`;
    signals.push({
      state: entry.state,
      jurisdictionKey,
      host: entry.host,
      feedUrl,
      governingEvents: events.length,
      latestMeetingDate,
    });
    const list = seedsByState.get(entry.state) ?? [];
    list.push({
      jurisdictionKey,
      unitName: entry.unit,
      state: entry.state,
      officeTypeIds: officeTypesForUnitName(entry.unit),
      minutesUrl: `https://${entry.host}/AgendaCenter`,
      officialHosts: [entry.host],
    });
    seedsByState.set(entry.state, list);
  }

  let seededAdded = 0;
  let seededUpdated = 0;
  if (opts.seedBodies !== false) {
    for (const [state, seeds] of seedsByState.entries()) {
      const seeded = await seedMinutesBodies(ctx, state, seeds);
      seededAdded += seeded.added;
      seededUpdated += seeded.updated;
    }
  }

  ctx.log.info('minutes_civicplus_slice.done', {
    sliceSize: slice.length,
    hostsTried,
    hostsOk,
    hostsFailed,
    governingEvents,
    seededAdded,
    seededUpdated,
  });

  return {
    sliceSize: slice.length,
    hostsTried,
    hostsOk,
    hostsFailed,
    governingEvents,
    seededAdded,
    seededUpdated,
    signals,
  };
}

export type DiscoveredGranicusPeakTarget = {
  readonly state: string;
  readonly view: GranicusView;
  readonly viewUrl: string;
  readonly host: string;
  readonly jurisdictionKey: string | null;
  readonly unitName: string | null;
  readonly officeTypeIds: readonly string[];
};

const GRANICUS_ADVISORY_RE =
  /\b(?:planning|zoning|appeals?|adjustment|historic(?:al)?|preservation|parks?|recreation|library|housing|advisory|arts?|beautification|tree|sustainability|ethics|youth|senior|tourism|redevelopment|airport|design\s+review|charter\s+review|traffic|parking|pension)\b/iu;

const GRANICUS_GOVERNING_RE =
  /\b(?:council|commission(?:ers)?|board\s+of\s+(?:supervisors|commissioners|trustees|alder(?:m[ae]n|persons?)|select(?:m[ae]n|persons?)|education|directors)|select\s?board|fiscal\s+court|police\s+jury|quorum\s+court|township\s+committee|legislature|city\s+meeting|county\s+board|regular\s+meeting|special\s+meeting|work\s*session)\b/iu;

function isGoverningGranicusItem(name: string, folder: string | null = null): boolean {
  const combined = `${folder ?? ''} ${name}`.trim();
  if (combined === '') return false;
  if (GRANICUS_ADVISORY_RE.test(combined)) return false;
  return GRANICUS_GOVERNING_RE.test(combined);
}

/**
 * Loads verified Granicus Peak `ViewPublisher.php` targets from `data/discovered/exa-civic-lanes.json`
 * and `data/discovered/exa-vendor-mirrors-and-portals.json`. Strictly enforces the
 * `municode-meetings` forbidden-host guard (`isMunicodeMeetingsHost`) before accepting any URL.
 */
export function loadDiscoveredGranicusPeakTargetsSync(
  opts: {
    readonly states?: readonly string[] | 'all';
    readonly civicLanes?: readonly DiscoveredAddressEntry[];
    readonly meetingPortals?: readonly DiscoveredMeetingPortal[];
  } = {},
): {
  readonly targets: readonly DiscoveredGranicusPeakTarget[];
  readonly refusedMunicode: number;
} {
  const targetStates =
    opts.states === undefined || opts.states === 'all'
      ? null
      : new Set(opts.states.map((s) => s.trim().toUpperCase()));
  const civicLanes = opts.civicLanes ?? loadDiscoveredCivicLanesSync();
  const portals = opts.meetingPortals ?? loadDiscoveredMeetingPortalsSync();

  const byViewKey = new Map<string, DiscoveredGranicusPeakTarget>();
  let refusedMunicode = 0;

  const consider = (candidate: {
    readonly state: string | null;
    readonly url: string;
    readonly host: string;
    readonly jurisdictionKey: string | null;
    readonly unitName: string | null;
    readonly bucket: string;
  }) => {
    const host = candidate.host.trim().toLowerCase().replace(/\.+$/u, '');
    if (isMunicodeMeetingsHost(host)) {
      refusedMunicode += 1;
      return;
    }
    if (candidate.state === null) return;
    if (targetStates !== null && !targetStates.has(candidate.state)) return;
    if (isMinutesDeniedHost(host) || isForbiddenDiscoveredHost(host)) return;
    const view = granicusViewOf(candidate.url);
    if (view === null) return;
    const viewHost = granicusHost(view.client);
    if (isMunicodeMeetingsHost(viewHost) || isMinutesDeniedHost(viewHost)) return;
    const key = `${view.client}|${view.viewId}`;
    const existing = byViewKey.get(key);
    if (existing !== undefined && existing.jurisdictionKey !== null) return;
    byViewKey.set(key, {
      state: candidate.state,
      view,
      viewUrl: granicusViewUrl(view),
      host: viewHost,
      jurisdictionKey: candidate.jurisdictionKey,
      unitName: candidate.unitName,
      officeTypeIds:
        candidate.bucket === 'county_minutes_votes'
          ? ['county-commission']
          : candidate.unitName !== null
            ? officeTypesForUnitName(candidate.unitName)
            : ['city-council'],
    });
  };

  for (const entry of civicLanes) {
    if (entry.isPdf || !isOfficialDiscoveredEntry(entry)) continue;
    consider({
      state: entry.state,
      url: entry.url,
      host: entry.host,
      jurisdictionKey: canonicalDiscoveredUnitKey(entry),
      unitName: entry.name?.trim() || null,
      bucket: entry.bucket,
    });
  }

  for (const portal of portals) {
    if (isMunicodeMeetingsHost(portal.host)) {
      refusedMunicode += 1;
      continue;
    }
    if (portal.platform !== 'granicus' || !portal.crawlable || portal.isPdf) continue;
    if (!isOfficialDiscoveredEntry(portal)) continue;
    consider({
      state: portal.state,
      url: portal.url,
      host: portal.host,
      jurisdictionKey: null,
      unitName: null,
      bucket: portal.bucket,
    });
  }

  const targets = [...byViewKey.values()].sort(
    (a, b) =>
      byteCmp(a.state, b.state) ||
      byteCmp(a.view.client, b.view.client) ||
      byteCmp(a.view.viewId, b.view.viewId),
  );
  return { targets, refusedMunicode };
}

export type GranicusPeakViewSignal = {
  readonly state: string;
  readonly viewUrl: string;
  readonly host: string;
  readonly jurisdictionKey: string | null;
  readonly minutesFound: number;
  readonly latestMinutesDate: string | null;
};

export type RotatingGranicusPeakSliceResult = {
  readonly sliceSize: number;
  readonly viewsTried: number;
  readonly viewsOk: number;
  readonly viewsFailed: number;
  readonly minutesFound: number;
  readonly refusedMunicode: number;
  readonly seededAdded: number;
  readonly seededUpdated: number;
  readonly signals: readonly GranicusPeakViewSignal[];
};

/**
 * Reads a bounded, UTC-day rotating slice of discovered Granicus Peak views via
 * `readGranicusMinutesFeed` (falling back to `readGranicusView`) and `granicusMinutesDocuments`,
 * strictly enforcing the `municode-meetings` forbidden-host guard and governing-body filtering.
 */
export async function readRotatingGranicusPeakSlice(
  ctx: RunContext,
  opts: {
    readonly states?: readonly string[] | 'all';
    readonly targets?: readonly DiscoveredGranicusPeakTarget[];
    readonly civicLanes?: readonly DiscoveredAddressEntry[];
    readonly meetingPortals?: readonly DiscoveredMeetingPortal[];
    readonly maxViews?: number;
    readonly seedBodies?: boolean;
    readonly deadlineMs?: number | null;
    readonly nowMs?: () => number;
  } = {},
): Promise<RotatingGranicusPeakSliceResult> {
  let allTargets: readonly DiscoveredGranicusPeakTarget[];
  let refusedMunicode = 0;
  if (opts.targets !== undefined) {
    const targetStates =
      opts.states === undefined || opts.states === 'all'
        ? null
        : new Set(opts.states.map((s) => s.trim().toUpperCase()));
    const filtered: DiscoveredGranicusPeakTarget[] = [];
    for (const target of opts.targets) {
      if (isMunicodeMeetingsHost(target.host)) {
        refusedMunicode += 1;
        continue;
      }
      if (targetStates !== null && !targetStates.has(target.state)) continue;
      if (isMinutesDeniedHost(target.host) || isForbiddenDiscoveredHost(target.host)) continue;
      filtered.push(target);
    }
    allTargets = filtered;
  } else {
    const loaded = loadDiscoveredGranicusPeakTargetsSync({
      ...(opts.states !== undefined ? { states: opts.states } : {}),
      ...(opts.civicLanes !== undefined ? { civicLanes: opts.civicLanes } : {}),
      ...(opts.meetingPortals !== undefined ? { meetingPortals: opts.meetingPortals } : {}),
    });
    allTargets = loaded.targets;
    refusedMunicode = loaded.refusedMunicode;
  }

  const slice = selectRotatingDailySlice(
    allTargets,
    ctx.today,
    opts.maxViews ?? GRANICUS_PEAK_SLICE_LIMIT,
  );
  const nowMs = opts.nowMs ?? Date.now;

  let viewsTried = 0;
  let viewsOk = 0;
  let viewsFailed = 0;
  let minutesFound = 0;
  const signals: GranicusPeakViewSignal[] = [];
  const seedsByState = new Map<string, MinutesBodySeed[]>();

  for (const target of slice) {
    if (
      viewsTried > 0 &&
      opts.deadlineMs !== undefined &&
      opts.deadlineMs !== null &&
      nowMs() >= opts.deadlineMs
    ) {
      break;
    }
    if (isMunicodeMeetingsHost(target.host)) {
      refusedMunicode += 1;
      continue;
    }
    viewsTried += 1;
    let docs: { readonly url: string; readonly date: string }[] = [];
    try {
      const feedItems = await readGranicusMinutesFeed(ctx, target.view, target.state);
      const governing = feedItems.filter((item) => isGoverningGranicusItem(item.name));
      docs = granicusMinutesDocuments(governing, ctx.today);
      viewsOk += 1;
    } catch (error) {
      if (!(error instanceof LocalSourceError) && !(error instanceof ForbiddenHostError)) {
        throw error;
      }
      if (error instanceof ForbiddenHostError) {
        viewsFailed += 1;
        continue;
      }
      try {
        const page = await readGranicusView(ctx, target.view, target.state);
        const governing = page.meetings.filter((meeting) =>
          isGoverningGranicusItem(meeting.name, meeting.folder),
        );
        docs = granicusMinutesDocuments(governing, ctx.today);
        viewsOk += 1;
      } catch (fallbackError) {
        if (
          !(fallbackError instanceof LocalSourceError) &&
          !(fallbackError instanceof ForbiddenHostError)
        ) {
          throw fallbackError;
        }
        viewsFailed += 1;
        continue;
      }
    }

    if (docs.length === 0) continue;
    minutesFound += docs.length;
    signals.push({
      state: target.state,
      viewUrl: target.viewUrl,
      host: target.host,
      jurisdictionKey: target.jurisdictionKey,
      minutesFound: docs.length,
      latestMinutesDate: docs[0]?.date ?? null,
    });

    if (target.jurisdictionKey !== null) {
      const list = seedsByState.get(target.state) ?? [];
      list.push({
        jurisdictionKey: target.jurisdictionKey,
        unitName: target.unitName ?? target.view.client,
        state: target.state,
        officeTypeIds: target.officeTypeIds,
        minutesUrl: target.viewUrl,
        officialHosts: [target.host],
      });
      seedsByState.set(target.state, list);
    }
  }

  let seededAdded = 0;
  let seededUpdated = 0;
  if (opts.seedBodies !== false) {
    for (const [state, seeds] of seedsByState.entries()) {
      const seeded = await seedMinutesBodies(ctx, state, seeds);
      seededAdded += seeded.added;
      seededUpdated += seeded.updated;
    }
  }

  ctx.log.info('minutes_granicus_slice.done', {
    sliceSize: slice.length,
    viewsTried,
    viewsOk,
    viewsFailed,
    minutesFound,
    refusedMunicode,
    seededAdded,
    seededUpdated,
  });

  return {
    sliceSize: slice.length,
    viewsTried,
    viewsOk,
    viewsFailed,
    minutesFound,
    refusedMunicode,
    seededAdded,
    seededUpdated,
    signals,
  };
}
