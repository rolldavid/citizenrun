// The bounded executor: staging only, the supported partitions only, at most a few dispatches,
// and only a plan that a shadow persisted and that still reads the same when planned again.
// Expected work and the attempt are written before the dispatch is sent; a stop is read again
// before each one. With the manual dispatcher (the default) it sends and writes nothing and prints
// the dispatches, which stay explicit manual dispatches.
import { PARTITIONS } from './catalog.ts';
import { stopCovers } from './ledger.ts';
import type { LedgerEvent, StopEvent } from './ledger.ts';
import { iso, ms } from './operation.ts';
import type { PartitionId } from './operation.ts';
import { QUEUE_MINUTES, decisionsOf } from './plan.ts';
import type { ProposedDispatch, ReplayPlan } from './plan.ts';
import { missingParity } from './shadow.ts';
import type { ShadowRecord } from './shadow.ts';
import { ImmutableConflict } from './store.ts';
import type { WriteOutcome } from './store.ts';

/** The most dispatches one execution sends. */
export const EXECUTE_MAX = 3;
/** A plan older than this is planned again before anything is sent. */
export const PLAN_MAX_AGE_MINUTES = 30;
/** Resources whose shared budget no ledger keeps across runners yet: never sent on a guess. */
export const BUDGET_RESOURCES: ReadonlySet<string> = new Set([
  'ai-ledger',
  'corpus-law-ledger',
  'fec-api-key',
]);

export type SendResult = {
  readonly result: 'sent' | 'refused';
  readonly errorClass: string | null;
};

export type Dispatcher = {
  /** `manual` prints and sends nothing; `gh` runs the workflow on main. */
  readonly mode: 'manual' | 'gh';
  send(dispatch: ProposedDispatch): Promise<SendResult>;
};

export type RefusalReason = 'bound' | 'drift' | 'stale_plan' | 'ledger_problems';
export type SkipReason =
  | 'bound'
  | 'live_overdue'
  | 'budget_uncertain'
  | 'unsupported'
  | 'no_shadow_parity'
  | 'stopped'
  | 'ledger_conflict';

export type ExecuteOptions = {
  readonly plan: ReplayPlan;
  /** The same scope planned again at the plan's instant: a different decision is drift. */
  readonly fresh: ReplayPlan;
  readonly now: string;
  readonly shadows: readonly ShadowRecord[];
  readonly max: number;
  readonly dispatcher: Dispatcher;
  readonly readStops: () => Promise<readonly StopEvent[]>;
  readonly writeEvent: (event: LedgerEvent) => Promise<WriteOutcome>;
};

export type ExecuteResult = {
  readonly refused: readonly RefusalReason[];
  readonly sent: readonly { readonly dispatch: string; readonly result: SendResult }[];
  readonly skipped: readonly { readonly dispatch: string; readonly reason: SkipReason }[];
  /** The dispatches a manual run leaves to the operator, as lines. */
  readonly manual: readonly string[];
};

function errorClassOf(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Error';
  return /^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(name) ? name : 'Error';
}

export async function executePlan(opts: ExecuteOptions): Promise<ExecuteResult> {
  const { plan } = opts;
  const refused: RefusalReason[] = [];
  if (!Number.isInteger(opts.max) || opts.max < 1 || opts.max > EXECUTE_MAX) refused.push('bound');
  if (decisionsOf(opts.fresh) !== decisionsOf(plan)) refused.push('drift');
  const age = ms(opts.now) - ms(plan.as_of);
  if (age < 0 || age > PLAN_MAX_AGE_MINUTES * 60_000) refused.push('stale_plan');
  if (plan.problems.length > 0) refused.push('ledger_problems');
  if (refused.length > 0) return { refused, sent: [], skipped: [], manual: [] };

  const liveOverdue = plan.operations.some(
    (entry) =>
      entry.lane === 'live' && entry.disposition !== 'done' && entry.reasons.includes('overdue'),
  );
  const lacking = new Set<PartitionId>(
    missingParity(
      opts.shadows,
      plan.dispatches.map((dispatch) => dispatch.partition),
      opts.now,
    ),
  );
  const byOp = new Map(plan.operations.map((entry) => [entry.op, entry]));
  const writes = new Map(plan.writes.map((event) => [event.op, event]));
  const sent: { dispatch: string; result: SendResult }[] = [];
  const skipped: { dispatch: string; reason: SkipReason }[] = [];
  const manual: string[] = [];
  let used = 0;
  let conflict = false;

  for (const dispatch of plan.dispatches) {
    const skip = (reason: SkipReason): void => {
      skipped.push({ dispatch: dispatch.id, reason });
    };
    if (conflict) {
      skip('ledger_conflict');
      continue;
    }
    if (used >= opts.max) {
      skip('bound');
      continue;
    }
    const partition = PARTITIONS.find((entry) => entry.id === dispatch.partition);
    if (partition === undefined || partition.workflow !== dispatch.workflow) {
      skip('unsupported');
      continue;
    }
    if (dispatch.lane !== 'live' && liveOverdue) {
      skip('live_overdue');
      continue;
    }
    if (dispatch.resources.some((resource) => BUDGET_RESOURCES.has(resource))) {
      skip('budget_uncertain');
      continue;
    }
    if (lacking.has(dispatch.partition)) {
      skip('no_shadow_parity');
      continue;
    }
    const stops = await opts.readStops();
    const ops = dispatch.ops.map((op) => byOp.get(op)).filter((entry) => entry !== undefined);
    if (
      ops.some((entry) =>
        stops.some((stop) =>
          stopCovers(stop.scope, {
            lane: entry.lane,
            partition: entry.partition,
            state: entry.state,
          }),
        ),
      )
    ) {
      skip('stopped');
      continue;
    }
    used += 1;
    if (opts.dispatcher.mode === 'manual') {
      manual.push(dispatch.line);
      continue;
    }
    const leaseUntil = iso(ms(opts.now) + (dispatch.minutes + QUEUE_MINUTES) * 60_000);
    try {
      // The expected work first, then each attempt, then the dispatch.
      for (const entry of ops) {
        const expected = writes.get(entry.op);
        if (expected !== undefined) await opts.writeEvent(expected);
      }
      for (const entry of ops) {
        await opts.writeEvent({
          version: 1,
          kind: 'admitted',
          op: entry.op,
          attempt: entry.attempts + 1,
          at: opts.now,
          lease_until: leaseUntil,
          dispatch: { workflow: dispatch.workflow, inputs: dispatch.inputs },
          plan: plan.id,
        });
      }
    } catch (error) {
      if (error instanceof ImmutableConflict) {
        // Another coordinator wrote this attempt: send nothing more.
        conflict = true;
        skip('ledger_conflict');
        continue;
      }
      throw error;
    }
    let result: SendResult;
    try {
      result = await opts.dispatcher.send(dispatch);
    } catch (error) {
      result = { result: 'refused', errorClass: errorClassOf(error) };
    }
    for (const entry of ops) {
      await opts.writeEvent({
        version: 1,
        kind: 'sent',
        op: entry.op,
        attempt: entry.attempts + 1,
        at: opts.now,
        result: result.result,
        error_class: result.errorClass,
      });
    }
    sent.push({ dispatch: dispatch.id, result });
  }
  return { refused: [], sent, skipped, manual };
}
