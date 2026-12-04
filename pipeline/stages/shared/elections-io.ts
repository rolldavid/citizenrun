// The one reader of a state's elections: stage 2's federal generals and stage 4's elections, whose
// source keys never collide (D-940).
import { BElectionSchema } from '@citizenrun/shared';
import type { BElection } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { loadStageRows } from './stage-io.ts';

/** The state's elections: stage 2's `elections`, then stage 4's; a missing output reads as none. */
export async function loadStateElections(ctx: RunContext, state: string): Promise<BElection[]> {
  return [
    ...((await loadStageRows(ctx, 's02-known', state, 'elections', BElectionSchema)) ?? []),
    ...((await loadStageRows(ctx, 's04-expand', state, 'elections', BElectionSchema)) ?? []),
  ];
}
