// New Hampshire results contest map: federal, Governor, Executive Council, State Senate, State
// House (including county/floterial districts), county officers, and municipal/town offices
// matched against data/templates/nh/*.yaml.
import { countyUnionDistrictKey } from '@citizenrun/shared';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { toGeoid } from '../../openstates-districts/nh.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:NH';
const STATE_FIPS = '33';

export type NhResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|constitutional amendment|question \d|ballot (?:measure|question)|delegate to the (?:state|national) convention)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|lib|d|r|l|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired term|to fill (?:a )?vacancy))+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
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
    /^(?:(?:congressional |executive council |senate |commissioner )?(?:district|dist|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function countyBase(name: string): string {
  const norm = normaliseOfficeText(name)
    .replace(/\s+county$/u, '')
    .trim();
  return norm === 'county' ? '' : norm;
}

function nhCounty(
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

function nhCity(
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
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  attorney: { type: 'district-attorney', suffix: 'attorney' },
  'county attorney': { type: 'district-attorney', suffix: 'attorney' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  'register of deeds': { type: 'county-row-other', suffix: 'register of deeds' },
  'register of probate': { type: 'county-row-other', suffix: 'register of probate' },
};

export const NH_RESULTS_CONTEST_RULES: readonly NhResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx('(?:us|united states) senat(?:or|e)'),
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
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>[12]))?|(?<ord>[12])(?:st|nd) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n === null || n > 2) return null;
      const key = `tiger:cd:${STATE_FIPS}${String(n).padStart(2, '0')}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-house' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'governor',
    test: rx('(?:new hampshire )?governor(?: of new hampshire)?'),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'governor',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'executive-councilor',
    test: rx(String.raw`executive council(?:or)?(?: district (?<n>[1-5]))?`),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 5) return null;
      const key = countyUnionDistrictKey('NH', `executive-council-district-${String(n)}`);
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'statewide-executive-other' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:new hampshire )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n === null) return null;
      const geoid = toGeoid('upper', String(n));
      if (geoid === null) return null;
      const key = `tiger:sldu:${geoid}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-senate' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:state (?:representative|house)|representative)(?: (?<county>[a-z]+)(?: county)?(?: (?:district|dist))? (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      let county = m.groups?.['county'] ?? '';
      let num = m.groups?.['n'] ?? '';
      if (county === '' && row.district_text !== null) {
        const parsed = /^([a-z]+)(?: county)?(?: (?:district|dist))? 0*(\d{1,2})$/u.exec(
          normaliseOfficeText(row.district_text),
        );
        county = parsed?.[1] ?? '';
        num = parsed?.[2] ?? '';
      }
      if (county === '' || num === '') return null;
      const label = `${county.charAt(0).toUpperCase()}${county.slice(1)} ${String(Number(num))}`;
      const id = toGeoid('lower', label);
      if (id === null) return null;
      const districtKey = id.startsWith('sldl_union:') ? id : `tiger:sldl:${id}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-house' &&
            office.districtKey === districtKey,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commissioner',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) )?(?:county )?commissioner(?: (?<county2>[a-z ]+?) county)?(?: district (?<n>[1-3]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = nhCounty(
        countyBase(m.groups?.['county'] ?? '') || countyBase(m.groups?.['county2'] ?? ''),
        row,
        parse,
      );
      const n = readNumber(m, row);
      if (county === null || n === null || n > 3) return null;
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
      String.raw`(?:(?<county>[a-z ]+?) )?(?:county )?(?<role>sheriff|county attorney|attorney|treasurer|register of deeds|register of probate)(?: (?<county2>[a-z ]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const county = nhCounty(
        countyBase(m.groups?.['county'] ?? '') || countyBase(m.groups?.['county2'] ?? ''),
        row,
        parse,
      );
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
    test: rx(String.raw`(?:(?<city1>[a-z ]+?) )?mayor(?: (?:city of )?(?<city2>[a-z ]+))?`),
    resolve: (m, row, parse) => {
      const city = nhCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
      String.raw`(?:(?<city1>[a-z ]+?) )?(?:alderman|city councilor|ward councilor)(?: (?<atlarge>at[- ]large))?(?: (?<city2>[a-z ]+?))?(?: ward (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city = nhCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return pickOne(
          seats.filter((office) => /at large/iu.test(office.title)),
          row,
          parse,
        );
      }
      const n = readNumber(m, row);
      if (n === null) return null;
      return pickOne(
        seats.filter((office) => seatMatches(office, city.key, 'ward', n)),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'NH') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of NH_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
