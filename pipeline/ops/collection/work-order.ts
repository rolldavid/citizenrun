// Reorder only a workflow's existing all-state selection. The due set, eligibility,
// host restrictions, concurrency and request budgets are owned by the workflow.
import { createHash } from 'node:crypto';
import { BundlePointerSchema, IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { Plan } from './engine.ts';
import type { EndedTermRow } from './ended-terms.ts';

export const ORDER_KEY = 'reports/collection/v2/order.json';
const lanes = ['local', 'crawl'] as const;
type Lane = (typeof lanes)[number];
const Row = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/u),
  lane: z.enum(lanes),
  deadlines: z.array(IsoDateSchema).max(366),
  loss: z.number().nonnegative(),
  gap: z.number().nonnegative(),
  outstanding: IsoDateSchema.nullable().optional(),
  endedTermOffices: z.array(z.string().min(1)).max(500).optional(),
  /** Explicit rank assigned by the dispatch schedule so `orderFor` preserves planner priority. */
  scheduleRank: z.int().nonnegative().optional(),
});
export type Work = z.infer<typeof Row>;
export const OrderSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-full$/u),
  day: IsoDateSchema,
  rows: z.array(Row).max(180),
});

// For a preview with only a plan. The published order uses the whole ledger.
// The work samples for one type and field overlap. Divide the field's deficit
// over distinct recommended lanes, never multiply it by the number of samples.
export function workload(plan: Plan): Work[] {
  const out: Work[] = lanes.map((lane) => ({
    state: plan.state,
    lane,
    deadlines: [],
    loss: 0,
    gap: 0,
  }));
  const targets = new Map<string, Set<Work>>();
  for (const a of plan.actions) {
    const target = out.find((w) => 'pipeline-' + w.lane === a.lane);
    if (!target) continue;
    if (a.due && !target.deadlines.includes(a.due)) target.deadlines.push(a.due);
    const id = a.type + '|' + a.field;
    const set = targets.get(id) ?? new Set<Work>();
    set.add(target);
    targets.set(id, set);
  }
  for (const metric of plan.metrics) {
    const active = targets.get(metric.type + '|' + metric.field);
    if (!active) continue;
    for (const target of active) {
      target.loss += Math.max(metric.change?.losses ?? 0, -(metric.delta ?? 0)) / active.size;
      target.gap += metric.deficit / active.size;
    }
  }
  for (const target of out) target.deadlines.sort();
  return out;
}

/**
 * Attaches ordered ended-term office keys to each state's `local` work row so county and city
 * readers for ended terms without a new holder are prioritized first. Preserves existing order
 * and appends a `local` row when a flagged state has none yet.
 */
export function attachEndedTerms(rows: readonly Work[], ended: readonly EndedTermRow[]): Work[] {
  if (ended.length === 0) return [...rows];
  const byState = new Map<string, string[]>();
  for (const row of ended) {
    const list = byState.get(row.state) ?? [];
    if (list.length < 500 && !list.includes(row.officeKey)) {
      list.push(row.officeKey);
    }
    byState.set(row.state, list);
  }
  const seenLocal = new Set<string>();
  const out: Work[] = rows.map((row) => {
    if (row.lane !== 'local') return row;
    seenLocal.add(row.state);
    const offices = byState.get(row.state);
    return offices !== undefined && offices.length > 0
      ? { ...row, endedTermOffices: offices }
      : row;
  });
  for (const [state, offices] of byState) {
    if (seenLocal.has(state) || offices.length === 0) continue;
    out.push({
      state,
      lane: 'local',
      deadlines: [],
      loss: 0,
      gap: 0,
      endedTermOffices: offices,
    });
  }
  return out;
}

type Context = Pick<RunContext, 'bucket' | 'today'>;
export async function orderFor(
  { bucket, today }: Context,
  lane: Lane,
  states: readonly string[],
  changedRosters?: ReadonlySet<string>,
): Promise<readonly string[]> {
  if (states.length < 2) return states;
  try {
    const index = await bucket.readIndexFile(ORDER_KEY, OrderSchema);
    if (!index || index.day > today || Date.parse(today) - Date.parse(index.day) > 2 * 86400000)
      return states;
    const pointer = await bucket.getJson(bucketKeys.pointer('full'), BundlePointerSchema);
    if (pointer?.version !== index.version) return states;
    const list = index.rows.filter((w) => w.lane === lane);
    const byState = new Map(list.map((w) => [w.state, w]));
    if (byState.size !== list.length) return states;
    const positionByState = new Map(list.map((w, i) => [w.state, i]));
    const day = (a: Work) => a.deadlines.filter((d) => d >= today).sort()[0] ?? '9999-12-31';
    const oldest = (w: Work) =>
      w.outstanding && w.outstanding <= today ? w.outstanding : '9999-12-31';
    const endedCount = (w: Work) => w.endedTermOffices?.length ?? 0;
    const zero: Work = { state: '', lane, deadlines: [], loss: 0, gap: 0 };
    return [...states].sort((a, b) => {
      const x = byState.get(a) ?? zero,
        y = byState.get(b) ?? zero;
      const xScheduleRank = x.scheduleRank ?? Number.MAX_SAFE_INTEGER;
      const yScheduleRank = y.scheduleRank ?? Number.MAX_SAFE_INTEGER;
      const xPos = positionByState.get(a) ?? Number.MAX_SAFE_INTEGER;
      const yPos = positionByState.get(b) ?? Number.MAX_SAFE_INTEGER;
      return (
        day(x).localeCompare(day(y)) ||
        y.loss - x.loss ||
        oldest(x).localeCompare(oldest(y)) ||
        // States with single-seat offices whose term ended without a new holder come ahead of
        // routine changed rosters and general gaps.
        (lane === 'local' ? endedCount(y) - endedCount(x) : 0) ||
        // An actual change to offices outranks an estimated gap, after deadlines,
        // observed losses and overdue field work. Never skip the other states.
        (lane === 'local' && changedRosters
          ? Number(changedRosters.has(b)) - Number(changedRosters.has(a))
          : 0) ||
        // Preserve explicit schedule rank from the budget allocator after hard deadlines and
        // safety priorities, then fall back to deficit gap and serialized row order.
        xScheduleRank - yScheduleRank ||
        y.gap - x.gap ||
        xPos - yPos
      );
    });
  } catch {
    // The hints are optional. Do not fail the default run if an index cannot be read.
    return states;
  }
}

/**
 * Structured worker attempt tracking separating allocation from execution and load verification.
 * Every stage is counted independently; a dispatch budget is an allocation, never a completed check.
 */
export const ATTEMPT_TRACKING_STAGES = [
  'planned',
  'dispatched',
  'attempted',
  'observed',
  'placed',
  'held',
  'loaded',
  'verified',
] as const;
export type AttemptTrackingStage = (typeof ATTEMPT_TRACKING_STAGES)[number];

export const DispatchAttemptReasonSchema = z.enum([
  'starved-oldest',
  'underserved-lane',
  'untried-discovery',
  'parser-recovery',
  'priority-backlog',
]);
export type DispatchAttemptReason = z.infer<typeof DispatchAttemptReasonSchema>;

export const DispatchAttemptSpecSchema = z.strictObject({
  attemptId: z.string().min(1).max(160),
  state: z.string().regex(/^[A-Z]{2}$/u),
  unit: z.string().min(1).max(200),
  lane: z.string().min(1).max(60),
  method: z.string().min(1).max(90),
  field: z.string().min(1).max(90),
  reason: DispatchAttemptReasonSchema,
  generation: z.string().min(1).max(120),
});
export type DispatchAttemptSpec = z.infer<typeof DispatchAttemptSpecSchema>;

export const AttemptTrackingCountsSchema = z.strictObject({
  planned: z.int().nonnegative(),
  dispatched: z.int().nonnegative(),
  attempted: z.int().nonnegative(),
  observed: z.int().nonnegative(),
  placed: z.int().nonnegative(),
  held: z.int().nonnegative(),
  loaded: z.int().nonnegative(),
  verified: z.int().nonnegative(),
});
export type AttemptTrackingCounts = z.infer<typeof AttemptTrackingCountsSchema>;

export const AttemptTrackingEntrySchema = z.strictObject({
  spec: DispatchAttemptSpecSchema,
  counts: AttemptTrackingCountsSchema,
});
export type AttemptTrackingEntry = z.infer<typeof AttemptTrackingEntrySchema>;

/** Deterministic unique attempt ID keyed by generation, state, unit, method, field, and ordinal. */
export function makeDispatchAttemptId(input: {
  readonly generation: string;
  readonly state: string;
  readonly unit: string;
  readonly method: string;
  readonly field: string;
  readonly sequence?: number;
}): string {
  const digest = createHash('sha256')
    .update(
      [
        input.generation,
        input.state,
        input.unit,
        input.method,
        input.field,
        String(input.sequence ?? 0),
      ].join('|'),
    )
    .digest('hex')
    .slice(0, 16);
  return `att_${input.state.toLowerCase()}_${digest}`;
}

/** Builds a validated worker attempt specification carrying unit, method, field, reason, and generation. */
export function buildDispatchAttemptSpec(input: {
  readonly state: string;
  readonly unit: string;
  readonly lane: string;
  readonly method: string;
  readonly field: string;
  readonly reason: DispatchAttemptReason;
  readonly generation: string;
  readonly sequence?: number;
}): DispatchAttemptSpec {
  return DispatchAttemptSpecSchema.parse({
    attemptId: makeDispatchAttemptId(input),
    state: input.state,
    unit: input.unit,
    lane: input.lane,
    method: input.method,
    field: input.field,
    reason: input.reason,
    generation: input.generation,
  });
}

/** Aggregates per-attempt tracking records while keeping all eight lifecycle stages distinct. */
export function summarizeAttemptTracking(
  entries: readonly AttemptTrackingEntry[],
): AttemptTrackingCounts {
  const totals = {
    planned: 0,
    dispatched: 0,
    attempted: 0,
    observed: 0,
    placed: 0,
    held: 0,
    loaded: 0,
    verified: 0,
  };
  const seenIds = new Set<string>();
  for (const raw of entries) {
    const entry = AttemptTrackingEntrySchema.parse(raw);
    if (seenIds.has(entry.spec.attemptId)) {
      throw new Error(`Duplicate attempt ID: ${entry.spec.attemptId}`);
    }
    seenIds.add(entry.spec.attemptId);
    for (const stage of ATTEMPT_TRACKING_STAGES) {
      totals[stage] += entry.counts[stage];
    }
  }
  return AttemptTrackingCountsSchema.parse(totals);
}
