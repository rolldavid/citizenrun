// Delaware's results contest map (PIPE-results-state): federal and statewide contests of the
// Department of Elections exports (`de-sos-results`), placed through the Delaware filing contest
// map. Legislative districts stay in `legislative-contest.ts` (which enforces post-2021 maps and
// Senate stagger groups) and local contests stay in `data/local-contests.yaml`.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/de-elections/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const FEDERAL_AND_STATEWIDE: ReadonlySet<string> = new Set([
  'u.s. senator',
  'u.s. representative in congress',
  'representative in congress',
  'governor',
  'lieutenant governor',
  'insurance commissioner',
  'attorney general',
  'auditor of accounts',
  'state treasurer',
]);

/** The slug of the one Delaware federal or statewide office a results contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'DE' || row.district_text !== null || row.jurisdiction_text !== null) {
    return null;
  }
  const text = normaliseOfficeText(row.office_text);
  if (!FEDERAL_AND_STATEWIDE.has(text)) {
    return null;
  }
  const officeText =
    text === 'u.s. representative in congress' ? 'Representative in Congress' : row.office_text;
  const placed = resolveFilingOffice({ ...row, office_text: officeText }, parse);
  if (placed !== null || text !== 'u.s. senator') {
    return placed;
  }
  return senateSeatOfYear(row, parse);
}
