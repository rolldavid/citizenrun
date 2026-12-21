// New Mexico's results contest map (PIPE-results-state): federal, statewide and county contests of
// the Secretary of State's ElectionStats downloads (`nm-sos-results`), rewritten into the forms the
// New Mexico filing contest map reads. Legislative contests stay in `southern-contest.ts`.
// Congressional and county commission district seats require post-2021 dates (`>= 2022-01-01`).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/nm-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATEWIDE: ReadonlySet<string> = new Set([
  'united states senator',
  'governor',
  'governor and lieutenant governor',
  'lieutenant governor',
  'secretary of state',
  'attorney general',
  'state auditor',
  'state treasurer',
  'commissioner of public lands',
]);

const COUNTY_ROW: ReadonlySet<string> = new Set([
  'county sheriff',
  'county assessor',
  'county clerk',
  'county treasurer',
  'probate judge',
]);

/** The slug of the one New Mexico office a results contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'NM') {
    return null;
  }
  const text = normaliseOfficeText(row.office_text);

  if (text === 'united states representative') {
    if (
      row.election_date < '2022-01-01' ||
      row.district_text === null ||
      !/^[1-3]$/u.test(row.district_text.trim())
    ) {
      return null;
    }
    return resolveFilingOffice(
      { ...row, district_text: `District ${row.district_text.trim()}` },
      parse,
    );
  }

  if (text === 'county commissioner') {
    if (
      row.election_date < '2022-01-01' ||
      row.district_text === null ||
      row.jurisdiction_text === null
    ) {
      return null;
    }
    const match = /^(?<county>.+) - (?<number>[1-9]\d?)$/u.exec(row.district_text.trim());
    if (match?.groups === undefined) {
      return null;
    }
    const county = match.groups['county'] ?? '';
    const number = match.groups['number'] ?? '';
    if (normaliseOfficeText(county) !== normaliseOfficeText(row.jurisdiction_text)) {
      return null;
    }
    return resolveFilingOffice(
      {
        ...row,
        office_text: `County Commissioner District ${number}`,
        district_text: `District ${number}`,
      },
      parse,
    );
  }

  if (COUNTY_ROW.has(text)) {
    if (row.district_text !== null || row.jurisdiction_text === null) {
      return null;
    }
    return resolveFilingOffice(row, parse);
  }

  if (!STATEWIDE.has(text) || row.district_text !== null) {
    return null;
  }
  const placed = resolveFilingOffice(row, parse);
  if (placed !== null || text !== 'united states senator') {
    return placed;
  }
  return senateSeatOfYear(row, parse);
}
