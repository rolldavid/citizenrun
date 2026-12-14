// The general list's status and party labels. The list has no status column: it is the Board's
// list of candidates in ballot order, so presence is `on_ballot`; never `won` or `lost`, which
// come only from certified results. A partisan office's candidate is written `<name> - <party>`; a
// nonpartisan office's candidate (the State Board of Education) carries no party.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the list of candidates in ballot order. */
export const DC_BOE_PRESENCE: CandidacyStatusFromFiling = 'on_ballot';

/**
 * The list's own wordings, keyed by the label lower-cased, to the label `filingParty` reads.
 * `Statehood Green` is the D.C. Statehood Green Party, whose register key's alias is its code.
 */
export const DC_BOE_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['statehood green', 'dcg'],
]);

/** The party of a candidate's party label: its alias when it has one, then `filingParty`. */
export function dcBoeParty(label: string): string | null {
  return filingParty(DC_BOE_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
