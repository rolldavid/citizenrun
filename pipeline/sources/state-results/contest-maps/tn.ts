// Tennessee results contest map: federal, Governor, legislative, District Attorneys General
// (Judicial Districts 1-32), county mayors/commissions/row officers (including metropolitan
// governments), Shelby County trial courts, municipal offices, and Shelby County School Board
// matched against data/templates/tn/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveTnFiling } from '../../../filings/adapters/tn-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:TN';
const STATE_FIPS = '47';

export type TnResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|constitutional amendment|amendment \d|referendum|ballot (?:measure|question)|retain(?:ed|ing)?|retention|shall .+ be retained|state executive committee|delegate)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|nonpartisan|dem|rep)(?: party)?|\s*\((?:democratic|republican|dem|rep|d|r|np)\))+$/u;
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
    /^(?:(?:congressional |senate |house |judicial |commission )?(?:district|dist) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function tigerSeat(
  officeTypeId: string,
  layer: 'cd' | 'sldu' | 'sldl',
  width: 2 | 3,
  maxDistrict: number,
) {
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

function tnCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const wanted = fromNamed !== '' ? fromNamed : countyBase(row.jurisdiction_text ?? '');
  if (wanted === '') return null;
  if (wanted === 'davidson' || wanted === 'nashville' || wanted === 'nashville-davidson') {
    const metro = parse.jurisdictions.filter((u) =>
      normaliseOfficeText(u.name).startsWith('nashville-davidson'),
    );
    if (metro.length === 1) return metro[0] ?? null;
  }
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function tnCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:city|town) of /u, '')
    .replace(/ (?:city|town)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`, `${norm} town`]);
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
  'county mayor': { type: 'county-executive', suffix: 'mayor' },
  'county executive': { type: 'county-executive', suffix: 'mayor' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  trustee: { type: 'county-treasurer', suffix: 'trustee' },
  'register of deeds': { type: 'county-row-other', suffix: 'register of deeds' },
  'county clerk': { type: 'county-clerk', suffix: 'clerk' },
  'assessor of property': { type: 'county-assessor', suffix: 'assessor of property' },
  'property assessor': { type: 'county-assessor', suffix: 'assessor of property' },
  'circuit court clerk': { type: 'county-row-other', suffix: 'circuit court clerk' },
  'criminal court clerk': { type: 'county-row-other', suffix: 'criminal court clerk' },
  'juvenile court clerk': { type: 'county-row-other', suffix: 'juvenile court clerk' },
  'probate court clerk': { type: 'county-row-other', suffix: 'probate court clerk' },
  'general sessions court clerk': {
    type: 'county-row-other',
    suffix: 'general sessions court clerk',
  },
  'circuit court judge': { type: 'trial-judge', suffix: 'circuit court judge' },
  'chancery court chancellor': { type: 'trial-judge', suffix: 'chancery court chancellor' },
  'probate court judge': { type: 'trial-judge', suffix: 'probate court judge' },
  'criminal court judge': { type: 'trial-judge', suffix: 'criminal court judge' },
  'general sessions civil court judge': {
    type: 'trial-judge',
    suffix: 'general sessions civil court judge',
  },
  'general sessions criminal court judge': {
    type: 'trial-judge',
    suffix: 'general sessions criminal court judge',
  },
  'environmental court judge': { type: 'trial-judge', suffix: 'environmental court judge' },
  'juvenile court judge': { type: 'trial-judge', suffix: 'juvenile court judge' },
};

export const TN_RESULTS_CONTEST_RULES: readonly TnResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) (?:house of representatives|representative)|representative in congress)(?: (?:congressional )?district (?<n>[1-9]))?|(?<ord>[1-9])(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 9)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:tennessee )?governor(?: of tennessee)?'),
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
    id: 'state-senate',
    test: rx(
      String.raw`(?:tennessee |state )?senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 33)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:tennessee |state )?(?:house of representatives|house|representative)(?: (?:house )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 99)(merged, row, parse);
    },
  },
  {
    id: 'district-attorney-general',
    test: rx(
      String.raw`district attorney general(?: (?:judicial )?district (?<n>\d{1,2})| (?<ord>\d{1,2})(?:st|nd|rd|th) judicial district)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n === null || n > 32) return null;
      const wanted = `district attorney general, judicial district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?commission(?:er)?(?: district (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const county = tnCounty(m.groups?.['county'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (county === null || n === null || n > 13) return null;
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
    id: 'county-row-and-court',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?<role>county mayor|county executive|register of deeds|assessor of property|property assessor|general sessions civil court judge|general sessions criminal court judge|general sessions court clerk|circuit court clerk|criminal court clerk|juvenile court clerk|probate court clerk|circuit court judge|chancery court chancellor|probate court judge|criminal court judge|environmental court judge|juvenile court judge|county clerk|sheriff|trustee)`,
    ),
    resolve: (m, row, parse) => {
      const county = tnCounty(m.groups?.['county'] ?? '', row, parse);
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
    id: 'shelby-school-board',
    test: rx(
      String.raw`shelby county (?:board of education|school board)(?: member)?(?: district (?<n>[1-9]))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 9) return null;
      const wanted = `shelby county board of education member, district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'school-board' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-mayor',
    test: rx(String.raw`(?:(?<city1>[a-z .]+?) )?mayor(?: (?:city|town) of (?<city2>[a-z .]+))?`),
    resolve: (m, row, parse) => {
      const city = tnCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
    id: 'city-aldermen',
    test: rx(
      String.raw`(?:(?:city|town) of )?(?<city>[a-z .]+?) (?:board of )?alderm(?:an|en)(?: position \d{1,2})?`,
    ),
    resolve: (m, row, parse) => {
      const city = tnCity(m.groups?.['city'] ?? '', row, parse);
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-council',
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'TN') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const direct = resolveTnFiling(row, parse);
  if (direct !== null) return direct;
  const text = cleanHeading(row.office_text);
  for (const rule of TN_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
