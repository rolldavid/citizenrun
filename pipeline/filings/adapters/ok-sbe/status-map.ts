// The Candidate List Book's status and party labels. The book has no status column: it lists the
// candidates who filed declarations of candidacy with the Secretary of the State Election Board in
// the filing period its cover names, so presence is `filed` (08 section 8.3); never `won` or
// `lost`, which come only from certified results. A partisan office's candidates stand under their
// party's label; the judicial offices' candidates under none.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the list of candidates who filed. */
export const OK_SBE_PRESENCE: CandidacyStatusFromFiling = 'filed';

/** The party labels the book sets above a party's candidates. */
export const OK_SBE_PARTY_LABELS: readonly string[] = [
  'Democrat',
  'Independent',
  'Libertarian',
  'Republican',
];

/** The label of candidates who file as independents: they stand at the general election, not a primary. */
export const OK_SBE_INDEPENDENT = 'Independent';

/**
 * The book's own wordings, keyed by the label lower-cased, to the label `filingParty` reads. Empty:
 * every label of the saved book is a party name or an alias the register already holds.
 */
export const OK_SBE_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party of a candidate's party label: its alias when it has one, then `filingParty`. */
export function okSbeParty(label: string): string | null {
  return filingParty(OK_SBE_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
