// The certified list's status and party labels. The list has no status column: the Secretary of
// State certifies each name on it to the ballot, so presence is `on_ballot` (08 section 8.3); never
// `won` or `lost`, which come only from certified results.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';

/** A row's status: presence on the certified list of candidates. */
export const CA_SOS_PRESENCE: CandidacyStatusFromFiling = 'on_ballot';

/**
 * The list's party-preference labels, as it writes them at the end of a candidate's line, longest
 * first so `Republican` never shadows a longer label. `No Party Preference` and `Non-Partisan`
 * normalise through data/parties.yaml; `Peace and Freedom` and `American Independent` fall through
 * to snake case (PIPE-data-parties).
 */
export const CA_SOS_PARTY_LABELS: readonly string[] = [
  'American Independent',
  'No Party Preference',
  'Peace and Freedom',
  'Non-Partisan',
  'Libertarian',
  'Democratic',
  'Republican',
  'Green',
];

/**
 * The list's own wordings, keyed by the label lower-cased, to the label `filingParty` reads. Empty:
 * every label of the saved lists is a party name or an alias the register already holds.
 */
export const CA_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party of a candidate's party-preference label: its alias when it has one, then `filingParty`. */
export function caSosParty(label: string): string | null {
  return filingParty(CA_SOS_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
