// Kansas's status and party labels (PIPE-filings). The Secretary of State's Candidate Lists page has
// no status column: its table "is updated automatically as each candidate files valid petition
// forms", so a row's presence is its status, `filed`, and claims no more. The list marks no
// withdrawal. A status column the table gains later is never defaulted: `combineParts` checks the
// table's header, so a new column refuses the snapshot.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the list of the election's candidates. */
export const KS_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = 'filed';

/**
 * The list's party labels that `filingParty` does not read as written, keyed by the label trimmed
 * and lower-cased. None so far: `Republican`, `Democratic`, `Libertarian` and `independent` are
 * aliases as written, and `United Kansas` is a party of its own (`united_kansas`). An empty cell is
 * a nonpartisan judicial candidate.
 */
export const KS_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party key of a list's party cell, through KS_SOS_PARTY_ALIASES and filingParty; null for an empty cell. */
export function ksParty(label: string): string | null {
  return filingParty(KS_SOS_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
