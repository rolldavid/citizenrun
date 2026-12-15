// South Carolina's status and party labels (PIPE-filings). Candidate Tracking's Candidate Status
// column states where a candidacy of the election's cycle ended, so a label is read for the
// election the row was listed under: a primary list's candidate who was elected or defeated in the
// general advanced from the primary; a general list's candidate who was elected or defeated in it
// was on its ballot, and one defeated in the primary or at a convention filed for the office and
// did not reach the general ballot. A candidate who died is no longer a candidate (`withdrawn`); a
// candidacy decertified, disqualified, not certified by the party or whose petition failed is
// `disqualified`. Never `won` or `lost`, which come only from certified results, and a label the
// list gains later is never defaulted.
import type { CandidacyStatusFromFiling, ElectionKind } from '@citizenrun/shared';
import { filingParty, mapStatus } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/** The labels that read the same for every election, lower-cased. */
const COMMON: readonly (readonly [string, CandidacyStatusFromFiling])[] = [
  ['active', 'filed'],
  ['defeated at convention', 'filed'],
  ['withdrew', 'withdrawn'],
  ['withdrew before primary', 'withdrawn'],
  ['withdrew after primary', 'withdrawn'],
  ['deceased before election', 'withdrawn'],
  ['deceased after primary', 'withdrawn'],
  ['decertified before primary', 'disqualified'],
  ['disqualified before primary', 'disqualified'],
  ['not certified for primary', 'disqualified'],
  ['not certified for general', 'disqualified'],
  ['petition failed', 'disqualified'],
];

/** A primary's (or a primary runoff's) labels, lower-cased, to LR-1 values. */
export const SC_EC_PRIMARY_STATUS_MAP: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ...COMMON,
  ['defeated in primary', 'on_ballot'],
  ['elected', 'advanced'],
  ['defeated in election', 'advanced'],
]);

/** Every other election's labels, lower-cased, to LR-1 values. */
export const SC_EC_GENERAL_STATUS_MAP: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ...COMMON,
  ['defeated in primary', 'filed'],
  ['elected', 'on_ballot'],
  ['defeated in election', 'on_ballot'],
]);

/** The LR-1 value of a status label for an election of `kind`; throws UnmappedStatusError for a label neither map holds. */
export function scStatus(label: string, kind: ElectionKind): CandidacyStatusFromFiling {
  return mapStatus(
    kind === 'primary' || kind === 'primary_runoff'
      ? SC_EC_PRIMARY_STATUS_MAP
      : SC_EC_GENERAL_STATUS_MAP,
    label,
  );
}

/**
 * The list's party labels, lower-cased, to the label `filingParty` reads. `Petition` marks a
 * candidate nominated by petition, of no party (`independent`); `Other Party/Party Not Specified`
 * names no party. `Democratic`, `Republican`, `Libertarian`, `Green` and `Constitution` are aliases
 * in data/parties.yaml and `Nonpartisan` one of its nonpartisan labels; the rest fall through to
 * their snake case (`Forward Party` is `forward`).
 */
export const SC_EC_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['petition', 'independent'],
  ['other party/party not specified', 'other'],
]);

/** The party key of a list's party cell: its alias when it has one, then `filingParty`; null for an empty or nonpartisan cell. */
export function scParty(label: string): string | null {
  return filingParty(SC_EC_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
