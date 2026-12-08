// The dispute target keys the money and record keys do not already name: the Funding "none"
// line, a person's topic line, and every claim of a person (12a target keys).
import { fundingNoneTargetKey, parseFundingNoneTargetKey } from '../funding/keys.ts';
import { parseSplitClaimsTargetKey, splitClaimsTargetKey } from './keys.ts';

const ISSUE_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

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

/** `<person key>|<issue id>`; RangeError for a key its parser would refuse. */
export function topicLineKey(personKey: string, issueId: string): string {
  const key = `${personKey}|${issueId}`;
  if (parseTopicLineKey(key) === null) {
    throw new RangeError('not a topic line key');
  }
  return key;
}

/** The parts of a topic line key, split on its last `|`; null for anything topicLineKey does not make. */
export function parseTopicLineKey(key: string): { personKey: string; issueId: string } | null {
  const bar = key.lastIndexOf('|');
  if (bar < 0) {
    return null;
  }
  const personKey = key.slice(0, bar);
  const issueId = key.slice(bar + 1);
  if (personKey === '' || personKey.includes('|') || !ISSUE_ID.test(issueId)) {
    return null;
  }
  return { personKey, issueId };
}

/** `<person key>|*`: the target key of a hold on every claim of a person (L-record-keys). */
export function personClaimsKey(personKey: string): string {
  return splitClaimsTargetKey(personKey);
}

/** True for a `<person key>|*` key, false for a claim key and anything else. */
export function isPersonClaimsKey(key: string): boolean {
  return parseSplitClaimsTargetKey(key) !== null;
}
