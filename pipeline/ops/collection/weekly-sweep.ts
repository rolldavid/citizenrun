// Weekly known-address sweep engine:
// - 7-shard nightly partitioning (1/7th per night, one request per address),
// - Turn 1 (bodies without a listed site / single-body roster pages) first, county offices &
//   courts last, static results/law/news URLs excluded,
// - Early-January turnover deferral for TX, IN, GA, SD, OK, and AR boards,
// - Mandatory site-check gate (casino/parked/hijacked guard + civic marker check) BEFORE any new
//   or unverified address can populate a seat,
// - Twin-body guard comparing body kind (city vs village vs township vs town vs borough) AND
//   requiring both place name and state on the page to block cross-body & cross-state contamination,
// - Text normalization + SHA-256 change-event diffing, and dead-address reporting by state.
import { createHash } from 'node:crypto';
import { IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { load } from 'cheerio';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import {
  classifySuspiciousDomain,
  classifySuspiciousPage,
  hasGovernmentWord,
} from '../../crawlers/domain-guard.ts';
import {
  earlyJanuaryDeferralDate,
  isCountyOfficeOrCourt,
  isStaticNonRosterUrl,
  type AddressSourceClass,
  type NewAddressKind,
  type OfficeFamily,
} from './gap-ledger.ts';
import {
  DEFAULT_POST_TURNOVER_OFFSETS_DAYS,
  loadTurnoverWindowsSync,
  planDailyEngineDispatch,
  type DailyEngineDispatchPlan,
  type OfficeSpineWatch,
  type TurnoverWindowsFile,
} from './engine-spine.ts';
import type { SiteHealthSnapshot } from './site-health.ts';
import {
  countyPapersForState,
  hasUnreadHeldAddress,
  loadHeldDiscoveries,
  loadHeldDiscoveriesSync,
  vacancyRssFeedsForState,
  type HeldDiscoveriesIndex,
} from '../../lib/held-discoveries.ts';
import {
  collectHeldCountySites,
  isCountyDocCenterWalkDue,
  selectRotatingRevizeDirectoryLeads,
  walkCountyDocCenters,
  type CountyDocCenterSnapshot,
  type CountyDocFetcher,
  type CountyDocWalkOutcome,
  type HeldCountySite,
  type RevizeDirectoryLead,
} from '../../sources/county-doc-center-walker.ts';
import { loadDiscoveredCivicWebHostsSync } from '../../sources/icompass-civicweb.ts';
import {
  routeOtherLaneUrls,
  type RoutedOtherLanesByDestination,
} from '../../sources/other-lane-registry.ts';
import {
  loadVacancyMonitorInventory,
  probeNewspaperFeed,
  runVacancyRssMonitor,
  type FeedFetcher,
  type FeedProbeVerdict,
  type VacancyRssMonitorReport,
} from '../../sources/vacancy-rss-monitor.ts';
import { buildSingleBoardWatchQueue } from '../../stages/local/watched-board-freshness.ts';

export const WEEKLY_SWEEP_SHARD_COUNT = 7;

export type BodyKind =
  | 'city'
  | 'village'
  | 'town'
  | 'township'
  | 'borough'
  | 'county'
  | 'school_district'
  | 'special_district';

const STATE_NAMES: Readonly<Record<string, string>> = Object.freeze({
  AL: 'alabama',
  AK: 'alaska',
  AZ: 'arizona',
  AR: 'arkansas',
  CA: 'california',
  CO: 'colorado',
  CT: 'connecticut',
  DE: 'delaware',
  DC: 'district of columbia',
  FL: 'florida',
  GA: 'georgia',
  HI: 'hawaii',
  ID: 'idaho',
  IL: 'illinois',
  IN: 'indiana',
  IA: 'iowa',
  KS: 'kansas',
  KY: 'kentucky',
  LA: 'louisiana',
  ME: 'maine',
  MD: 'maryland',
  MA: 'massachusetts',
  MI: 'michigan',
  MN: 'minnesota',
  MS: 'mississippi',
  MO: 'missouri',
  MT: 'montana',
  NE: 'nebraska',
  NV: 'nevada',
  NH: 'new hampshire',
  NJ: 'new jersey',
  NM: 'new mexico',
  NY: 'new york',
  NC: 'north carolina',
  ND: 'north dakota',
  OH: 'ohio',
  OK: 'oklahoma',
  OR: 'oregon',
  PA: 'pennsylvania',
  RI: 'rhode island',
  SC: 'south carolina',
  SD: 'south dakota',
  TN: 'tennessee',
  TX: 'texas',
  UT: 'utah',
  VT: 'vermont',
  VA: 'virginia',
  WA: 'washington',
  WV: 'west virginia',
  WI: 'wisconsin',
  WY: 'wyoming',
});

/** Canonical municipal/township kind pairs that frequently share a place name (twin bodies). */
const TWIN_MUNICIPAL_KINDS: ReadonlySet<BodyKind> = new Set([
  'city',
  'village',
  'town',
  'township',
  'borough',
]);

const URL_KIND_PATTERNS: readonly (readonly [BodyKind, RegExp])[] = [
  [
    'township',
    /(?:township|twp\b|\/township[-_]|charter[-_]?township|township[-_]?board|township[-_]?trustees?)/iu,
  ],
  [
    'village',
    /(?:villageof|[-_./]village[-_./]|village[-_]?council|village[-_]?board|village[-_]?trustees?)/iu,
  ],
  ['city', /(?:cityof|[-_./]ci\.|[-_./]city[-_./]|city[-_]?council|mayor[-_]?city[-_]?council)/iu],
  ['borough', /(?:boroughof|[-_./]borough[-_./]|boro[-_./])/iu],
  ['town', /(?:townof|[-_./]town[-_./]|town[-_]?council|selectboard|selectmen)/iu],
];

const TEXT_KIND_PATTERNS: readonly (readonly [BodyKind, RegExp])[] = [
  [
    'township',
    /\b(?:charter\s+township\s+of|township\s+of|[a-z][a-z' -]{1,35}\s+township|township\s+(?:board|trustees?|supervisors?|clerk|hall))\b/iu,
  ],
  [
    'village',
    /\b(?:village\s+of|[a-z][a-z' -]{1,35}\s+village|village\s+(?:council|board|trustees?|president|clerk|hall))\b/iu,
  ],
  [
    'city',
    /\b(?:city\s+of|city\s+(?:council|hall|clerk|manager|mayor|commission|aldermen)|mayor\s+and\s+city\s+council)\b/iu,
  ],
  ['borough', /\b(?:borough\s+of|borough\s+(?:council|hall|mayor))\b/iu],
  ['town', /\b(?:town\s+of|town\s+(?:council|board|selectboard|selectmen|hall|clerk|meeting))\b/iu],
];

function stripBodyKindWords(placeName: string): string {
  return placeName
    .toLowerCase()
    .replace(
      /\b(?:charter\s+township|civil\s+township|township|village|borough|city|town|county|parish|municipality|of|the)\b/gu,
      ' ',
    )
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function extractPageSignals(html: string): {
  readonly title: string;
  readonly headings: string;
  readonly text: string;
} {
  if (html.trim() === '') return { title: '', headings: '', text: '' };
  const $ = load(html);
  $('script, style, noscript').remove();
  const title = $('title').first().text().replace(/\s+/gu, ' ').trim();
  const headings = $('h1, h2, h3')
    .map((_, el) => $(el).text().replace(/\s+/gu, ' ').trim())
    .get()
    .join(' ');
  const body = $('body').text().replace(/\s+/gu, ' ').trim();
  const text = `${title} ${headings} ${body}`.replace(/\s+/gu, ' ').trim();
  return { title, headings, text };
}

/** Detects explicit municipal/township body kinds signalled by a URL and HTML title/headings. */
export function detectPageBodyKinds(url: string, html: string): readonly BodyKind[] {
  const detected = new Set<BodyKind>();
  let urlSignal = url.toLowerCase();
  try {
    const parsed = new URL(url);
    urlSignal = `${parsed.hostname}${parsed.pathname}`.toLowerCase();
  } catch {
    // Keep raw lowercase URL when unparseable.
  }

  for (const [kind, pattern] of URL_KIND_PATTERNS) {
    if (pattern.test(urlSignal)) {
      detected.add(kind);
    }
  }

  const { title, headings, text } = extractPageSignals(html);
  const head = `${title} ${headings}`.trim();
  const sample = head !== '' ? head : text.slice(0, 1500);
  for (const [kind, pattern] of TEXT_KIND_PATTERNS) {
    if (pattern.test(sample)) {
      detected.add(kind);
    }
  }

  return [...detected];
}

function pageMentionsPlace(placeName: string, pageText: string, url: string): boolean {
  const core = stripBodyKindWords(placeName);
  if (core.length < 2) return false;
  const hay = pageText.toLowerCase();
  const wordsPattern = core
    .split(/\s+/u)
    .filter((w) => w.length > 0)
    .map(escapeRegExp)
    .join('[\\s\\-]+');
  if (wordsPattern === '') return false;
  if (new RegExp(`\\b${wordsPattern}\\b`, 'iu').test(hay)) return true;
  // Also allow compact host token when body text uses abbreviation alongside full heading.
  const compact = core.replace(/\s+/gu, '');
  try {
    const host = new URL(url).hostname.toLowerCase();
    return compact.length >= 4 && host.includes(compact) && hay.includes(core.split(' ')[0] ?? '');
  } catch {
    return false;
  }
}

function pageMentionsState(state: string, pageText: string, url: string): boolean {
  const code = state.trim().toUpperCase();
  const fullName = STATE_NAMES[code];
  if (fullName === undefined) return false;

  const lowerText = pageText.toLowerCase();
  if (new RegExp(`\\b${escapeRegExp(fullName)}\\b`, 'iu').test(lowerText)) return true;

  // Two-letter postal code must appear in uppercase in address/header context (e.g. `, MI 48822` or `Eagle, MI`).
  if (new RegExp(`(?:,\\s*|\\s)${code}(?:\\s+\\d{5}|\\b)`, 'u').test(pageText)) return true;

  try {
    const host = new URL(url).hostname.toLowerCase();
    const lc = code.toLowerCase();
    if (
      host.endsWith(`.${lc}.us`) ||
      host.endsWith(`.${lc}.gov`) ||
      new RegExp(`${lc}\\.gov$`, 'u').test(host) ||
      host.includes(`.${lc}.`)
    ) {
      return true;
    }
  } catch {
    // Ignore malformed URL.
  }

  return false;
}

export type TwinBodyCheckInput = {
  readonly url: string;
  readonly html: string;
  readonly expectedKind: BodyKind;
  readonly expectedPlaceName: string;
  readonly expectedState: string;
};

export type TwinBodyCheckResult = {
  readonly ok: boolean;
  readonly reason:
    'matched' | 'twin_body_kind_mismatch' | 'missing_place_name' | 'missing_state_name';
  readonly detectedKinds: readonly BodyKind[];
  readonly detail: string;
};

/**
 * Twin-body and geographic identity guard: before a page may name a seat, verifies that:
 * 1. For twin-prone local governments (city, village, town, township, borough), the page's URL
 *    and title/headings do NOT belong to a different twin body kind (e.g. `villageofvernon.org`
 *    cannot name Vernon Township; `centrallaketownshipmi.gov` cannot name Village of Central Lake;
 *    Eagle Township cannot name Village of Eagle).
 * 2. Both the expected place name AND the expected state appear on the page (blocking cross-state
 *    namesake matches).
 */
export function checkTwinBodyPageMatch(input: TwinBodyCheckInput): TwinBodyCheckResult {
  const { text } = extractPageSignals(input.html);
  const detectedKinds = detectPageBodyKinds(input.url, input.html);

  if (TWIN_MUNICIPAL_KINDS.has(input.expectedKind) && detectedKinds.length > 0) {
    const expectedPresent = detectedKinds.includes(input.expectedKind);
    const conflictingKinds = detectedKinds.filter(
      (k) => TWIN_MUNICIPAL_KINDS.has(k) && k !== input.expectedKind,
    );
    if (!expectedPresent && conflictingKinds.length > 0) {
      return {
        ok: false,
        reason: 'twin_body_kind_mismatch',
        detectedKinds,
        detail: `expected ${input.expectedKind} but page signals ${conflictingKinds.join(', ')}`,
      };
    }
  }

  if (!pageMentionsPlace(input.expectedPlaceName, text, input.url)) {
    return {
      ok: false,
      reason: 'missing_place_name',
      detectedKinds,
      detail: `page does not confirm place name "${input.expectedPlaceName}"`,
    };
  }

  if (!pageMentionsState(input.expectedState, text, input.url)) {
    return {
      ok: false,
      reason: 'missing_state_name',
      detectedKinds,
      detail: `page does not confirm state ${input.expectedState}`,
    };
  }

  return {
    ok: true,
    reason: 'matched',
    detectedKinds,
    detail: 'body kind, place name, and state verified',
  };
}

export type SweepSiteCheckResult = {
  readonly passed: boolean;
  readonly canPopulateSeats: boolean;
  readonly failureReason:
    | null
    | 'invalid_url'
    | 'http_error'
    | 'suspicious_domain'
    | 'suspicious_page'
    | 'missing_civic_marker'
    | 'twin_body_kind_mismatch'
    | 'missing_place_name'
    | 'missing_state_name';
  readonly detail: string;
};

/**
 * Mandatory site-check gate for weekly sweep and newly discovered addresses:
 * checks URL validity, HTTP 200, domain-guard (casino/gambling/parked/hijacked), civic markers,
 * and twin-body + place + state verification before any page is permitted to populate seats.
 */
export function evaluateSweepSiteCheck(input: {
  readonly url: string;
  readonly status: number;
  readonly html: string;
  readonly expectedKind: BodyKind;
  readonly expectedPlaceName: string;
  readonly expectedState: string;
}): SweepSiteCheckResult {
  try {
    const parsed = new URL(input.url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        passed: false,
        canPopulateSeats: false,
        failureReason: 'invalid_url',
        detail: 'non-http URL',
      };
    }
  } catch {
    return {
      passed: false,
      canPopulateSeats: false,
      failureReason: 'invalid_url',
      detail: 'malformed URL',
    };
  }

  if (input.status < 200 || input.status >= 300) {
    return {
      passed: false,
      canPopulateSeats: false,
      failureReason: 'http_error',
      detail: `HTTP status ${String(input.status)}`,
    };
  }

  const domainVerdict = classifySuspiciousDomain(input.url);
  if (domainVerdict !== null) {
    return {
      passed: false,
      canPopulateSeats: false,
      failureReason: 'suspicious_domain',
      detail: `${domainVerdict.reason}: ${domainVerdict.detail}`,
    };
  }

  const pageVerdict = classifySuspiciousPage(input.html);
  if (pageVerdict !== null) {
    return {
      passed: false,
      canPopulateSeats: false,
      failureReason: 'suspicious_page',
      detail: `${pageVerdict.reason}: ${pageVerdict.detail}`,
    };
  }

  if (!hasGovernmentWord(input.html)) {
    return {
      passed: false,
      canPopulateSeats: false,
      failureReason: 'missing_civic_marker',
      detail: 'page lacks government or board civic markers',
    };
  }

  const twinCheck = checkTwinBodyPageMatch({
    url: input.url,
    html: input.html,
    expectedKind: input.expectedKind,
    expectedPlaceName: input.expectedPlaceName,
    expectedState: input.expectedState,
  });
  if (!twinCheck.ok) {
    return {
      passed: false,
      canPopulateSeats: false,
      failureReason: twinCheck.reason === 'matched' ? null : twinCheck.reason,
      detail: twinCheck.detail,
    };
  }

  return {
    passed: true,
    canPopulateSeats: true,
    failureReason: null,
    detail: 'site check and twin-body guard passed',
  };
}

// --- 7-shard nightly partitioning ---

export type WeeklySweepTarget = {
  readonly url: string;
  readonly addressClass: AddressSourceClass;
  readonly turn: 1 | 2 | 3;
  readonly unitKey: string | null;
  readonly state: string;
  readonly openSeats: number;
  readonly hostInCode: boolean;
  readonly officeFamily?: OfficeFamily;
  readonly newAddressKind?: NewAddressKind;
  readonly requiresSiteCheck: boolean;
};

/** Deterministic 0..6 nightly shard assignment for a normalized URL (one sweep every 7 nights). */
export function shardIndexForAddress(
  url: string,
  shardCount: number = WEEKLY_SWEEP_SHARD_COUNT,
): number {
  const normalized = url.trim().toLowerCase().replace(/\/+$/u, '');
  const digest = createHash('sha256').update(normalized).digest();
  const n = digest.readUInt32BE(0);
  return n % Math.max(1, Math.floor(shardCount));
}

export type WeeklySweepShardPlan = {
  readonly day: string;
  readonly shard: number;
  readonly shardCount: number;
  readonly totalInput: number;
  readonly excludedStatic: number;
  readonly deferredTurnover: number;
  readonly selected: readonly WeeklySweepTarget[];
};

/**
 * Selects the 1/7th nightly shard of known addresses to sweep on `day`, deduplicating by URL,
 * excluding static results/law/news URLs, deferring early-January turnover states, and ordering
 * Turn 1 (no listed site / single-body rosters) first and county offices & courts last.
 */
export function selectWeeklySweepShard(input: {
  readonly day: string;
  readonly shard: number;
  readonly targets: readonly WeeklySweepTarget[];
  readonly shardCount?: number;
}): WeeklySweepShardPlan {
  const shardCount = Math.max(1, Math.floor(input.shardCount ?? WEEKLY_SWEEP_SHARD_COUNT));
  const shard = ((Math.floor(input.shard) % shardCount) + shardCount) % shardCount;
  let excludedStatic = 0;
  let deferredTurnover = 0;

  const dedup = new Map<string, WeeklySweepTarget>();
  for (const target of input.targets) {
    if (isStaticNonRosterUrl(target.url)) {
      excludedStatic += 1;
      continue;
    }
    if (earlyJanuaryDeferralDate(target.state, input.day) !== null) {
      deferredTurnover += 1;
      continue;
    }
    const key = target.url.trim().toLowerCase().replace(/\/+$/u, '');
    const existing = dedup.get(key);
    if (
      existing === undefined ||
      target.turn < existing.turn ||
      (target.turn === existing.turn && target.openSeats > existing.openSeats)
    ) {
      dedup.set(key, target);
    }
  }

  const selected: WeeklySweepTarget[] = [];
  for (const target of dedup.values()) {
    if (shardIndexForAddress(target.url, shardCount) === shard) {
      selected.push(target);
    }
  }

  selected.sort((a, b) => {
    const aLast = a.officeFamily !== undefined && isCountyOfficeOrCourt(a.officeFamily);
    const bLast = b.officeFamily !== undefined && isCountyOfficeOrCourt(b.officeFamily);
    return (
      Number(aLast) - Number(bLast) ||
      a.turn - b.turn ||
      b.openSeats - a.openSeats ||
      a.url.localeCompare(b.url)
    );
  });

  return {
    day: input.day,
    shard,
    shardCount,
    totalInput: input.targets.length,
    excludedStatic,
    deferredTurnover,
    selected,
  };
}

// --- Change-event diffing & dead-address reporting ---

export const SweepOutcomeKindSchema = z.enum([
  'first_seen',
  'changed',
  'unchanged',
  'dead',
  'site_check_failed',
  'twin_body_rejected',
  'deferred_turnover',
]);
export type SweepOutcomeKind = z.infer<typeof SweepOutcomeKindSchema>;

export const DeadAddressReasonSchema = z.enum([
  'http_404',
  'http_410',
  'http_5xx',
  'dns_failed',
  'timeout',
  'hijacked_or_parked',
  'other',
]);
export type DeadAddressReason = z.infer<typeof DeadAddressReasonSchema>;

export const SweepChangeEventSchema = z.strictObject({
  url: z.string().min(1).max(1000),
  state: StateCodeSchema,
  unitKey: z.string().min(1).max(120).nullable(),
  checkedAt: IsoInstantSchema,
  day: IsoDateSchema,
  outcome: SweepOutcomeKindSchema,
  previousHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .nullable(),
  currentHash: z
    .string()
    .regex(/^[0-9a-f]{64}$/u)
    .nullable(),
  deadReason: DeadAddressReasonSchema.nullable(),
  detail: z.string().max(400),
});
export type SweepChangeEvent = z.infer<typeof SweepChangeEventSchema>;

/** Strips scripts/styles and normalizes whitespace & dynamic copyright/clock noise for text diffing. */
export function normalizeSweepText(html: string): string {
  const $ = load(html);
  $('script, style, noscript, iframe, svg').remove();
  const rawHtml = $('body').html() ?? $.root().html() ?? '';
  const spaced = rawHtml.replace(/<[^>]+>/gu, ' ');
  return load(`<div>${spaced}</div>`)
    .text()
    .replace(/\b(?:last\s+updated|printed\s+on|generated\s+on):?\s+[^\n|]{4,40}/giu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** SHA-256 digest of normalized page text for change-event diffing. */
export function hashSweepText(normalizedText: string): string {
  return createHash('sha256').update(normalizedText).digest('hex');
}

/** Compares a freshly fetched sweep snapshot against its prior digest and emits a change event. */
export function diffSweepSnapshot(input: {
  readonly url: string;
  readonly state: string;
  readonly unitKey: string | null;
  readonly checkedAt: string;
  readonly previousHash: string | null;
  readonly html: string;
  readonly siteCheckPassed?: boolean;
  readonly siteCheckReason?: SweepSiteCheckResult['failureReason'];
  readonly detail?: string;
}): SweepChangeEvent {
  const day = input.checkedAt.slice(0, 10);
  if (input.siteCheckPassed === false) {
    const isTwin =
      input.siteCheckReason === 'twin_body_kind_mismatch' ||
      input.siteCheckReason === 'missing_place_name' ||
      input.siteCheckReason === 'missing_state_name';
    const isHijacked =
      input.siteCheckReason === 'suspicious_domain' || input.siteCheckReason === 'suspicious_page';
    return {
      url: input.url,
      state: input.state,
      unitKey: input.unitKey,
      checkedAt: input.checkedAt,
      day,
      outcome: isTwin ? 'twin_body_rejected' : 'site_check_failed',
      previousHash: input.previousHash,
      currentHash: null,
      deadReason: isHijacked ? 'hijacked_or_parked' : null,
      detail: input.detail ?? input.siteCheckReason ?? 'site check failed',
    };
  }

  const normalized = normalizeSweepText(input.html);
  const currentHash = hashSweepText(normalized);
  const outcome: SweepOutcomeKind =
    input.previousHash === null
      ? 'first_seen'
      : input.previousHash === currentHash
        ? 'unchanged'
        : 'changed';

  return {
    url: input.url,
    state: input.state,
    unitKey: input.unitKey,
    checkedAt: input.checkedAt,
    day,
    outcome,
    previousHash: input.previousHash,
    currentHash,
    deadReason: null,
    detail:
      input.detail ??
      (outcome === 'changed'
        ? 'page text digest changed since prior sweep'
        : outcome === 'first_seen'
          ? 'initial sweep text digest recorded'
          : 'page text digest unchanged'),
  };
}

export type DeadAddressStateSummary = {
  readonly state: string;
  readonly deadCount: number;
  readonly byReason: Readonly<Record<DeadAddressReason, number>>;
  readonly urls: readonly string[];
};

/** Groups dead and hijacked sweep events by state, sorted by dead count descending then state code. */
export function summarizeDeadAddressesByState(
  events: readonly SweepChangeEvent[],
): readonly DeadAddressStateSummary[] {
  const byState = new Map<
    string,
    {
      counts: Record<DeadAddressReason, number>;
      urls: Set<string>;
    }
  >();

  for (const event of events) {
    const isDead =
      event.outcome === 'dead' ||
      (event.outcome === 'site_check_failed' && event.deadReason === 'hijacked_or_parked');
    if (!isDead) continue;
    const reason: DeadAddressReason = event.deadReason ?? 'other';
    let entry = byState.get(event.state);
    if (entry === undefined) {
      entry = {
        counts: {
          http_404: 0,
          http_410: 0,
          http_5xx: 0,
          dns_failed: 0,
          timeout: 0,
          hijacked_or_parked: 0,
          other: 0,
        },
        urls: new Set<string>(),
      };
      byState.set(event.state, entry);
    }
    if (!entry.urls.has(event.url)) {
      entry.urls.add(event.url);
      entry.counts[reason] += 1;
    }
  }

  return [...byState.entries()]
    .map(([state, data]) => ({
      state,
      deadCount: data.urls.size,
      byReason: data.counts,
      urls: [...data.urls].sort(),
    }))
    .sort((a, b) => b.deadCount - a.deadCount || a.state.localeCompare(b.state));
}

/** Formats the dead-addresses-by-state summary into concise plain-text lines for logging/CLI output. */
export function formatDeadAddressesReport(
  summaries: readonly DeadAddressStateSummary[],
): readonly string[] {
  return summaries.map((s) => {
    const parts = (Object.entries(s.byReason) as [DeadAddressReason, number][])
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `${k}=${String(n)}`);
    return `${s.state}: ${String(s.deadCount)} dead (${parts.join(', ')})`;
  });
}

// --- CSV parsers for weekly sweep input tables ---

function parseTurn(raw: string | undefined, fallback: 1 | 2 | 3): 1 | 2 | 3 {
  if (raw === '1') return 1;
  if (raw === '2') return 2;
  if (raw === '3') return 3;
  return fallback;
}

/** Parses `addresses-for-the-weekly-sweep.csv` rows into typed `WeeklySweepTarget` objects. */
export function parseKnownSweepAddressesCsv(csvText: string): readonly WeeklySweepTarget[] {
  const records = parseCsv(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as readonly Record<string, string>[];

  const out: WeeklySweepTarget[] = [];
  for (const row of records) {
    const url = (row['address'] ?? '').trim();
    const state = (row['state'] ?? '').trim().toUpperCase();
    if (url === '' || !StateCodeSchema.safeParse(state).success) continue;
    const rawClass = (row['class'] ?? 'other').trim().toLowerCase();
    const addressClass: AddressSourceClass =
      rawClass === 'own' || rawClass === 'list' || rawClass === 'vendor' ? rawClass : 'other';
    const unitKeyRaw = (row['unit_key'] ?? '').trim();
    const openSeatsParsed = Number.parseInt(row['open_seats'] ?? '0', 10);
    const hostInCode = (row['host_in_code'] ?? '').trim().toLowerCase() === 'host';
    out.push({
      url,
      addressClass,
      turn: parseTurn(row['turn'], hostInCode ? 2 : 1),
      unitKey: unitKeyRaw !== '' ? unitKeyRaw : null,
      state,
      openSeats: Number.isFinite(openSeatsParsed) && openSeatsParsed >= 0 ? openSeatsParsed : 0,
      hostInCode,
      requiresSiteCheck: !hostInCode,
    });
  }
  return out;
}

/** Parses `new-addresses-for-the-weekly-sweep.csv` (newly discovered addresses requiring site check). */
export function parseNewSweepAddressesCsv(csvText: string): readonly WeeklySweepTarget[] {
  const records = parseCsv(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as readonly Record<string, string>[];

  const out: WeeklySweepTarget[] = [];
  for (const row of records) {
    const url = (row['address'] ?? '').trim();
    const state = (row['state'] ?? '').trim().toUpperCase();
    if (url === '' || !StateCodeSchema.safeParse(state).success) continue;
    const rawKind = (row['kind'] ?? '').trim().toLowerCase();
    const newAddressKind: NewAddressKind =
      rawKind === 'roster page of one body'
        ? 'roster page of one body'
        : rawKind === 'board or meeting page'
          ? 'board or meeting page'
          : 'home page';
    const unitKeyRaw = (row['unit_key'] ?? '').trim();
    out.push({
      url,
      addressClass: 'new_discovery',
      turn: parseTurn(
        row['turn'],
        newAddressKind === 'roster page of one body'
          ? 1
          : newAddressKind === 'board or meeting page'
            ? 2
            : 3,
      ),
      unitKey: unitKeyRaw !== '' ? unitKeyRaw : null,
      state,
      openSeats: 0,
      hostInCode: false,
      newAddressKind,
      requiresSiteCheck: true,
    });
  }
  return out;
}

/**
 * Converts the committed address-only held discovery registries (`data/discovered/*.json` —
 * held boards, council minutes, county local-vote papers & multi-board directories, other-lane
 * URLs, and optional newspaper RSS feeds) into deduplicated `WeeklySweepTarget` rows so all five
 * registries actively feed weekly discovery and monitoring.
 */
export function heldDiscoverySweepTargets(
  options: {
    readonly state?: string;
    readonly includeRssFeeds?: boolean;
    readonly includeCivicWebPortals?: boolean;
    readonly index?: HeldDiscoveriesIndex;
  } = {},
): readonly WeeklySweepTarget[] {
  const index = options.index ?? loadHeldDiscoveriesSync();
  const stateFilter = options.state?.trim().toUpperCase();
  const out: WeeklySweepTarget[] = [];
  const seenUrls = new Set<string>();

  const push = (target: WeeklySweepTarget) => {
    if (stateFilter !== undefined && target.state !== stateFilter) return;
    if (seenUrls.has(target.url)) return;
    seenUrls.add(target.url);
    out.push(target);
  };

  for (const entry of index.heldBoards.entries) {
    push({
      url: entry.url,
      addressClass: 'own',
      turn: 1,
      unitKey: entry.unit_key ?? null,
      state: entry.state,
      openSeats: entry.seats_open ?? 0,
      hostInCode: false,
      requiresSiteCheck: true,
    });
  }

  for (const watch of buildSingleBoardWatchQueue({
    ...(stateFilter !== undefined ? { state: stateFilter } : {}),
    index,
  })) {
    push({
      url: watch.entry.url,
      addressClass: watch.entry.address_status === 'held_address' ? 'own' : 'new_discovery',
      turn: watch.priority,
      unitKey: watch.entry.unit_key,
      state: watch.entry.state,
      openSeats: watch.entry.seats_in_table ?? 0,
      hostInCode: false,
      newAddressKind:
        watch.entry.page_kind === 'minutes_or_agenda'
          ? 'board or meeting page'
          : 'roster page of one body',
      requiresSiteCheck: true,
    });
  }

  for (const entry of index.councilMinutes.entries) {
    push({
      url: entry.url,
      addressClass: 'own',
      turn: 2,
      unitKey: entry.unit_key,
      state: entry.state,
      openSeats: 0,
      hostInCode: false,
      newAddressKind: 'board or meeting page',
      requiresSiteCheck: true,
    });
  }

  const countyPaperStates =
    stateFilter !== undefined
      ? [stateFilter]
      : [
          ...new Set([
            ...index.countyPapers.county_papers.map((p) => p.state),
            ...index.countyPapers.multi_board_directories.map((d) => d.state),
          ]),
        ].sort();
  for (const st of countyPaperStates) {
    const { countyPapers, multiBoardDirectories } = countyPapersForState(st, index);
    for (const paper of countyPapers) {
      push({
        url: paper.url,
        addressClass: 'list',
        turn: 2,
        unitKey: null,
        state: paper.state,
        openSeats: paper.open_seats_reached ?? 0,
        hostInCode: false,
        requiresSiteCheck: true,
      });
    }
    for (const dir of multiBoardDirectories) {
      push({
        url: dir.url,
        addressClass: 'list',
        turn: 1,
        unitKey: null,
        state: dir.state,
        openSeats: dir.seats_covered ?? 0,
        hostInCode: false,
        requiresSiteCheck: true,
      });
    }
  }

  for (const entry of index.otherLanes.entries) {
    push({
      url: entry.url,
      addressClass: 'other',
      turn: 3,
      unitKey: /^census:\d{6}$/u.test(entry.unit_key) ? entry.unit_key : null,
      state: entry.state,
      openSeats: 0,
      hostInCode: false,
      requiresSiteCheck: true,
    });
  }

  if (options.includeRssFeeds === true) {
    const feeds =
      stateFilter !== undefined
        ? vacancyRssFeedsForState(stateFilter, index, false)
        : index.vacancyRssFeeds.feeds;
    for (const feed of feeds) {
      const feedState = stateFilter ?? feed.states[0];
      if (feedState === undefined) continue;
      push({
        url: feed.feed_url,
        addressClass: 'other',
        turn: 3,
        unitKey: null,
        state: feedState,
        openSeats: 0,
        hostInCode: false,
        requiresSiteCheck: false,
      });
    }
  }

  if (options.includeCivicWebPortals === true) {
    for (const portal of loadDiscoveredCivicWebHostsSync()) {
      if (portal.state === null) continue;
      push({
        url: portal.meetingTypeListUrl,
        addressClass: 'vendor',
        turn: 2,
        unitKey: null,
        state: portal.state,
        openSeats: 0,
        hostInCode: false,
        newAddressKind: 'board or meeting page',
        requiresSiteCheck: true,
      });
    }
  }

  return out;
}

/** Async loader variant that reads all held-discovery JSON registries and builds sweep targets. */
export async function loadHeldDiscoverySweepTargets(
  options: {
    readonly state?: string;
    readonly includeRssFeeds?: boolean;
    readonly dir?: string;
  } = {},
): Promise<readonly WeeklySweepTarget[]> {
  const index = await loadHeldDiscoveries(options.dir);
  return heldDiscoverySweepTargets({
    ...(options.state !== undefined ? { state: options.state } : {}),
    ...(options.includeRssFeeds !== undefined ? { includeRssFeeds: options.includeRssFeeds } : {}),
    index,
  });
}

/**
 * Pre-search gate: splits candidate unit keys or office slugs into those blocked by an unread
 * free held address (`held`) vs those cleared for paid search (`allowed`).
 */
export function filterPaidSearchByHeldAddresses(
  keys: readonly string[],
  readUrlsOrKeys?: ReadonlySet<string>,
  index: HeldDiscoveriesIndex = loadHeldDiscoveriesSync(),
): { readonly allowed: readonly string[]; readonly held: readonly string[] } {
  const allowed: string[] = [];
  const held: string[] = [];
  for (const key of keys) {
    if (hasUnreadHeldAddress(key, readUrlsOrKeys, index)) {
      held.push(key);
    } else {
      allowed.push(key);
    }
  }
  return { allowed, held };
}

/**
 * Runs the permanent self-updating engine dispatch planner against `data/turnover-windows.yaml`
 * for the weekly/daily sweep ops path.
 */
export function planWeeklySweepEngineDispatch(input: {
  readonly watches: readonly OfficeSpineWatch[];
  readonly siteHealth?: SiteHealthSnapshot | null;
  readonly today: string;
  readonly turnoverWindows?: TurnoverWindowsFile;
}): DailyEngineDispatchPlan {
  const windows: TurnoverWindowsFile = input.turnoverWindows ??
    loadTurnoverWindowsSync() ?? {
      schema_version: 1,
      verification_offsets_days: [...DEFAULT_POST_TURNOVER_OFFSETS_DAYS],
      windows: [],
    };
  return planDailyEngineDispatch(input.watches, input.siteHealth ?? null, windows, input.today);
}

/**
 * Plans and runs the free local-newspaper RSS vacancy monitor (including optional one-time
 * feed probing for newly discovered newspaper hosts) with non-blocking error isolation.
 */
export async function runWeeklySweepVacancyRss(opts: {
  readonly state?: string;
  readonly fetchFn: FeedFetcher;
  readonly sinceDate?: string;
  readonly probeUntestedHosts?: boolean;
  readonly maxProbes?: number;
  readonly index?: HeldDiscoveriesIndex;
}): Promise<{
  readonly report: VacancyRssMonitorReport;
  readonly probes: readonly FeedProbeVerdict[];
  readonly totalNewspapers: number;
}> {
  const inventory = loadVacancyMonitorInventory({
    ...(opts.state !== undefined ? { state: opts.state } : {}),
    ...(opts.index !== undefined ? { index: opts.index } : {}),
  });
  const report = await runVacancyRssMonitor(inventory.workingFeeds, opts.fetchFn, {
    ...(opts.sinceDate !== undefined ? { sinceDate: opts.sinceDate } : {}),
  });
  const probes: FeedProbeVerdict[] = [];
  if (opts.probeUntestedHosts === true) {
    const cap = opts.maxProbes ?? 50;
    for (const candidate of inventory.candidateHostsToProbe.slice(0, cap)) {
      probes.push(await probeNewspaperFeed(candidate.host, opts.fetchFn));
    }
  }
  return { report, probes, totalNewspapers: inventory.totalNewspapers };
}

/**
 * Plans the post-turnover/election county document-center walks across held county sites due on `today`.
 */
export function planCountyDocCenterWalks(opts: {
  readonly today: string;
  readonly state?: string;
  readonly lastWalkedByHost?: ReadonlyMap<string, string>;
  readonly index?: HeldDiscoveriesIndex;
}): {
  readonly totalHeldSites: number;
  readonly dueSites: readonly HeldCountySite[];
  readonly revizeDirectoryLeads: readonly RevizeDirectoryLead[];
} {
  const sites = collectHeldCountySites({
    ...(opts.state !== undefined ? { state: opts.state } : {}),
    ...(opts.index !== undefined ? { heldIndex: opts.index } : {}),
  });
  const dueSites = sites.filter(
    (site) =>
      isCountyDocCenterWalkDue(opts.today, opts.lastWalkedByHost?.get(site.host) ?? null).due,
  );
  const revizeSlice = selectRotatingRevizeDirectoryLeads({
    today: opts.today,
    ...(opts.state !== undefined ? { state: opts.state } : {}),
  });
  return {
    totalHeldSites: sites.length,
    dueSites,
    revizeDirectoryLeads: revizeSlice.leads,
  };
}

/** Runs the due county document-center walks with non-blocking error isolation. */
export async function executeCountyDocCenterWalks(opts: {
  readonly today: string;
  readonly state?: string;
  readonly fetchFn: CountyDocFetcher;
  readonly previousSnapshots?: ReadonlyMap<string, CountyDocCenterSnapshot>;
  readonly index?: HeldDiscoveriesIndex;
}): Promise<readonly CountyDocWalkOutcome[]> {
  const lastWalkedByHost = new Map<string, string>();
  if (opts.previousSnapshots !== undefined) {
    for (const [host, snap] of opts.previousSnapshots.entries()) {
      lastWalkedByHost.set(host, snap.walkedOn);
    }
  }
  const plan = planCountyDocCenterWalks({
    today: opts.today,
    ...(opts.state !== undefined ? { state: opts.state } : {}),
    lastWalkedByHost,
    ...(opts.index !== undefined ? { index: opts.index } : {}),
  });
  return walkCountyDocCenters(plan.dueSites, opts.fetchFn, {
    today: opts.today,
    ...(opts.previousSnapshots !== undefined ? { previousSnapshots: opts.previousSnapshots } : {}),
  });
}

/** Routes all other-lane official URLs into their respective free pipeline lanes. */
export function planOtherLaneFreeRoutes(
  opts: {
    readonly state?: string;
    readonly index?: HeldDiscoveriesIndex;
  } = {},
): RoutedOtherLanesByDestination {
  return routeOtherLaneUrls(opts);
}
