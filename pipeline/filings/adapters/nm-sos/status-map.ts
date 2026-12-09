// New Mexico's status and party labels (PIPE-filings). The Secretary of State's Contest/Candidate
// List has a Status column; its labels are mapped below and a label the list gains later is never
// defaulted. Never `won` or `lost`, which come only from certified results.
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

/** The list's Status labels, lower-cased, to LR-1 values. */
export const NM_SOS_STATUS_MAP: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['qualified', 'qualified'],
  ['withdrawn', 'withdrawn'],
  ['disqualified', 'disqualified'],
]);

/**
 * The list's party codes, lower-cased, to the label `filingParty` reads. The portal's own Party
 * select names each code: `DTS` is "NO PARTY/DECLINED TO SELECT", a candidate of no party, read as
 * `independent`; `FWD` is "FORWARD". `DEM`, `REP` and `LIB` are aliases in data/parties.yaml.
 */
export const NM_SOS_PARTY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['dts', 'independent'],
  ['fwd', 'forward'],
]);

/** The party key of a list's party cell: its alias when it has one, then `filingParty`; null for an empty cell. */
export function nmParty(label: string): string | null {
  return filingParty(NM_SOS_PARTY_ALIASES.get(label.trim().toLowerCase()) ?? label);
}
