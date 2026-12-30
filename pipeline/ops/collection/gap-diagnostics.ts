// Automated gap-closure priority diagnostics (ENG-09).
// Strict D-116 privacy compliance: emits only state codes, field names, office_type_id tokens,
// diagnostic reason tokens, action classifications, and aggregate counts — never person names,
// office slugs, unit keys, or URLs.
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { CMS_FAMILIES, cmsFamilyFromToken } from '../../crawlers/parsers/bodies/cms.ts';
import type { CmsFamily } from '../../crawlers/parsers/bodies/cms.ts';
import type { ResultRoute } from './contest-feedback.ts';
import { renderDailyExceptionReportMarkdown } from './daily-exception-report.ts';
import type {
  DailyExceptionReport,
  ImmediateSafetyStop,
  SharedCauseDirectoryWorkOrder,
} from './daily-exception-report.ts';
import type { Dispatch } from './dispatch.ts';
import type { Plan } from './engine.ts';
import type {
  DirectoryLossWorkOrder,
  SilentDirectoryHost,
  SingleSeatConflictSummary,
} from '../../bundle/directory-funnel.ts';

export type GapClosureAction = 'run-or-fix-reader' | 'build-reader' | 'mixed';

export type ParserFailureCategory = 'parser-fix' | 'office-matching' | 'unit-matching';

export type ParserFailureBottleneck = {
  readonly reason: string;
  readonly category: ParserFailureCategory;
  readonly count: number;
  readonly states: number;
  readonly topState: string;
  readonly topStateCount: number;
};

export type ParserFailureByCategory = {
  readonly category: ParserFailureCategory;
  readonly count: number;
  readonly reasons: number;
  readonly states: number;
  readonly topReason: string;
};

export type ParserFailureSummary = {
  readonly totalCount: number;
  readonly byCategory: readonly ParserFailureByCategory[];
  readonly topReasons: readonly ParserFailureBottleneck[];
};

export const CMS_FAILURE_REPORT_KEY = 'reports/collection/v2/parser-failures.json';

const DiagnosticTokenSchema = z.string().regex(/^[a-z][a-z0-9_]{1,80}$/u);
const NonNegativeCountSchema = z.int().nonnegative();
const ParserFailureCategorySchema = z.enum(['parser-fix', 'office-matching', 'unit-matching']);
const CmsFamilySchema = z.enum(CMS_FAMILIES);

export const CmsFailurePatternSchema = z.strictObject({
  cmsFamily: CmsFamilySchema,
  rootCause: DiagnosticTokenSchema,
  category: ParserFailureCategorySchema,
  count: NonNegativeCountSchema,
  states: NonNegativeCountSchema,
  topState: z.string().regex(/^[A-Z]{2}$/u),
  topStateCount: NonNegativeCountSchema,
});
export type CmsFailurePattern = z.infer<typeof CmsFailurePatternSchema>;

export const CmsFamilyFailureSummarySchema = z.strictObject({
  cmsFamily: CmsFamilySchema,
  totalCount: NonNegativeCountSchema,
  states: NonNegativeCountSchema,
  topRootCause: DiagnosticTokenSchema,
  byRootCause: z.record(DiagnosticTokenSchema, NonNegativeCountSchema),
});
export type CmsFamilyFailureSummary = z.infer<typeof CmsFamilyFailureSummarySchema>;

export const CmsFailureSummarySchema = z.strictObject({
  totalCount: NonNegativeCountSchema,
  byCmsFamily: z.array(CmsFamilyFailureSummarySchema),
  topPatterns: z.array(CmsFailurePatternSchema),
});
export type CmsFailureSummary = z.infer<typeof CmsFailureSummarySchema>;

export const CmsFailureReportSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-full$/u),
  day: IsoDateSchema,
  summary: CmsFailureSummarySchema,
});
export type CmsFailureReport = z.infer<typeof CmsFailureReportSchema>;

export type CmsFailureEntry = {
  readonly cmsFamily: CmsFamily;
  readonly rootCause: string;
  readonly count: number;
};

export type StateResultsBacklog = {
  readonly state: string;
  readonly sources: number;
  readonly contests: number;
  readonly mapped: number;
  readonly unmapped: number;
  readonly mappedRatio: number;
  readonly unmappedRatio: number;
  readonly topAction: string;
  readonly topReason: string | null;
};

export type ResultsBacklogSummary = {
  readonly statesWithBacklog: number;
  readonly totalContests: number;
  readonly totalMapped: number;
  readonly totalUnmapped: number;
  readonly mappedRatio: number;
  readonly unmappedRatio: number;
  readonly topStates: readonly StateResultsBacklog[];
};

export type BodyDiscoveryUnitInput = {
  readonly kind: string;
  readonly outcome: string;
  readonly platform: string | null;
  readonly tried: readonly { readonly result: string }[];
};

export type BodyDiscoveryBodyInput = {
  readonly platform: string;
  readonly pages: readonly { readonly role: string }[];
};

export type BodyDiscoveryStateInput = {
  readonly units: readonly BodyDiscoveryUnitInput[];
  readonly bodies?: readonly BodyDiscoveryBodyInput[];
};

export type CrawlNextAction = 'website-discovery' | 'crawl-recovery' | 'cms-parser';

export type UnitKindCrawlSummary = {
  readonly kind: string;
  readonly totalUnits: number;
  readonly missingWebsite: number;
  readonly failedCrawl: number;
  readonly noBodyPages: number;
  readonly bodiesFound: number;
};

export type CmsPlatformSummary = {
  readonly platform: string;
  readonly sites: number;
  readonly bodies: number;
  readonly noBodyPages: number;
  readonly withMembers: number;
  readonly withoutMembers: number;
  readonly topUnitKind: string | null;
  readonly topState: string;
};

export type CrawlFailureReasonSummary = {
  readonly reason: string;
  readonly count: number;
  readonly states: number;
  readonly topState: string;
};

export type StateCrawlBottleneck = {
  readonly state: string;
  readonly missingWebsite: number;
  readonly failedCrawl: number;
  readonly noBodyPages: number;
  readonly bodiesFound: number;
  readonly bodiesWithoutMembers: number;
  readonly topCms: string | null;
  readonly nextAction: CrawlNextAction;
};

export type CrawlDiscoverySummary = {
  readonly totalUnits: number;
  readonly missingWebsite: number;
  readonly failedCrawl: number;
  readonly noBodyPages: number;
  readonly bodiesFound: number;
  readonly bodiesWithMembers: number;
  readonly bodiesWithoutMembers: number;
  readonly byUnitKind: readonly UnitKindCrawlSummary[];
  readonly byCmsPlatform: readonly CmsPlatformSummary[];
  readonly failedCrawlReasons: readonly CrawlFailureReasonSummary[];
  readonly topStates: readonly StateCrawlBottleneck[];
};

export type GapBottleneck = {
  readonly state: string;
  readonly field: string;
  readonly topOfficeType: string | null;
  readonly missing: number;
  readonly deficit: number;
  readonly overdue: number;
  readonly lost: number;
  readonly readerMissing: number;
  readonly noReaderMissing: number;
  readonly action: GapClosureAction;
};

export type FieldNoReaderGap = {
  readonly field: string;
  readonly states: number;
  readonly noReaderMissing: number;
  readonly noReaderDue: number;
  readonly noReaderOverdue: number;
  readonly readerMissing: number;
  readonly readerDue: number;
  readonly readerOverdue: number;
};

export type GapDiagnostics = {
  readonly totalMissing: number;
  readonly totalOverdue: number;
  readonly totalLost: number;
  readonly readerMissing: number;
  readonly noReaderMissing: number;
  readonly topBottlenecks: readonly GapBottleneck[];
  readonly topPublicBottlenecks: readonly GapBottleneck[];
  readonly topPartyBottlenecks: readonly GapBottleneck[];
  readonly noReaderByField: readonly FieldNoReaderGap[];
  readonly parserFailures: ParserFailureSummary;
  readonly cmsFailures: CmsFailureSummary;
  readonly resultsBacklog: ResultsBacklogSummary;
  readonly crawlDiscovery: CrawlDiscoverySummary;
  readonly directoryLossWorkOrders?: readonly DirectoryLossWorkOrder[];
  readonly silentDirectoryHosts?: readonly SilentDirectoryHost[];
  readonly singleSeatConflicts?: readonly SingleSeatConflictSummary[];
  readonly directoryWorkOrders?: readonly SharedCauseDirectoryWorkOrder[];
  readonly immediateSafetyStops?: readonly ImmediateSafetyStop[];
  readonly dailyExceptionReport?: DailyExceptionReport;
};

export type StateGapInput = {
  readonly dispatch: Dispatch;
  readonly plan?: Pick<Plan, 'state' | 'metrics'>;
  readonly parserDiagnostics?: Readonly<Record<string, number>>;
  readonly bodyDiscovery?: BodyDiscoveryStateInput;
};

export type GapDiagnosticsOptions = {
  readonly topBottlenecks?: number;
  readonly topNoReaderFields?: number;
  readonly topParserReasons?: number;
  readonly topCmsPatterns?: number;
  readonly topResultsStates?: number;
  readonly topCrawlStates?: number;
  readonly resultRoutes?: readonly ResultRoute[];
};

const STATE_CODE = /^[A-Z]{2}$/u;
const FAILURE_TOKEN = /^[a-z][a-z0-9_]{1,80}$/u;
const COUNT_PAIR = /^([a-z][a-z0-9_]{1,80})=(\d+)$/u;
const PARTY_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'party-precinct-committee',
  'party-committee',
]);

function isPartyOfficeType(type: string): boolean {
  return PARTY_OFFICE_TYPES.has(type);
}

const UNIT_MATCHING_EXACT = new Set(['no_unit', 'unit_unmatched', 'ambiguous_unit']);
const UNIT_MATCHING_SUFFIXES = ['_no_unit', '_unit_unmatched', '_ambiguous_unit'] as const;

const PARSER_FIX_EXACT = new Set([
  'non_member',
  'clients_failed',
  'main_body_unknown',
  'body_no_members',
  'meeting_no_time',
  'meeting_ambiguous',
  'roster_page_skipped',
  'roster_page_zero_yield',
  'charters_no_name',
  'il_comptroller_failed',
  'il_iasb_unavailable',
  'id_committee_incomplete',
]);
const PARSER_FIX_SUFFIXES = [
  '_not_a_member',
  '_unreadable_name',
  '_pages_unread',
  '_no_members',
  '_meeting_no_time',
  '_meeting_ambiguous',
  '_no_time',
  '_implausible',
  '_no_proof',
  '_zero_yield',
] as const;

const OFFICE_MATCHING_EXACT = new Set([
  'no_office',
  'no_offices',
  'seat_unknown',
  'holder_conflict',
  'holder_conflict_refused',
  'roster_over_seats',
  'roster_page_ambiguous',
  'wikidata_no_office',
  'wikidata_ambiguous',
  'charter_seats_left_to_expand',
]);
const OFFICE_MATCHING_SUFFIXES = [
  '_no_offices',
  '_no_office',
  '_office_not_body',
  '_over_seats',
  '_seat_unknown',
  '_seat_ambiguous',
  '_court_ambiguous',
  '_ambiguous',
] as const;

const CMS_FAILURE_TOKEN = /^(?:body_)?cms_([a-z0-9]+)_([a-z][a-z0-9_]{1,80})$/u;

/**
 * Parses a CMS-scoped diagnostic token (e.g. `body_cms_civicplus_body_no_members` or
 * `cms_revize_meeting_no_time`) into its canonical CMS family, root cause, and category.
 */
export function parseCmsFailureToken(token: string): {
  readonly cmsFamily: CmsFamily;
  readonly rootCause: string;
  readonly category: ParserFailureCategory;
} | null {
  const match = CMS_FAILURE_TOKEN.exec(token);
  if (!match) return null;
  const familyRaw = match[1];
  const rootCause = match[2];
  if (!familyRaw || !rootCause) return null;
  const cmsFamily = cmsFamilyFromToken(familyRaw);
  if (cmsFamily === null) return null;
  const category = classifyParserFailureReason(rootCause);
  if (category === null) return null;
  return { cmsFamily, rootCause, category };
}

/**
 * Classifies an `s09-local` diagnostic counter token into an actionable engine-fix category,
 * or returns `null` for informational/success/non-failure tokens.
 * Strict D-116 privacy: accepts only lowercase snake_case tokens.
 */
export function classifyParserFailureReason(token: string): ParserFailureCategory | null {
  if (!FAILURE_TOKEN.test(token)) return null;
  if (
    UNIT_MATCHING_EXACT.has(token) ||
    UNIT_MATCHING_SUFFIXES.some((suffix) => token.endsWith(suffix))
  ) {
    return 'unit-matching';
  }
  if (PARSER_FIX_EXACT.has(token) || PARSER_FIX_SUFFIXES.some((suffix) => token.endsWith(suffix))) {
    return 'parser-fix';
  }
  if (
    OFFICE_MATCHING_EXACT.has(token) ||
    OFFICE_MATCHING_SUFFIXES.some((suffix) => token.endsWith(suffix))
  ) {
    return 'office-matching';
  }
  return null;
}

/**
 * Parses strictly numeric, whitelisted actionable failure counters from `s09-local` stage checks
 * (`rosters` and `local`). Drops all non-failure counters, zero values, and non-token strings.
 */
export function parseLocalFailureCounts(
  checks: readonly { readonly name: string; readonly detail: string }[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const check of checks) {
    if (check.name !== 'rosters' && check.name !== 'local') continue;
    for (const part of check.detail.trim().split(/\s+/u)) {
      const match = COUNT_PAIR.exec(part);
      if (!match) continue;
      const reason = match[1];
      const rawValue = match[2];
      if (
        !reason ||
        !rawValue ||
        (classifyParserFailureReason(reason) === null && parseCmsFailureToken(reason) === null)
      ) {
        continue;
      }
      const value = Number(rawValue);
      if (!Number.isSafeInteger(value) || value <= 0) continue;
      counts[reason] = (counts[reason] ?? 0) + value;
    }
  }
  return counts;
}

/**
 * Extracts structured `(cmsFamily, rootCause, count)` failure rows from stage check detail strings.
 */
export function parseCmsFailureCounts(
  checks: readonly { readonly name: string; readonly detail: string }[],
): CmsFailureEntry[] {
  const totals = new Map<string, { cmsFamily: CmsFamily; rootCause: string; count: number }>();
  for (const check of checks) {
    if (check.name !== 'rosters' && check.name !== 'local' && check.name !== 'bodies') continue;
    for (const part of check.detail.trim().split(/\s+/u)) {
      const match = COUNT_PAIR.exec(part);
      if (!match) continue;
      const parsed = match[1] ? parseCmsFailureToken(match[1]) : null;
      const value = Number(match[2]);
      if (!parsed || !Number.isSafeInteger(value) || value <= 0) continue;
      const key = `${parsed.cmsFamily}|${parsed.rootCause}`;
      const cur = totals.get(key) ?? {
        cmsFamily: parsed.cmsFamily,
        rootCause: parsed.rootCause,
        count: 0,
      };
      cur.count += value;
      totals.set(key, cur);
    }
  }
  return [...totals.values()].sort(
    (a, b) =>
      b.count - a.count ||
      a.cmsFamily.localeCompare(b.cmsFamily) ||
      a.rootCause.localeCompare(b.rootCause),
  );
}

function roundRatio(numerator: number, denominator: number): number {
  if (denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 10_000) / 10_000;
}

type StateFieldCounts = {
  missing: number;
  overdue: number;
  due: number;
  lost: number;
  readerMissing: number;
  noReaderMissing: number;
  readerOverdue: number;
  noReaderOverdue: number;
};

type NationalFieldCounts = {
  states: Set<string>;
  noReaderMissing: number;
  noReaderDue: number;
  noReaderOverdue: number;
  readerMissing: number;
  readerDue: number;
  readerOverdue: number;
};

type PlanFieldMeta = {
  missing: number;
  deficit: number;
  topOfficeType: string | null;
  topMissing: number;
  topDeficit: number;
};

function updatePlanMeta(
  map: Map<string, PlanFieldMeta>,
  m: {
    readonly field: string;
    readonly type: string;
    readonly n: number;
    readonly observed: number;
    readonly deficit: number;
  },
): void {
  const missing = Math.max(0, m.n - m.observed);
  const cur = map.get(m.field) ?? {
    missing: 0,
    deficit: 0,
    topOfficeType: null,
    topMissing: 0,
    topDeficit: 0,
  };
  cur.missing += missing;
  cur.deficit += m.deficit;
  if (
    missing > 0 &&
    (cur.topOfficeType === null ||
      missing > cur.topMissing ||
      (missing === cur.topMissing && m.deficit > cur.topDeficit) ||
      (missing === cur.topMissing &&
        m.deficit === cur.topDeficit &&
        m.type.localeCompare(cur.topOfficeType) < 0))
  ) {
    cur.topOfficeType = m.type;
    cur.topMissing = missing;
    cur.topDeficit = m.deficit;
  }
  map.set(m.field, cur);
}

function classifyGapAction(
  missing: number,
  readerMissing: number,
  noReaderMissing: number,
  readerOverdue: number,
  noReaderOverdue: number,
): GapClosureAction {
  const noReaderSignal = missing > 0 ? noReaderMissing : noReaderOverdue;
  const readerSignal = missing > 0 ? readerMissing : readerOverdue;
  return noReaderSignal > 0 && readerSignal > 0
    ? 'mixed'
    : noReaderSignal > 0
      ? 'build-reader'
      : 'run-or-fix-reader';
}

function sortBottlenecks(list: readonly GapBottleneck[], limit: number): GapBottleneck[] {
  return [...list]
    .sort(
      (a, b) =>
        b.deficit - a.deficit ||
        b.missing - a.missing ||
        b.overdue - a.overdue ||
        b.lost - a.lost ||
        a.state.localeCompare(b.state) ||
        a.field.localeCompare(b.field),
    )
    .slice(0, limit);
}

type ReasonAccumulator = {
  category: ParserFailureCategory;
  count: number;
  byState: Map<string, number>;
};

type ResultsStateAccumulator = {
  sources: number;
  contests: number;
  mapped: number;
  unmapped: number;
  actions: Map<string, number>;
  reasons: Map<string, number>;
};

const RESULTS_REASON_LABELS = [
  ['unresolved', 'unresolved'],
  ['sharedKey', 'sharedKey'],
  ['magnitude', 'magnitude'],
  ['turnout', 'turnout'],
] as const;

const SAFE_TOKEN = /^[a-z][a-z0-9_]{1,40}$/u;
const TRACKED_UNIT_KINDS: ReadonlySet<string> = new Set([
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
]);
const TRACKED_CMS_PLATFORMS: ReadonlySet<string> = new Set([
  'finalsite',
  'apptegy',
  'edlio',
  'blackboard',
  'schoolmessenger',
  'parentsquare',
  'civicplus',
  'revize',
  'granicus',
  'wordpress',
  'townweb',
  'drupal',
  'legistar',
  'primegov',
  'escribe',
  'municode',
  'boarddocs',
  'civicweb',
  'civicclerk',
  'other',
]);
const FAILED_CRAWL_OUTCOMES: ReadonlySet<string> = new Set([
  'terms_held',
  'deferred',
  'forbidden_platform',
]);

type CmsPlatformAccumulator = {
  sites: number;
  bodies: number;
  noBodyPages: number;
  withMembers: number;
  withoutMembers: number;
  byKind: Map<string, number>;
  byState: Map<string, number>;
};

type UnitKindCrawlAccumulator = {
  totalUnits: number;
  missingWebsite: number;
  failedCrawl: number;
  noBodyPages: number;
  bodiesFound: number;
};

type StateCrawlAccumulator = {
  missingWebsite: number;
  failedCrawl: number;
  noBodyPages: number;
  bodiesFound: number;
  bodiesWithoutMembers: number;
  byCms: Map<string, number>;
};

function topMapKey(map: ReadonlyMap<string, number>): string | null {
  let bestKey: string | null = null;
  let bestCount = 0;
  for (const [key, count] of map) {
    if (
      count > bestCount ||
      (count === bestCount && bestKey !== null && key.localeCompare(bestKey) < 0)
    ) {
      bestKey = key;
      bestCount = count;
    }
  }
  return bestKey;
}

/**
 * Streaming accumulator so `publishPriorities()` can fold one state ledger/plan at a time
 * without retaining full per-state ledgers or metric arrays in memory.
 */
export function createGapDiagnosticsAccumulator() {
  let totalMissing = 0;
  let totalOverdue = 0;
  let totalLost = 0;
  let readerMissing = 0;
  let noReaderMissing = 0;
  const bottlenecks: GapBottleneck[] = [];
  const publicBottlenecks: GapBottleneck[] = [];
  const partyBottlenecks: GapBottleneck[] = [];
  const byField = new Map<string, NationalFieldCounts>();
  const parserReasons = new Map<string, ReasonAccumulator>();
  const cmsPatterns = new Map<
    string,
    {
      cmsFamily: CmsFamily;
      rootCause: string;
      category: ParserFailureCategory;
      count: number;
      byState: Map<string, number>;
    }
  >();
  const resultsByState = new Map<string, ResultsStateAccumulator>();
  let crawlTotalUnits = 0;
  let crawlMissingWebsite = 0;
  let crawlFailedCrawl = 0;
  let crawlNoBodyPages = 0;
  let crawlBodiesFound = 0;
  let crawlBodiesWithMembers = 0;
  let crawlBodiesWithoutMembers = 0;
  const crawlByKind = new Map<string, UnitKindCrawlAccumulator>();
  const crawlByCms = new Map<string, CmsPlatformAccumulator>();
  const crawlFailureReasons = new Map<string, { count: number; byState: Map<string, number> }>();
  const crawlByState = new Map<string, StateCrawlAccumulator>();
  const directoryLossWorkOrders: DirectoryLossWorkOrder[] = [];
  const silentDirectoryHosts: SilentDirectoryHost[] = [];
  const singleSeatConflicts: SingleSeatConflictSummary[] = [];

  function addDirectoryLossWorkOrders(items: readonly DirectoryLossWorkOrder[]): void {
    directoryLossWorkOrders.push(...items);
  }

  function addSilentDirectoryHosts(items: readonly SilentDirectoryHost[]): void {
    silentDirectoryHosts.push(...items);
  }

  function addSingleSeatConflicts(items: readonly SingleSeatConflictSummary[]): void {
    singleSeatConflicts.push(...items);
  }

  const directoryWorkOrders = new Map<string, SharedCauseDirectoryWorkOrder>();
  const immediateSafetyStops = new Map<string, ImmediateSafetyStop>();
  let dailyExceptionReport: DailyExceptionReport | undefined;

  function addDirectoryWorkOrders(orders: readonly SharedCauseDirectoryWorkOrder[]): void {
    for (const order of orders) {
      directoryWorkOrders.set(order.workOrderId, order);
    }
  }

  function addImmediateSafetyStops(stops: readonly ImmediateSafetyStop[]): void {
    for (const stop of stops) {
      immediateSafetyStops.set(stop.stopId, stop);
    }
  }

  function setDailyExceptionReport(report: DailyExceptionReport): void {
    dailyExceptionReport = report;
    addDirectoryWorkOrders(report.repairWorkOrders);
    addImmediateSafetyStops(report.immediateSafetyStops);
  }

  function bumpCms(platform: string): CmsPlatformAccumulator {
    const existing = crawlByCms.get(platform);
    if (existing) return existing;
    const fresh: CmsPlatformAccumulator = {
      sites: 0,
      bodies: 0,
      noBodyPages: 0,
      withMembers: 0,
      withoutMembers: 0,
      byKind: new Map(),
      byState: new Map(),
    };
    crawlByCms.set(platform, fresh);
    return fresh;
  }

  function addBodyDiscovery(state: string, input: BodyDiscoveryStateInput): void {
    if (!STATE_CODE.test(state)) return;
    if (input.units.length === 0 && (input.bodies?.length ?? 0) === 0) return;
    const stateAcc = crawlByState.get(state) ?? {
      missingWebsite: 0,
      failedCrawl: 0,
      noBodyPages: 0,
      bodiesFound: 0,
      bodiesWithoutMembers: 0,
      byCms: new Map<string, number>(),
    };
    for (const unit of input.units) {
      const kind = TRACKED_UNIT_KINDS.has(unit.kind) ? unit.kind : 'other';
      const kindAcc = crawlByKind.get(kind) ?? {
        totalUnits: 0,
        missingWebsite: 0,
        failedCrawl: 0,
        noBodyPages: 0,
        bodiesFound: 0,
      };
      crawlTotalUnits += 1;
      kindAcc.totalUnits += 1;

      if (unit.outcome === 'no_site') {
        if (unit.tried.length === 0) {
          crawlMissingWebsite += 1;
          kindAcc.missingWebsite += 1;
          stateAcc.missingWebsite += 1;
        } else {
          crawlFailedCrawl += 1;
          kindAcc.failedCrawl += 1;
          stateAcc.failedCrawl += 1;
          const lastResult = unit.tried[unit.tried.length - 1]?.result ?? '';
          if (SAFE_TOKEN.test(lastResult) && lastResult !== 'kept') {
            const reasonAcc = crawlFailureReasons.get(lastResult) ?? {
              count: 0,
              byState: new Map<string, number>(),
            };
            reasonAcc.count += 1;
            reasonAcc.byState.set(state, (reasonAcc.byState.get(state) ?? 0) + 1);
            crawlFailureReasons.set(lastResult, reasonAcc);
          }
        }
      } else if (FAILED_CRAWL_OUTCOMES.has(unit.outcome)) {
        crawlFailedCrawl += 1;
        kindAcc.failedCrawl += 1;
        stateAcc.failedCrawl += 1;
        const reasonAcc = crawlFailureReasons.get(unit.outcome) ?? {
          count: 0,
          byState: new Map<string, number>(),
        };
        reasonAcc.count += 1;
        reasonAcc.byState.set(state, (reasonAcc.byState.get(state) ?? 0) + 1);
        crawlFailureReasons.set(unit.outcome, reasonAcc);
      } else if (unit.outcome === 'no_body_pages') {
        crawlNoBodyPages += 1;
        kindAcc.noBodyPages += 1;
        stateAcc.noBodyPages += 1;
      } else if (unit.outcome === 'body' || unit.outcome === 'registry') {
        crawlBodiesFound += 1;
        kindAcc.bodiesFound += 1;
        stateAcc.bodiesFound += 1;
      }

      if (unit.platform !== null && TRACKED_CMS_PLATFORMS.has(unit.platform)) {
        const cms = bumpCms(unit.platform);
        cms.sites += 1;
        if (unit.outcome === 'no_body_pages') cms.noBodyPages += 1;
        cms.byKind.set(kind, (cms.byKind.get(kind) ?? 0) + 1);
        cms.byState.set(state, (cms.byState.get(state) ?? 0) + 1);
        if (unit.outcome === 'no_body_pages') {
          stateAcc.byCms.set(unit.platform, (stateAcc.byCms.get(unit.platform) ?? 0) + 1);
        }
      }
      crawlByKind.set(kind, kindAcc);
    }

    for (const body of input.bodies ?? []) {
      const hasMembers = body.pages.some((p) => p.role === 'members');
      if (hasMembers) crawlBodiesWithMembers += 1;
      else {
        crawlBodiesWithoutMembers += 1;
        stateAcc.bodiesWithoutMembers += 1;
      }
      const platform = TRACKED_CMS_PLATFORMS.has(body.platform) ? body.platform : 'other';
      const cms = bumpCms(platform);
      cms.bodies += 1;
      if (hasMembers) cms.withMembers += 1;
      else {
        cms.withoutMembers += 1;
        stateAcc.byCms.set(platform, (stateAcc.byCms.get(platform) ?? 0) + 1);
      }
      cms.byState.set(state, (cms.byState.get(state) ?? 0) + 1);
    }
    crawlByState.set(state, stateAcc);
  }

  function addCmsFailureDiagnostics(state: string, entries: readonly CmsFailureEntry[]): void {
    if (!STATE_CODE.test(state)) return;
    for (const item of entries) {
      const category = classifyParserFailureReason(item.rootCause);
      if (category === null || !Number.isSafeInteger(item.count) || item.count <= 0) continue;
      const key = `${item.cmsFamily}|${item.rootCause}`;
      const existing = cmsPatterns.get(key) ?? {
        cmsFamily: item.cmsFamily,
        rootCause: item.rootCause,
        category,
        count: 0,
        byState: new Map<string, number>(),
      };
      existing.count += item.count;
      existing.byState.set(state, (existing.byState.get(state) ?? 0) + item.count);
      cmsPatterns.set(key, existing);
    }
  }

  function addParserDiagnostics(state: string, counts: Readonly<Record<string, number>>): void {
    if (!STATE_CODE.test(state)) return;
    for (const [reason, raw] of Object.entries(counts)) {
      if (!Number.isSafeInteger(raw) || raw <= 0) continue;
      const cmsParsed = parseCmsFailureToken(reason);
      if (cmsParsed !== null) {
        addCmsFailureDiagnostics(state, [
          { cmsFamily: cmsParsed.cmsFamily, rootCause: cmsParsed.rootCause, count: raw },
        ]);
        continue;
      }
      const category = classifyParserFailureReason(reason);
      if (category === null) continue;
      const entry = parserReasons.get(reason) ?? {
        category,
        count: 0,
        byState: new Map<string, number>(),
      };
      entry.count += raw;
      entry.byState.set(state, (entry.byState.get(state) ?? 0) + raw);
      parserReasons.set(reason, entry);
    }
  }

  function addResultRoutes(routes: readonly ResultRoute[]): void {
    for (const route of routes) {
      if (!STATE_CODE.test(route.state)) continue;
      const entry = resultsByState.get(route.state) ?? {
        sources: 0,
        contests: 0,
        mapped: 0,
        unmapped: 0,
        actions: new Map<string, number>(),
        reasons: new Map<string, number>(),
      };
      entry.sources += 1;
      entry.contests += route.contests;
      entry.mapped += route.mapped;
      entry.unmapped += route.unmapped;
      if (route.next !== 'monitor') {
        const weight = route.unmapped > 0 ? route.unmapped : Math.max(1, route.contests);
        entry.actions.set(route.next, (entry.actions.get(route.next) ?? 0) + weight);
      }
      if (route.reasons) {
        for (const [key, label] of RESULTS_REASON_LABELS) {
          const n = route.reasons[key];
          if (n > 0) entry.reasons.set(label, (entry.reasons.get(label) ?? 0) + n);
        }
        const noChoice = route.reasons.empty + route.reasons.writeInOnly;
        if (noChoice > 0) {
          entry.reasons.set('noChoice', (entry.reasons.get('noChoice') ?? 0) + noChoice);
        }
      }
      resultsByState.set(route.state, entry);
    }
  }

  function add(
    dispatch: Dispatch,
    plan?: Pick<Plan, 'state' | 'metrics'>,
    parserDiagnostics?: Readonly<Record<string, number>>,
  ): void {
    const state = dispatch.state;
    if (parserDiagnostics) addParserDiagnostics(state, parserDiagnostics);
    const planMeta = new Map<string, PlanFieldMeta>();
    const publicPlanMeta = new Map<string, PlanFieldMeta>();
    const partyPlanMeta = new Map<string, PlanFieldMeta>();
    if (plan) {
      for (const m of plan.metrics) {
        updatePlanMeta(planMeta, m);
        updatePlanMeta(isPartyOfficeType(m.type) ? partyPlanMeta : publicPlanMeta, m);
      }
    }

    const perField = new Map<string, StateFieldCounts>();
    for (const route of dispatch.routes) {
      const noReader = route.lane === 'source-review';
      for (const f of route.fields) {
        const cur = perField.get(f.field) ?? {
          missing: 0,
          overdue: 0,
          due: 0,
          lost: 0,
          readerMissing: 0,
          noReaderMissing: 0,
          readerOverdue: 0,
          noReaderOverdue: 0,
        };
        cur.missing += f.missing;
        cur.overdue += f.overdue;
        cur.due += f.due;
        cur.lost += f.lost;
        if (noReader) {
          cur.noReaderMissing += f.missing;
          cur.noReaderOverdue += f.overdue;
        } else {
          cur.readerMissing += f.missing;
          cur.readerOverdue += f.overdue;
        }
        perField.set(f.field, cur);

        const nat = byField.get(f.field) ?? {
          states: new Set<string>(),
          noReaderMissing: 0,
          noReaderDue: 0,
          noReaderOverdue: 0,
          readerMissing: 0,
          readerDue: 0,
          readerOverdue: 0,
        };
        if (noReader) {
          nat.noReaderMissing += f.missing;
          nat.noReaderDue += f.due;
          nat.noReaderOverdue += f.overdue;
          if (f.missing > 0 || f.due > 0 || f.overdue > 0) nat.states.add(state);
        } else {
          nat.readerMissing += f.missing;
          nat.readerDue += f.due;
          nat.readerOverdue += f.overdue;
        }
        byField.set(f.field, nat);
      }
    }

    for (const [field, counts] of perField) {
      totalMissing += counts.missing;
      totalOverdue += counts.overdue;
      totalLost += counts.lost;
      readerMissing += counts.readerMissing;
      noReaderMissing += counts.noReaderMissing;
      if (counts.missing === 0 && counts.overdue === 0) continue;

      const meta = planMeta.get(field);
      const action = classifyGapAction(
        counts.missing,
        counts.readerMissing,
        counts.noReaderMissing,
        counts.readerOverdue,
        counts.noReaderOverdue,
      );

      const combinedRow: GapBottleneck = {
        state,
        field,
        topOfficeType: meta?.topOfficeType ?? null,
        missing: counts.missing,
        deficit: meta?.deficit ?? 0,
        overdue: counts.overdue,
        lost: counts.lost,
        readerMissing: counts.readerMissing,
        noReaderMissing: counts.noReaderMissing,
        action,
      };
      bottlenecks.push(combinedRow);

      const pubMeta = publicPlanMeta.get(field);
      const ptyMeta = partyPlanMeta.get(field);
      const pubMissing = pubMeta?.missing ?? 0;
      const ptyMissing = ptyMeta?.missing ?? 0;
      if (pubMissing > 0 && ptyMissing > 0) {
        const totalPlanMissing = pubMissing + ptyMissing;
        const pubShare = pubMissing / totalPlanMissing;
        const pubOverdue = Math.round(counts.overdue * pubShare);
        const pubLost = Math.round(counts.lost * pubShare);
        const pubReaderMissing = Math.min(pubMissing, Math.round(counts.readerMissing * pubShare));
        const pubNoReaderMissing = Math.max(0, pubMissing - pubReaderMissing);
        const pubReaderOverdue = Math.round(counts.readerOverdue * pubShare);
        const pubNoReaderOverdue = Math.max(0, pubOverdue - pubReaderOverdue);
        publicBottlenecks.push({
          state,
          field,
          topOfficeType: pubMeta?.topOfficeType ?? null,
          missing: pubMissing,
          deficit: pubMeta?.deficit ?? 0,
          overdue: pubOverdue,
          lost: pubLost,
          readerMissing: pubReaderMissing,
          noReaderMissing: pubNoReaderMissing,
          action: classifyGapAction(
            pubMissing,
            pubReaderMissing,
            pubNoReaderMissing,
            pubReaderOverdue,
            pubNoReaderOverdue,
          ),
        });
        const ptyOverdue = Math.max(0, counts.overdue - pubOverdue);
        const ptyLost = Math.max(0, counts.lost - pubLost);
        const ptyReaderMissing = Math.min(
          ptyMissing,
          Math.max(0, counts.readerMissing - pubReaderMissing),
        );
        const ptyNoReaderMissing = Math.max(0, ptyMissing - ptyReaderMissing);
        const ptyReaderOverdue = Math.max(0, counts.readerOverdue - pubReaderOverdue);
        const ptyNoReaderOverdue = Math.max(0, ptyOverdue - ptyReaderOverdue);
        partyBottlenecks.push({
          state,
          field,
          topOfficeType: ptyMeta?.topOfficeType ?? null,
          missing: ptyMissing,
          deficit: ptyMeta?.deficit ?? 0,
          overdue: ptyOverdue,
          lost: ptyLost,
          readerMissing: ptyReaderMissing,
          noReaderMissing: ptyNoReaderMissing,
          action: classifyGapAction(
            ptyMissing,
            ptyReaderMissing,
            ptyNoReaderMissing,
            ptyReaderOverdue,
            ptyNoReaderOverdue,
          ),
        });
      } else if (ptyMissing > 0) {
        partyBottlenecks.push({
          ...combinedRow,
          topOfficeType: ptyMeta?.topOfficeType ?? combinedRow.topOfficeType,
          deficit: ptyMeta?.deficit ?? combinedRow.deficit,
        });
      } else {
        publicBottlenecks.push({
          ...combinedRow,
          topOfficeType: pubMeta?.topOfficeType ?? combinedRow.topOfficeType,
          deficit: pubMeta?.deficit ?? combinedRow.deficit,
        });
      }
    }
  }

  function finish(opts: GapDiagnosticsOptions = {}): GapDiagnostics {
    const topBottlenecksLimit = Math.max(0, Math.floor(opts.topBottlenecks ?? 15));
    const topNoReaderLimit = Math.max(0, Math.floor(opts.topNoReaderFields ?? 15));
    const topParserReasonsLimit = Math.max(0, Math.floor(opts.topParserReasons ?? 15));
    const topCmsPatternsLimit = Math.max(0, Math.floor(opts.topCmsPatterns ?? 20));
    const topResultsStatesLimit = Math.max(0, Math.floor(opts.topResultsStates ?? 15));
    const topCrawlStatesLimit = Math.max(0, Math.floor(opts.topCrawlStates ?? 15));

    const topBottlenecks = sortBottlenecks(bottlenecks, topBottlenecksLimit);
    const topPublicBottlenecks = sortBottlenecks(publicBottlenecks, topBottlenecksLimit);
    const topPartyBottlenecks = sortBottlenecks(partyBottlenecks, topBottlenecksLimit);

    const noReaderByField: FieldNoReaderGap[] = [...byField.entries()]
      .filter(([, v]) => v.noReaderMissing > 0 || v.noReaderDue > 0 || v.noReaderOverdue > 0)
      .map(([field, v]) => ({
        field,
        states: v.states.size,
        noReaderMissing: v.noReaderMissing,
        noReaderDue: v.noReaderDue,
        noReaderOverdue: v.noReaderOverdue,
        readerMissing: v.readerMissing,
        readerDue: v.readerDue,
        readerOverdue: v.readerOverdue,
      }))
      .sort(
        (a, b) =>
          b.noReaderMissing - a.noReaderMissing ||
          b.noReaderOverdue - a.noReaderOverdue ||
          b.noReaderDue - a.noReaderDue ||
          a.field.localeCompare(b.field),
      )
      .slice(0, topNoReaderLimit);

    let parserTotal = 0;
    const categoryTotals = new Map<
      ParserFailureCategory,
      { count: number; reasons: number; states: Set<string>; topReason: string; topCount: number }
    >();
    const allParserReasons: ParserFailureBottleneck[] = [];
    for (const [reason, data] of parserReasons) {
      parserTotal += data.count;
      let topState = '';
      let topStateCount = 0;
      for (const [st, n] of data.byState) {
        if (n > topStateCount || (n === topStateCount && st.localeCompare(topState) < 0)) {
          topState = st;
          topStateCount = n;
        }
      }
      allParserReasons.push({
        reason,
        category: data.category,
        count: data.count,
        states: data.byState.size,
        topState,
        topStateCount,
      });
      const cat = categoryTotals.get(data.category) ?? {
        count: 0,
        reasons: 0,
        states: new Set<string>(),
        topReason: reason,
        topCount: -1,
      };
      cat.count += data.count;
      cat.reasons += 1;
      for (const st of data.byState.keys()) cat.states.add(st);
      if (
        data.count > cat.topCount ||
        (data.count === cat.topCount && reason.localeCompare(cat.topReason) < 0)
      ) {
        cat.topReason = reason;
        cat.topCount = data.count;
      }
      categoryTotals.set(data.category, cat);
    }

    const parserByCategory: ParserFailureByCategory[] = [...categoryTotals.entries()]
      .map(([category, v]) => ({
        category,
        count: v.count,
        reasons: v.reasons,
        states: v.states.size,
        topReason: v.topReason,
      }))
      .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category));

    const topParserReasons = allParserReasons
      .sort((a, b) => b.count - a.count || b.states - a.states || a.reason.localeCompare(b.reason))
      .slice(0, topParserReasonsLimit);

    let cmsTotal = 0;
    const cmsFamilyTotals = new Map<
      CmsFamily,
      {
        totalCount: number;
        states: Set<string>;
        byRootCause: Map<string, number>;
      }
    >();
    const allCmsPatterns: CmsFailurePattern[] = [];
    for (const data of cmsPatterns.values()) {
      cmsTotal += data.count;
      let topState = '';
      let topStateCount = 0;
      for (const [st, n] of data.byState) {
        if (n > topStateCount || (n === topStateCount && st.localeCompare(topState) < 0)) {
          topState = st;
          topStateCount = n;
        }
      }
      allCmsPatterns.push({
        cmsFamily: data.cmsFamily,
        rootCause: data.rootCause,
        category: data.category,
        count: data.count,
        states: data.byState.size,
        topState,
        topStateCount,
      });
      const fam = cmsFamilyTotals.get(data.cmsFamily) ?? {
        totalCount: 0,
        states: new Set<string>(),
        byRootCause: new Map<string, number>(),
      };
      fam.totalCount += data.count;
      for (const st of data.byState.keys()) fam.states.add(st);
      fam.byRootCause.set(data.rootCause, (fam.byRootCause.get(data.rootCause) ?? 0) + data.count);
      cmsFamilyTotals.set(data.cmsFamily, fam);
    }

    const byCmsFamily: CmsFamilyFailureSummary[] = [...cmsFamilyTotals.entries()]
      .map(([cmsFamily, fam]) => {
        const sortedCauses = [...fam.byRootCause.entries()].sort(
          (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
        );
        const byRootCause: Record<string, number> = {};
        for (const [cause, n] of sortedCauses) byRootCause[cause] = n;
        return {
          cmsFamily,
          totalCount: fam.totalCount,
          states: fam.states.size,
          topRootCause: sortedCauses[0]?.[0] ?? 'body_no_members',
          byRootCause,
        };
      })
      .sort(
        (a, b) =>
          b.totalCount - a.totalCount ||
          b.states - a.states ||
          a.cmsFamily.localeCompare(b.cmsFamily),
      );

    const topCmsPatterns = allCmsPatterns
      .sort(
        (a, b) =>
          b.count - a.count ||
          b.states - a.states ||
          a.cmsFamily.localeCompare(b.cmsFamily) ||
          a.rootCause.localeCompare(b.rootCause),
      )
      .slice(0, topCmsPatternsLimit);

    let totalContests = 0;
    let totalMapped = 0;
    let totalUnmapped = 0;
    let statesWithBacklog = 0;
    const resultStateRows: StateResultsBacklog[] = [];
    for (const [state, data] of resultsByState) {
      totalContests += data.contests;
      totalMapped += data.mapped;
      totalUnmapped += data.unmapped;
      if (data.unmapped <= 0) continue;
      statesWithBacklog += 1;
      let topAction = 'inspect-map';
      let topActionWeight = -1;
      for (const [act, w] of data.actions) {
        if (w > topActionWeight || (w === topActionWeight && act.localeCompare(topAction) < 0)) {
          topAction = act;
          topActionWeight = w;
        }
      }
      let topReason: string | null = null;
      let topReasonCount = 0;
      for (const [reason, n] of data.reasons) {
        if (
          n > topReasonCount ||
          (n === topReasonCount && topReason !== null && reason.localeCompare(topReason) < 0)
        ) {
          topReason = reason;
          topReasonCount = n;
        }
      }
      resultStateRows.push({
        state,
        sources: data.sources,
        contests: data.contests,
        mapped: data.mapped,
        unmapped: data.unmapped,
        mappedRatio: roundRatio(data.mapped, data.contests),
        unmappedRatio: roundRatio(data.unmapped, data.contests),
        topAction,
        topReason,
      });
    }

    const topResultStates = resultStateRows
      .sort(
        (a, b) =>
          b.unmapped - a.unmapped ||
          b.unmappedRatio - a.unmappedRatio ||
          a.state.localeCompare(b.state),
      )
      .slice(0, topResultsStatesLimit);

    const byUnitKind: UnitKindCrawlSummary[] = [...crawlByKind.entries()]
      .map(([kind, v]) => ({
        kind,
        totalUnits: v.totalUnits,
        missingWebsite: v.missingWebsite,
        failedCrawl: v.failedCrawl,
        noBodyPages: v.noBodyPages,
        bodiesFound: v.bodiesFound,
      }))
      .sort(
        (a, b) =>
          b.missingWebsite +
            b.failedCrawl +
            b.noBodyPages -
            (a.missingWebsite + a.failedCrawl + a.noBodyPages) || a.kind.localeCompare(b.kind),
      );

    const byCmsPlatform: CmsPlatformSummary[] = [...crawlByCms.entries()]
      .map(([platform, v]) => ({
        platform,
        sites: Math.max(v.sites, v.bodies),
        bodies: v.bodies,
        noBodyPages: v.noBodyPages,
        withMembers: v.withMembers,
        withoutMembers: v.withoutMembers,
        topUnitKind: topMapKey(v.byKind),
        topState: topMapKey(v.byState) ?? '',
      }))
      .sort(
        (a, b) =>
          b.noBodyPages + b.withoutMembers - (a.noBodyPages + a.withoutMembers) ||
          b.sites - a.sites ||
          a.platform.localeCompare(b.platform),
      );

    const failedCrawlReasons: CrawlFailureReasonSummary[] = [...crawlFailureReasons.entries()]
      .map(([reason, v]) => ({
        reason,
        count: v.count,
        states: v.byState.size,
        topState: topMapKey(v.byState) ?? '',
      }))
      .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));

    const topCrawlStates: StateCrawlBottleneck[] = [...crawlByState.entries()]
      .map(([state, v]) => {
        const cmsGap = v.noBodyPages + v.bodiesWithoutMembers;
        const nextAction: CrawlNextAction =
          v.missingWebsite >= v.failedCrawl && v.missingWebsite >= cmsGap
            ? 'website-discovery'
            : v.failedCrawl >= cmsGap
              ? 'crawl-recovery'
              : 'cms-parser';
        return {
          state,
          missingWebsite: v.missingWebsite,
          failedCrawl: v.failedCrawl,
          noBodyPages: v.noBodyPages,
          bodiesFound: v.bodiesFound,
          bodiesWithoutMembers: v.bodiesWithoutMembers,
          topCms: topMapKey(v.byCms),
          nextAction,
        };
      })
      .filter(
        (row) =>
          row.missingWebsite > 0 ||
          row.failedCrawl > 0 ||
          row.noBodyPages > 0 ||
          row.bodiesWithoutMembers > 0,
      )
      .sort(
        (a, b) =>
          b.missingWebsite +
            b.failedCrawl +
            b.noBodyPages +
            b.bodiesWithoutMembers -
            (a.missingWebsite + a.failedCrawl + a.noBodyPages + a.bodiesWithoutMembers) ||
          a.state.localeCompare(b.state),
      )
      .slice(0, topCrawlStatesLimit);

    return {
      totalMissing,
      totalOverdue,
      totalLost,
      readerMissing,
      noReaderMissing,
      topBottlenecks,
      topPublicBottlenecks,
      topPartyBottlenecks,
      noReaderByField,
      parserFailures: {
        totalCount: parserTotal,
        byCategory: parserByCategory,
        topReasons: topParserReasons,
      },
      cmsFailures: {
        totalCount: cmsTotal,
        byCmsFamily,
        topPatterns: topCmsPatterns,
      },
      resultsBacklog: {
        statesWithBacklog,
        totalContests,
        totalMapped,
        totalUnmapped,
        mappedRatio: roundRatio(totalMapped, totalContests),
        unmappedRatio: roundRatio(totalUnmapped, totalContests),
        topStates: topResultStates,
      },
      crawlDiscovery: {
        totalUnits: crawlTotalUnits,
        missingWebsite: crawlMissingWebsite,
        failedCrawl: crawlFailedCrawl,
        noBodyPages: crawlNoBodyPages,
        bodiesFound: crawlBodiesFound,
        bodiesWithMembers: crawlBodiesWithMembers,
        bodiesWithoutMembers: crawlBodiesWithoutMembers,
        byUnitKind,
        byCmsPlatform,
        failedCrawlReasons,
        topStates: topCrawlStates,
      },
      ...(directoryLossWorkOrders.length > 0 ? { directoryLossWorkOrders } : {}),
      ...(silentDirectoryHosts.length > 0 ? { silentDirectoryHosts } : {}),
      ...(singleSeatConflicts.length > 0 ? { singleSeatConflicts } : {}),
      ...(directoryWorkOrders.size > 0
        ? {
            directoryWorkOrders: [...directoryWorkOrders.values()].sort(
              (a, b) =>
                b.totalUnexpectedLost - a.totalUnexpectedLost ||
                a.sharedCauseKey.localeCompare(b.sharedCauseKey),
            ),
          }
        : {}),
      ...(immediateSafetyStops.size > 0
        ? {
            immediateSafetyStops: [...immediateSafetyStops.values()].sort(
              (a, b) =>
                b.affectedSeats - a.affectedSeats ||
                a.state.localeCompare(b.state) ||
                a.reader.localeCompare(b.reader),
            ),
          }
        : {}),
      ...(dailyExceptionReport !== undefined ? { dailyExceptionReport } : {}),
    };
  }

  return {
    add,
    addParserDiagnostics,
    addCmsFailureDiagnostics,
    addResultRoutes,
    addBodyDiscovery,
    addDirectoryLossWorkOrders,
    addSilentDirectoryHosts,
    addSingleSeatConflicts,
    addDirectoryWorkOrders,
    addImmediateSafetyStops,
    setDailyExceptionReport,
    finish,
  };
}

export function computeGapDiagnostics(
  inputs: readonly StateGapInput[],
  opts: GapDiagnosticsOptions = {},
): GapDiagnostics {
  const acc = createGapDiagnosticsAccumulator();
  for (const input of inputs) {
    acc.add(input.dispatch, input.plan, input.parserDiagnostics);
    if (input.bodyDiscovery) acc.addBodyDiscovery(input.dispatch.state, input.bodyDiscovery);
  }
  if (opts.resultRoutes) acc.addResultRoutes(opts.resultRoutes);
  return acc.finish(opts);
}

/**
 * Renders compact, privacy-safe markdown tables for the daily ops summary under
 * `### Engine health and starvation`.
 */
export function renderGapDiagnosticsMarkdown(report: GapDiagnostics): string[] {
  const lines: string[] = [];
  const renderBottleneckTable = (heading: string, rows: readonly GapBottleneck[]) => {
    if (!rows.length) return;
    lines.push(
      '',
      heading,
      '',
      '| State | Field | Leading office type | Missing | Overdue | With reader | No reader | Action |',
      '|---|---|---|---:|---:|---:|---:|---|',
      ...rows.map(
        (b) =>
          `| ${b.state} | ${b.field} | ${b.topOfficeType ?? '—'} | ${String(b.missing)} | ${String(b.overdue)} | ${String(b.readerMissing)} | ${String(b.noReaderMissing)} | ${b.action} |`,
      ),
    );
  };
  if (report.topPublicBottlenecks.length || report.topPartyBottlenecks.length) {
    renderBottleneckTable(
      '#### Automated gap-closure repair queue (public offices)',
      report.topPublicBottlenecks,
    );
    renderBottleneckTable(
      '#### Automated gap-closure repair queue (party committees)',
      report.topPartyBottlenecks,
    );
  } else {
    renderBottleneckTable('#### Automated gap-closure repair queue', report.topBottlenecks);
  }
  if (report.noReaderByField.length) {
    lines.push(
      '',
      '#### Coverage gaps without automated reader',
      '',
      '| Field | States | No-reader missing | No-reader overdue | With-reader missing | With-reader overdue |',
      '|---|---:|---:|---:|---:|---:|',
      ...report.noReaderByField.map(
        (f) =>
          `| ${f.field} | ${String(f.states)} | ${String(f.noReaderMissing)} | ${String(f.noReaderOverdue)} | ${String(f.readerMissing)} | ${String(f.readerOverdue)} |`,
      ),
    );
  }
  if (report.parserFailures.topReasons.length) {
    const catSummary = report.parserFailures.byCategory
      .map(
        (c) => `${c.category}: ${String(c.count)} (${String(c.states)} states, #1 ${c.topReason})`,
      )
      .join('; ');
    lines.push(
      '',
      '#### Parser and matching failure bottlenecks',
      '',
      `Actionable failure counter totals (${String(report.parserFailures.totalCount)}): ${catSummary}.`,
      '',
      '| Reason | Category | Count | States | Top state | Top state count |',
      '|---|---|---:|---:|---|---:|',
      ...report.parserFailures.topReasons.map(
        (r) =>
          `| ${r.reason} | ${r.category} | ${String(r.count)} | ${String(r.states)} | ${r.topState} | ${String(r.topStateCount)} |`,
      ),
    );
  }
  if (report.cmsFailures.byCmsFamily.length) {
    lines.push(
      '',
      '#### Parser failure root causes by CMS family',
      '',
      '| CMS family | Failures | States | Top root cause | Breakdown |',
      '|---|---:|---:|---|---|',
      ...report.cmsFailures.byCmsFamily.map((fam) => {
        const breakdown = Object.entries(fam.byRootCause)
          .map(([cause, n]) => `${cause}=${String(n)}`)
          .join(', ');
        return `| ${fam.cmsFamily} | ${String(fam.totalCount)} | ${String(fam.states)} | ${fam.topRootCause} | ${breakdown} |`;
      }),
    );
  }
  if (report.resultsBacklog.topStates.length) {
    const rb = report.resultsBacklog;
    lines.push(
      '',
      '#### Certified-results unmapped contest backlog',
      '',
      `Measured contests: ${String(rb.totalMapped)}/${String(rb.totalContests)} mapped (${(rb.mappedRatio * 100).toFixed(1)}%), ${String(rb.totalUnmapped)} unmapped across ${String(rb.statesWithBacklog)} states.`,
      '',
      '| State | Sources | Contests | Mapped | Unmapped | Mapped % | Unmapped % | Top action | Top reason |',
      '|---|---:|---:|---:|---:|---:|---:|---|---|',
      ...rb.topStates.map(
        (s) =>
          `| ${s.state} | ${String(s.sources)} | ${String(s.contests)} | ${String(s.mapped)} | ${String(s.unmapped)} | ${(s.mappedRatio * 100).toFixed(1)}% | ${(s.unmappedRatio * 100).toFixed(1)}% | ${s.topAction} | ${s.topReason ?? '—'} |`,
      ),
    );
  }
  const cd = report.crawlDiscovery;
  if (cd.totalUnits > 0) {
    lines.push(
      '',
      '#### Website & crawl discovery bottlenecks',
      '',
      `Units scanned: ${String(cd.totalUnits)} (${String(cd.missingWebsite)} missing website, ${String(cd.failedCrawl)} failed crawl, ${String(cd.noBodyPages)} no body pages, ${String(cd.bodiesFound)} bodies found; ${String(cd.bodiesWithMembers)} with members page, ${String(cd.bodiesWithoutMembers)} without).`,
    );
    if (cd.byUnitKind.length) {
      lines.push(
        '',
        '| Unit kind | Total units | Missing website | Failed crawl | No body pages | Bodies found |',
        '|---|---:|---:|---:|---:|---:|',
        ...cd.byUnitKind.map(
          (k) =>
            `| ${k.kind} | ${String(k.totalUnits)} | ${String(k.missingWebsite)} | ${String(k.failedCrawl)} | ${String(k.noBodyPages)} | ${String(k.bodiesFound)} |`,
        ),
      );
    }
    if (cd.topStates.length) {
      lines.push(
        '',
        '| State | Missing website | Failed crawl | No body pages | Bodies without members | Leading CMS gap | Next action |',
        '|---|---:|---:|---:|---:|---|---|',
        ...cd.topStates.map(
          (s) =>
            `| ${s.state} | ${String(s.missingWebsite)} | ${String(s.failedCrawl)} | ${String(s.noBodyPages)} | ${String(s.bodiesWithoutMembers)} | ${s.topCms ?? '—'} | ${s.nextAction} |`,
        ),
      );
    }
  }
  if (cd.byCmsPlatform.length) {
    lines.push(
      '',
      '#### Governing-body CMS family coverage',
      '',
      '| CMS family | Sites | Bodies | No body pages | With members | Without members | Leading unit kind | Top state |',
      '|---|---:|---:|---:|---:|---:|---|---|',
      ...cd.byCmsPlatform.map(
        (c) =>
          `| ${c.platform} | ${String(c.sites)} | ${String(c.bodies)} | ${String(c.noBodyPages)} | ${String(c.withMembers)} | ${String(c.withoutMembers)} | ${c.topUnitKind ?? '—'} | ${c.topState || '—'} |`,
      ),
    );
  }
  if (report.directoryLossWorkOrders && report.directoryLossWorkOrders.length > 0) {
    lines.push(
      '',
      '#### Two-night directory loss work orders',
      '',
      '| State | List | Consecutive nights | Names | Unexpected lost | Leading losses |',
      '|---|---|---:|---:|---:|---|',
      ...report.directoryLossWorkOrders.map((wo) => {
        const leading = wo.top_losses
          .map((l) => `${l.reason}:${l.title}=${String(l.count)}`)
          .join(', ');
        return `| ${wo.state} | ${wo.directory} | ${String(wo.consecutive_nights)} | ${String(wo.names)} | ${String(wo.unexpected_lost)} | ${leading || '—'} |`;
      }),
    );
  }
  if (report.silentDirectoryHosts && report.silentDirectoryHosts.length > 0) {
    lines.push(
      '',
      '#### Silent directory hosts on cached copies',
      '',
      '| State | List | Host | Last read on | Cached rows | Days until 21d expiry | Expiring soon |',
      '|---|---|---|---|---:|---:|---|',
      ...report.silentDirectoryHosts.map(
        (sh) =>
          `| ${sh.state} | ${sh.directory} | ${sh.host} | ${sh.last_read_on} | ${String(sh.cached_rows)} | ${String(sh.days_until_expiry)} | ${sh.expiring_soon ? 'yes' : 'no'} |`,
      ),
    );
  }
  if (report.singleSeatConflicts && report.singleSeatConflicts.length > 0) {
    lines.push(
      '',
      '#### Held single-seat offices with conflicting lists',
      '',
      '| State | Office | Source lists | First days | Held names |',
      '|---|---|---|---|---:|',
      ...report.singleSeatConflicts.map(
        (c) =>
          `| ${c.state} | ${c.office_key} | ${c.source_lists.join(' vs ')} | ${c.first_days.map((d) => d ?? 'unknown').join(' vs ')} | ${String(c.held_count)} |`,
      ),
    );
  }
  if (report.dailyExceptionReport !== undefined) {
    lines.push('', ...renderDailyExceptionReportMarkdown(report.dailyExceptionReport));
  } else {
    if (report.immediateSafetyStops && report.immediateSafetyStops.length > 0) {
      lines.push(
        '',
        '#### Immediate safety stops (0-night wait)',
        '',
        '| State | Reader | Directory | Reason | Affected seats | Action |',
        '|---|---|---|---|---:|---|',
        ...report.immediateSafetyStops.map(
          (stop) =>
            `| ${stop.state} | ${stop.reader} | ${stop.directory} | ${stop.reason} | ${String(stop.affectedSeats)} | ${stop.action} |`,
        ),
      );
    }
    if (report.directoryWorkOrders && report.directoryWorkOrders.length > 0) {
      lines.push(
        '',
        '#### Two-night shared-cause directory work orders',
        '',
        '| Shared cause | Reader | States | Directories | Nights | Unexpected lost | Classification |',
        '|---|---|---|---:|---:|---:|---|',
        ...report.directoryWorkOrders.map(
          (wo) =>
            `| ${wo.sharedCauseKey} | ${wo.reader} | ${wo.states.join(', ')} | ${String(wo.directories.length)} | ${String(wo.consecutiveNights)} | ${String(wo.totalUnexpectedLost)} | ${wo.causeClassification} |`,
        ),
      );
    }
  }
  return lines;
}
