// Florida's status and party labels (PIPE-filings). The Division of Elections' candidate list has a
// status column (`StatusCode`, `StatusDesc`); the map is keyed by `StatusDesc`, trimmed and
// lower-cased, and each label is mapped by its meaning, never to an outcome (won and lost are not
// filing statuses). A label the map lacks is counted as an unread row and never defaulted.
import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/**
 * The `StatusDesc` labels. The list's `Status` choice names Active, Qualified, Elected, Defeated,
 * Withdrawn and Did Not Qualify; the 2026 list also writes Retained, Removed, Deceased and
 * Transferred to Local.
 *
 * - `Active`: a candidate who has filed and not yet qualified, `filed`.
 * - `Qualified`, and the outcomes a qualified candidate reaches (`Elected`, `Defeated`, and
 *   `Retained` for a justice or judge on a merit retention ballot): `qualified`. An election
 *   outcome is never a filing status, and a candidate elected without opposition never appears on
 *   a ballot, so none of them is read as `on_ballot`.
 * - `Withdrew` (the list's form of the `Withdrawn` choice, which is mapped too), `Deceased` and
 *   `Transferred to Local` (the candidacy moved to a local office): no longer a candidate for the
 *   office, `withdrawn`.
 * - `Did Not Qualify` and `Removed`: the candidacy failed qualifying or was taken off the ballot,
 *   `disqualified`.
 */
export const FL_ELECTIONS_STATUS: StatusMap = new Map([
  ['active', 'filed'],
  ['qualified', 'qualified'],
  ['elected', 'qualified'],
  ['defeated', 'qualified'],
  ['retained', 'qualified'],
  ['withdrew', 'withdrawn'],
  ['withdrawn', 'withdrawn'],
  ['deceased', 'withdrawn'],
  ['transferred to local', 'withdrawn'],
  ['did not qualify', 'disqualified'],
  ['removed', 'disqualified'],
]);

/**
 * The list's party labels that are a party's own name for a key of data/parties.yaml, keyed by the
 * label trimmed and lower-cased, and the labels that name no party (null): the two no party
 * affiliation labels and a write-in candidate's label.
 */
export const FL_PARTY_ALIASES: ReadonlyMap<string, string | null> = new Map([
  ['florida democratic party', 'democratic'],
  ['republican party of florida', 'republican'],
  ['libertarian party of florida', 'libertarian'],
  ['constitution party of florida', 'constitution'],
  ['no party affiliation (nonpartisan offices)', null],
  ['no party affiliation (partisan)', null],
  ['write-in', null],
]);

/** The party key of a `PartyDesc` cell: the list's own aliases first, then `filingParty`; null for an empty cell or a label that names no party. */
export function flParty(label: string): string | null {
  const trimmed = label.trim();
  if (trimmed === '') {
    return null;
  }
  const key = trimmed.toLowerCase();
  if (FL_PARTY_ALIASES.has(key)) {
    const alias = FL_PARTY_ALIASES.get(key) ?? null;
    return alias === null ? null : filingParty(alias);
  }
  return filingParty(trimmed);
}
