// Virginia's status and party labels (PIPE-filings). The list pages have no status column: they list
// only candidates who qualified for the ballot, and an office no candidate qualified for is left off,
// so a row's presence is its status, PRESENCE_STATUS.VA (`qualified`). A status column a page gains
// later is mapped here label by label, by meaning, never defaulted.
import type { StatusMap } from '../../status-map.ts';
import { filingParty } from '../../status-map.ts';

/** The labels of a status column; empty because the pages have none. */
export const VA_STATUS: StatusMap = new Map();

/**
 * The pages' party labels that `filingParty` does not read as written, keyed by the label trimmed and
 * lower-cased, to the label it reads. Empty: the pages write full party names (Democratic,
 * Republican, Independent, Libertarian, Green), each an alias in data/parties.yaml.
 */
export const VA_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party key of a page's party cell, through VA_PARTY_ALIASES and filingParty; null for an empty cell. */
export function vaParty(label: string): string | null {
  return filingParty(VA_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
