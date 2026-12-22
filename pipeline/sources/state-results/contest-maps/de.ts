// Delaware's results contest map (PIPE-results-state): federal and statewide contests of the
// Department of Elections exports (`de-sos-results`), placed through the Delaware filing contest
// map. Legislative districts stay in `legislative-contest.ts` (which enforces post-2021 maps and
// Senate stagger groups) and local contests stay in `data/local-contests.yaml`.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/de-elections/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const FEDERAL_AND_STATEWIDE: Readonly<Record<string, string>> = {
  'u.s. senator': 'U.S. Senator',
  'united states senator': 'U.S. Senator',
  'u.s. representative in congress': 'Representative in Congress',
  'united states representative in congress': 'Representative in Congress',
  'u.s. representative': 'Representative in Congress',
  'united states representative': 'Representative in Congress',
  'representative in congress': 'Representative in Congress',
  governor: 'Governor',
  'lieutenant governor': 'Lieutenant Governor',
  'lt. governor': 'Lieutenant Governor',
  'insurance commissioner': 'Insurance Commissioner',
  'attorney general': 'Attorney General',
  'auditor of accounts': 'Auditor of Accounts',
  'state treasurer': 'State Treasurer',
};

/** The slug of the one Delaware federal or statewide office a results contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'DE' || row.district_text !== null || row.jurisdiction_text !== null) {
    return null;
  }
  const text = normaliseOfficeText(row.office_text);
  const canonical = FEDERAL_AND_STATEWIDE[text];
  if (canonical === undefined) {
    return null;
  }
  const placed = resolveFilingOffice({ ...row, office_text: canonical }, parse);
  if (placed !== null || canonical !== 'U.S. Senator') {
    return placed;
  }
  return senateSeatOfYear(row, parse);
}
