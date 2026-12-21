// California's results contest map (PIPE-results-state): the Secretary of State's certified
// Statement of Vote (`ca-sos-results`) placed on the state's offices through the California filing
// contest map. Districted contests (Congress, State Senate, State Assembly, Board of Equalization)
// require post-2021 redistricting dates (`>= 2022-01-01`). Recall ballots (`2021-09-14`) and
// partial/unexpired Senate suffixes (`US Senate - 3 Partial/Unexpired Term`) are left unplaced.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/ca-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** Districted California offices whose boundaries changed with the 2021 redistricting plan. */
const DISTRICTED =
  /^(?:united states representative|state senate|state assembly member|board of equalization member),? district \d{1,3}$/u;

/** The slug of the one California office a Statement of Vote contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'CA' || row.district_text !== null || row.election_date === '2021-09-14') {
    return null;
  }
  const text = normaliseOfficeText(row.office_text);
  if (DISTRICTED.test(text) && row.election_date < '2022-01-01') {
    return null;
  }
  const placed = resolveFilingOffice(row, parse);
  if (placed !== null || text !== 'united states senator') {
    return placed;
  }
  return senateSeatOfYear(row, parse);
}
