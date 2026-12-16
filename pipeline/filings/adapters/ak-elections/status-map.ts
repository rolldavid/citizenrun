// Alaska's status and party labels (PIPE-filings). Each candidate's cell on the Division of
// Elections' list ends with the candidate's status in parentheses, `(Certified)`, after the
// candidate's own registration designation, `(Registered Republican)`, `(Nonpartisan)` or
// `(Undeclared)`; a judge's cell has the status alone. A write-in candidate's cell is headed by the
// status `Certified Write-In`, which is the row's status in place of the bracketed one.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty, mapStatus } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/**
 * The list's status labels, keyed by the label trimmed and lower-cased. `Certified`: the Division
 * certified the candidate to the ballot of the election the list names, so `on_ballot`.
 * `Certified Write-In`: certified as a write-in candidate, whose name is not printed on the
 * ballot, so `qualified`. `Withdrawn` and `Denied` are the 2026 primary list's other statuses: a
 * withdrawal, `withdrawn`; a declaration the Division refused, `disqualified`.
 */
export const AK_STATUS_MAP: StatusMap = new Map([
  ['certified', 'on_ballot'],
  ['certified write-in', 'qualified'],
  ['withdrawn', 'withdrawn'],
  ['denied', 'disqualified'],
]);

/** The LR-1 value of a status label; throws UnmappedStatusError for a label the map lacks. */
export function akStatus(label: string): CandidacyStatusFromFiling {
  return mapStatus(AK_STATUS_MAP, label);
}

/**
 * Designations `filingParty` would not read as the candidate's party, keyed by the designation
 * lower-cased: `Undeclared` is a voter registered with no party, so no party (as `Nonpartisan` is
 * through data/parties.yaml).
 */
export const AK_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['undeclared', 'nonpartisan'],
]);

/** The word the list writes before a party's name: the candidate's own registration. */
const REGISTERED = /^registered\s+/iu;

/**
 * The party key of a candidate's designation (`Registered Republican` is `republican`), through
 * AK_PARTY_ALIASES and filingParty; null for no designation, `Nonpartisan` and `Undeclared`. The
 * designation is the candidate's own; the contest's party is null in the top-four primary.
 */
export function akParty(designation: string | null): string | null {
  if (designation === null) {
    return null;
  }
  const label = designation.trim().replace(REGISTERED, '');
  return filingParty(AK_PARTY_ALIASES.get(label.toLowerCase()) ?? label);
}
