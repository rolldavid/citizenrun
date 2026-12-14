// The county clerk filings list's contest map: Kentucky's office rules (ky-common/office-text.ts)
// over a row's office text, placed on the county its County cell names.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveKyOffice } from '../ky-common/office-text.ts';
import type { ParseContext } from '../../types.ts';

/** The slug of the one office the row's office text and county place it on; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveKyOffice(row, parse, row.jurisdiction_text);
}
