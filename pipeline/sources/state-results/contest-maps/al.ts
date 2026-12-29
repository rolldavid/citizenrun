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
  ['lt governor', ['statewide-executive-other', 'lieutenant governor of alabama']],
  ['lt. governor', ['statewide-executive-other', 'lieutenant governor of alabama']],
  ['attorney general', ['attorney-general', 'attorney general of alabama']],
  ['secretary of state', ['secretary-of-state', 'secretary of state of alabama']],
  ['state treasurer', ['state-treasurer', 'state treasurer of alabama']],
  ['state auditor', ['statewide-executive-other', 'state auditor of alabama']],
  [
    'commissioner of agriculture and industries',
    ['statewide-executive-other', 'commissioner of agriculture and industries of alabama'],
  ],
  [
    'commissioner of agriculture & industries',
    ['statewide-executive-other', 'commissioner of agriculture and industries of alabama'],
  ],
  [
    'president, public service commission',
    ['utility-commission', 'president, public service commission'],
  ],
  [
    'public service commission president',
    ['utility-commission', 'president, public service commission'],
  ],
  [
    'public service commission, place 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'public service commission, place no. 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'public service commissioner, place 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'public service commissioner, place no. 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'associate commissioner, public service commission, place 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'associate commissioner, public service commission, place no. 1',
    ['utility-commission', 'public service commissioner, place 1'],
  ],
  [
    'public service commission, place 2',
    ['utility-commission', 'public service commissioner, place 2'],
  ],
  [
    'public service commission, place no. 2',
    ['utility-commission', 'public service commissioner, place 2'],
  ],
  [
    'public service commissioner, place 2',
    ['utility-commission', 'public service commissioner, place 2'],
  ],
  [
    'public service commissioner, place no. 2',
    ['utility-commission', 'public service commissioner, place 2'],
  ],
  [
    'associate commissioner, public service commission, place 2',
    ['utility-commission', 'public service commissioner, place 2'],
  ],
  [
    'associate commissioner, public service commission, place no. 2',
    ['utility-commission', 'public service commissioner, place 2'],
  ],
  [
    'chief justice of the supreme court',
    ['state-appellate-judge', 'chief justice of the supreme court of alabama'],
  ],
  [
    'chief justice, supreme court',
    ['state-appellate-judge', 'chief justice of the supreme court of alabama'],
  ],
]);

const AL_COUNTY_ROW_ROLES: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['sheriff', ['sheriff', 'sheriff']],
  ['coroner', ['county-row-other', 'coroner']],
  ['circuit clerk', ['county-row-other', 'circuit clerk']],
  ['clerk of circuit court', ['county-row-other', 'circuit clerk']],
  ['judge of probate', ['trial-judge', 'probate judge']],
  ['probate judge', ['trial-judge', 'probate judge']],
  ['revenue commissioner', ['county-assessor', 'revenue commissioner']],
  ['tax assessor', ['county-assessor', 'tax assessor']],
  ['tax collector', ['county-treasurer', 'tax collector']],
  ['license commissioner', ['county-row-other', 'license commissioner']],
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

function foldCounty(name: string): string {
  return normaliseOfficeText(name)
    .replace(/\s+county$/u, '')
    .replace(/\./gu, '')
    .replace(/\bsaint\b/u, 'st')
    .replace(/\s+/gu, ' ')
    .trim();
}

function sameCounty(county: string, row: AllowedFilingRow): boolean {
  if (row.jurisdiction_text === null) return false;
  const reporting = foldCounty(row.jurisdiction_text);
  return reporting !== '' && reporting === foldCounty(county);
}

/** Parsed Alabama circuit or district judge place details extracted from a contest title. */
export type AlJudgePlace =
  | { readonly kind: 'circuit'; readonly circuit: number; readonly place: number | null }
  | {
      readonly kind: 'district';
      readonly county: string;
      readonly division: 'bessemer' | 'birmingham' | null;
      readonly place: number | null;
    };

/**
 * Extracts circuit/county, optional Jefferson division, and place number from an Alabama
 * judicial contest title (`CIRCUIT COURT JUDGE, 13TH JUDICIAL CIRCUIT, PLACE 5`,
 * `DISTRICT COURT JUDGE, JEFFERSON COUNTY, BESSEMER DIVISION, PLACE 2`).
 */
export function parseAlJudgePlace(officeText: string): AlJudgePlace | null {
  const text = normaliseOfficeText(officeText)
    .replace(/^for /u, '')
    .replace(/\s*(?:\((?:rep|dem|republican|democratic)\)|-\s*(?:rep|dem))$/u, '')
    .trim();

  const circuit =
    /^(?:circuit(?: court)? judge,? (?:(?<ord>([1-9]\d?)(?:st|nd|rd|th)) (?:judicial )?circuit|circuit (?:no\.? )?(?<num>[1-9]\d?))|(?<ord2>([1-9]\d?)(?:st|nd|rd|th)) (?:judicial )?circuit(?: court)? judge)(?:,? place (?:no\.? )?(?<place>[1-9]\d?))?$/u.exec(
      text,
    );
  const circuitNumStr = circuit?.[2] ?? circuit?.groups?.['num'] ?? circuit?.[5];
  if (circuitNumStr !== undefined) {
    const number = Number(circuitNumStr);
    const ordText = circuit?.groups?.['ord'] ?? circuit?.groups?.['ord2'];
    if (number > 41 || (ordText !== undefined && ordText !== ordinal(number))) return null;
    const placeStr = circuit?.groups?.['place'];
    return {
      kind: 'circuit',
      circuit: number,
      place: placeStr === undefined ? null : Number(placeStr),
    };
  }

  const districtJudge =
    /^(?:district(?: court)? judge,? (?<countyA>[a-z][a-z .'-]*?) county|(?<countyB>[a-z][a-z .'-]*?) county district(?: court)? judge)(?:,? (?<divA>bessemer|birmingham) division)?(?:,? place (?:no\.? )?(?<place>[1-9]\d?))?(?:,? (?<divB>bessemer|birmingham) division)?$/u.exec(
      text,
    );
  const djCounty = districtJudge?.groups?.['countyA'] ?? districtJudge?.groups?.['countyB'];
  if (djCounty !== undefined) {
    const rawDiv = districtJudge?.groups?.['divA'] ?? districtJudge?.groups?.['divB'];
    const division = rawDiv === 'bessemer' || rawDiv === 'birmingham' ? rawDiv : null;
    const placeStr = districtJudge?.groups?.['place'];
    return {
      kind: 'district',
      county: foldCounty(djCounty),
      division,
      place: placeStr === undefined ? null : Number(placeStr),
    };
  }

  return null;
}

function matchesPlaceSeat(office: ContestOffice, baseTitle: string, place: number): boolean {
  const norm = normaliseOfficeText(office.title);
  if (
    norm === `${baseTitle}, place ${String(place)}` ||
    norm === `${baseTitle} place ${String(place)}`
  ) {
    return true;
  }
  return norm.startsWith(baseTitle) && office.districtKey.endsWith(`:place-${String(place)}`);
}

/** Parsed Alabama constable county and precinct/district/beat seat extracted from a contest title. */
export type AlConstableSeat = {
  readonly county: string | null;
  readonly seat: string;
};

function normalizeAlConstableSeatLabel(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\b(precinct|district|beat)\s+no\.?\s+/gu, '$1 ')
    .replace(/\s*,\s*/gu, ', ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * Extracts county (when printed in the title) and normalized precinct/district/beat seat label
 * from an Alabama constable contest title (`BARBOUR COUNTY CONSTABLE, PRECINCT 8A`,
 * `CONSTABLE, MOBILE COUNTY, PRECINCT NO. 1`, `CONSTABLE, WILCOX COUNTY, PRECINCT 3, BOX 6`,
 * `CONSTABLE DISTRICT NO. 15`).
 */
export function parseAlConstableSeat(officeText: string): AlConstableSeat | null {
  const text = normaliseOfficeText(officeText)
    .replace(/^for /u, '')
    .replace(/\s*(?:\((?:rep|dem|republican|democratic)\)|-\s*(?:rep|dem))$/u, '')
    .trim();

  const countyFirst = /^(?<county>[a-z][a-z .'-]*?) county constable,\s*(?<seat>.+)$/u.exec(text);
  if (countyFirst?.groups?.['county'] !== undefined && countyFirst.groups['seat'] !== undefined) {
    const seat = normalizeAlConstableSeatLabel(countyFirst.groups['seat']);
    return seat === '' ? null : { county: foldCounty(countyFirst.groups['county']), seat };
  }

  const constableCounty = /^constable,\s*(?<county>[a-z][a-z .'-]*?) county,\s*(?<seat>.+)$/u.exec(
    text,
  );
  if (
    constableCounty?.groups?.['county'] !== undefined &&
    constableCounty.groups['seat'] !== undefined
  ) {
    const seat = normalizeAlConstableSeatLabel(constableCounty.groups['seat']);
    return seat === '' ? null : { county: foldCounty(constableCounty.groups['county']), seat };
  }

  const bareDistrict = /^constable\s+(?<seat>(?:district|precinct|beat)\s+.+)$/u.exec(text);
  if (bareDistrict?.groups?.['seat'] !== undefined) {
    const seat = normalizeAlConstableSeatLabel(bareDistrict.groups['seat']);
    return seat === '' ? null : { county: null, seat };
  }

  return null;
}

/** The slug of the one Alabama federal, statewide, legislative or single-seat local office a contest places; null otherwise. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'AL' || row.district_text !== null) {
    return null;
  }
  const text = normaliseOfficeText(row.office_text)
    .replace(/^for /u, '')
    .replace(/\s*(?:\((?:rep|dem|republican|democratic)\)|-\s*(?:rep|dem))$/u, '')
    .trim();

  if (text === 'united states senator' || text === 'u.s. senator' || text === 'us senator') {
    const seats = parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === AL_STATE_KEY &&
        office.officeTypeId === 'us-senate',
    );
    return pickOne(seats, row, parse) ?? senateSeatOfYear(row, parse);
  }

  const house =
    /^(?:united states representative|u\.?s\.? representative|representative in congress),? (?:(?<ord>([1-7])(?:st|nd|rd|th)) congressional district|(?:congressional )?district (?:no\.? )?(?<num>[1-7]))$/u.exec(
      text,
    );
  const houseNumStr = house?.[2] ?? house?.groups?.['num'];
  if (houseNumStr !== undefined) {
    if (row.election_date < '2024-01-01') {
      return null;
    }
    const number = Number(houseNumStr);
    if (house?.groups?.['ord'] !== undefined && house.groups['ord'] !== ordinal(number)) {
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

  const senate =
    /^(?:alabama )?state senat(?:or|e),? (?:district (?:no\.? )?([1-9]\d?)|([1-9]\d?)(?:st|nd|rd|th) district)$/u.exec(
      text,
    );
  const senateNumStr = senate?.[1] ?? senate?.[2];
  if (senateNumStr !== undefined) {
    const number = Number(senateNumStr);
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

  const rep =
    /^(?:(?:alabama )?state (?:representative|house)|house of representatives),? (?:district (?:no\.? )?([1-9]\d{0,2})|([1-9]\d{0,2})(?:st|nd|rd|th) district)$/u.exec(
      text,
    );
  const repNumStr = rep?.[1] ?? rep?.[2];
  if (repNumStr !== undefined) {
    const number = Number(repNumStr);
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

  const sboe =
    /^(?:member,? )?state board of education(?: member)?,? (?:district (?:no\.? )?([1-8])|([1-8])(?:st|nd|rd|th) district)$/u.exec(
      text,
    );
  const sboeNum = sboe?.[1] ?? sboe?.[2];
  if (sboeNum !== undefined) {
    if (row.election_date < '2022-01-01') return null;
    const title = `state board of education member, district ${sboeNum}`;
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

  const da =
    /^(?:district attorney,? (?:(?<ord>([1-9]\d?)(?:st|nd|rd|th)) (?:judicial )?circuit|circuit (?:no\.? )?(?<num>[1-9]\d?))|(?<ord2>([1-9]\d?)(?:st|nd|rd|th)) (?:judicial )?circuit district attorney)$/u.exec(
      text,
    );
  const daNumStr = da?.[2] ?? da?.groups?.['num'] ?? da?.[5];
  if (daNumStr !== undefined) {
    const number = Number(daNumStr);
    const ordText = da?.groups?.['ord'] ?? da?.groups?.['ord2'];
    if (number > 41 || (ordText !== undefined && ordText !== ordinal(number))) return null;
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

  // Circuit and county district judges: place each judge place onto its own single-seat place
  // office when modeled per place, or onto a single-seat court for unnumbered / Place 1 contests.
  // Never collapse a place onto a multi-seat (`seats > 1`) office block.
  const judgePlace = parseAlJudgePlace(row.office_text);
  if (judgePlace !== null) {
    const place = judgePlace.place;
    if (judgePlace.kind === 'circuit') {
      const baseTitle = `circuit judge, ${ordinal(judgePlace.circuit)} judicial circuit`;
      if (place !== null) {
        const byPlace = pickOne(
          parse.offices.filter(
            (office) =>
              office.jurisdictionKey === AL_STATE_KEY &&
              office.officeTypeId === 'trial-judge' &&
              office.seats === 1 &&
              matchesPlaceSeat(office, baseTitle, place),
          ),
          row,
          parse,
        );
        if (byPlace !== null) return byPlace;
      }
      if (place === null || place === 1) {
        return pickOne(
          parse.offices.filter(
            (office) =>
              office.jurisdictionKey === AL_STATE_KEY &&
              office.officeTypeId === 'trial-judge' &&
              office.seats === 1 &&
              normaliseOfficeText(office.title) === baseTitle,
          ),
          row,
          parse,
        );
      }
      return null;
    }

    if (!sameCounty(judgePlace.county, row)) return null;
    const baseTitle =
      judgePlace.division !== null
        ? `${judgePlace.county} county district judge, ${judgePlace.division} division`
        : `${judgePlace.county} county district judge`;
    if (place !== null) {
      const byPlace = pickOne(
        parse.offices.filter(
          (office) =>
            office.officeTypeId === 'trial-judge' &&
            office.seats === 1 &&
            matchesPlaceSeat(office, baseTitle, place),
        ),
        row,
        parse,
      );
      if (byPlace !== null) return byPlace;
    }
    if (place === null || place === 1) {
      return pickOne(
        parse.offices.filter(
          (office) =>
            office.officeTypeId === 'trial-judge' &&
            office.seats === 1 &&
            foldCounty(office.title) === baseTitle,
        ),
        row,
        parse,
      );
    }
    return null;
  }

  // County precinct/district/beat constables across the 16 Alabama counties that elect them
  // (Ala. Code § 36-23-1; 2024 Secretary of State precinct-level results).
  const constable = parseAlConstableSeat(row.office_text);
  if (constable !== null) {
    if (constable.county !== null && !sameCounty(constable.county, row)) return null;
    const county =
      constable.county ?? (row.jurisdiction_text !== null ? foldCounty(row.jurisdiction_text) : '');
    if (county === '') return null;
    const wanted = `${county} county constable, ${constable.seat}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === 'county-row-other' &&
          office.seats === 1 &&
          normaliseOfficeText(office.title).replace(/\s*,\s*/gu, ', ') === wanted,
      ),
      row,
      parse,
    );
  }

  // Single-seat county row offices in `<Role>, <County> County` or `<County> County <Role>` forms
  // not already claimed by `southern-contest.ts` (e.g. `AUTAUGA COUNTY CIRCUIT CLERK`,
  // `SHERIFF, AUTAUGA COUNTY`, `LICENSE COMMISSIONER, AUTAUGA COUNTY`, or primary runoffs).
  const roleAfter = /^(?<county>[a-z][a-z .'-]*?) county (?<role>[a-z ]+)$/u.exec(text);
  const roleBefore = /^(?<role>[a-z ]+?), (?<county>[a-z][a-z .'-]*?) county$/u.exec(text);
  const countyRoleMatch = roleAfter ?? roleBefore;
  const countyRoleSpec = AL_COUNTY_ROW_ROLES.get(countyRoleMatch?.groups?.['role'] ?? '');
  if (countyRoleSpec !== undefined && countyRoleMatch?.groups?.['county'] !== undefined) {
    const county = countyRoleMatch.groups['county'];
    if (!sameCounty(county, row)) return null;
    const [officeTypeId, canonicalRole] = countyRoleSpec;
    const wanted = `${foldCounty(county)} county ${canonicalRole}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === officeTypeId &&
          office.seats === 1 &&
          foldCounty(office.title) === wanted,
      ),
      row,
      parse,
    );
  }

  const supt =
    /^(?:(?<countyA>[a-z][a-z .'-]*?) county(?: board of education)? superintendent(?: of education)?|superintendent(?: of education)?,? (?<countyB>[a-z][a-z .'-]*?) county(?: board of education)?)$/u.exec(
      text,
    );
  const suptCounty = supt?.groups?.['countyA'] ?? supt?.groups?.['countyB'];
  if (suptCounty !== undefined) {
    if (!sameCounty(suptCounty, row)) return null;
    const wanted = `${foldCounty(suptCounty)} county superintendent of education`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === 'school-superintendent' &&
          office.seats === 1 &&
          foldCounty(office.title) === wanted,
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
