// Daily self-improvement synthesizer for automated collection operations.
// Pure, deterministic, and strictly privacy-safe: emits only state codes, adapter/source tokens,
// hostnames, office type identifiers, field names, normalized contest patterns, dates, and
// aggregate counts — never person names, office slugs, unit keys, or personal contact fields.
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { normalizeUnmappedContestPattern } from '../gap-priority.ts';
import type { Plan } from './engine.ts';
import { outcomes } from './feedback.ts';
import { methodTrend } from './learning.ts';
import { rotateMethods } from './schedule.ts';

export const SELF_IMPROVE_REPORT_KEY = 'reports/collection/v2/self-improve.json';

const STATE_CODE = /^[A-Z]{2}$/u;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TOKEN = /^[a-z0-9][a-z0-9._:-]{0,120}$/iu;
const HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;
const CIVIC_CONTEST_KEYWORD =
  /\b(?:alderman|aldermen|alderperson|appraiser|assembly|assessor|attorney|auditor|board|burgess|chancellor|circuit|city|clerk|collector|college|commission|commissioner|committee|comptroller|conservation|constable|controller|coroner|council|councilor|councilmember|county|court|defender|delegate|director|district|drainage|education|executive|fire|governor|highway|hospital|house|housing|inspector|judge|justice|legislat\w*|library|magistrate|marshal|mayor|moderator|municipal|office|park|police|port|position|precinct|president|probate|prosecut\w*|recorder|regent|register|representative|road|sanitary|school|seat|select\w*|senate|senator|sheriff|soil|solicitor|state|superintendent|supervisor|surrogate|surveyor|tax|town|township|transit|treasurer|trustee|utility|village|ward|water)\b/iu;

export type AdapterRunStatus = 'ok' | 'format' | 'refused' | 'terms_refused' | 'deferred' | 'error';

export type AdapterRunTelemetry = {
  readonly day: string;
  readonly status: AdapterRunStatus;
  readonly rowsExtracted: number;
  readonly placedHolders?: number;
  readonly layoutDriftEvents?: number;
  readonly parserMisses?: number;
};

export type AdapterTelemetryInput = {
  readonly adapterId: string;
  readonly state: string | null;
  readonly method?: string;
  readonly host?: string | null;
  readonly runs: readonly AdapterRunTelemetry[];
};

export type UnplacedContestTelemetry = {
  readonly state: string;
  readonly contestName: string;
  readonly count: number;
  readonly estimatedOfficesUnlocked?: number;
};

export type HostRefusalTelemetry = {
  readonly host: string;
  readonly state?: string | null;
  readonly refusedCount: number;
  readonly termsRefusedCount?: number;
  readonly empty202Count?: number;
  readonly challengeCount?: number;
  readonly totalRequests: number;
  readonly consecutiveRefusalDays?: number;
};

export type MissingCoverageTelemetry = {
  readonly state: string;
  readonly officeTypeId: string;
  readonly field: string;
  readonly missingCount: number;
  readonly totalOffices: number;
  readonly missingWebsiteUnits?: number;
  readonly hasExistingReader?: boolean;
  readonly estimatedEngineeringUnits?: number;
};

export type StateHolderSnapshot = {
  readonly state: string;
  readonly previousHolders: number;
  readonly currentHolders: number;
  readonly scheduledTurnoverSeats?: number;
};

export type StatutoryExpiryKind =
  'roster_reader' | 'pay_schedule' | 'filing_rule' | 'certificate' | 'calendar';

export type StatutoryExpiryInput = {
  readonly id: string;
  readonly state: string | null;
  readonly kind: StatutoryExpiryKind;
  readonly expiresOn: string;
  readonly affectedOffices: number;
};

export type WinnerKeyCorpusTelemetry = {
  readonly newlyCorroboratedRows: number;
  readonly newlyLabeledPages?: number;
  readonly lastTrainedOn?: string | null;
  readonly currentAgreementRate?: number | null;
};

export type SelfImproveOptions = {
  readonly retrainRowThreshold?: number;
  readonly retrainPageThreshold?: number;
  readonly retrainMinIntervalDays?: number;
  readonly winnerKeyAgreementFloor?: number;
  readonly holderDropRatioThreshold?: number;
  readonly holderDropMinSeats?: number;
  readonly adapterDropRatioThreshold?: number;
  readonly adapterDropMinRows?: number;
  readonly emptyOkStreakThreshold?: number;
  readonly expiryWarningDays?: number;
  readonly expiryUrgentDays?: number;
  readonly maxActions?: number;
};

export type SelfImproveInput = {
  readonly day: string;
  readonly plans?: readonly Plan[];
  readonly adapterRuns?: readonly AdapterTelemetryInput[];
  readonly unplacedContests?: readonly UnplacedContestTelemetry[];
  readonly hostRefusals?: readonly HostRefusalTelemetry[];
  readonly missingCoverage?: readonly MissingCoverageTelemetry[];
  readonly holderSnapshots?: readonly StateHolderSnapshot[];
  readonly expiryCliffs?: readonly StatutoryExpiryInput[];
  readonly winnerKeyCorpus?: WinnerKeyCorpusTelemetry;
  readonly options?: SelfImproveOptions;
};

export const MethodRotationRecommendationSchema = z.strictObject({
  state: z.string().regex(STATE_CODE),
  officeTypeId: z.string().min(1).max(120),
  field: z.string().min(1).max(80),
  action: z.enum([
    'rotate_alternative',
    'boost_priority',
    'probe_after_upgrade',
    'hold_for_repair',
  ]),
  currentOrder: z.array(z.string().min(1).max(80)).min(1),
  recommendedOrder: z.array(z.string().min(1).max(80)).min(1),
  flatEditions: z.int().nonnegative(),
  reason: z.string().min(1).max(240),
});
export type MethodRotationRecommendation = z.infer<typeof MethodRotationRecommendationSchema>;

export const HostBackoffTierSchema = z.enum([
  'standard',
  'elevated',
  'cooldown',
  'owner_review',
  'terms_stop',
]);
export type HostBackoffTier = z.infer<typeof HostBackoffTierSchema>;

export const HostBackoffOverrideSchema = z.strictObject({
  host: z.string().regex(HOSTNAME),
  states: z.array(z.string().regex(STATE_CODE)),
  tier: HostBackoffTierSchema,
  suggestedDelayMs: z.int().nonnegative(),
  maxConcurrent: z.int().nonnegative(),
  refusalRate: z.number().min(0).max(1),
  empty202Count: z.int().nonnegative(),
  consecutiveRefusalDays: z.int().nonnegative(),
  reason: z.string().min(1).max(240),
});
export type HostBackoffOverride = z.infer<typeof HostBackoffOverrideSchema>;

export const SelectorHealingItemSchema = z.strictObject({
  adapterId: z.string().min(1).max(120),
  state: z.string().regex(STATE_CODE).nullable(),
  method: z.string().min(1).max(80).nullable(),
  severityScore: z.number().nonnegative(),
  formatFailureStreak: z.int().nonnegative(),
  silentEmptyOkStreak: z.int().nonnegative(),
  layoutDriftEvents: z.int().nonnegative(),
  parserMisses: z.int().nonnegative(),
  lastPositiveDay: IsoDateSchema.nullable(),
  recommendedRepair: z.string().min(1).max(240),
});
export type SelectorHealingItem = z.infer<typeof SelectorHealingItemSchema>;

export const WinnerKeyRetrainDecisionSchema = z.strictObject({
  shouldRetrain: z.boolean(),
  reasons: z.array(z.string().min(1).max(200)),
  newlyCorroboratedRows: z.int().nonnegative(),
  thresholdRows: z.int().positive(),
  newlyLabeledPages: z.int().nonnegative(),
  thresholdPages: z.int().positive(),
  daysSinceLastTrain: z.int().nonnegative().nullable(),
  agreementBelowFloor: z.boolean(),
  promoteGuard: z.literal('require_non_regression'),
});
export type WinnerKeyRetrainDecision = z.infer<typeof WinnerKeyRetrainDecisionSchema>;

export const GapClosureCategorySchema = z.enum([
  'contest_mapping',
  'selector_repair',
  'website_discovery',
  'reader_expansion',
  'field_rule',
  'method_rotation',
]);
export type GapClosureCategory = z.infer<typeof GapClosureCategorySchema>;

export const RankedGapClosureActionSchema = z.strictObject({
  rank: z.int().positive(),
  category: GapClosureCategorySchema,
  state: z.string().regex(STATE_CODE).nullable(),
  target: z.string().min(1).max(160),
  estimatedOfficesUnlocked: z.int().nonnegative(),
  engineeringUnits: z.number().positive(),
  officesUnlockedPerUnit: z.number().nonnegative(),
  recommendation: z.string().min(1).max(280),
});
export type RankedGapClosureAction = z.infer<typeof RankedGapClosureActionSchema>;

export const SelfImproveAlarmSeveritySchema = z.enum(['critical', 'warning', 'info']);
export type SelfImproveAlarmSeverity = z.infer<typeof SelfImproveAlarmSeveritySchema>;

export const SelfImproveAlarmKindSchema = z.enum([
  'state_holder_drop',
  'adapter_holder_drop',
  'silent_empty_ok_streak',
  'statutory_expiry_cliff',
  'cohort_coverage_loss',
  'winner_key_agreement_drop',
]);
export type SelfImproveAlarmKind = z.infer<typeof SelfImproveAlarmKindSchema>;

export const SelfImproveAlarmSchema = z.strictObject({
  severity: SelfImproveAlarmSeveritySchema,
  kind: SelfImproveAlarmKindSchema,
  state: z.string().regex(STATE_CODE).nullable(),
  target: z.string().min(1).max(160),
  summary: z.string().min(1).max(280),
  metrics: z.record(z.string().min(1).max(60), z.number()),
});
export type SelfImproveAlarm = z.infer<typeof SelfImproveAlarmSchema>;

export const SelfImproveReportSchema = z.strictObject({
  day: IsoDateSchema,
  parameterUpdates: z.strictObject({
    methodRotations: z.array(MethodRotationRecommendationSchema),
    hostBackoffOverrides: z.array(HostBackoffOverrideSchema),
    selectorHealingQueue: z.array(SelectorHealingItemSchema),
    winnerKeyRetrain: WinnerKeyRetrainDecisionSchema,
  }),
  gapClosureActions: z.array(RankedGapClosureActionSchema),
  alarms: z.array(SelfImproveAlarmSchema),
  summary: z.strictObject({
    totalAlarms: z.int().nonnegative(),
    criticalAlarms: z.int().nonnegative(),
    warningAlarms: z.int().nonnegative(),
    healingQueueSize: z.int().nonnegative(),
    hostOverridesCount: z.int().nonnegative(),
    methodRotationsCount: z.int().nonnegative(),
    topActionOfficesPerUnit: z.number().nonnegative(),
    winnerKeyRetrainTriggered: z.boolean(),
  }),
});
export type SelfImproveReport = z.infer<typeof SelfImproveReportSchema>;

/**
 * Bounded method-priority overrides that `prepare()` in `engine.ts` may optionally apply.
 * Maps `${type}|${field}` to an ordered list of preferred methods; never introduces methods
 * outside the playbook's eligible set.
 */
export type MethodPriorityOverrides = ReadonlyMap<string, readonly string[]>;

const DEFAULTS = {
  retrainRowThreshold: 250,
  retrainPageThreshold: 25,
  retrainMinIntervalDays: 7,
  winnerKeyAgreementFloor: 0.95,
  holderDropRatioThreshold: 0.01,
  holderDropMinSeats: 10,
  adapterDropRatioThreshold: 0.25,
  adapterDropMinRows: 5,
  emptyOkStreakThreshold: 2,
  expiryWarningDays: 30,
  expiryUrgentDays: 7,
  maxActions: 25,
} as const;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10_000) / 10_000;
}

function sanitizeState(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const upper = raw.trim().toUpperCase();
  return STATE_CODE.test(upper) ? upper : null;
}

function sanitizeToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed === '' || !TOKEN.test(trimmed) || looksPersonal(trimmed)) return null;
  return trimmed;
}

function sanitizeHost(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/\.$/u, '');
  return HOSTNAME.test(cleaned) ? cleaned : null;
}

function daysBetween(fromDay: string, toDay: string): number | null {
  if (!ISO_DATE.test(fromDay) || !ISO_DATE.test(toDay)) return null;
  const a = Date.parse(`${fromDay}T00:00:00Z`);
  const b = Date.parse(`${toDay}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 86_400_000);
}

function computeMethodRotations(plans: readonly Plan[]): MethodRotationRecommendation[] {
  const recommendations: MethodRotationRecommendation[] = [];
  const seen = new Set<string>();

  for (const plan of plans) {
    const state = sanitizeState(plan.state);
    if (!state) continue;

    const history = outcomes(state, plan.receipts);
    const trends = methodTrend(history);
    const trendByMethod = new Map(trends.map((t) => [t.method, t]));

    const flatByCohort = new Map<string, number>();
    for (const metric of plan.metrics) {
      flatByCohort.set(`${metric.type}|${metric.field}`, metric.flat);
    }

    const sampleMethodsByCohort = new Map<string, readonly string[]>();
    for (const action of plan.actions) {
      const cohortKey = `${action.type}|${action.field}`;
      if (!sampleMethodsByCohort.has(cohortKey) && action.methods.length > 0) {
        sampleMethodsByCohort.set(cohortKey, action.methods);
      }
    }

    for (const [cohortKey, currentOrder] of sampleMethodsByCohort) {
      const sep = cohortKey.indexOf('|');
      if (sep <= 0) continue;
      const officeTypeId = cohortKey.slice(0, sep);
      const field = cohortKey.slice(sep + 1);
      const flatEditions = flatByCohort.get(cohortKey) ?? 0;
      const lead = currentOrder[0];
      if (!lead) continue;
      const leadTrend = trendByMethod.get(lead);

      const dedupKey = `${state}|${officeTypeId}|${field}`;
      if (seen.has(dedupKey)) continue;

      if (leadTrend && leadTrend.status === 'demoted' && currentOrder.length > 1) {
        const rotated = [...currentOrder.slice(1), lead];
        seen.add(dedupKey);
        recommendations.push({
          state,
          officeTypeId,
          field,
          action: 'rotate_alternative',
          currentOrder: [...currentOrder],
          recommendedOrder: rotated,
          flatEditions,
          reason: `Lead method "${lead}" has ${String(leadTrend.consecutiveZeroYield)} consecutive zero-yield attempts (${leadTrend.reason ?? 'low_yield'}); rotate alternative ahead while retaining "${lead}" for repair verification`,
        });
        continue;
      }

      if (leadTrend && leadTrend.status === 'repair_needed') {
        seen.add(dedupKey);
        recommendations.push({
          state,
          officeTypeId,
          field,
          action: 'hold_for_repair',
          currentOrder: [...currentOrder],
          recommendedOrder: [...currentOrder],
          flatEditions,
          reason: `Lead method "${lead}" yield-per-cost dropped sharply (ratio ${String(leadTrend.yieldPerCostRatio ?? 0)}); inspect reader before reassigning full state budget`,
        });
        continue;
      }

      if (flatEditions >= 2 && currentOrder.length > 1) {
        const rotated = rotateMethods(currentOrder, flatEditions);
        if (rotated[0] !== currentOrder[0]) {
          seen.add(dedupKey);
          recommendations.push({
            state,
            officeTypeId,
            field,
            action: 'rotate_alternative',
            currentOrder: [...currentOrder],
            recommendedOrder: rotated,
            flatEditions,
            reason: `Cohort stayed flat for ${String(flatEditions)} consecutive editions; rotate next equivalent source method ahead of "${lead}"`,
          });
        }
      }
    }
  }

  return recommendations.sort(
    (a, b) =>
      b.flatEditions - a.flatEditions ||
      byteOrder(a.state, b.state) ||
      byteOrder(a.officeTypeId, b.officeTypeId) ||
      byteOrder(a.field, b.field),
  );
}

function computeHostBackoffOverrides(
  refusals: readonly HostRefusalTelemetry[],
): HostBackoffOverride[] {
  const byHost = new Map<
    string,
    {
      host: string;
      states: Set<string>;
      refusedCount: number;
      termsRefusedCount: number;
      empty202Count: number;
      challengeCount: number;
      totalRequests: number;
      consecutiveRefusalDays: number;
    }
  >();

  for (const row of refusals) {
    const host = sanitizeHost(row.host);
    if (!host) continue;
    const state = sanitizeState(row.state);
    const entry = byHost.get(host) ?? {
      host,
      states: new Set<string>(),
      refusedCount: 0,
      termsRefusedCount: 0,
      empty202Count: 0,
      challengeCount: 0,
      totalRequests: 0,
      consecutiveRefusalDays: 0,
    };
    if (state) entry.states.add(state);
    entry.refusedCount += Math.max(0, Math.round(row.refusedCount));
    entry.termsRefusedCount += Math.max(0, Math.round(row.termsRefusedCount ?? 0));
    entry.empty202Count += Math.max(0, Math.round(row.empty202Count ?? 0));
    entry.challengeCount += Math.max(0, Math.round(row.challengeCount ?? 0));
    entry.totalRequests += Math.max(0, Math.round(row.totalRequests));
    entry.consecutiveRefusalDays = Math.max(
      entry.consecutiveRefusalDays,
      Math.max(0, Math.round(row.consecutiveRefusalDays ?? 0)),
    );
    byHost.set(host, entry);
  }

  const tierRank: Readonly<Record<HostBackoffTier, number>> = {
    terms_stop: 0,
    owner_review: 1,
    cooldown: 2,
    elevated: 3,
    standard: 4,
  };

  const overrides: HostBackoffOverride[] = [];
  for (const entry of byHost.values()) {
    const effectiveRefusals =
      entry.refusedCount + entry.termsRefusedCount + entry.empty202Count + entry.challengeCount;
    if (effectiveRefusals === 0) continue;
    const denom = Math.max(entry.totalRequests, effectiveRefusals, 1);
    const refusalRate = round4(Math.min(1, effectiveRefusals / denom));

    let tier: HostBackoffTier;
    let suggestedDelayMs: number;
    let maxConcurrent: number;
    let reason: string;

    if (entry.termsRefusedCount > 0) {
      tier = 'terms_stop';
      suggestedDelayMs = 0;
      maxConcurrent = 0;
      reason = `Host returned ${String(entry.termsRefusedCount)} terms-refusal signal(s); halt automated collection until terms are reviewed`;
    } else if (
      entry.challengeCount > 0 ||
      entry.empty202Count >= 3 ||
      (refusalRate >= 0.8 && entry.consecutiveRefusalDays >= 2)
    ) {
      tier = 'owner_review';
      suggestedDelayMs = 60_000;
      maxConcurrent = 0;
      reason = `Repeated refusal pattern (${(refusalRate * 100).toFixed(0)}% refused, ${String(entry.empty202Count)} empty-202, ${String(entry.challengeCount)} challenge); stop retries and queue for owner review or records request`;
    } else if (refusalRate >= 0.5 || entry.consecutiveRefusalDays >= 2) {
      tier = 'cooldown';
      suggestedDelayMs = 15_000;
      maxConcurrent = 1;
      reason = `High refusal rate (${(refusalRate * 100).toFixed(0)}% over ${String(denom)} requests); apply 15s backoff and single-flight cap`;
    } else if (refusalRate >= 0.2 || entry.empty202Count > 0) {
      tier = 'elevated';
      suggestedDelayMs = 5_000;
      maxConcurrent = 1;
      reason = `Elevated host refusals (${(refusalRate * 100).toFixed(0)}% refused); throttle to 5s delay and single concurrent request`;
    } else {
      continue;
    }

    overrides.push({
      host: entry.host,
      states: [...entry.states].sort(byteOrder),
      tier,
      suggestedDelayMs,
      maxConcurrent,
      refusalRate,
      empty202Count: entry.empty202Count,
      consecutiveRefusalDays: entry.consecutiveRefusalDays,
      reason,
    });
  }

  return overrides.sort(
    (a, b) =>
      tierRank[a.tier] - tierRank[b.tier] ||
      b.refusalRate - a.refusalRate ||
      b.empty202Count - a.empty202Count ||
      byteOrder(a.host, b.host),
  );
}

function evaluateAdapters(
  adapters: readonly AdapterTelemetryInput[],
  opts: Required<SelfImproveOptions>,
): {
  readonly healingQueue: SelectorHealingItem[];
  readonly adapterAlarms: SelfImproveAlarm[];
  readonly adapterUnlockEstimates: Map<string, number>;
} {
  const healingQueue: SelectorHealingItem[] = [];
  const adapterAlarms: SelfImproveAlarm[] = [];
  const adapterUnlockEstimates = new Map<string, number>();

  for (const adapter of adapters) {
    const adapterId = sanitizeToken(adapter.adapterId);
    if (!adapterId || adapter.runs.length === 0) continue;
    const state = sanitizeState(adapter.state);
    const method = sanitizeToken(adapter.method);

    const sortedRuns = [...adapter.runs]
      .filter((r) => ISO_DATE.test(r.day))
      .sort((a, b) => byteOrder(a.day, b.day));
    if (sortedRuns.length === 0) continue;

    let formatFailureStreak = 0;
    for (let i = sortedRuns.length - 1; i >= 0; i -= 1) {
      if (sortedRuns[i]?.status === 'format') formatFailureStreak += 1;
      else break;
    }

    let silentEmptyOkStreak = 0;
    for (let i = sortedRuns.length - 1; i >= 0; i -= 1) {
      const r = sortedRuns[i];
      if (r && r.status === 'ok' && r.rowsExtracted === 0) silentEmptyOkStreak += 1;
      else break;
    }

    let lastPositiveDay: string | null = null;
    let lastPositiveRows = 0;
    let layoutDriftEvents = 0;
    let parserMisses = 0;
    for (const r of sortedRuns) {
      layoutDriftEvents += Math.max(0, Math.round(r.layoutDriftEvents ?? 0));
      parserMisses += Math.max(0, Math.round(r.parserMisses ?? 0));
      if (r.rowsExtracted > 0) {
        lastPositiveDay = r.day;
        lastPositiveRows = r.rowsExtracted;
      }
    }

    const latest = sortedRuns.at(-1);
    const prev = sortedRuns.length >= 2 ? sortedRuns.at(-2) : undefined;
    if (latest && prev && prev.rowsExtracted >= opts.adapterDropMinRows) {
      const drop = prev.rowsExtracted - latest.rowsExtracted;
      const dropRatio = drop / prev.rowsExtracted;
      if (drop >= opts.adapterDropMinRows && dropRatio >= opts.adapterDropRatioThreshold) {
        adapterAlarms.push({
          severity: latest.rowsExtracted === 0 ? 'critical' : 'warning',
          kind: 'adapter_holder_drop',
          state,
          target: adapterId,
          summary: `Adapter "${adapterId}" dropped from ${String(prev.rowsExtracted)} to ${String(latest.rowsExtracted)} extracted rows (${(dropRatio * 100).toFixed(1)}% drop)`,
          metrics: {
            previousRows: prev.rowsExtracted,
            currentRows: latest.rowsExtracted,
            dropRatio: round4(dropRatio),
          },
        });
      }
    }

    if (silentEmptyOkStreak >= opts.emptyOkStreakThreshold && lastPositiveDay !== null) {
      adapterAlarms.push({
        severity: silentEmptyOkStreak >= opts.emptyOkStreakThreshold + 1 ? 'critical' : 'warning',
        kind: 'silent_empty_ok_streak',
        state,
        target: adapterId,
        summary: `Adapter "${adapterId}" returned status=ok with 0 rows for ${String(silentEmptyOkStreak)} consecutive runs after yielding ${String(lastPositiveRows)} rows on ${lastPositiveDay}`,
        metrics: {
          silentEmptyOkStreak,
          lastPositiveRows,
          layoutDriftEvents,
        },
      });
    }

    const needsHealing =
      formatFailureStreak >= 1 ||
      (silentEmptyOkStreak >= opts.emptyOkStreakThreshold && lastPositiveDay !== null) ||
      layoutDriftEvents >= 2 ||
      parserMisses >= 5;

    if (needsHealing) {
      const severityScore = round2(
        formatFailureStreak * 35 +
          silentEmptyOkStreak * (lastPositiveDay ? 30 : 10) +
          Math.min(layoutDriftEvents, 20) * 6 +
          Math.min(parserMisses, 50) * 1.2 +
          Math.min(lastPositiveRows, 200) * 0.25,
      );
      const recommendedRepair =
        formatFailureStreak > 0
          ? 'Replay saved page fixture and update DOM/table parser selectors for schema change'
          : silentEmptyOkStreak >= opts.emptyOkStreakThreshold && lastPositiveDay !== null
            ? 'Inspect silent empty-ok HTML structure for selector drift or moved roster link'
            : layoutDriftEvents >= 2
              ? 'Update layout-drift selector rules and verify extracted seat counts against saved fingerprint'
              : 'Expand card/table row extraction patterns to recover recurring parser misses';

      healingQueue.push({
        adapterId,
        state,
        method,
        severityScore,
        formatFailureStreak,
        silentEmptyOkStreak,
        layoutDriftEvents,
        parserMisses,
        lastPositiveDay,
        recommendedRepair,
      });
      if (lastPositiveRows > 0) {
        adapterUnlockEstimates.set(adapterId, lastPositiveRows);
      }
    }
  }

  healingQueue.sort(
    (a, b) =>
      b.severityScore - a.severityScore ||
      b.formatFailureStreak - a.formatFailureStreak ||
      b.silentEmptyOkStreak - a.silentEmptyOkStreak ||
      byteOrder(a.adapterId, b.adapterId),
  );

  return { healingQueue, adapterAlarms, adapterUnlockEstimates };
}

function evaluateWinnerKeyRetrain(
  day: string,
  corpus: WinnerKeyCorpusTelemetry | undefined,
  opts: Required<SelfImproveOptions>,
): { readonly decision: WinnerKeyRetrainDecision; readonly alarm: SelfImproveAlarm | null } {
  const rows = Math.max(0, Math.round(corpus?.newlyCorroboratedRows ?? 0));
  const pages = Math.max(0, Math.round(corpus?.newlyLabeledPages ?? 0));
  const rawDays =
    corpus?.lastTrainedOn && ISO_DATE.test(corpus.lastTrainedOn)
      ? daysBetween(corpus.lastTrainedOn, day)
      : null;
  const daysSinceLastTrain = rawDays !== null && rawDays >= 0 ? rawDays : null;
  const agreement = corpus?.currentAgreementRate ?? null;
  const agreementBelowFloor =
    agreement !== null && Number.isFinite(agreement) && agreement < opts.winnerKeyAgreementFloor;

  const reasons: string[] = [];
  if (rows >= opts.retrainRowThreshold) {
    reasons.push(
      `newly corroborated ground-truth rows (${String(rows)}) met threshold (${String(opts.retrainRowThreshold)})`,
    );
  }
  if (pages >= opts.retrainPageThreshold) {
    reasons.push(
      `newly labeled pages (${String(pages)}) met threshold (${String(opts.retrainPageThreshold)})`,
    );
  }
  if (agreementBelowFloor) {
    reasons.push(
      `held-out agreement (${(agreement * 100).toFixed(1)}%) dropped below ${(opts.winnerKeyAgreementFloor * 100).toFixed(0)}% floor`,
    );
  }

  const intervalReady =
    daysSinceLastTrain === null ||
    daysSinceLastTrain >= opts.retrainMinIntervalDays ||
    agreementBelowFloor;
  const shouldRetrain = reasons.length > 0 && intervalReady;
  if (reasons.length > 0 && !intervalReady) {
    reasons.push(
      `deferred by ${String(opts.retrainMinIntervalDays)}-day retrain cooldown (${String(daysSinceLastTrain)}d since last run)`,
    );
  }

  const alarm: SelfImproveAlarm | null = agreementBelowFloor
    ? {
        severity: agreement < opts.winnerKeyAgreementFloor - 0.05 ? 'critical' : 'warning',
        kind: 'winner_key_agreement_drop',
        state: null,
        target: 'winner-key-scorer',
        summary: `Winner-key held-out agreement fell to ${(agreement * 100).toFixed(1)}% (floor ${(opts.winnerKeyAgreementFloor * 100).toFixed(0)}%); hold weight promotion until retrained model passes non-regression check`,
        metrics: {
          agreementRate: round4(agreement),
          agreementFloor: opts.winnerKeyAgreementFloor,
        },
      }
    : null;

  return {
    decision: {
      shouldRetrain,
      reasons,
      newlyCorroboratedRows: rows,
      thresholdRows: opts.retrainRowThreshold,
      newlyLabeledPages: pages,
      thresholdPages: opts.retrainPageThreshold,
      daysSinceLastTrain,
      agreementBelowFloor,
      promoteGuard: 'require_non_regression',
    },
    alarm,
  };
}

function computeStateAndExpiryAlarms(
  day: string,
  plans: readonly Plan[],
  snapshots: readonly StateHolderSnapshot[],
  cliffs: readonly StatutoryExpiryInput[],
  opts: Required<SelfImproveOptions>,
): SelfImproveAlarm[] {
  const alarms: SelfImproveAlarm[] = [];

  for (const snap of snapshots) {
    const state = sanitizeState(snap.state);
    if (!state || snap.previousHolders <= 0) continue;
    const rawDrop = snap.previousHolders - snap.currentHolders;
    const scheduled = Math.max(0, Math.round(snap.scheduledTurnoverSeats ?? 0));
    const unexplainedDrop = Math.max(0, rawDrop - scheduled);
    const dropRatio = unexplainedDrop / snap.previousHolders;
    if (unexplainedDrop >= opts.holderDropMinSeats && dropRatio >= opts.holderDropRatioThreshold) {
      alarms.push({
        severity: dropRatio >= 0.05 ? 'critical' : 'warning',
        kind: 'state_holder_drop',
        state,
        target: `${state}:holders`,
        summary: `${state} lost ${String(unexplainedDrop)} unexplained holders (${(dropRatio * 100).toFixed(2)}% of ${String(snap.previousHolders)}, excluding ${String(scheduled)} scheduled turnover seats)`,
        metrics: {
          previousHolders: snap.previousHolders,
          currentHolders: snap.currentHolders,
          unexplainedDrop,
          scheduledTurnoverSeats: scheduled,
          dropRatio: round4(dropRatio),
        },
      });
    }
  }

  for (const plan of plans) {
    const state = sanitizeState(plan.state);
    if (!state) continue;
    for (const metric of plan.metrics) {
      const losses = metric.change?.losses ?? 0;
      const negDelta = metric.delta !== null && metric.delta < 0 ? Math.abs(metric.delta) : 0;
      const lostCount = Math.max(losses, negDelta);
      if (lostCount <= 0 || metric.n <= 0) continue;
      const lossRatio = lostCount / metric.n;
      if (lostCount >= 5 || lossRatio >= 0.05) {
        alarms.push({
          severity: lossRatio >= 0.15 ? 'critical' : 'warning',
          kind: 'cohort_coverage_loss',
          state,
          target: `${state}/${metric.type}:${metric.field}`,
          summary: `${state} ${metric.type} lost ${String(lostCount)} of ${String(metric.n)} offices on field "${metric.field}"`,
          metrics: {
            lostCount,
            totalOffices: metric.n,
            observed: metric.observed,
            lossRatio: round4(lossRatio),
          },
        });
      }
    }
  }

  for (const cliff of cliffs) {
    const id = sanitizeToken(cliff.id);
    if (!id || !ISO_DATE.test(cliff.expiresOn)) continue;
    const daysUntil = daysBetween(day, cliff.expiresOn);
    if (daysUntil === null || daysUntil > opts.expiryWarningDays) continue;
    const state = sanitizeState(cliff.state);
    const affected = Math.max(0, Math.round(cliff.affectedOffices));
    const severity: SelfImproveAlarmSeverity =
      daysUntil <= 0 || daysUntil <= opts.expiryUrgentDays ? 'critical' : 'warning';
    const timing =
      daysUntil < 0
        ? `expired ${String(Math.abs(daysUntil))} day(s) ago on ${cliff.expiresOn}`
        : daysUntil === 0
          ? `expires today (${cliff.expiresOn})`
          : `expires in ${String(daysUntil)} day(s) on ${cliff.expiresOn}`;

    alarms.push({
      severity,
      kind: 'statutory_expiry_cliff',
      state,
      target: id,
      summary: `${cliff.kind} "${id}" ${timing} affecting ${String(affected)} office(s)`,
      metrics: {
        daysUntilExpiry: daysUntil,
        affectedOffices: affected,
      },
    });
  }

  return alarms;
}

function buildGapClosureActions(
  unplacedContests: readonly UnplacedContestTelemetry[],
  missingCoverage: readonly MissingCoverageTelemetry[],
  healingQueue: readonly SelectorHealingItem[],
  adapterUnlockEstimates: ReadonlyMap<string, number>,
  methodRotations: readonly MethodRotationRecommendation[],
  maxActions: number,
): RankedGapClosureAction[] {
  type RawAction = Omit<RankedGapClosureAction, 'rank'>;
  const items: RawAction[] = [];

  // 1. Grouped unplaced contests normalized into reusable contest-mapping patterns.
  const contestGroups = new Map<
    string,
    { state: string; pattern: string; count: number; offices: number }
  >();
  for (const row of unplacedContests) {
    const state = sanitizeState(row.state);
    if (!state || row.count <= 0) continue;
    const rawName = row.contestName.replace(/\s+/gu, ' ').trim();
    if (rawName === '' || looksPersonal(rawName) || !CIVIC_CONTEST_KEYWORD.test(rawName)) continue;
    const pattern = normalizeUnmappedContestPattern(rawName);
    if (pattern === '' || looksPersonal(pattern) || !CIVIC_CONTEST_KEYWORD.test(pattern)) continue;
    const key = `${state}|${pattern}`;
    const existing = contestGroups.get(key) ?? { state, pattern, count: 0, offices: 0 };
    existing.count += Math.round(row.count);
    existing.offices += Math.round(row.estimatedOfficesUnlocked ?? row.count);
    contestGroups.set(key, existing);
  }
  for (const g of contestGroups.values()) {
    const engineeringUnits = 0.5;
    items.push({
      category: 'contest_mapping',
      state: g.state,
      target: `${g.state}:${g.pattern}`,
      estimatedOfficesUnlocked: g.offices,
      engineeringUnits,
      officesUnlockedPerUnit: round2(g.offices / engineeringUnits),
      recommendation: `Add parameterized contest-map rule for "${g.pattern}" in ${g.state} (${String(g.count)} unplaced contests)`,
    });
  }

  // 2. Stale-selector repairs with known prior holder yield.
  for (const h of healingQueue) {
    const unlocked = adapterUnlockEstimates.get(h.adapterId) ?? Math.max(1, h.parserMisses);
    const engineeringUnits = h.formatFailureStreak > 0 ? 1 : 0.75;
    items.push({
      category: 'selector_repair',
      state: h.state,
      target: h.adapterId,
      estimatedOfficesUnlocked: unlocked,
      engineeringUnits,
      officesUnlockedPerUnit: round2(unlocked / engineeringUnits),
      recommendation: h.recommendedRepair,
    });
  }

  // 3. Missing website discovery, reader expansion, or field rules.
  for (const gap of missingCoverage) {
    const state = sanitizeState(gap.state);
    const officeTypeId = sanitizeToken(gap.officeTypeId);
    const field = sanitizeToken(gap.field);
    if (!state || !officeTypeId || !field || gap.missingCount <= 0) continue;

    const missingWebsites = Math.max(0, Math.round(gap.missingWebsiteUnits ?? 0));
    const isFilingOrStatuteField =
      field === 'filingBasics' ||
      field === 'filingDestination' ||
      field === 'nearBasics' ||
      field === 'eligibility' ||
      field === 'paySignal' ||
      field === 'powers' ||
      field === 'termLength';

    const category: GapClosureCategory =
      missingWebsites > 0 && missingWebsites >= gap.missingCount * 0.4
        ? 'website_discovery'
        : isFilingOrStatuteField
          ? 'field_rule'
          : 'reader_expansion';

    const defaultUnits =
      category === 'field_rule'
        ? 1
        : category === 'website_discovery'
          ? 1.5
          : gap.hasExistingReader
            ? 1.5
            : 3;
    const engineeringUnits =
      gap.estimatedEngineeringUnits !== undefined && gap.estimatedEngineeringUnits > 0
        ? round2(gap.estimatedEngineeringUnits)
        : defaultUnits;

    const unlocked = Math.round(gap.missingCount);
    const recommendation =
      category === 'website_discovery'
        ? `Discover official websites for ${String(missingWebsites)} missing ${state} ${officeTypeId} units to unlock "${field}" coverage`
        : category === 'field_rule'
          ? `Add statute-cited "${field}" rule for ${state} ${officeTypeId} covering ${String(unlocked)} offices`
          : gap.hasExistingReader
            ? `Expand or fix existing reader matching for ${state} ${officeTypeId} (${String(unlocked)} missing "${field}")`
            : `Build statewide/county bulk directory reader for ${state} ${officeTypeId} (${String(unlocked)} missing "${field}")`;

    items.push({
      category,
      state,
      target: `${state}/${officeTypeId}:${field}`,
      estimatedOfficesUnlocked: unlocked,
      engineeringUnits,
      officesUnlockedPerUnit: round2(unlocked / engineeringUnits),
      recommendation,
    });
  }

  // 4. Automatic method rotations with zero engineering cost (0.25 unit floor for sorting).
  for (const rot of methodRotations) {
    if (rot.action !== 'rotate_alternative') continue;
    const unlocked = Math.max(1, rot.flatEditions * 5);
    const engineeringUnits = 0.25;
    items.push({
      category: 'method_rotation',
      state: rot.state,
      target: `${rot.state}/${rot.officeTypeId}:${rot.field}`,
      estimatedOfficesUnlocked: unlocked,
      engineeringUnits,
      officesUnlockedPerUnit: round2(unlocked / engineeringUnits),
      recommendation: `Rotate ${rot.state} ${rot.officeTypeId} (${rot.field}) from "${rot.currentOrder[0] ?? ''}" to "${rot.recommendedOrder[0] ?? ''}"`,
    });
  }

  return items
    .sort(
      (a, b) =>
        b.officesUnlockedPerUnit - a.officesUnlockedPerUnit ||
        b.estimatedOfficesUnlocked - a.estimatedOfficesUnlocked ||
        byteOrder(a.category, b.category) ||
        byteOrder(a.state ?? '', b.state ?? '') ||
        byteOrder(a.target, b.target),
    )
    .slice(0, Math.max(0, maxActions))
    .map((item, idx) => ({ rank: idx + 1, ...item }));
}

/**
 * Extracts aggregate, privacy-safe coverage gaps from collection plans so callers can feed
 * `Plan[]` directly into `synthesizeSelfImprovement` without duplicating metric scans.
 */
export function extractPlanCoverageGaps(plans: readonly Plan[]): MissingCoverageTelemetry[] {
  const gaps: MissingCoverageTelemetry[] = [];
  for (const plan of plans) {
    const state = sanitizeState(plan.state);
    if (!state) continue;
    const activeTypes = new Set(plan.actions.map((a) => `${a.type}|${a.field}`));
    for (const metric of plan.metrics) {
      const missing = Math.max(0, metric.n - metric.observed);
      if (missing <= 0 || metric.deficit <= 0) continue;
      gaps.push({
        state,
        officeTypeId: metric.type,
        field: metric.field,
        missingCount: missing,
        totalOffices: metric.n,
        hasExistingReader: activeTypes.has(`${metric.type}|${metric.field}`),
      });
    }
  }
  return gaps;
}

/**
 * Converts method-rotation recommendations for a single state into a bounded override map that
 * `prepare()` in `engine.ts` can consume directly.
 */
export function toMethodPriorityOverrides(
  report: SelfImproveReport,
  state: string,
): MethodPriorityOverrides {
  const targetState = sanitizeState(state);
  const map = new Map<string, readonly string[]>();
  if (!targetState) return map;
  for (const rec of report.parameterUpdates.methodRotations) {
    if (rec.state !== targetState || rec.action !== 'rotate_alternative') continue;
    map.set(`${rec.officeTypeId}|${rec.field}`, rec.recommendedOrder);
  }
  return map;
}

/**
 * Synthesizes daily self-improvement engine parameter updates, ranked high-ROI gap-closure
 * actions, and privacy-safe regression/expiry alarms from daily collection telemetry.
 */
export function synthesizeSelfImprovement(input: SelfImproveInput): SelfImproveReport {
  if (!ISO_DATE.test(input.day)) {
    throw new RangeError(`Invalid self-improve day: ${input.day}`);
  }
  const opts: Required<SelfImproveOptions> = {
    retrainRowThreshold: Math.max(
      1,
      Math.floor(input.options?.retrainRowThreshold ?? DEFAULTS.retrainRowThreshold),
    ),
    retrainPageThreshold: Math.max(
      1,
      Math.floor(input.options?.retrainPageThreshold ?? DEFAULTS.retrainPageThreshold),
    ),
    retrainMinIntervalDays: Math.max(
      0,
      Math.floor(input.options?.retrainMinIntervalDays ?? DEFAULTS.retrainMinIntervalDays),
    ),
    winnerKeyAgreementFloor: Math.min(
      1,
      Math.max(0, input.options?.winnerKeyAgreementFloor ?? DEFAULTS.winnerKeyAgreementFloor),
    ),
    holderDropRatioThreshold: Math.min(
      1,
      Math.max(0, input.options?.holderDropRatioThreshold ?? DEFAULTS.holderDropRatioThreshold),
    ),
    holderDropMinSeats: Math.max(
      1,
      Math.floor(input.options?.holderDropMinSeats ?? DEFAULTS.holderDropMinSeats),
    ),
    adapterDropRatioThreshold: Math.min(
      1,
      Math.max(0, input.options?.adapterDropRatioThreshold ?? DEFAULTS.adapterDropRatioThreshold),
    ),
    adapterDropMinRows: Math.max(
      1,
      Math.floor(input.options?.adapterDropMinRows ?? DEFAULTS.adapterDropMinRows),
    ),
    emptyOkStreakThreshold: Math.max(
      1,
      Math.floor(input.options?.emptyOkStreakThreshold ?? DEFAULTS.emptyOkStreakThreshold),
    ),
    expiryWarningDays: Math.max(
      1,
      Math.floor(input.options?.expiryWarningDays ?? DEFAULTS.expiryWarningDays),
    ),
    expiryUrgentDays: Math.max(
      1,
      Math.floor(input.options?.expiryUrgentDays ?? DEFAULTS.expiryUrgentDays),
    ),
    maxActions: Math.max(0, Math.floor(input.options?.maxActions ?? DEFAULTS.maxActions)),
  };

  const plans = input.plans ?? [];
  const methodRotations = computeMethodRotations(plans);
  const hostBackoffOverrides = computeHostBackoffOverrides(input.hostRefusals ?? []);
  const { healingQueue, adapterAlarms, adapterUnlockEstimates } = evaluateAdapters(
    input.adapterRuns ?? [],
    opts,
  );
  const { decision: winnerKeyRetrain, alarm: winnerKeyAlarm } = evaluateWinnerKeyRetrain(
    input.day,
    input.winnerKeyCorpus,
    opts,
  );
  const stateAndExpiryAlarms = computeStateAndExpiryAlarms(
    input.day,
    plans,
    input.holderSnapshots ?? [],
    input.expiryCliffs ?? [],
    opts,
  );

  const severityOrder: Readonly<Record<SelfImproveAlarmSeverity, number>> = {
    critical: 0,
    warning: 1,
    info: 2,
  };
  const alarms = [
    ...adapterAlarms,
    ...stateAndExpiryAlarms,
    ...(winnerKeyAlarm ? [winnerKeyAlarm] : []),
  ].sort(
    (a, b) =>
      severityOrder[a.severity] - severityOrder[b.severity] ||
      byteOrder(a.kind, b.kind) ||
      byteOrder(a.state ?? '', b.state ?? '') ||
      byteOrder(a.target, b.target),
  );

  const coverageInputs =
    input.missingCoverage !== undefined ? input.missingCoverage : extractPlanCoverageGaps(plans);
  const gapClosureActions = buildGapClosureActions(
    input.unplacedContests ?? [],
    coverageInputs,
    healingQueue,
    adapterUnlockEstimates,
    methodRotations,
    opts.maxActions,
  );

  const report: SelfImproveReport = {
    day: input.day,
    parameterUpdates: {
      methodRotations,
      hostBackoffOverrides,
      selectorHealingQueue: healingQueue,
      winnerKeyRetrain,
    },
    gapClosureActions,
    alarms,
    summary: {
      totalAlarms: alarms.length,
      criticalAlarms: alarms.filter((a) => a.severity === 'critical').length,
      warningAlarms: alarms.filter((a) => a.severity === 'warning').length,
      healingQueueSize: healingQueue.length,
      hostOverridesCount: hostBackoffOverrides.length,
      methodRotationsCount: methodRotations.length,
      topActionOfficesPerUnit: gapClosureActions[0]?.officesUnlockedPerUnit ?? 0,
      winnerKeyRetrainTriggered: winnerKeyRetrain.shouldRetrain,
    },
  };

  return SelfImproveReportSchema.parse(report);
}

/** Renders a concise, privacy-safe markdown summary for daily operations reports. */
export function renderSelfImproveMarkdown(report: SelfImproveReport): string[] {
  const lines: string[] = [
    `### Daily self-improvement report (${report.day})`,
    '',
    `- Alarms: ${String(report.summary.totalAlarms)} (${String(report.summary.criticalAlarms)} critical, ${String(report.summary.warningAlarms)} warning)`,
    `- Parameter updates: ${String(report.summary.methodRotationsCount)} method rotations, ${String(report.summary.hostOverridesCount)} host backoff overrides, ${String(report.summary.healingQueueSize)} selector heals`,
    `- Winner-key retrain: ${report.parameterUpdates.winnerKeyRetrain.shouldRetrain ? 'TRIGGERED' : 'not triggered'} (${String(report.parameterUpdates.winnerKeyRetrain.newlyCorroboratedRows)}/${String(report.parameterUpdates.winnerKeyRetrain.thresholdRows)} rows)`,
  ];

  if (report.alarms.length > 0) {
    lines.push(
      '',
      '#### Regression and expiry alarms',
      '',
      '| Severity | Kind | State | Target | Summary |',
      '|---|---|---|---|---|',
      ...report.alarms.map(
        (a) => `| ${a.severity} | ${a.kind} | ${a.state ?? '—'} | ${a.target} | ${a.summary} |`,
      ),
    );
  }

  if (report.gapClosureActions.length > 0) {
    lines.push(
      '',
      '#### Highest-ROI gap-closure upgrades',
      '',
      '| Rank | Category | State | Target | Offices | Eng. units | Offices/unit |',
      '|---:|---|---|---|---:|---:|---:|',
      ...report.gapClosureActions.map(
        (a) =>
          `| ${String(a.rank)} | ${a.category} | ${a.state ?? '—'} | ${a.target} | ${String(a.estimatedOfficesUnlocked)} | ${a.engineeringUnits.toFixed(2)} | ${a.officesUnlockedPerUnit.toFixed(2)} |`,
      ),
    );
  }

  return lines;
}
