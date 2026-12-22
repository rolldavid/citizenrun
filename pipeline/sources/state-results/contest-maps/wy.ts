// Wyoming's results contest map (PIPE-results-state): federal and statewide contests of the
// Secretary of State's official precinct-by-precinct workbooks (`wy-sos-results`), placed through
// the Wyoming filing contest map. Legislative districts stay in `legislative-contest.ts` (which
// enforces post-2021 maps and Senate stagger cycles).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/wy-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const FEDERAL_AND_STATEWIDE: ReadonlySet<string> = new Set([
  'united states senator',
  'united states representative',
  'governor',
  'secretary of state',
  'state auditor',
  'state treasurer',
  'superintendent of public instruction',
]);

/** The slug of the one Wyoming federal or statewide office a results contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'WY' || row.district_text !== null || row.jurisdiction_text !== null) {
    return null;
  }
  const text = normaliseOfficeText(row.office_text);
  if (!FEDERAL_AND_STATEWIDE.has(text)) {
    return null;
  }
  const placed = resolveFilingOffice(row, parse);
  if (placed !== null || text !== 'united states senator') {
    return placed;
  }
  return senateSeatOfYear(row, parse);
}
