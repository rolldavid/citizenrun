// Reorder only a workflow's existing all-state selection. The due set, eligibility,
// host restrictions, concurrency and request budgets are owned by the workflow.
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
    const day = (a: Work) => a.deadlines.filter((d) => d >= today).sort()[0] ?? '9999-12-31';
    const oldest = (w: Work) =>
      w.outstanding && w.outstanding <= today ? w.outstanding : '9999-12-31';
    const endedCount = (w: Work) => w.endedTermOffices?.length ?? 0;
    const zero: Work = { state: '', lane, deadlines: [], loss: 0, gap: 0 };
    return [...states].sort((a, b) => {
      const x = byState.get(a) ?? zero,
        y = byState.get(b) ?? zero;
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
        y.gap - x.gap
      );
    });
  } catch {
    // The hints are optional. Do not fail the default run if an index cannot be read.
    return states;
  }
}
