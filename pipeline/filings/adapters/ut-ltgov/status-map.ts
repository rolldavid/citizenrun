// Utah's status and party labels (PIPE-filings). The Lieutenant Governor's list has a Status column
// and the page carries no legend of its labels, so each label is mapped by what its words say, label
// by label, and a label the map lacks throws UnmappedStatusError: it is noticed, never defaulted.
// `won` and `lost` come only from certified results (R-060), so a label that ends a run at the
// convention or the primary keeps the furthest stage the run reached.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/**
 * The list's status labels, keyed by the label trimmed and lower-cased:
 * - `Election Candidate`: on the general election ballot, `on_ballot`.
 * - `Write-In`: a declared write-in candidate, whose name is not printed on the ballot, `filed`.
 * - `Out in Primary`: the run ended at the party's primary, so the candidate was on its ballot,
 *   `on_ballot`; the loss itself comes from certified results.
 * - `Out in Convention`: the run ended at the party's convention, before any ballot, `filed`.
 * - `Withdrew`: `withdrawn`. `Deceased`: no longer a candidate, `withdrawn`.
 * - `Disqualified`: `disqualified`.
 */
export const UT_LTGOV_STATUS: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['election candidate', 'on_ballot'],
  ['write-in', 'filed'],
  ['out in primary', 'on_ballot'],
  ['out in convention', 'filed'],
  ['withdrew', 'withdrawn'],
  ['deceased', 'withdrawn'],
  ['disqualified', 'disqualified'],
]);

/** Which of the year's elections a status label places a row in (see `utElection` in adapter.ts). */
export type UtStage = 'general' | 'primary' | 'by_party';

/**
 * The election each label belongs to: the general for a candidate on its ballot or a write-in; the
 * party's primary for a run that ended at the convention or the primary; for a withdrawal, a
 * disqualification or a death, the party's primary when the row's party holds one for the office,
 * else the general (an unaffiliated candidate files for the general only).
 */
export const UT_LTGOV_STAGE: ReadonlyMap<string, UtStage> = new Map<string, UtStage>([
  ['election candidate', 'general'],
  ['write-in', 'general'],
  ['out in primary', 'primary'],
  ['out in convention', 'primary'],
  ['withdrew', 'by_party'],
  ['deceased', 'by_party'],
  ['disqualified', 'by_party'],
]);

/**
 * The list's party labels that `filingParty` does not read as written, keyed by the label trimmed and
 * lower-cased. Empty: `Democratic`, `Republican`, `Libertarian` and `Unaffiliated` are aliases in
 * data/parties.yaml, and `Constitution`, `Forward` and `Independent American` normalise to the keys
 * `constitution`, `forward` and `independent_american`, the keys of Utah's party primaries.
 */
export const UT_LTGOV_PARTY_ALIASES: ReadonlyMap<string, string> = new Map();

/** The party key of a party cell, through UT_LTGOV_PARTY_ALIASES and filingParty; null for an empty cell. */
export function utParty(label: string | null): string | null {
  if (label === null) {
    return null;
  }
  return filingParty(UT_LTGOV_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
