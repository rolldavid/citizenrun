import type { FlagReader } from '@citizenrun/db';

// The one reader of the per-state candidate-tools switch (D-095, D-415 row 12). It reads the
// state's rules through the server flag helper, never `state_rules` itself, so the helper's
// 30-second cache applies.

/** True when state_rules.candidate_tools is on for the state; false for a null state (L-person-resolve: no tools state, every tool off). */
export async function candidateToolsOn(
  flags: Pick<FlagReader, 'stateRule'>,
  state: string | null,
): Promise<boolean> {
  if (state === null) {
    return false;
  }
  return (await flags.stateRule(state))?.candidateTools ?? false;
}
