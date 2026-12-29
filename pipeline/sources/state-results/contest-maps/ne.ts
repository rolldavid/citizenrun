// Nebraska results contest map: federal, statewide, unicameral Legislature, PSC, University of
// Nebraska Board of Regents, State Board of Education, county boards and row officers, municipal
// offices, school boards, educational service units, community colleges, natural resources
// districts, public power districts, metropolitan utilities district, and reclamation districts
// matched against data/templates/ne/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:NE';
const STATE_FIPS = '31';

export type NeResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|initiative measure|referendum measure|proposed amendment|constitutional amendment|ballot (?:measure|question)|recall|retain(?:ed|ing)?|retention|shall .+ be retained)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|legal marijuana now|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|lib|d|r|l|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*\(?(?:special(?: election)?|unexpired term|to fill (?:a )?vacancy|2[- ]?year term|4[- ]?year term|6[- ]?year term)\)?)+$/u;
const TWO_YEAR_TERM = /\b(?:2[- ]?year|two[- ]?year)\s+term\b/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^for\s+/u, '')
    .replace(/\s+for\s+(board of (?:directors|governors|education))\b/gu, ' $1')
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(SPECIAL_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .trim();
}

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  const [only] = real;
  if (real.length === 1 && only !== undefined) return only.slug;
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

function readNumber(m: RegExpExecArray, row: AllowedFilingRow, name = 'n'): number | null {
  const fromTitle = m.groups?.[name] ?? '';
  if (fromTitle !== '') {
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text);
  const parsed =
    /^(?:(?:congressional |legislative |election |sub)?(?:district|dist|division|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function canonSpecialName(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/[-–—]/gu, ' ')
    .replace(/&/gu, ' and ')
    .replace(/\bk\s+b\s+r\b/gu, 'kbr')
    .replace(/\bpublic power(?:\s+and)?\s+irrigation\b/gu, 'public power irrigation')
    .replace(/\bdawson county public power\b/gu, 'dawson public power')
    .replace(
      /\bmetropolitan utilities district of omaha\b/gu,
      'omaha metropolitan utilities district',
    )
    .replace(/\s+/gu, ' ')
    .trim();
}

function neSpecialDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const wanted = canonSpecialName(raw);
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'special_district' && canonSpecialName(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function neEsu(unitNumber: string, parse: ParseContext): ContestJurisdiction | null {
  const n = Number(unitNumber);
  if (!Number.isSafeInteger(n) || n < 1) return null;
  const target = String(n);
  const found = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'school_district') return false;
    const norm = normaliseOfficeText(unit.name);
    const match = /^(?:educational serv(?:ice)? unit|esu)(?: no)? 0*(\d{1,2})$/u.exec(norm);
    return match?.[1] === target;
  });
  return found.length === 1 ? (found[0] ?? null) : null;
}

function seatMatchesLabel(office: ContestOffice, unitKey: string, rawLabel: string): boolean {
  const label = normaliseOfficeText(rawLabel);
  if (label === '') return false;
  const slugLabel = label.replace(/\s+/gu, '-');
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return normTitle.endsWith(`, ${label}`) || normTitle.endsWith(` ${label}`);
}

function statewideByTitle(officeTypeId: string, title: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
}

function tigerSeat(officeTypeId: string, layer: 'cd' | 'sldu', width: 2 | 3, maxDistrict: number) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const n = readNumber(m, row);
    if (n === null || n < 1 || n > maxDistrict) return null;
    const key = `tiger:${layer}:${STATE_FIPS}${String(n).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          office.districtKey === key,
      ),
      row,
      parse,
    );
  };
}

function countyBase(name: string): string {
  const norm = normaliseOfficeText(name)
    .replace(/\s+county$/u, '')
    .trim();
  return norm === 'county' ? '' : norm;
}

function neCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const wanted = fromNamed !== '' ? fromNamed : countyBase(row.jurisdiction_text ?? '');
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function neCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^city of /u, '')
    .replace(/ city$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function neSchool(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const cleanSchool = (value: string): string => {
    const stripped = normaliseOfficeText(value)
      .replace(/\b(?:public schools|school district|community college(?: area)?)\b/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    return stripped === 'western' ? 'western nebraska' : stripped;
  };
  const norm = cleanSchool(raw);
  if (norm === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'school_district' &&
      (normaliseOfficeText(unit.name) === normaliseOfficeText(raw) ||
        cleanSchool(unit.name) === norm),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function seatMatches(office: ContestOffice, unitKey: string, label: string, num: number): boolean {
  const slugLabel = `${label}-${String(num)}`;
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return (
    normTitle.endsWith(`, ${label} ${String(num)}`) ||
    normTitle.endsWith(` ${label} ${String(num)}`)
  );
}

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  attorney: { type: 'district-attorney', suffix: 'attorney' },
  'county attorney': { type: 'district-attorney', suffix: 'attorney' },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  'register of deeds': { type: 'county-row-other', suffix: 'register of deeds' },
  'clerk of the district court': {
    type: 'county-row-other',
    suffix: 'clerk of the district court',
  },
  'clerk of district court': { type: 'county-row-other', suffix: 'clerk of the district court' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  engineer: { type: 'county-row-other', suffix: 'engineer' },
  'public defender': { type: 'county-row-other', suffix: 'public defender' },
};

export const NE_RESULTS_CONTEST_RULES: readonly NeResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx('(?:us|united states) senat(?:or|e)(?: 2[- ]?year term)?'),
    resolve: (_m, row, parse) => {
      const placed = pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-senate',
        ),
        row,
        parse,
      );
      return placed ?? senateSeatOfYear(row, parse);
    },
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>[1-3]))?|(?<ord>[1-3])(?:st|nd|rd) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 3)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:nebraska )?governor(?: (?:and|&) lieutenant governor)?(?: of nebraska)?'),
    resolve: statewideByTitle('governor', 'governor of nebraska'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:nebraska )?secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'nebraska secretary of state'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:nebraska )?attorney general(?: of nebraska)?'),
    resolve: statewideByTitle('attorney-general', 'nebraska attorney general'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:nebraska )?state treasurer'),
    resolve: statewideByTitle('state-treasurer', 'nebraska state treasurer'),
  },
  {
    id: 'auditor-of-public-accounts',
    test: rx('(?:nebraska )?auditor of public accounts'),
    resolve: statewideByTitle('statewide-executive-other', 'nebraska auditor of public accounts'),
  },
  {
    id: 'legislature',
    test: rx(
      String.raw`(?:member of the legislature|state senat(?:or|e)|legislature)(?: (?:legislative )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) legislative district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 49)(merged, row, parse);
    },
  },
  {
    id: 'psc',
    test: rx(String.raw`public service commission(?:er)?(?: district (?<n>[1-5]))?`),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 5) return null;
      return statewideByTitle(
        'utility-commission',
        `public service commissioner, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'university-regent',
    test: rx(
      String.raw`(?:board of regents|regent(?: of the university of nebraska)?)(?: university of nebraska)?(?: district (?<n>[1-8]))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 8) return null;
      return statewideByTitle(
        'university-regent',
        `regent of the university of nebraska, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'state-board-of-education',
    test: rx(String.raw`(?:member of the )?state board of education(?: district (?<n>[1-8]))?`),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 8) return null;
      return statewideByTitle(
        'state-education-board',
        `member of the state board of education, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'natural-resources-district',
    test: rx(
      String.raw`(?:director )?(?<board>[a-z0-9 .&-]+? natural resources district)(?: board of directors)?(?: (?<atlarge>at[- ]large)| subdistrict (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const unit = neSpecialDistrict(m.groups?.['board'] ?? '', row, parse);
      if (unit === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'soil-water-conservation-board',
      );
      if (m.groups?.['atlarge'] || /\bat[- ]large\b/iu.test(row.district_text ?? '')) {
        return pickOne(
          seats.filter((office) => normaliseOfficeText(office.title).endsWith('at large')),
          row,
          parse,
        );
      }
      const n = readNumber(m, row);
      if (n === null) return null;
      return pickOne(
        seats.filter((office) => seatMatches(office, unit.key, 'subdistrict', n)),
        row,
        parse,
      );
    },
  },
  {
    id: 'public-power-district',
    test: rx(
      String.raw`(?:director )?(?<board>[a-z0-9 .&-]+? public power(?: (?:and|&) irrigation)? district)(?: board of directors)?(?: (?<atlarge>at[- ]large)| (?:subdivision|subdistrict|district) (?<n>\d{1,2})| (?<named>[a-z ]+ subdivision))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const unit = neSpecialDistrict(m.groups?.['board'] ?? '', row, parse);
      if (unit === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'public-power-board',
      );
      if (m.groups?.['atlarge'] || /\bat[- ]large\b/iu.test(row.district_text ?? '')) {
        return pickOne(
          seats.filter((office) => normaliseOfficeText(office.title).endsWith('at large')),
          row,
          parse,
        );
      }
      const namedSub =
        m.groups?.['named'] ||
        (/^[a-z ]+ subdivision$/iu.test(normaliseOfficeText(row.district_text ?? ''))
          ? normaliseOfficeText(row.district_text ?? '')
          : '');
      if (namedSub !== '') {
        return pickOne(
          seats.filter((office) => seatMatchesLabel(office, unit.key, namedSub)),
          row,
          parse,
        );
      }
      const n = readNumber(m, row);
      if (n === null) return null;
      return pickOne(
        seats.filter(
          (office) =>
            seatMatches(office, unit.key, 'subdivision', n) ||
            seatMatches(office, unit.key, 'subdistrict', n) ||
            seatMatches(office, unit.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'metropolitan-utilities-district',
    test: rx(
      String.raw`(?:director )?(?:omaha )?metropolitan utilities district(?: of omaha)?(?: board of directors)?(?: (?:subdivision|district) (?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const unit = neSpecialDistrict('Omaha Metropolitan Utilities District', row, parse);
      const n = readNumber(m, row);
      if (unit === null || n === null || n > 7) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'water-district-board' &&
            seatMatches(office, unit.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'reclamation-district',
    test: rx(
      String.raw`(?:director )?(?<board>[a-z0-9 .&]+? reclamation district)(?: board of directors)?(?: subdivision (?<n>[1-3]))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const unit = neSpecialDistrict(m.groups?.['board'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (unit === null || n === null || n > 3) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'water-district-board' &&
            seatMatches(office, unit.key, 'subdivision', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'educational-service-unit',
    test: rx(
      String.raw`(?:member of )?(?:educational serv(?:ice)? unit|esu)(?: no\.?)? (?<unit>\d{1,2})(?: board)?(?: (?:election )?district (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const unit = neEsu(m.groups?.['unit'] ?? '', parse);
      const n = readNumber(m, row);
      if (unit === null || n === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'school-board' &&
            seatMatches(office, unit.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-board',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?:board of (?:commissioners|supervisors)|commissioner|supervisor)(?: district (?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = neCounty(m.groups?.['county'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (county === null || n === null || n > 7) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            seatMatches(office, county.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?<role>clerk of (?:the )?district court|register of deeds|public defender|county attorney|clerk|treasurer|sheriff|attorney|assessor|surveyor|engineer)`,
    ),
    resolve: (m, row, parse) => {
      const county = neCounty(m.groups?.['county'] ?? '', row, parse);
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
      if (county === null || role === undefined) return null;
      const wanted = `${normaliseOfficeText(county.name)} ${role.suffix}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === role.type &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-mayor',
    test: rx(String.raw`(?:(?<city1>[a-z .]+?) )?mayor(?: (?:city of )?(?<city2>[a-z .]+))?`),
    resolve: (m, row, parse) => {
      const city = neCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-council',
    test: rx(
      String.raw`(?:(?<city1>[a-z .]+?) )?city council(?: member)?(?: district (?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      const city = neCity(m.groups?.['city1'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (city === null || n === null || n > 7) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-council' &&
            seatMatches(office, city.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'community-college-board',
    test: rx(
      String.raw`(?:member of the board of governors )?(?<school>[a-z0-9 .&-]+? community college(?: area)?)(?: board of governors)?(?: (?<atlarge>at[- ]large)| district (?<n>[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const school = neSchool(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'community-college-board',
      );
      if (m.groups?.['atlarge'] || /\bat[- ]large\b/iu.test(row.district_text ?? '')) {
        return pickOne(
          seats.filter((office) => normaliseOfficeText(office.title).endsWith('at large')),
          row,
          parse,
        );
      }
      const n = readNumber(m, row);
      if (n === null || n > 5) return null;
      return pickOne(
        seats.filter((office) => seatMatches(office, school.key, 'district', n)),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<school>[a-z0-9 .]+?) )?(?:board of education|school board)(?: district (?<n>[1-9]))?`,
    ),
    resolve: (m, row, parse) => {
      const school = neSchool(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        return pickOne(
          seats.filter((office) => seatMatches(office, school.key, 'district', n)),
          row,
          parse,
        );
      }
      return pickOne(
        seats.filter((office) => !/,\s*district\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'NE') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of NE_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
