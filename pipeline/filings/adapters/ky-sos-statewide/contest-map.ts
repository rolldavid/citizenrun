// The Secretary of State's filings list's contest map: Kentucky's office rules
// (ky-common/office-text.ts) over a row's office text and district; the list names no county.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveKyOffice } from '../ky-common/office-text.ts';
import type { ParseContext } from '../../types.ts';

/** The slug of the one office the row's office text and district place it on; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveKyOffice(row, parse, null);
}
