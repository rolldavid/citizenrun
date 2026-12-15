// The shadow cycle: a plan persisted with its expected work but nothing dispatched, then checked.
// Two passing normal cycles and one passing simulated interruption that cover a partition are the
// parity the bounded executor requires before it sends anything for that partition.
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { PARTITIONS } from './catalog.ts';
import { PARTITION_IDS, PLAN_ID, ms } from './operation.ts';
import type { PartitionId } from './operation.ts';
import type { ReplayPlan } from './plan.ts';

/** A shadow older than this does not count toward parity. */
export const PARITY_DAYS = 14;
export const PARITY_NORMAL = 2;
export const PARITY_INTERRUPTION = 1;

export const SHADOW_CHECKS = [
  'every_disposed',
  'no_duplicate_writes',
  'no_missed_live',
  'no_unauthorized_dispatch',
  'no_unexplained_loss',
  'resumed_same',
] as const;
export type ShadowCheck = (typeof SHADOW_CHECKS)[number];

export const ShadowRecordSchema = z.strictObject({
  version: z.literal(1),
  plan: z.string().regex(PLAN_ID),
  as_of: IsoInstantSchema,
  cycle: z.enum(['normal', 'interruption']),
  states: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1),
  partitions: z.array(z.enum(PARTITION_IDS)).min(1),
  checks: z.record(z.enum(SHADOW_CHECKS), z.boolean()),
  writes: z.strictObject({
    written: z.int().min(0),
    unchanged: z.int().min(0),
  }),
  passed: z.boolean(),
});
export type ShadowRecord = z.infer<typeof ShadowRecordSchema>;

export type WriteTally = { readonly written: number; readonly unchanged: number };

const ALLOWED_INPUTS: ReadonlySet<string> = new Set(['command', 'states', 'from_year']);

/** The checks of one shadow cycle. `resumed` is the interruption's own check, true otherwise. */
export function shadowChecks(
  plan: ReplayPlan,
  previous: ReplayPlan | null,
  tally: WriteTally,
  resumed: boolean,
): Record<ShadowCheck, boolean> {
  const ops = new Map(plan.operations.map((entry) => [entry.op, entry]));
  const everyDisposed =
    ops.size === plan.operations.length &&
    plan.writes.every((write) => ops.has(write.op)) &&
    plan.dispatches.every((dispatch) =>
      dispatch.ops.every(
        (op) => ops.get(op)?.disposition === 'due' && ops.get(op)?.dispatch === dispatch.id,
      ),
    ) &&
    plan.operations.every(
      (entry) =>
        entry.disposition !== 'due' ||
        plan.dispatches.some((dispatch) => dispatch.id === entry.dispatch),
    );
  const noMissedLive = plan.operations
    .filter((entry) => entry.lane === 'live')
    .every((entry) => entry.disposition !== 'due' || entry.dispatch !== null);
  const noUnauthorized = plan.dispatches.every((dispatch) => {
    const partition = PARTITIONS.find((entry) => entry.id === dispatch.partition);
    return (
      partition !== undefined &&
      partition.workflow === dispatch.workflow &&
      Object.keys(dispatch.inputs).every((name) => ALLOWED_INPUTS.has(name)) &&
      dispatch.inputs.states !== 'all' &&
      dispatch.states.every((state) => plan.scope.states.includes(state))
    );
  });
  let noLoss = true;
  if (previous !== null) {
    for (const before of previous.operations) {
      const after = ops.get(before.op);
      if (after === undefined) {
        // Work that was only planned may leave with its window; persisted work never leaves.
        if (before.persisted && plan.scope.states.includes(before.state)) noLoss = false;
        continue;
      }
      if (
        before.disposition === 'done' &&
        after.disposition !== 'done' &&
        after.disposition !== 'superseded'
      ) {
        noLoss = false;
      }
    }
  }
  return {
    every_disposed: everyDisposed,
    no_duplicate_writes: tally.unchanged === 0,
    no_missed_live: noMissedLive,
    no_unauthorized_dispatch: noUnauthorized,
    no_unexplained_loss: noLoss,
    resumed_same: resumed,
  };
}

/** The partitions that lack parity at `asOf`: fewer passing cycles of either kind than required. */
export function missingParity(
  shadows: readonly ShadowRecord[],
  partitions: readonly PartitionId[],
  asOf: string,
): PartitionId[] {
  const floor = ms(asOf) - PARITY_DAYS * 86_400_000;
  const recent = shadows.filter(
    (shadow) => ms(shadow.as_of) >= floor && ms(shadow.as_of) <= ms(asOf),
  );
  return [...new Set(partitions)].filter((partition) => {
    const covering = recent.filter((shadow) => shadow.partitions.includes(partition));
    const latest = covering.at(-1);
    const normal = covering.filter((shadow) => shadow.passed && shadow.cycle === 'normal').length;
    const interrupted = covering.filter(
      (shadow) => shadow.passed && shadow.cycle === 'interruption',
    ).length;
    // A failing latest cycle takes parity away until a later one passes.
    return latest?.passed !== true || normal < PARITY_NORMAL || interrupted < PARITY_INTERRUPTION;
  });
}
