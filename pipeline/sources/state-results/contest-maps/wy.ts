// Wyoming's results contest map (PIPE-results-state): federal and statewide contests of the
// Secretary of State's official precinct-by-precinct workbooks (`wy-sos-results`), placed through
// the Wyoming filing contest map. Legislative districts stay in `legislative-contest.ts` (which
// enforces post-2021 maps and Senate stagger cycles).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/wy-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const FEDERAL_AND_STATEWIDE: Readonly<Record<string, string>> = {
  'united states senator': 'United States Senator',
  'u.s. senator': 'United States Senator',
  'united states representative': 'United States Representative',
  'u.s. representative': 'United States Representative',
  'u.s. representative in congress': 'United States Representative',
  'united states representative in congress': 'United States Representative',
  governor: 'Governor',
  'secretary of state': 'Secretary of State',
  'wyoming secretary of state': 'Secretary of State',
  'state auditor': 'State Auditor',
  'wyoming state auditor': 'State Auditor',
  'state treasurer': 'State Treasurer',
  'wyoming state treasurer': 'State Treasurer',
  'superintendent of public instruction': 'Superintendent of Public Instruction',
  'wyoming superintendent of public instruction': 'Superintendent of Public Instruction',
};

/** The slug of the one Wyoming federal or statewide office a results contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'WY' || row.district_text !== null || row.jurisdiction_text !== null) {
    return null;
  }
  const text = normaliseOfficeText(row.office_text);
  const canonical = FEDERAL_AND_STATEWIDE[text];
  if (canonical === undefined) {
    return null;
  }
  const placed = resolveFilingOffice({ ...row, office_text: canonical }, parse);
  if (placed !== null || canonical !== 'United States Senator') {
    return placed;
  }
  return senateSeatOfYear(row, parse);
}
