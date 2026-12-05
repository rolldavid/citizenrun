// The dispute target keys the money keys do not already name: the Funding "none" line.
import { fundingNoneTargetKey, parseFundingNoneTargetKey } from '../funding/keys.ts';

export type NoneLine = 'ie_none' | 'no_committee_money';

/** `<person key>|<scope>|<cycle>|<line>`; RangeError for a part the key cannot hold or an odd cycle. */
export function fundingNoneKey(
  personKey: string,
  scope: string,
  cycle: number,
  line: NoneLine,
): string {
  if (cycle % 2 !== 0) {
    throw new RangeError('a funding none key names an even cycle');
  }
  return fundingNoneTargetKey({ personKey, scope, cycle, line });
}

/** The parts of a Funding "none" key, read from the right; null for anything a builder does not make. */
export function parseFundingNoneKey(
  key: string,
): { personKey: string; scope: string; cycle: number; line: NoneLine } | null {
  const parts = parseFundingNoneTargetKey(key);
  return parts !== null && parts.cycle % 2 === 0 ? parts : null;
}
