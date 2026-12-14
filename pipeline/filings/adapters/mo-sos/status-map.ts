// Missouri's status and party labels (PIPE-filings). The Secretary of State's cumulative list has no
// status column: it is the "Certified Candidate List" of the candidates who filed a declaration of
// candidacy with the Secretary of State for the election it names, each row with its "Date Filed",
// so a row's presence is its status, `filed`. Withdrawn and removed candidates are on another page
// and leave this one; their absence is read by the loader, never here. The party is each table's
// caption (`Republican`, `Democratic`, `Libertarian`).
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the list of candidates who filed with the Secretary of State. */
export const MO_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = 'filed';

/**
 * The list's party captions that `filingParty` does not read as written, keyed by the caption
 * trimmed and lower-cased. Empty: `Republican`, `Democratic` and `Libertarian` are aliases in
 * data/parties.yaml, and any other established party's name normalises to its snake-case key.
 */
export const MO_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party key of a table caption, through MO_SOS_PARTY_ALIASES and filingParty; null for an empty caption. */
export function moParty(label: string): string | null {
  return filingParty(MO_SOS_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
