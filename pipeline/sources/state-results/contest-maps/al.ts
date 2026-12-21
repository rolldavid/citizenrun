// Alabama's results contest map (PIPE-results-state): measured federal and single-seat statewide
// contests of the Secretary of State's precinct-level workbook zips (`al-sos-results`). County row
// offices stay in `southern-contest.ts`. Alabama's congressional districts were redrawn for 2024
// (`Allen v. Milligan`), so U.S. House placements require `>= 2024-01-01`.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const AL_STATE_KEY = 'state:AL';
const AL_FIPS = '01';

const STATEWIDE_SINGLE: ReadonlyMap<string, readonly [string, string]> = new Map([
  [
    'president, public service commission',
    ['utility-commission', 'president, public service commission'],
  ],
  [
    'chief justice of the supreme court',
    ['state-appellate-judge', 'chief justice of the supreme court of alabama'],
  ],
]);

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const live = offices.filter((office) => !office.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = live.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** The slug of the one Alabama federal or single-seat statewide office a contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'AL' || row.district_text !== null) {
    return null;
  }
  const text = normaliseOfficeText(row.office_text);

  if (text === 'united states senator') {
    const seats = parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === AL_STATE_KEY &&
        office.officeTypeId === 'us-senate',
    );
    return pickOne(seats, row, parse) ?? senateSeatOfYear(row, parse);
  }

  const house = /^united states representative, ([1-7])(?:st|nd|rd|th) congressional district$/u.exec(
    text,
  );
  if (house?.[1] !== undefined) {
    if (row.election_date < '2024-01-01') {
      return null;
    }
    const number = Number(house[1]);
    if (!text.includes(`, ${ordinal(number)} congressional district`)) {
      return null;
    }
    const districtKey = `tiger:cd:${AL_FIPS}${String(number).padStart(2, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.jurisdictionKey === AL_STATE_KEY &&
          office.officeTypeId === 'us-house' &&
          office.districtKey === districtKey &&
          office.seats === 1,
      ),
      row,
      parse,
    );
  }

  const statewide = STATEWIDE_SINGLE.get(text);
  if (statewide === undefined) {
    return null;
  }
  const [officeTypeId, title] = statewide;
  return pickOne(
    parse.offices.filter(
      (office) =>
        office.jurisdictionKey === AL_STATE_KEY &&
        office.officeTypeId === officeTypeId &&
        office.seats === 1 &&
        normaliseOfficeText(office.title) === title,
    ),
    row,
    parse,
  );
}
