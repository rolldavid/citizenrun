// The Texas candidate list's status and party labels. Each label is added from the list itself,
// with its meaning; a status label the map lacks throws UnmappedStatusError and is never defaulted.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { PRESENCE_STATUS, filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/**
 * The list's status labels, keyed by the label trimmed and lower-cased. Mapped by meaning: the
 * candidate withdrew is `withdrawn`; declared ineligible, rejected or removed is `disqualified`;
 * certified to the ballot is `on_ballot`; filed, accepted or pending review is `filed`; nominated,
 * or in a runoff, is `advanced`; a label naming an outcome (elected, won, defeated, lost) is
 * `filed`, because `won` and `lost` come only from certified results. Empty until a list
 * has been read: no label is written from anywhere but the list.
 */
export const TX_SOS_STATUS: StatusMap = new Map();

/** A row's status when the list has no status column: presence on the state list is `filed`. */
export const TX_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = PRESENCE_STATUS.TX;

/**
 * The list's own party codes, keyed by the code trimmed and upper-cased, to the label
 * `filingParty` reads (PIPE-data-parties). Empty until a list has been read; a code that would
 * fall through to snake case is listed here when the list shows it.
 */
export const TX_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party of a list's party cell: its alias when it has one, then `filingParty`; null for an empty cell. */
export function txSosParty(label: string | null): string | null {
  if (label === null) {
    return null;
  }
  return filingParty(TX_SOS_PARTY_ALIASES.get(label.trim().toUpperCase()) ?? label);
}
