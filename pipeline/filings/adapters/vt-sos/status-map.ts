import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

// The qualified lists have no status column. Registration for a write-in does
// not put the candidate's name on the ballot.
export const VT_SOS_STATUS: StatusMap = new Map([
  ['qualified', 'qualified'],
  ['registered write-in', 'filed'],
]);

export function vtParty(label: string | null): string | null {
  return label?.toUpperCase() === 'UNKNOWN' ? null : filingParty(label);
}
