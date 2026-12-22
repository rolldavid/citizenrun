// Check what a previous S09 actually joined. New editions often carry unchanged
// office keys. Dates alone cannot distinguish those from a district realignment.
import { readStageMeta } from '../../lib/runner.ts';
import type { RunContext, StageMeta } from '../../lib/runner.ts';
import { inventoryMatch } from '../../stages/shared/roster-input.ts';

type Input = Pick<StageMeta, 'checks'> | null;
export function rosterStatus(known: Input, expanded: Input, local: Input) {
  const k = inventoryMatch('s02-known', known, local);
  const e = inventoryMatch('s04-expand', expanded, local);
  if (k === 'changed' && e === 'changed') return 'both';
  if (k === 'changed') return 'known';
  if (e === 'changed') return 'expanded';
  return k === 'same' && e === 'same' ? 'aligned' : 'unmeasured';
}

type Status = ReturnType<typeof rosterStatus>;
export function orderRosters(states: readonly string[], statuses: ReadonlyMap<string, Status>) {
  const changed: string[] = [];
  const other: string[] = [];
  const unmeasured: string[] = [];
  for (const code of states) {
    const status = statuses.get(code) ?? 'unmeasured';
    if (status === 'unmeasured') unmeasured.push(code);
    if (status === 'aligned' || status === 'unmeasured') other.push(code);
    else changed.push(code);
  }
  return { ordered: changed.concat(other), changed, unmeasured };
}

/** No new source requests. Keep every planned state and preserve the learned
 * ordering within each priority. Missing receipts never count as verified. */
export async function rosterOrder(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  states: readonly string[],
) {
  const statuses = new Map<string, Status>();
  for (let offset = 0; offset < states.length; offset += 4) {
    await Promise.all(
      states.slice(offset, offset + 4).map(async (code) => {
        try {
          const [known, expanded, local] = await Promise.all([
            readStageMeta(ctx.bucket, 's02-known', code),
            readStageMeta(ctx.bucket, 's04-expand', code),
            readStageMeta(ctx.bucket, 's09-local', code),
          ]);
          if (
            (known && (known.state !== code || known.stage !== 's02-known')) ||
            (expanded && (expanded.state !== code || expanded.stage !== 's04-expand')) ||
            (local && (local.state !== code || local.stage !== 's09-local'))
          )
            throw Error('Mismatched roster state');
          statuses.set(code, rosterStatus(known, expanded, local));
        } catch {
          ctx.log.warn('local.inventory_checks_unavailable', { state: code });
        }
      }),
    );
  }
  const plan = orderRosters(states, statuses);
  for (const code of plan.changed)
    ctx.log.info('local.inventory_changed', { state: code, origin: statuses.get(code) });
  ctx.log.info('local.inventory_summary', {
    states: states.length,
    changed: plan.changed.length,
    unmeasured: plan.unmeasured.length,
  });
  return plan;
}
