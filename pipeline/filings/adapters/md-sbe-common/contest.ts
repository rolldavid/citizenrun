// The Maryland contest map's shared reading (PIPE-filings 8.4): deterministic rules from a row's
// office text to one office of the parse context. A rule names the office cell it reads, the office
// type, an optional pattern over the office's title, and where the office sits: on the state, on a
// TIGER district (`tiger:cd:24NN`, `tiger:sldu:24NNN`, `tiger:sldl:24…` through the district
// mapper), on an appellate judicial circuit's county union, in a county (the county's own offices
// and those of the school system whose parent it is) or in a municipality. Inside a county the
// office is the district seat the district text names, the at-large seat, the president, or the
// office with none of these. A row no rule places, or that several offices fit, keeps a null hint.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../types.ts';
import { toGeoid } from '../../../sources/openstates-districts/md.ts';

/** Maryland's state FIPS code, the prefix of its TIGER district keys. */
export const MD_FIPS = '24';
const MD_STATE_CODE = 'MD';

export type MdPlace = 'state' | 'cd' | 'sldu' | 'sldl' | 'appellate' | 'county' | 'municipality';

/** The seat of a county office: by district, at large, the president, or the whole office. */
export type MdSeat = 'by_text' | 'at_large' | 'president';

export type MdOfficeRule = {
  readonly id: string;
  /** Over the office cell: the office text before its first comma, normalised. */
  readonly test: RegExp;
  readonly officeTypeId: string;
  /** Over the office's title, lower-cased; null when the type and place alone decide. */
  readonly title: RegExp | null;
  readonly place: MdPlace;
  readonly seat: MdSeat;
};

/** The office cell of a row: its office text before the first comma, normalised. */
export function mdOfficeCell(officeText: string): string {
  return normaliseOfficeText(officeText.split(',')[0] ?? '');
}

/** The district a district text ends with (`1A`, `7`, `A`), upper-cased; null when it names none. */
export function mdDistrictOf(districtText: string | null): string | null {
  if (districtText === null) {
    return null;
  }
  const match = /\b(?:district|circuit)\s+([0-9]{1,2}[a-z]?|[a-z])$/iu.exec(districtText.trim());
  return match?.[1]?.toUpperCase() ?? null;
}

/** A name as compared: lower case, `Saint` as `St`, no periods or apostrophes, single spaces. */
export function mdNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\bsaint\b/gu, 'st')
    .replace(/[.'’]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** The jurisdiction of a county name (`Allegany County`), or Baltimore City's (`Baltimore City`). */
function countyJurisdiction(name: string, parse: ParseContext): ContestJurisdiction | null {
  const key = mdNameKey(name);
  const found = parse.jurisdictions.filter(
    (row) =>
      (row.kind === 'county' || (row.kind === 'city' && key === 'baltimore city')) &&
      mdNameKey(row.name) === key,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The municipality an office cell names (`mayor - city of cumberland`): its city or town. */
function municipality(officeCell: string, parse: ParseContext): ContestJurisdiction | null {
  const match = / - (city|town) of (.+)$/u.exec(officeCell);
  if (match === null) {
    return null;
  }
  const key = mdNameKey(`${match[2] ?? ''} ${match[1] ?? ''}`);
  const found = parse.jurisdictions.filter(
    (row) => (row.kind === 'city' || row.kind === 'town') && mdNameKey(row.name) === key,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The offices of a jurisdiction and of the jurisdictions whose parent it is (its school system). */
function officesIn(
  area: ContestJurisdiction,
  offices: readonly ContestOffice[],
  parse: ParseContext,
) {
  const children = new Set(
    parse.jurisdictions.filter((row) => row.parentKey === area.key).map((row) => row.key),
  );
  return offices.filter(
    (office) => office.jurisdictionKey === area.key || children.has(office.jurisdictionKey),
  );
}

const DISTRICT_TITLE = /, district ([0-9]{1,2}[a-z]?|[a-z])$/u;

/** The offices of one seat: the district the row names, at large, the president, or the whole office. */
function seatOffices(
  rule: MdOfficeRule,
  offices: readonly ContestOffice[],
  district: string | null,
): ContestOffice[] {
  const title = (office: ContestOffice) => office.title.toLowerCase();
  const whole = offices.filter(
    (office) =>
      !DISTRICT_TITLE.test(title(office)) &&
      !title(office).includes('at large') &&
      !title(office).startsWith('president of'),
  );
  switch (rule.seat) {
    case 'president':
      return offices.filter((office) => title(office).startsWith('president of'));
    case 'at_large': {
      // A body elected wholly at large has one office, whose title names no seat.
      const atLarge = offices.filter((office) => title(office).includes('at large'));
      return atLarge.length > 0 ? atLarge : whole;
    }
    case 'by_text': {
      // A body the template holds as one office (its members elected countywide, or by residence
      // districts it does not model) has no district seats: every district's row is that office's.
      const bySeat = offices.filter((office) => DISTRICT_TITLE.test(title(office)));
      if (district === null && whole.length === 0) {
        // A row that names no seat of a body with only district and at-large seats (Howard's
        // board, whose at-large and district seats are elected in different years): every seat
        // office, of which `pickOne` keeps the one with an election on the row's date.
        return [...offices];
      }
      if (district === null || bySeat.length === 0) {
        return whole;
      }
      return bySeat.filter(
        (office) => DISTRICT_TITLE.exec(title(office))?.[1]?.toUpperCase() === district,
      );
    }
  }
}

/** The one office alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  if (offices.length === 1) {
    return offices[0]?.slug ?? null;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  return dated.length === 1 ? (dated[0]?.slug ?? null) : null;
}

/** The district key a district-placed rule gives for the row's district; null when it gives none. */
function districtKey(place: 'cd' | 'sldu' | 'sldl' | 'appellate', district: string): string | null {
  switch (place) {
    case 'cd':
      return /^\d{1,2}$/u.test(district) ? `tiger:cd:${MD_FIPS}${district.padStart(2, '0')}` : null;
    case 'sldu': {
      const geoid = toGeoid('upper', district);
      return geoid === null ? null : `tiger:sldu:${geoid}`;
    }
    case 'sldl': {
      const geoid = toGeoid('lower', district);
      return geoid === null ? null : `tiger:sldl:${geoid}`;
    }
    case 'appellate':
      return /^\d$/u.test(district) ? `county_union:MD:court-appellate-circuit-${district}` : null;
  }
}

/** The slug of the one office the first matching rule places; null when no rule matches or it finds none or several. */
export function resolveMdOffice(
  rules: readonly MdOfficeRule[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const officeCell = mdOfficeCell(row.office_text);
  const rule = rules.find((candidate) => candidate.test.test(officeCell));
  if (rule === undefined) {
    return null;
  }
  const ofType = parse.offices.filter(
    (office) =>
      office.officeTypeId === rule.officeTypeId &&
      !office.placeholder &&
      (rule.title === null || rule.title.test(office.title.toLowerCase())),
  );
  const district = mdDistrictOf(row.district_text);
  // Inside a county or town only a district seat counts: a judicial circuit spans counties.
  const seat = /\bdistrict\b/iu.test(row.district_text ?? '') ? district : null;
  switch (rule.place) {
    case 'state':
      return pickOne(
        ofType.filter((office) => office.jurisdictionKey === `state:${MD_STATE_CODE}`),
        row,
        parse,
      );
    case 'cd':
    case 'sldu':
    case 'sldl':
    case 'appellate': {
      const key = district === null ? null : districtKey(rule.place, district);
      return key === null
        ? null
        : pickOne(
            ofType.filter((office) => office.districtKey === key),
            row,
            parse,
          );
    }
    case 'county': {
      const area =
        row.jurisdiction_text === null ? null : countyJurisdiction(row.jurisdiction_text, parse);
      return area === null
        ? null
        : pickOne(seatOffices(rule, officesIn(area, ofType, parse), seat), row, parse);
    }
    case 'municipality': {
      const area = municipality(officeCell, parse);
      return area === null
        ? null
        : pickOne(seatOffices(rule, officesIn(area, ofType, parse), seat), row, parse);
    }
  }
}
