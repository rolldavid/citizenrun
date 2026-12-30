// Split snapshot pipeline: inventory, acquisition by eligible source/shard, and disposition with
// distinct failure taxonomy and reconciliation against the overlapping hourly snapshot route.
import { IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { hasMarker } from '../lib/data-files.ts';
import type { SnapshotSource } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import { isDue } from './archiver.ts';
import type { SnapshotOutcome } from './archiver.ts';

export const MAX_SNAPSHOT_SHARDS = 12;

const SAFE_PLAN_ID = /^[A-Za-z0-9-]{1,64}$/;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * Distinct disposition categories so missing dependencies, parser errors, restrictions
 * (robots/terms/blocked/challenges), transport failures, and ordinary no-change never collapse
 * into one root cause.
 */
export const SnapshotCategorySchema = z.enum([
  'saved',
  'unchanged',
  'restriction',
  'missing_dependency',
  'parser_error',
  'transport_error',
]);
export type SnapshotCategory = z.infer<typeof SnapshotCategorySchema>;

const MISSING_DEPENDENCY_REASONS: ReadonlySet<string> = new Set([
  'browser',
  'needs_browser',
  'unknown_recipe',
  'no_elections',
  'no_link',
  'not_enabled',
  'missing_dependency',
]);

const PARSER_ERROR_REASONS: ReadonlySet<string> = new Set([
  'parser_error',
  'not_this_list',
  'invalid_format',
  'decode_error',
  'malformed_export',
]);

const RESTRICTION_REASONS: ReadonlySet<string> = new Set([
  'blocked',
  'marker',
  'robots',
  'terms',
  'terms_unread',
  'blocked_host',
  'local_only',
  'forbidden',
  'disallowed',
  'challenge',
]);

/**
 * Classifies one archiver outcome into its distinct root-cause category.
 */
export function classifySnapshotOutcome(outcome: SnapshotOutcome): SnapshotCategory {
  if (outcome.result === 'saved') return 'saved';
  if (outcome.result === 'unchanged') return 'unchanged';
  if (
    outcome.result === 'refused' ||
    outcome.result === 'disallowed' ||
    outcome.result === 'challenge'
  ) {
    return 'restriction';
  }
  const reason = (outcome.reason ?? '').toLowerCase();
  if (outcome.result === 'skipped') {
    if (reason === 'blocked' || RESTRICTION_REASONS.has(reason)) return 'restriction';
    return 'missing_dependency';
  }
  // outcome.result === 'error'
  if (PARSER_ERROR_REASONS.has(reason) || reason.includes('parse') || reason.includes('format')) {
    return 'parser_error';
  }
  if (
    MISSING_DEPENDENCY_REASONS.has(reason) ||
    reason.includes('browser') ||
    reason.includes('recipe') ||
    reason.includes('dependency')
  ) {
    return 'missing_dependency';
  }
  if (RESTRICTION_REASONS.has(reason) || reason.startsWith('http_403')) {
    return 'restriction';
  }
  return 'transport_error';
}

function hostOfSnapshotSource(entry: SnapshotSource): string {
  try {
    switch (entry.recipe.kind) {
      case 'get':
      case 'playwright_export':
        return new URL(entry.recipe.url).hostname.toLowerCase();
      case 'discover_get':
        return new URL(entry.recipe.page).hostname.toLowerCase();
      case 'collect':
        return `recipe.${entry.recipe.recipe}`;
    }
  } catch {
    return `source.${entry.source}`;
  }
}

export const SnapshotShardSchema = z.strictObject({
  index: z.int().min(0),
  sources: z.array(z.string().regex(SLUG)).min(1),
  states: z.array(StateCodeSchema).min(1),
  hosts: z.array(z.string().min(1).max(253)),
});
export type SnapshotShard = z.infer<typeof SnapshotShardSchema>;

export const SnapshotRestrictedEntrySchema = z.strictObject({
  source: z.string().regex(SLUG),
  state: StateCodeSchema,
  category: z.literal('restriction'),
  reason: z.enum(['blocked', 'marker']),
});
export type SnapshotRestrictedEntry = z.infer<typeof SnapshotRestrictedEntrySchema>;

export const SnapshotInventoryPlanSchema = z.strictObject({
  version: z.literal(1),
  plan_id: z.string().regex(SAFE_PLAN_ID),
  day: IsoDateSchema,
  created_at: IsoInstantSchema,
  expected_sources: z.array(z.string().regex(SLUG)),
  eligible_sources: z.array(z.string().regex(SLUG)),
  restricted: z.array(SnapshotRestrictedEntrySchema),
  shards: z.array(SnapshotShardSchema),
});
export type SnapshotInventoryPlan = z.infer<typeof SnapshotInventoryPlanSchema>;

/**
 * Inventory phase: partitions due snapshot sources into restricted entries (never sent to
 * acquisition, always explicitly accounted for) and eligible sources grouped by publisher host
 * across shards.
 */
export function buildSnapshotInventory(
  entries: readonly SnapshotSource[],
  opts: {
    readonly planId: string;
    readonly today: string;
    readonly now: Date;
    readonly states: readonly string[] | 'all';
    readonly maxShards?: number;
  },
): SnapshotInventoryPlan {
  const maxShards = Math.max(
    1,
    Math.min(MAX_SNAPSHOT_SHARDS, opts.maxShards ?? MAX_SNAPSHOT_SHARDS),
  );
  const due = entries.filter(
    (entry) =>
      (opts.states === 'all' || opts.states.includes(entry.state)) && isDue(entry, opts.today),
  );
  const restricted: SnapshotRestrictedEntry[] = [];
  const eligible: SnapshotSource[] = [];
  for (const entry of due) {
    if (entry.blocked === true) {
      restricted.push({
        source: entry.source,
        state: entry.state,
        category: 'restriction',
        reason: 'blocked',
      });
    } else if (hasMarker(entry)) {
      restricted.push({
        source: entry.source,
        state: entry.state,
        category: 'restriction',
        reason: 'marker',
      });
    } else {
      eligible.push(entry);
    }
  }

  restricted.sort((a, b) => byteOrder(a.source, b.source));
  eligible.sort((a, b) => byteOrder(a.source, b.source));

  // Group eligible sources by host so one publisher stays in one shard.
  const byHost = new Map<string, SnapshotSource[]>();
  for (const entry of eligible) {
    const host = hostOfSnapshotSource(entry);
    const list = byHost.get(host) ?? [];
    list.push(entry);
    byHost.set(host, list);
  }
  const hostGroups = [...byHost.entries()].sort(
    ([hostA, listA], [hostB, listB]) => listB.length - listA.length || byteOrder(hostA, hostB),
  );

  const shardCount = Math.min(maxShards, hostGroups.length);
  const bins: { hosts: string[]; sources: SnapshotSource[] }[] = Array.from(
    { length: shardCount },
    () => ({ hosts: [], sources: [] }),
  );
  for (const [host, list] of hostGroups) {
    let best = bins[0];
    if (best === undefined) break;
    for (const candidate of bins) {
      if (candidate.sources.length < best.sources.length) best = candidate;
    }
    best.hosts.push(host);
    best.sources.push(...list);
  }

  const shards: SnapshotShard[] = bins
    .filter((bin) => bin.sources.length > 0)
    .map((bin, index) => ({
      index,
      sources: bin.sources.map((e) => e.source).sort(byteOrder),
      states: [...new Set(bin.sources.map((e) => e.state))].sort(byteOrder),
      hosts: [...bin.hosts].sort(byteOrder),
    }));

  const eligibleSources = eligible.map((e) => e.source);
  const expectedSources = [
    ...new Set([...eligibleSources, ...restricted.map((r) => r.source)]),
  ].sort(byteOrder);

  return SnapshotInventoryPlanSchema.parse({
    version: 1,
    plan_id: opts.planId,
    day: opts.today,
    created_at: opts.now.toISOString(),
    expected_sources: expectedSources,
    eligible_sources: eligibleSources,
    restricted,
    shards,
  });
}

export const PersistedSnapshotOutcomeSchema = z.strictObject({
  plan_id: z.string().regex(SAFE_PLAN_ID),
  source: z.string().regex(SLUG),
  state: StateCodeSchema,
  result: z.enum(['saved', 'unchanged', 'refused', 'disallowed', 'challenge', 'error', 'skipped']),
  category: SnapshotCategorySchema,
  reason: z.string().max(120).nullable(),
  bytes: z.int().min(0).nullable(),
  changed: z.boolean(),
  prior_preserved: z.boolean(),
  recorded_at: IsoInstantSchema,
});
export type PersistedSnapshotOutcome = z.infer<typeof PersistedSnapshotOutcomeSchema>;

export async function writeSnapshotInventoryPlan(
  bucket: DataBucket,
  plan: SnapshotInventoryPlan,
): Promise<void> {
  await bucket.putJson(bucketKeys.snapshotPlan(plan.plan_id), plan, SnapshotInventoryPlanSchema);
}

export async function readSnapshotInventoryPlan(
  bucket: DataBucket,
  planId: string,
): Promise<SnapshotInventoryPlan | null> {
  try {
    return await bucket.getJson(bucketKeys.snapshotPlan(planId), SnapshotInventoryPlanSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) return null;
    throw error;
  }
}

/**
 * Checks whether a source has at least one valid archived body in `raw/filings/<ST>/.../<source>/`.
 * Used to confirm valid prior archived files remain preserved after unchanged, restricted, or
 * failed acquisition attempts.
 */
export async function hasStoredSnapshotArchive(
  bucket: DataBucket,
  state: string,
  source: string,
): Promise<boolean> {
  for await (const info of bucket.list(bucketKeys.rawFilingsPrefix(state))) {
    const segments = info.key.split('/');
    if (segments.length === 6 && segments[4] === source && !segments[5]?.endsWith('.json')) {
      return true;
    }
  }
  return false;
}

/**
 * Persists sanitized per-source acquisition outcomes (zero URLs, keys, or body bytes).
 */
export async function recordSnapshotOutcomes(
  ctx: Pick<RunContext, 'bucket' | 'now'>,
  planId: string,
  outcomes: readonly SnapshotOutcome[],
): Promise<PersistedSnapshotOutcome[]> {
  // Collapse multi-part outcomes (e.g. multiple election IDs) per source keeping worst severity.
  const bySource = new Map<string, SnapshotOutcome[]>();
  for (const outcome of outcomes) {
    const list = bySource.get(outcome.source) ?? [];
    list.push(outcome);
    bySource.set(outcome.source, list);
  }

  const persisted: PersistedSnapshotOutcome[] = [];
  for (const [source, list] of [...bySource.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    const primary = pickPrimaryOutcome(list);
    const category = classifySnapshotOutcome(primary);
    const priorPreserved = await hasStoredSnapshotArchive(ctx.bucket, primary.state, source);
    const bytes = list.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
    const hasBytes = list.some((item) => item.bytes !== null);
    const record: PersistedSnapshotOutcome = {
      plan_id: planId,
      source,
      state: primary.state,
      result: primary.result,
      category,
      reason: primary.reason,
      bytes: hasBytes ? bytes : null,
      changed: list.some((item) => item.changed === true),
      prior_preserved: priorPreserved,
      recorded_at: ctx.now.toISOString(),
    };
    await ctx.bucket.putJson(
      bucketKeys.snapshotOutcome(planId, source),
      record,
      PersistedSnapshotOutcomeSchema,
    );
    persisted.push(record);
  }
  return persisted;
}

const OUTCOME_PRIORITY: Readonly<Record<SnapshotOutcome['result'], number>> = {
  error: 6,
  challenge: 5,
  disallowed: 4,
  refused: 3,
  skipped: 2,
  saved: 1,
  unchanged: 0,
};

function pickPrimaryOutcome(list: readonly SnapshotOutcome[]): SnapshotOutcome {
  let chosen = list[0];
  if (chosen === undefined) {
    throw new Error('empty snapshot outcome list');
  }
  for (const candidate of list.slice(1)) {
    if (OUTCOME_PRIORITY[candidate.result] > OUTCOME_PRIORITY[chosen.result]) {
      chosen = candidate;
    }
  }
  return chosen;
}

export type HourlyOverlapReconciliation = {
  readonly expectedHourlyIds: readonly string[];
  readonly coveredByDailyInventory: readonly string[];
  readonly missingFromDailyInventory: readonly string[];
  readonly hourlyIdsWithFailedAcquisition: readonly string[];
};

export type SnapshotDispositionSummary = {
  readonly ok: boolean;
  readonly planId: string;
  readonly expectedCount: number;
  readonly eligibleCount: number;
  readonly restrictedCount: number;
  readonly countsByCategory: Readonly<Record<SnapshotCategory, number>>;
  readonly missingEligibleSources: readonly string[];
  readonly failedSources: readonly {
    readonly source: string;
    readonly state: string;
    readonly category: SnapshotCategory;
    readonly reason: string | null;
    readonly priorPreserved: boolean;
  }[];
  readonly outcomes: readonly PersistedSnapshotOutcome[];
  readonly hourlyOverlap: HourlyOverlapReconciliation;
};

/**
 * Disposition phase: gathers all persisted per-source outcomes for `plan`, combines them with
 * restricted inventory entries, reconciles the overlapping hourly snapshot route against the
 * exact same expected source IDs, and reports distinct failure categories without collapsing them.
 */
export async function reconcileSnapshotRun(
  bucket: DataBucket,
  plan: SnapshotInventoryPlan,
  opts: { readonly hourlyExpectedSourceIds?: readonly string[] } = {},
): Promise<SnapshotDispositionSummary> {
  const outcomesBySource = new Map<string, PersistedSnapshotOutcome>();
  for await (const info of bucket.list(bucketKeys.snapshotOutcomePrefix(plan.plan_id))) {
    if (!info.key.endsWith('.json')) continue;
    const row = await bucket.readIndexFile(info.key, PersistedSnapshotOutcomeSchema);
    if (row !== null && row.plan_id === plan.plan_id) {
      outcomesBySource.set(row.source, row);
    }
  }

  const countsByCategory: Record<SnapshotCategory, number> = {
    saved: 0,
    unchanged: 0,
    restriction: 0,
    missing_dependency: 0,
    parser_error: 0,
    transport_error: 0,
  };

  for (const item of plan.restricted) {
    countsByCategory.restriction += 1;
    if (!outcomesBySource.has(item.source)) {
      const priorPreserved = await hasStoredSnapshotArchive(bucket, item.state, item.source);
      outcomesBySource.set(item.source, {
        plan_id: plan.plan_id,
        source: item.source,
        state: item.state,
        result: item.reason === 'blocked' ? 'skipped' : 'refused',
        category: 'restriction',
        reason: item.reason,
        bytes: null,
        changed: false,
        prior_preserved: priorPreserved,
        recorded_at: plan.created_at,
      });
    }
  }

  const missingEligibleSources: string[] = [];
  const failedSources: {
    readonly source: string;
    readonly state: string;
    readonly category: SnapshotCategory;
    readonly reason: string | null;
    readonly priorPreserved: boolean;
  }[] = [];

  for (const source of plan.eligible_sources) {
    const row = outcomesBySource.get(source);
    if (row === undefined) {
      missingEligibleSources.push(source);
      continue;
    }
    countsByCategory[row.category] += 1;
    if (
      row.category === 'parser_error' ||
      row.category === 'transport_error' ||
      (row.category === 'missing_dependency' && row.result === 'error')
    ) {
      failedSources.push({
        source: row.source,
        state: row.state,
        category: row.category,
        reason: row.reason,
        priorPreserved: row.prior_preserved,
      });
    }
  }

  const expectedSet = new Set(plan.expected_sources);
  const failedSet = new Set([
    ...missingEligibleSources,
    ...failedSources.map((item) => item.source),
  ]);
  const expectedHourlyIds = [...new Set(opts.hourlyExpectedSourceIds ?? [])].sort(byteOrder);
  const coveredByDailyInventory = expectedHourlyIds.filter((id) => expectedSet.has(id));
  const missingFromDailyInventory = expectedHourlyIds.filter((id) => !expectedSet.has(id));
  const hourlyIdsWithFailedAcquisition = expectedHourlyIds.filter((id) => failedSet.has(id));

  const orderedOutcomes = [...outcomesBySource.values()].sort((a, b) =>
    byteOrder(a.source, b.source),
  );

  return {
    ok:
      missingEligibleSources.length === 0 &&
      failedSources.length === 0 &&
      missingFromDailyInventory.length === 0,
    planId: plan.plan_id,
    expectedCount: plan.expected_sources.length,
    eligibleCount: plan.eligible_sources.length,
    restrictedCount: plan.restricted.length,
    countsByCategory,
    missingEligibleSources,
    failedSources,
    outcomes: orderedOutcomes,
    hourlyOverlap: {
      expectedHourlyIds,
      coveredByDailyInventory,
      missingFromDailyInventory,
      hourlyIdsWithFailedAcquisition,
    },
  };
}
