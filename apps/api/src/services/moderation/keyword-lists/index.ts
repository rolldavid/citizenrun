import { SLURS } from './slurs.ts';
import { THREATS } from './threats.ts';

/** The two keyword lists of L-text-gate; tests replace this module with fixture lists. */
export const KEYWORD_LISTS: {
  readonly slurs: readonly string[];
  readonly threats: readonly string[];
} = { slurs: SLURS, threats: THREATS };
