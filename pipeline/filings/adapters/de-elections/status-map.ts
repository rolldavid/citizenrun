import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import { filingParty } from '../../status-map.ts';
import type { StatusMap } from '../../status-map.ts';

// Provisional candidates have filed and are awaiting verification.
export const DE_STATUS: StatusMap = new Map<string, CandidacyStatusFromFiling>([
  ['provisional', 'filed'],
  ['qualified', 'qualified'],
  ['withdrawn', 'withdrawn'],
]);

export function deParty(label: string): string | null {
  return filingParty(label.toLowerCase() === 'ind pty of de' ? 'ide' : label);
}
