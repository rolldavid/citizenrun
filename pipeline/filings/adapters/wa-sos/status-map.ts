// VoteWA's two status columns mapped to LR-1 values, and its party preference cells. Each label is
// added from the list itself, with its meaning; a label the map lacks throws UnmappedStatusError and
// is never defaulted.
import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/**
 * The `Status` column's labels, keyed by the label trimmed and lower-cased, as the 2026 primary and
 * general exports write them. `Active`: the candidate filed and has not withdrawn, so `filed` (the
 * election status says how far the candidacy has gone). `Withdrawn`: `withdrawn`.
 */
export const WA_STATUS_MAP: StatusMap = new Map([
  ['active', 'filed'],
  ['withdrawn', 'withdrawn'],
]);

/**
 * The `Election Status` column's labels, mapped by the same meanings as `WA_STATUS_MAP`. An empty
 * value (a withdrawn candidate's) is not a label and adds nothing; a row's status is
 * `combineStatuses` of its two mapped values. `In Primary` and `In General`: on that election's
 * ballot, `on_ballot`. `Advanced to General`: `advanced`. `Elected` (a primary row of a race the
 * primary decides): `on_ballot`, because `won` comes only from certified results (LR-1).
 */
export const WA_ELECTION_STATUS_MAP: StatusMap = new Map([
  ['in primary', 'on_ballot'],
  ['in general', 'on_ballot'],
  ['advanced to general', 'advanced'],
  ['elected', 'on_ballot'],
]);

/**
 * Party preference cells the list writes for a party `filingParty` already knows, keyed by the cell
 * trimmed and upper-cased: a misspelling and a cell that repeats the party's nickname. Every other
 * cell is the candidate's own stated preference (Washington's top-two primary) and is kept as
 * `filingParty` reads it.
 */
export const WA_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['INDEPENDANT', 'INDEPENDENT'],
  ['REPUBLICAN - GOP', 'REPUBLICAN'],
  ['NON PARTISAN', 'NONPARTISAN'],
]);

/** The party of a list's party preference cell: its alias when it has one, then `filingParty`; null for an empty cell. */
export function waParty(label: string): string | null {
  const trimmed = label.trim();
  if (trimmed === '') {
    return null;
  }
  return filingParty(WA_PARTY_ALIASES.get(trimmed.toUpperCase()) ?? trimmed);
}
