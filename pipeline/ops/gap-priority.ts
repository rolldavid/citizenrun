// Auto-prioritized daily gap-closure action queue for self-improving collection operations.
// Pure and deterministic: emits only state codes, office type IDs, source IDs, hostnames,
// diagnostic tokens, and aggregate counts — never person names, office slugs, unit keys, or URLs.
import { looksPersonal } from '@citizenrun/shared';

export type ShadowingKind = 'terms_unread_shadowing' | 'browser_mode_shadowing';

/** Minimal source register row shape needed by the shadowed-host detector. */
export type ShadowSourceEntry = {
  readonly id: string;
  readonly kind: string;
  readonly url: string;
  readonly hosts?: readonly string[] | undefined;
  readonly mode?: string | undefined;
  readonly mode_reason?: string | null | undefined;
  readonly terms_read_on: string | null;
  readonly forbidden?: boolean | undefined;
  readonly link_only?: boolean | undefined;
  readonly state?: string | null | undefined;
};

export type ShadowedHostAlert = {
  readonly host: string;
  readonly kinds: readonly ShadowingKind[];
  readonly shadowingSourceIds: readonly string[];
  readonly reviewedSourceIds: readonly string[];
  readonly states: readonly string[];
  readonly severityScore: number;
  readonly recommendation: string;
};

export type OfficeGapClusterInput = {
  readonly state: string;
  readonly officeTypeId: string;
  readonly totalOffices: number;
  readonly withCurrentHolder: number;
  readonly missingCurrentHolders?: number;
  readonly hasReader?: boolean;
};

export type RankedOfficeGapCluster = {
  readonly state: string;
  readonly officeTypeId: string;
  readonly totalOffices: number;
  readonly withCurrentHolder: number;
  readonly missingCurrentHolders: number;
  readonly coverageRatio: number;
  readonly distanceToGate: number;
  readonly neededForGate: number;
  readonly hasReader: boolean;
  readonly isPartyOffice: boolean;
  readonly roiScore: number;
};

export type AdapterRunPoint = {
  readonly runDay: string;
  readonly rowsExtracted: number;
  readonly parserMisses?: number;
};

export type AdapterYieldInput = {
  readonly targetId: string;
  readonly targetKind: 'adapter' | 'host' | 'parser' | 'method';
  readonly state?: string | null;
  readonly runs?: readonly AdapterRunPoint[];
  readonly consecutiveZeroYield?: number;
  readonly parserMisses?: number;
  readonly priorPositiveRuns?: number;
};

export type ZeroYieldAlertKind =
  'selector_drift' | 'persistent_zero_yield' | 'recurring_parser_miss';

export type RecurringZeroYieldAlert = {
  readonly targetId: string;
  readonly targetKind: 'adapter' | 'host' | 'parser' | 'method';
  readonly state: string | null;
  readonly alertKind: ZeroYieldAlertKind;
  readonly consecutiveZeroYield: number;
  readonly consecutiveMissRuns: number;
  readonly totalParserMisses: number;
  readonly hadPriorYield: boolean;
  readonly severityScore: number;
  readonly recommendation: string;
};

export type PriorityActionCategory = 'shadowed_host' | 'office_gap_cluster' | 'zero_yield_drift';

export type PriorityAction = {
  readonly rank: number;
  readonly category: PriorityActionCategory;
  readonly score: number;
  readonly state: string | null;
  readonly target: string;
  readonly summary: string;
  readonly recommendedAction: string;
};

export type GapPriorityOptions = {
  /** Coverage gate target ratio; defaults to 0.95 (95%). */
  readonly targetCoverage?: number;
  /** Number of top `(state, office_type_id)` clusters returned; defaults to 20. */
  readonly topClusters?: number;
  /** Consecutive 0-row runs required to flag zero-yield drift; defaults to 2. */
  readonly minConsecutiveZeroYield?: number;
  /** Consecutive runs with parser misses required to flag recurring misses; defaults to 2. */
  readonly minConsecutiveMissRuns?: number;
  /** Total parser misses required alongside consecutive miss runs; defaults to 5. */
  readonly minParserMisses?: number;
  /** Maximum unified actions returned; defaults to 30. */
  readonly maxActions?: number;
  /** When true, excludes party-committee office types from ranked clusters. */
  readonly excludePartyOffices?: boolean;
};

export type GapPriorityInput = {
  readonly sources?: readonly ShadowSourceEntry[];
  readonly officeClusters?: readonly OfficeGapClusterInput[];
  readonly adapterYields?: readonly AdapterYieldInput[];
  readonly options?: GapPriorityOptions;
};

export type GapPriorityQueue = {
  readonly targetCoverage: number;
  readonly shadowedHosts: readonly ShadowedHostAlert[];
  readonly topOfficeClusters: readonly RankedOfficeGapCluster[];
  readonly zeroYieldAlerts: readonly RecurringZeroYieldAlert[];
  readonly actions: readonly PriorityAction[];
  readonly summary: {
    readonly shadowedHostCount: number;
    readonly subGateClusterCount: number;
    readonly totalMissingHolders: number;
    readonly zeroYieldAlertCount: number;
    readonly selectorDriftCount: number;
  };
};

export type UnmappedResultContest = {
  readonly state: string;
  readonly contestName: string;
  readonly electionDate?: string | null;
};

export type UnmappedResultPatternSummary = {
  readonly state: string;
  readonly pattern: string;
  readonly count: number;
  readonly uniqueContests: number;
  readonly electionDates: readonly string[];
  readonly sampleContests: readonly string[];
  readonly roiScore: number;
  readonly recommendation: string;
};

export type MethodYieldStatInput = {
  readonly method: string;
  readonly verifiedReceipts: number;
  readonly requests: number;
  readonly zeroYieldRoutes: number;
  readonly totalRoutes?: number;
  readonly state?: string | null;
};

export type MethodYieldStatus = 'high_roi' | 'healthy' | 'high_zero_yield_drift' | 'zero_yield';

export type RankedMethodYieldRoi = {
  readonly method: string;
  readonly state: string | null;
  readonly verifiedReceipts: number;
  readonly requests: number;
  readonly zeroYieldRoutes: number;
  readonly totalRoutes: number;
  readonly verifiedYieldPerRequest: number;
  readonly zeroYieldShare: number;
  readonly highZeroYieldDrift: boolean;
  readonly status: MethodYieldStatus;
  readonly roiScore: number;
  readonly recommendation: string;
};

export const DEFAULT_COVERAGE_GATE = 0.95;
export const DEFAULT_TOP_CLUSTERS = 20;
export const DEFAULT_UNMAPPED_PATTERN_LIMIT = 20;
export const HIGH_ZERO_YIELD_DRIFT_THRESHOLD = 0.5;

const STATE_CODE = /^[A-Z]{2}$/u;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const LABELED_SEAT_NUMBER =
  /\b(District|Dist\.?|Ward|Precinct|Pct\.?|Division|Div\.?|Circuit|Department|Dept\.?|Seat|Position|Pos\.?|Place|Post|Zone|Area|Group|Subdistrict|Subcircuit|Trustee\s+Area|Supervisory\s+District|Judicial\s+District|Council\s+District|Commissioner\s+District|Magisterial\s+District)\s*(?:#|No\.?\s*)?(?:\d+[A-Za-z]?)\b/giu;
const LABELED_SEAT_ROMAN =
  /\b(District|Division|Circuit|Ward|Seat|Place|Post|Zone|Area|Department|Dept\.?|Precinct)\s+(?:X{0,2}(?:IX|IV|V?I{1,3}))\b/gu;
const LABELED_SEAT_LETTER =
  /\b(District|Ward|Division|Seat|Position|Place|Post|Zone|Area|Group|Department|Dept\.?)\s+([A-Z])\b/gu;
const ORDINAL_NUMBER = /\b\d+(?:st|nd|rd|th)\b/giu;
const HASH_OR_NO_NUMBER = /(?:#|\bNo\.?\s*)\d+\b/giu;
const STANDALONE_SMALL_NUMBER = /\b\d{1,3}\b(?!\s*-?\s*(?:year|yr|month|mo)s?\b)/giu;
const PARTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-precinct-committee',
  'party-committee',
]);

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function hostsOfEntry(entry: ShadowSourceEntry): readonly string[] {
  if (entry.hosts !== undefined && entry.hosts.length > 0) {
    return [...new Set(entry.hosts.map((h) => h.toLowerCase().trim()).filter(Boolean))];
  }
  try {
    return [new URL(entry.url).hostname.toLowerCase()];
  } catch {
    return [];
  }
}

function isHardBlockedEntry(entry: ShadowSourceEntry): boolean {
  return (
    entry.forbidden === true ||
    entry.link_only === true ||
    entry.mode === 'manual' ||
    entry.mode_reason === 'terms_forbid'
  );
}

/**
 * Scans source register entries sharing a host to detect:
 * 1. `terms_unread_shadowing`: an unread provisional `browser` entry (`terms_read_on: null`)
 *    sharing a host with an explicitly reviewed entry (`terms_read_on` set).
 * 2. `browser_mode_shadowing`: a `crawl_host` entry with `mode: browser` or `browser-local`
 *    sharing a host with a reviewed plain-HTTP (`mode: http`) entry.
 * Hosts with a host-wide compliance block (`forbidden`, `link_only`, or `crawl_host` `manual` /
 * `terms_forbid`) are skipped so safety blocks are never flagged for weakening.
 */
export function detectShadowedHosts(
  sources: readonly ShadowSourceEntry[],
): readonly ShadowedHostAlert[] {
  const byHost = new Map<string, ShadowSourceEntry[]>();
  for (const entry of sources) {
    for (const host of hostsOfEntry(entry)) {
      const list = byHost.get(host) ?? [];
      list.push(entry);
      byHost.set(host, list);
    }
  }

  const alerts: ShadowedHostAlert[] = [];
  for (const [host, entries] of byHost.entries()) {
    if (entries.length < 2) continue;

    // Never flag hosts carrying a host-wide compliance hard block.
    const hasHostWideHardBlock = entries.some(
      (entry) =>
        entry.forbidden === true ||
        entry.link_only === true ||
        (entry.kind === 'crawl_host' &&
          (entry.mode === 'manual' || entry.mode_reason === 'terms_forbid')),
    );
    if (hasHostWideHardBlock) continue;

    const reviewedEntries = entries.filter(
      (entry) => !isHardBlockedEntry(entry) && entry.terms_read_on !== null,
    );
    if (reviewedEntries.length === 0) continue;

    const reviewedHttpEntries = reviewedEntries.filter(
      (entry) => (entry.mode ?? 'http') === 'http' && (entry.mode_reason ?? null) === null,
    );
    const unreadBrowserEntries = entries.filter(
      (entry) =>
        !isHardBlockedEntry(entry) && entry.mode === 'browser' && entry.terms_read_on === null,
    );
    const browserCrawlHostEntries = entries.filter(
      (entry) =>
        !isHardBlockedEntry(entry) &&
        entry.kind === 'crawl_host' &&
        (entry.mode === 'browser' || entry.mode === 'browser-local'),
    );

    const kinds: ShadowingKind[] = [];
    const shadowingIds = new Set<string>();
    const reviewedIds = new Set<string>();

    if (unreadBrowserEntries.length > 0 && reviewedEntries.length > 0) {
      kinds.push('terms_unread_shadowing');
      for (const e of unreadBrowserEntries) shadowingIds.add(e.id);
      for (const e of reviewedEntries) reviewedIds.add(e.id);
    }
    if (browserCrawlHostEntries.length > 0 && reviewedHttpEntries.length > 0) {
      kinds.push('browser_mode_shadowing');
      for (const e of browserCrawlHostEntries) shadowingIds.add(e.id);
      for (const e of reviewedHttpEntries) reviewedIds.add(e.id);
    }
    if (kinds.length === 0) continue;

    const states = [
      ...new Set(
        entries
          .map((e) => e.state ?? null)
          .filter((s): s is string => s !== null && STATE_CODE.test(s)),
      ),
    ].sort(byteOrder);

    const shadowingSourceIds = [...shadowingIds].sort(byteOrder);
    const reviewedSourceIds = [...reviewedIds].sort(byteOrder);
    const baseSeverity =
      kinds.length === 2 ? 100 : kinds.includes('browser_mode_shadowing') ? 65 : 45;
    const severityScore =
      baseSeverity + reviewedSourceIds.length * 10 + shadowingSourceIds.length * 5;

    const recommendation =
      kinds.length === 2
        ? 'Audit provisional unread browser crawl_host against reviewed plain-HTTP entries; confirm path-specific mode and terms_read_on'
        : kinds.includes('browser_mode_shadowing')
          ? 'Verify path-specific plain-HTTP routing so browser crawl_host does not force needs_browser on working HTTP adapters'
          : 'Review terms_read_on on provisional browser entry sharing host with reviewed sources';

    alerts.push({
      host,
      kinds,
      shadowingSourceIds,
      reviewedSourceIds,
      states,
      severityScore,
      recommendation,
    });
  }

  return alerts.sort(
    (a, b) =>
      b.severityScore - a.severityScore ||
      b.reviewedSourceIds.length - a.reviewedSourceIds.length ||
      byteOrder(a.host, b.host),
  );
}

/**
 * Ranks `(state, office_type_id)` clusters by `missingCurrentHolders` weighted by distance to the
 * 95% coverage gate so daily ops and builders always see the highest-ROI targets first.
 */
export function rankOfficeGapClusters(
  clusters: readonly OfficeGapClusterInput[],
  options: Pick<GapPriorityOptions, 'targetCoverage' | 'topClusters' | 'excludePartyOffices'> = {},
): readonly RankedOfficeGapCluster[] {
  const targetCoverage = options.targetCoverage ?? DEFAULT_COVERAGE_GATE;
  const topClusters = options.topClusters ?? DEFAULT_TOP_CLUSTERS;
  const excludeParty = options.excludePartyOffices ?? false;

  const merged = new Map<
    string,
    {
      state: string;
      officeTypeId: string;
      totalOffices: number;
      withCurrentHolder: number;
      missingCurrentHolders: number;
      hasReader: boolean;
    }
  >();

  for (const row of clusters) {
    const state = row.state.trim().toUpperCase();
    const officeTypeId = row.officeTypeId.trim();
    if (!STATE_CODE.test(state) || officeTypeId === '' || row.totalOffices <= 0) continue;
    if (excludeParty && PARTY_OFFICE_TYPES.has(officeTypeId)) continue;

    const withHolder = Math.max(0, Math.min(row.totalOffices, Math.round(row.withCurrentHolder)));
    const missing = Math.max(
      0,
      Math.round(row.missingCurrentHolders ?? row.totalOffices - withHolder),
    );
    const key = `${state}::${officeTypeId}`;
    const existing = merged.get(key);
    if (existing === undefined) {
      merged.set(key, {
        state,
        officeTypeId,
        totalOffices: Math.round(row.totalOffices),
        withCurrentHolder: withHolder,
        missingCurrentHolders: missing,
        hasReader: row.hasReader === true,
      });
    } else {
      existing.totalOffices += Math.round(row.totalOffices);
      existing.withCurrentHolder += withHolder;
      existing.missingCurrentHolders += missing;
      existing.hasReader = existing.hasReader || row.hasReader === true;
    }
  }

  const ranked: RankedOfficeGapCluster[] = [];
  for (const item of merged.values()) {
    if (item.missingCurrentHolders <= 0 || item.totalOffices <= 0) continue;
    const coverageRatio = round4(Math.min(1, item.withCurrentHolder / item.totalOffices));
    const distanceToGate = round4(Math.max(0, targetCoverage - coverageRatio));
    const neededForGate = Math.max(
      0,
      Math.ceil(item.totalOffices * targetCoverage) - item.withCurrentHolder,
    );
    const readerMultiplier = item.hasReader ? 1.1 : 1.0;
    const roiScore =
      distanceToGate > 0
        ? round2(item.missingCurrentHolders * distanceToGate * readerMultiplier)
        : 0;

    ranked.push({
      state: item.state,
      officeTypeId: item.officeTypeId,
      totalOffices: item.totalOffices,
      withCurrentHolder: item.withCurrentHolder,
      missingCurrentHolders: item.missingCurrentHolders,
      coverageRatio,
      distanceToGate,
      neededForGate,
      hasReader: item.hasReader,
      isPartyOffice: PARTY_OFFICE_TYPES.has(item.officeTypeId),
      roiScore,
    });
  }

  return ranked
    .sort(
      (a, b) =>
        b.roiScore - a.roiScore ||
        b.neededForGate - a.neededForGate ||
        b.missingCurrentHolders - a.missingCurrentHolders ||
        byteOrder(a.state, b.state) ||
        byteOrder(a.officeTypeId, b.officeTypeId),
    )
    .slice(0, topClusters);
}

/**
 * Flags adapters, hosts, parsers, or methods returning 0 rows across consecutive runs (selector
 * drift or broken endpoints) or accumulating recurring parser misses across consecutive runs.
 */
export function detectRecurringZeroYield(
  inputs: readonly AdapterYieldInput[],
  options: Pick<
    GapPriorityOptions,
    'minConsecutiveZeroYield' | 'minConsecutiveMissRuns' | 'minParserMisses'
  > = {},
): readonly RecurringZeroYieldAlert[] {
  const minZeroStreak = options.minConsecutiveZeroYield ?? 2;
  const minMissStreak = options.minConsecutiveMissRuns ?? 2;
  const minMisses = options.minParserMisses ?? 5;

  const alerts: RecurringZeroYieldAlert[] = [];
  for (const input of inputs) {
    const targetId = input.targetId.trim();
    if (targetId === '') continue;

    let consecutiveZeroYield = Math.max(0, Math.round(input.consecutiveZeroYield ?? 0));
    let consecutiveMissRuns = 0;
    let totalParserMisses = Math.max(0, Math.round(input.parserMisses ?? 0));
    let hadPriorYield = (input.priorPositiveRuns ?? 0) > 0;

    if (input.runs !== undefined && input.runs.length > 0) {
      const sorted = [...input.runs].sort((a, b) => byteOrder(a.runDay, b.runDay));
      let zeroStreak = 0;
      for (let i = sorted.length - 1; i >= 0; i -= 1) {
        if ((sorted[i]?.rowsExtracted ?? 0) === 0) {
          zeroStreak += 1;
        } else {
          break;
        }
      }
      consecutiveZeroYield = Math.max(consecutiveZeroYield, zeroStreak);
      hadPriorYield = hadPriorYield || sorted.some((run) => run.rowsExtracted > 0);

      let missStreak = 0;
      let missSum = 0;
      for (let i = sorted.length - 1; i >= 0; i -= 1) {
        const misses = Math.max(0, Math.round(sorted[i]?.parserMisses ?? 0));
        missSum += misses;
        if (misses > 0) {
          missStreak += 1;
        } else {
          break;
        }
      }
      consecutiveMissRuns = missStreak;
      totalParserMisses = Math.max(totalParserMisses, missSum);
    } else if (totalParserMisses >= minMisses && consecutiveZeroYield >= minMissStreak) {
      consecutiveMissRuns = consecutiveZeroYield;
    }

    let alertKind: ZeroYieldAlertKind | null = null;
    if (consecutiveZeroYield >= minZeroStreak) {
      alertKind = hadPriorYield ? 'selector_drift' : 'persistent_zero_yield';
    } else if (consecutiveMissRuns >= minMissStreak && totalParserMisses >= minMisses) {
      alertKind = 'recurring_parser_miss';
    }
    if (alertKind === null) continue;

    const severityScore =
      alertKind === 'selector_drift'
        ? 85 + consecutiveZeroYield * 15 + Math.min(totalParserMisses, 50)
        : alertKind === 'persistent_zero_yield'
          ? 55 + consecutiveZeroYield * 10 + Math.min(totalParserMisses, 50)
          : 35 + consecutiveMissRuns * 8 + Math.min(totalParserMisses, 50);

    const recommendation =
      alertKind === 'selector_drift'
        ? 'Inspect HTML structure for selector drift; adapter previously yielded rows and now returns 0 consecutively'
        : alertKind === 'persistent_zero_yield'
          ? 'Verify source URL, fetch mode, and parser family; target has returned 0 rows across consecutive runs'
          : 'Inspect parser skip counters and update card/table extraction patterns to recover missed rows';

    const state =
      input.state !== undefined && input.state !== null && STATE_CODE.test(input.state)
        ? input.state
        : null;

    alerts.push({
      targetId,
      targetKind: input.targetKind,
      state,
      alertKind,
      consecutiveZeroYield,
      consecutiveMissRuns,
      totalParserMisses,
      hadPriorYield,
      severityScore,
      recommendation,
    });
  }

  return alerts.sort(
    (a, b) =>
      b.severityScore - a.severityScore ||
      b.consecutiveZeroYield - a.consecutiveZeroYield ||
      b.totalParserMisses - a.totalParserMisses ||
      byteOrder(a.targetId, b.targetId),
  );
}

/**
 * Converts per-state collection plan `withHolder` trend metrics into `OfficeGapClusterInput` rows
 * for read-only daily ops integration.
 */
export function officeClustersFromPlanMetrics(
  state: string,
  metrics: readonly {
    readonly type: string;
    readonly field: string;
    readonly n: number;
    readonly observed: number;
  }[],
  typesWithReader?: ReadonlySet<string>,
): readonly OfficeGapClusterInput[] {
  const out: OfficeGapClusterInput[] = [];
  for (const m of metrics) {
    if (m.field !== 'withHolder' || m.n <= 0) continue;
    out.push({
      state,
      officeTypeId: m.type,
      totalOffices: m.n,
      withCurrentHolder: m.observed,
      hasReader: typesWithReader?.has(m.type) ?? false,
    });
  }
  return out;
}

/**
 * Converts demoted/decaying learning methods into `AdapterYieldInput` rows for daily ops alerts.
 */
export function yieldInputsFromDemotedMethods(
  demotedMethods: readonly {
    readonly state: string;
    readonly method: string;
    readonly consecutiveZeroYield: number;
    readonly verified: number;
  }[],
): readonly AdapterYieldInput[] {
  return demotedMethods.map((m) => ({
    targetId: `${m.state}:${m.method}`,
    targetKind: 'method' as const,
    state: m.state,
    consecutiveZeroYield: m.consecutiveZeroYield,
    priorPositiveRuns: m.verified,
  }));
}

/**
 * Builds the unified daily self-improvement action queue from shadowed-host detection,
 * distance-to-95%-gate office cluster ranking, and recurring zero-yield/parser-miss drift alerts.
 */
export function buildGapPriorityQueue(input: GapPriorityInput): GapPriorityQueue {
  const opts = input.options ?? {};
  const targetCoverage = opts.targetCoverage ?? DEFAULT_COVERAGE_GATE;
  const maxActions = opts.maxActions ?? 30;

  const shadowedHosts = detectShadowedHosts(input.sources ?? []);
  const topOfficeClusters = rankOfficeGapClusters(input.officeClusters ?? [], opts);
  const zeroYieldAlerts = detectRecurringZeroYield(input.adapterYields ?? [], opts);

  type UnrankedAction = Omit<PriorityAction, 'rank'>;
  const combined: UnrankedAction[] = [];

  for (const sh of shadowedHosts) {
    combined.push({
      category: 'shadowed_host',
      score: round2(sh.severityScore),
      state: sh.states.length === 1 ? (sh.states[0] ?? null) : null,
      target: sh.host,
      summary: `${sh.kinds.join(' + ')}: ${sh.shadowingSourceIds.join(', ')} shadows ${sh.reviewedSourceIds.join(', ')}`,
      recommendedAction: sh.recommendation,
    });
  }

  for (const z of zeroYieldAlerts) {
    combined.push({
      category: 'zero_yield_drift',
      score: round2(z.severityScore),
      state: z.state,
      target: z.targetId,
      summary: `${z.alertKind}: ${String(z.consecutiveZeroYield)} consecutive 0-row runs, ${String(z.totalParserMisses)} parser misses`,
      recommendedAction: z.recommendation,
    });
  }

  for (const c of topOfficeClusters) {
    if (c.distanceToGate <= 0) continue;
    combined.push({
      category: 'office_gap_cluster',
      score: c.roiScore,
      state: c.state,
      target: `${c.state}/${c.officeTypeId}`,
      summary: `${String(c.missingCurrentHolders)} missing (${(c.coverageRatio * 100).toFixed(1)}% covered, ${String(c.neededForGate)} to ${(targetCoverage * 100).toFixed(0)}% gate)`,
      recommendedAction: c.hasReader
        ? 'Repair or expand existing reader/matcher to close remaining holder gap'
        : 'Add bulk official directory or crawler pattern for this office cluster',
    });
  }

  const actions: PriorityAction[] = combined
    .sort(
      (a, b) =>
        b.score - a.score || byteOrder(a.category, b.category) || byteOrder(a.target, b.target),
    )
    .slice(0, maxActions)
    .map((item, idx) => ({ rank: idx + 1, ...item }));

  return {
    targetCoverage,
    shadowedHosts,
    topOfficeClusters,
    zeroYieldAlerts,
    actions,
    summary: {
      shadowedHostCount: shadowedHosts.length,
      subGateClusterCount: topOfficeClusters.filter((c) => c.distanceToGate > 0).length,
      totalMissingHolders: topOfficeClusters.reduce((sum, c) => sum + c.missingCurrentHolders, 0),
      zeroYieldAlertCount: zeroYieldAlerts.length,
      selectorDriftCount: zeroYieldAlerts.filter((a) => a.alertKind === 'selector_drift').length,
    },
  };
}

/**
 * Normalizes a certified results contest title into a reusable pattern template by replacing
 * district/seat numbers, ordinals, Roman numerals, and single-letter seat identifiers with
 * `<N>` / `<LETTER>` placeholders.
 */
export function normalizeUnmappedContestPattern(contestName: string): string {
  const collapsed = contestName.replace(/\s+/gu, ' ').trim();
  if (collapsed === '') return '';
  return collapsed
    .replace(LABELED_SEAT_NUMBER, '$1 <N>')
    .replace(LABELED_SEAT_ROMAN, '$1 <N>')
    .replace(LABELED_SEAT_LETTER, '$1 <LETTER>')
    .replace(ORDINAL_NUMBER, '<N>')
    .replace(HASH_OR_NO_NUMBER, '<N>')
    .replace(STANDALONE_SMALL_NUMBER, '<N>')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Aggregates unmapped certified results contests into reusable `(state, pattern)` templates and
 * ranks the top-N highest-ROI patterns so daily ops reports pinpoint the exact contest-map regex
 * rules that will resolve the most unmapped contests.
 */
export function summarizeUnmappedResultPatterns(
  contests: readonly UnmappedResultContest[],
  limit: number = DEFAULT_UNMAPPED_PATTERN_LIMIT,
): readonly UnmappedResultPatternSummary[] {
  const cap = Math.max(0, Math.floor(limit));
  if (cap === 0 || contests.length === 0) return [];

  const grouped = new Map<
    string,
    {
      readonly state: string;
      readonly pattern: string;
      count: number;
      readonly uniqueContests: Set<string>;
      readonly electionDates: Set<string>;
    }
  >();

  for (const row of contests) {
    const state = row.state.trim().toUpperCase();
    const cleanedName = row.contestName.replace(/\s+/gu, ' ').trim();
    if (!STATE_CODE.test(state) || cleanedName === '' || looksPersonal(cleanedName)) continue;

    const pattern = normalizeUnmappedContestPattern(cleanedName);
    if (pattern === '' || looksPersonal(pattern)) continue;

    const key = `${state}::${pattern}`;
    let entry = grouped.get(key);
    if (entry === undefined) {
      entry = {
        state,
        pattern,
        count: 0,
        uniqueContests: new Set<string>(),
        electionDates: new Set<string>(),
      };
      grouped.set(key, entry);
    }
    entry.count += 1;
    entry.uniqueContests.add(cleanedName);
    const date = row.electionDate?.trim() ?? '';
    if (ISO_DATE.test(date)) {
      entry.electionDates.add(date);
    }
  }

  const summaries: UnmappedResultPatternSummary[] = [];
  for (const entry of grouped.values()) {
    const uniqueCount = entry.uniqueContests.size;
    const roiScore = round2(entry.count * (1 + Math.min(uniqueCount, 20) * 0.1));
    const sampleContests = [...entry.uniqueContests].sort(byteOrder).slice(0, 3);
    const electionDates = [...entry.electionDates].sort(byteOrder);
    const recommendation =
      uniqueCount >= 3
        ? `Add parameterized contest-map regex rule for "${entry.pattern}" in ${entry.state} to map ${String(entry.count)} contests across ${String(uniqueCount)} distinct seats`
        : `Add contest-map rule for "${entry.pattern}" in ${entry.state} covering ${String(entry.count)} unmapped contest(s)`;

    summaries.push({
      state: entry.state,
      pattern: entry.pattern,
      count: entry.count,
      uniqueContests: uniqueCount,
      electionDates,
      sampleContests,
      roiScore,
      recommendation,
    });
  }

  return summaries
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.uniqueContests - a.uniqueContests ||
        b.roiScore - a.roiScore ||
        byteOrder(a.state, b.state) ||
        byteOrder(a.pattern, b.pattern),
    )
    .slice(0, cap);
}

/**
 * Evaluates per-method collection yield efficiency, flags methods experiencing high zero-yield
 * drift (`zeroYieldShare >= 0.5`), and emits concrete prioritized engine-tuning recommendations.
 */
export function rankMethodYieldRoi(
  methodStats: readonly MethodYieldStatInput[],
): readonly RankedMethodYieldRoi[] {
  if (methodStats.length === 0) return [];

  const merged = new Map<
    string,
    {
      readonly method: string;
      readonly state: string | null;
      verifiedReceipts: number;
      requests: number;
      zeroYieldRoutes: number;
      totalRoutes: number;
      hasExplicitTotalRoutes: boolean;
    }
  >();

  for (const stat of methodStats) {
    const method = stat.method.trim();
    if (method === '') continue;
    const rawState = stat.state?.trim().toUpperCase() ?? null;
    const state = rawState !== null && STATE_CODE.test(rawState) ? rawState : null;

    const verifiedReceipts = Math.max(0, Math.round(stat.verifiedReceipts));
    const requests = Math.max(0, Math.round(stat.requests));
    const zeroYieldRoutes = Math.max(0, Math.round(stat.zeroYieldRoutes));
    const explicitRoutes =
      stat.totalRoutes !== undefined ? Math.max(0, Math.round(stat.totalRoutes)) : null;

    const key = `${state ?? '*'}::${method}`;
    const existing = merged.get(key);
    if (existing === undefined) {
      merged.set(key, {
        method,
        state,
        verifiedReceipts,
        requests,
        zeroYieldRoutes,
        totalRoutes: explicitRoutes ?? 0,
        hasExplicitTotalRoutes: explicitRoutes !== null,
      });
    } else {
      existing.verifiedReceipts += verifiedReceipts;
      existing.requests += requests;
      existing.zeroYieldRoutes += zeroYieldRoutes;
      if (explicitRoutes !== null) {
        existing.totalRoutes += explicitRoutes;
        existing.hasExplicitTotalRoutes = true;
      }
    }
  }

  const ranked: RankedMethodYieldRoi[] = [];
  for (const item of merged.values()) {
    const routeDenominator = item.hasExplicitTotalRoutes
      ? Math.max(item.totalRoutes, item.zeroYieldRoutes)
      : Math.max(item.requests, item.zeroYieldRoutes);
    const verifiedYieldPerRequest =
      item.requests > 0 ? round4(item.verifiedReceipts / item.requests) : 0;
    const zeroYieldShare =
      routeDenominator > 0 ? round4(Math.min(1, item.zeroYieldRoutes / routeDenominator)) : 0;
    const highZeroYieldDrift = zeroYieldShare >= HIGH_ZERO_YIELD_DRIFT_THRESHOLD;

    let status: MethodYieldStatus;
    if (item.verifiedReceipts === 0 && (item.requests > 0 || item.zeroYieldRoutes > 0)) {
      status = 'zero_yield';
    } else if (highZeroYieldDrift) {
      status = 'high_zero_yield_drift';
    } else if (verifiedYieldPerRequest >= 1) {
      status = 'high_roi';
    } else {
      status = 'healthy';
    }

    const roiScore = round2(verifiedYieldPerRequest * (1 - zeroYieldShare * 0.5));
    const zeroPct = (zeroYieldShare * 100).toFixed(0);
    const yprLabel = verifiedYieldPerRequest.toFixed(2);
    const scope = item.state !== null ? `${item.state} ` : '';

    let recommendation: string;
    switch (status) {
      case 'zero_yield':
        recommendation = `Pause or demote ${scope}"${item.method}" in daily budget; 0 verified receipts across ${String(item.requests)} requests (${zeroPct}% zero-yield share) — inspect selector drift or migrate to structured open-data/GIS feed`;
        break;
      case 'high_zero_yield_drift':
        recommendation = `Tighten route admission and prune zero-yield routes for ${scope}"${item.method}" (${zeroPct}% zero-yield share, ${yprLabel} receipts/req); redirect wasted requests to higher-ROI methods`;
        break;
      case 'high_roi':
        recommendation = `Expand daily crawl budget allocation for ${scope}"${item.method}" (${yprLabel} verified receipts/req, ${zeroPct}% zero-yield share)`;
        break;
      case 'healthy':
        recommendation = `Maintain current budget for ${scope}"${item.method}" (${yprLabel} verified receipts/req, ${zeroPct}% zero-yield share) and monitor route drift`;
        break;
    }

    ranked.push({
      method: item.method,
      state: item.state,
      verifiedReceipts: item.verifiedReceipts,
      requests: item.requests,
      zeroYieldRoutes: item.zeroYieldRoutes,
      totalRoutes: routeDenominator,
      verifiedYieldPerRequest,
      zeroYieldShare,
      highZeroYieldDrift,
      status,
      roiScore,
      recommendation,
    });
  }

  return ranked.sort(
    (a, b) =>
      b.roiScore - a.roiScore ||
      b.verifiedYieldPerRequest - a.verifiedYieldPerRequest ||
      b.verifiedReceipts - a.verifiedReceipts ||
      a.zeroYieldShare - b.zeroYieldShare ||
      byteOrder(a.method, b.method) ||
      byteOrder(a.state ?? '', b.state ?? ''),
  );
}

/** Renders compact, privacy-safe markdown tables for daily ops reporting. */
export function renderGapPriorityMarkdown(queue: GapPriorityQueue): string[] {
  const lines: string[] = [];
  if (queue.shadowedHosts.length > 0) {
    lines.push(
      '',
      '#### Shadowed-host policy alerts',
      '',
      '| Host | Alerts | Shadowing sources | Reviewed sources | Severity |',
      '|---|---|---|---|---:|',
      ...queue.shadowedHosts.map(
        (h) =>
          `| ${h.host} | ${h.kinds.join(', ')} | ${h.shadowingSourceIds.join(', ')} | ${h.reviewedSourceIds.join(', ')} | ${String(h.severityScore)} |`,
      ),
    );
  }
  if (queue.topOfficeClusters.length > 0) {
    lines.push(
      '',
      `#### Top ROI unlinked office clusters (target ${(queue.targetCoverage * 100).toFixed(0)}% gate)`,
      '',
      '| State | Office type | Total | With holder | Missing | Coverage | Needed for gate | ROI score |',
      '|---|---|---:|---:|---:|---:|---:|---:|',
      ...queue.topOfficeClusters.map(
        (c) =>
          `| ${c.state} | ${c.officeTypeId} | ${String(c.totalOffices)} | ${String(c.withCurrentHolder)} | ${String(c.missingCurrentHolders)} | ${(c.coverageRatio * 100).toFixed(1)}% | ${String(c.neededForGate)} | ${c.roiScore.toFixed(2)} |`,
      ),
    );
  }
  if (queue.zeroYieldAlerts.length > 0) {
    lines.push(
      '',
      '#### Recurring zero-yield and parser-miss drift alerts',
      '',
      '| Target | Kind | State | Alert | Consecutive 0-row | Parser misses | Severity |',
      '|---|---|---|---|---:|---:|---:|',
      ...queue.zeroYieldAlerts.map(
        (a) =>
          `| ${a.targetId} | ${a.targetKind} | ${a.state ?? '—'} | ${a.alertKind} | ${String(a.consecutiveZeroYield)} | ${String(a.totalParserMisses)} | ${String(a.severityScore)} |`,
      ),
    );
  }
  return lines;
}
