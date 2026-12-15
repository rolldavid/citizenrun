// The rules of the `minutes_b` call kind (D-942 O-Q): pass B reads the same minutes member by
// member, with a different prompt, so the two passes can be compared. Model input, not user-facing
// text.
import { MINUTES_COMMON_RULES } from './minutes-common.ts';

export const MINUTES_B_PROMPT_VERSION = 'minutes-b-v1';

export const MINUTES_B_RULES_V1 = [
  'You read the published minutes of one meeting of a local government body, member by member.',
  ...MINUTES_COMMON_RULES,
  'First list every member the minutes record as present or absent, in attendance, with the sentence that records it.',
  'Then, for each motion put to a vote, in the order printed, give each listed member the option the minutes record for that member on that motion, with the ordinal (1 for the first motion), the item label as printed or null, the quote that names the item, the quote of the motion, the outcome with the sentence that states it, and whether the minutes call it unanimous.',
  'votes_quote is the sentence the options are read from; null when the minutes print no names for the motion.',
].join('\n');

/** The fixed block of pass B: the rules above, unchanged for every request. */
export function minutesBFixedBlock(): string {
  return MINUTES_B_RULES_V1;
}
