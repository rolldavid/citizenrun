// The Texas state list's contest map: the Texas office rules, with the county named by the row's
// jurisdiction text (a precinct or county chair's county; `Texas` for a statewide or district
// office, which names no county).
import { filingPrecinct } from '../../party-precinct.ts';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import type { ParseContext } from '../../types.ts';
import { TX_OFFICE_RULES, resolveTxOffice, txCounty } from '../tx-common/office-text.ts';

/** The rules the state list is placed by, the Texas office rules unchanged. */
export const TX_SOS_CONTEST_RULES = TX_OFFICE_RULES;

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(
  row: AllowedFilingRow,
  parse: ParseContext,
  kind: ElectionKind = 'primary',
): string | null {
  if (/\bprecinct chair\b/iu.test(row.office_text)) {
    const exact = filingPrecinct(row, parse, 'TX', kind);
    if (exact !== undefined) return exact;
  }
  return resolveTxOffice(row, parse, txCounty(row.jurisdiction_text, parse));
}
