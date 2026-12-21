// Alabama's results contest map (PIPE-results-state): measured federal, single-seat statewide,
// legislative, State Board of Education, judicial circuit/district, District Attorney and county
// offices of the Secretary of State's precinct-level workbook zips (`al-sos-results`). County row
// offices stay in `southern-contest.ts`. Alabama's congressional districts were redrawn for 2024
// (`Allen v. Milligan`), so U.S. House placements require `>= 2024-01-01`; legislative and State
// Board of Education districts require post-2021 redistricting dates (`>= 2022-01-01`).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const AL_STATE_KEY = 'state:AL';
const AL_FIPS = '01';

const STATEWIDE_SINGLE: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['governor', ['governor', 'governor of alabama']],
  ['lieutenant governor', ['statewide-executive-other', 'lieutenant governor of alabama']],
  ['attorney general', ['attorney-general', 'attorney general of alabama']],
  ['secretary of state', ['secretary-of-state', 'secretary of state of alabama']],
  ['state treasurer', ['state-treasurer', 'state treasurer of alabama']],
  ['state auditor', ['statewide-executive-other', 'state auditor of alabama']],
  [
    'commissioner of agriculture and industries',
    ['statewide-executive-other', 'commissioner of agriculture and industries of alabama'],
  ],
  [
    'president, public service commission',
    ['utility-commission', 'president, public service commission'],
  ],
  [
    'public service commission, place 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'public service commissioner, place 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'associate commissioner, public service commission, place 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'public service commission, place 2',
    ['utility-commission', 'public service commissioner, place 2'],
  ],
  [
    'public service commissioner, place 2',
    ['utility-commission', 'public service commissioner, place 2'],
  ],
  [
    'associate commissioner, public service commission, place 2',
    ['utility-commission', 'public service commissioner, place 2'],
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

function sameCounty(county: string, row: AllowedFilingRow): boolean {
  if (row.jurisdiction_text === null) return false;
  const reporting = normaliseOfficeText(row.jurisdiction_text).replace(/\s+county$/u, '');
  return reporting !== '' && reporting === county;
}

/** The slug of the one Alabama federal, statewide, legislative or single-seat local office a contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'AL' || row.district_text !== null) {
    return null;
  }
  const text = normaliseOfficeText(row.office_text).replace(/\s*\((?:rep|dem)\)$/u, '');

  if (text === 'united states senator') {
    const seats = parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === AL_STATE_KEY &&
        office.officeTypeId === 'us-senate',
    );
    return pickOne(seats, row, parse) ?? senateSeatOfYear(row, parse);
  }

  const house =
    /^united states representative, ([1-7])(?:st|nd|rd|th) congressional district$/u.exec(text);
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

  const senate = /^state senat(?:or|e),? district (?:no\. )?([1-9]\d?)$/u.exec(text);
  if (senate?.[1] !== undefined) {
    const number = Number(senate[1]);
    if (row.election_date < '2022-01-01' || number > 35) return null;
    const districtKey = `tiger:sldu:${AL_FIPS}${String(number).padStart(3, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.jurisdictionKey === AL_STATE_KEY &&
          office.officeTypeId === 'state-senate' &&
          office.districtKey === districtKey &&
          office.seats === 1,
      ),
      row,
      parse,
    );
  }

  const rep = /^state representative,? district (?:no\. )?([1-9]\d{0,2})$/u.exec(text);
  if (rep?.[1] !== undefined) {
    const number = Number(rep[1]);
    if (row.election_date < '2022-01-01' || number > 105) return null;
    const districtKey = `tiger:sldl:${AL_FIPS}${String(number).padStart(3, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.jurisdictionKey === AL_STATE_KEY &&
          office.officeTypeId === 'state-house' &&
          office.districtKey === districtKey &&
          office.seats === 1,
      ),
      row,
      parse,
    );
  }

  const sboe = /^state board of education(?: member)?,? district (?:no\. )?([1-8])$/u.exec(text);
  if (sboe?.[1] !== undefined) {
    if (row.election_date < '2022-01-01') return null;
    const title = `state board of education member, district ${sboe[1]}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.jurisdictionKey === AL_STATE_KEY &&
          office.officeTypeId === 'state-education-board' &&
          office.seats === 1 &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
  }

  const da = /^district attorney,? ([1-9]\d?)(?:st|nd|rd|th) judicial circuit$/u.exec(text);
  if (da?.[1] !== undefined) {
    const number = Number(da[1]);
    if (number > 41 || !text.includes(`${ordinal(number)} judicial circuit`)) return null;
    const title = `district attorney, ${ordinal(number)} judicial circuit`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.jurisdictionKey === AL_STATE_KEY &&
          office.officeTypeId === 'district-attorney' &&
          office.seats === 1 &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
  }

  // Single-judge judicial circuits (multi-judge circuits carry `, PLACE <n>` and are not collapsed).
  const circuit = /^circuit court judge,? ([1-9]\d?)(?:st|nd|rd|th) judicial circuit$/u.exec(text);
  if (circuit?.[1] !== undefined) {
    const number = Number(circuit[1]);
    if (number > 41 || !text.includes(`${ordinal(number)} judicial circuit`)) return null;
    const title = `circuit judge, ${ordinal(number)} judicial circuit`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.jurisdictionKey === AL_STATE_KEY &&
          office.officeTypeId === 'trial-judge' &&
          office.seats === 1 &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
  }

  // Single-judge county district courts (multi-seat counties carry `, PLACE NO. <n>`).
  const districtJudge = /^district court judge,? (?<county>[a-z][a-z .'-]*?) county$/u.exec(text);
  if (districtJudge?.groups?.['county'] !== undefined) {
    const county = districtJudge.groups['county'];
    if (!sameCounty(county, row)) return null;
    const title = `${county} county district judge`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === 'trial-judge' &&
          office.seats === 1 &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
  }

  const license = /^(?<county>[a-z][a-z .'-]*?) county license commissioner$/u.exec(text);
  if (license?.groups?.['county'] !== undefined) {
    const county = license.groups['county'];
    if (!sameCounty(county, row)) return null;
    const title = `${county} county license commissioner`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === 'county-row-other' &&
          office.seats === 1 &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
  }

  const supt =
    /^(?:(?<countyA>[a-z][a-z .'-]*?) county superintendent of education|superintendent(?: of education)?,? (?<countyB>[a-z][a-z .'-]*?) county(?: board of education)?)$/u.exec(
      text,
    );
  const suptCounty = supt?.groups?.['countyA'] ?? supt?.groups?.['countyB'];
  if (suptCounty !== undefined) {
    if (!sameCounty(suptCounty, row)) return null;
    const title = `${suptCounty} county superintendent of education`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === 'school-superintendent' &&
          office.seats === 1 &&
          normaliseOfficeText(office.title) === title,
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
