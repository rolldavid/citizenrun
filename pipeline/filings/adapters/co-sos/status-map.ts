// Colorado's status and party labels (08 section 8.3). The lists have no status column: each is the
// ballot content the Secretary of State certified to the counties ("This list is official and
// reflects the state ballot content certified to the counties on May 1"; "reflects what was
// certified to the counties on September 4"), so a row's presence is `on_ballot`. A name the page
// strikes through has withdrawn ("A candidate's name that is stricken through has withdrawn"). A
// write-in candidate is certified but not printed on the ballot, so the `Write in?` column's `Y`
// is `qualified`. Never `won` or `lost`, which come only from certified results.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the list of the ballot content certified to the counties. */
export const CO_SOS_PRESENCE: CandidacyStatusFromFiling = 'on_ballot';

/** A row the page strikes through. */
export const CO_SOS_WITHDRAWN: CandidacyStatusFromFiling = 'withdrawn';

/** A row whose `Write in?` cell is `Y`: a certified write-in candidate, not printed on the ballot. */
export const CO_SOS_WRITE_IN: CandidacyStatusFromFiling = 'qualified';

/**
 * The lists' own party wordings, keyed by the label lower-cased, to the label `filingParty` reads.
 * Empty: `<Name> Party` loses its suffix in `filingParty`, and `Unaffiliated` is already an alias of
 * `independent` in data/parties.yaml. `American Constitution`, `Approval Voting`, `Center`,
 * `Forward` and `Unity` fall through to snake case (PIPE-data-parties).
 */
export const CO_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party key of a list's party cell: its alias when it has one, then `filingParty`; null for an empty cell. */
export function coSosParty(label: string): string | null {
  return filingParty(CO_SOS_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
