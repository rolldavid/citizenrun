// Louisiana's status and party labels (PIPE-filings). The inquiry's export has no status column: it
// lists candidates who qualified, so a row's presence is its status, PRESENCE_STATUS.LA (`qualified`).
// Its `Outcome` column is empty until an election is held; a label it then carries names an outcome,
// and an outcome never closes a race here: a candidate elected at the primary closes as `won` only
// through certified results (PIPE-adapter-la, R-060). A label the map lacks is never defaulted.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { PRESENCE_STATUS, filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/**
 * The `Outcome` column's labels, keyed by the label trimmed and lower-cased. The saved copy holds
 * only empty cells; the outcome words of PIPE-adapter-la's rule (elected, in a runoff, defeated) are
 * `qualified`. A withdrawal or disqualification label the export gains later is mapped here by
 * meaning (`withdrawn`, `disqualified`), label by label.
 */
export const LA_SOS_STATUS: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['elected', 'qualified'],
  ['runoff', 'qualified'],
  ['defeated', 'qualified'],
]);

/** A row's status when its `Outcome` cell is empty: presence on the list of qualified candidates. */
export const LA_SOS_PRESENCE_STATUS: CandidacyStatusFromFiling = PRESENCE_STATUS.LA;

/**
 * The export's party labels that `filingParty` does not read as written, keyed by the label trimmed
 * and lower-cased, to the label it reads. `No Party` is a candidate with no party affiliation.
 * `Republican` and `Democrat` are aliases in data/parties.yaml.
 */
export const LA_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['no party', 'unaffiliated'],
]);

/** The party key of an export's party cell, through LA_SOS_PARTY_ALIASES and filingParty; null for an empty cell. */
export function laParty(label: string): string | null {
  return filingParty(LA_SOS_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
