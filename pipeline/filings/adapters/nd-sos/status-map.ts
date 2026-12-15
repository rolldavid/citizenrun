// North Dakota's status and party labels (PIPE-filings). The Secretary of State's Contest/Candidate
// List has no status column: it lists the candidates whose filings the office holds for each
// contest of the election the page names, so a row's presence is its status, `filed`, and claims
// no more (a candidate's qualifying is not stated on the page). The list marks no withdrawal. A
// status label the list gains later is never defaulted: `parse` reads no status cell, so a new
// column changes the grid's header and the snapshot is refused.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the list of the election's candidates. */
export const ND_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = 'filed';

/**
 * The list's party labels that `filingParty` does not read as written, keyed by the label trimmed
 * and lower-cased, to the label it reads. `Democratic-NPL` is the Democratic-Nonpartisan League
 * Party (`dnl`, an alias of `democratic_nonpartisan_league` in data/parties.yaml); `independent
 * nomination` is a candidate nominated by petition with no party, read as `independent`.
 * `Republican` is an alias as written; `Nonpartisan` means no party.
 */
export const ND_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['democratic-npl', 'dnl'],
  ['independent nomination', 'independent'],
]);

/** The party key of a list's party cell, through ND_SOS_PARTY_ALIASES and filingParty; null for an empty cell. */
export function ndParty(label: string): string | null {
  return filingParty(ND_SOS_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
