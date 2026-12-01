import { STATE_MODULES } from './states/index.ts';
import type { StateRules } from './types.ts';

/** The state's rules module, or null for a state with no module yet. */
export function rulesFor(state: string): StateRules | null {
  return STATE_MODULES.get(state) ?? null;
}
