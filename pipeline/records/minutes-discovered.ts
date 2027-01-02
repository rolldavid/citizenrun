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
import { looksLikePdf } from '../crawlers/discover.ts';
import { appendAll } from '../lib/arrays.ts';
import {
  canonicalDiscoveredUnitKey,
  isForbiddenDiscoveredHost,
  isOfficialDiscoveredEntry,
  loadDiscoveredCivicLanesSync,
  type DiscoveredAddressEntry,
} from '../lib/exa-discovered.ts';
import {
  loadHeldDiscoveriesSync,
  type CouncilMinutesUrlEntry,
  type HeldDiscoveriesIndex,
} from '../lib/held-discoveries.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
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
