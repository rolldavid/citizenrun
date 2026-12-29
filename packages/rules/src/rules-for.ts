import { STATE_MODULES, TERRITORY_MODULES } from './states/index.ts';
import type { StateRules } from './types.ts';

/** The state's or territory's rules module, or null for a jurisdiction with no module yet. */
export function rulesFor(state: string): StateRules | null {
  return STATE_MODULES.get(state) ?? TERRITORY_MODULES.get(state) ?? null;
}
