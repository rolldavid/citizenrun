// The one reader of a state's elections: stage 2's federal generals and stage 4's elections, which
// never name the same office (D-940).
import { BElectionSchema } from '@citizenrun/shared';
import type { BElection } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { loadStageRows } from './stage-io.ts';

/**
 * A state's elections from stage 2's and stage 4's rows, stage 2's first (D-940). Stage 2 dates a
 * congressional office only in a state with no rules module and stage 4 only in one with, so an
 * office has the rows of one stage. A stage 2 output written before the state had its rules module
 * still holds the federal generals that stage 4 now dates: stage 4's rows stand, and stage 2's rows
 * of an office stage 4 dates are left out of `known` and `elections` and counted in `superseded`.
 */
export function stateElections<T extends Pick<BElection, 'office_key'>>(
  known: readonly T[],
  expand: readonly T[],
): { readonly known: T[]; readonly elections: T[]; readonly superseded: number } {
  const dated = new Set(expand.map((election) => election.office_key));
  const kept = known.filter((election) => !dated.has(election.office_key));
  return { known: kept, elections: [...kept, ...expand], superseded: known.length - kept.length };
}

/** The state's elections (`stateElections`) from its stage 2 and stage 4 outputs; a missing output reads as none. */
export async function loadStateElections(ctx: RunContext, state: string): Promise<BElection[]> {
  return stateElections(
    (await loadStageRows(ctx, 's02-known', state, 'elections', BElectionSchema)) ?? [],
    (await loadStageRows(ctx, 's04-expand', state, 'elections', BElectionSchema)) ?? [],
  ).elections;
}
