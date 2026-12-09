// Maryland's status and party labels (PIPE-filings), shared by both parts of the State Board's list.
// The `Candidate Status` cell is a label, followed by ` - MM/DD/YYYY` for every label but `Active`;
// the map is keyed by the label alone. Each label is mapped by its meaning, from the lists
// themselves; a label the map lacks is counted and never defaulted.
import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/**
 * The `Candidate Status` labels, keyed by the label trimmed and lower-cased, as the 2026 general's
 * parts write them. `Active`: the candidacy stands, `filed` (the list does not say whether the
 * candidate is on the certified ballot). `Withdrawn`, `Declined` (a nomination declined) and
 * `Deceased`: no longer a candidate, `withdrawn`. `Disqualified` and `Failed to Submit Required
 * Number of Signatures` (a petition candidacy whose petition fell short): `disqualified`.
 */
export const MD_SBE_STATUS: StatusMap = new Map([
  ['active', 'filed'],
  ['withdrawn', 'withdrawn'],
  ['declined', 'withdrawn'],
  ['deceased', 'withdrawn'],
  ['disqualified', 'disqualified'],
  ['failed to submit required number of signatures', 'disqualified'],
]);

/**
 * Party cells that name no party, keyed by the cell trimmed and lower-cased: `Judicial` (the
 * nonpartisan judicial seats) and `Other Candidates` (a write-in with no party). `filingParty`
 * reads every other cell: `Unaffiliated` is an alias of `independent`, `Non-Partisan` means no
 * party, and `Working Class Party` becomes `working_class`.
 */
export const MD_SBE_NO_PARTY: ReadonlySet<string> = new Set(['judicial', 'other candidates']);

/** The party key of a party cell; null for an empty cell or one that names no party. */
export function mdParty(label: string): string | null {
  const trimmed = label.trim();
  if (trimmed === '' || MD_SBE_NO_PARTY.has(trimmed.toLowerCase())) {
    return null;
  }
  return filingParty(trimmed);
}
