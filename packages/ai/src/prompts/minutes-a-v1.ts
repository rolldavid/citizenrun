// The rules of the `minutes_a` call kind (D-942 O-Q): pass A reads the recorded votes printed in
// one local body's published minutes, item by item. Model input, not user-facing text.
import { MINUTES_COMMON_RULES } from './minutes-common.ts';

export const MINUTES_A_PROMPT_VERSION = 'minutes-a-v1';

export const MINUTES_A_RULES_V1 = [
  'You read the published minutes of one meeting of a local government body.',
  ...MINUTES_COMMON_RULES,
  'Work item by item: for each motion the minutes record as put to a vote, in the order printed, give its ordinal (1 for the first), the item label as printed or null, the quote that names the item, the quote of the motion, the outcome with the sentence that states it, whether the minutes call it unanimous, and each vote the minutes record for a named member.',
  'votes_quote is the sentence that lists the members and how each voted; null when the minutes list no names for the item.',
].join('\n');

/** The fixed block of pass A: the rules above, unchanged for every request. */
export function minutesAFixedBlock(): string {
  return MINUTES_A_RULES_V1;
}
