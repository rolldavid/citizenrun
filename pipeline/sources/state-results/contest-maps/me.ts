// Maine results contest map: federal, gubernatorial, legislative, prosecutorial district
// attorneys, county officers, probate judges, and town/plantation offices matched against
// data/templates/me/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:ME';
const STATE_FIPS = '23';

export type MeResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|question \d|ballot (?:measure|question)|referendum|bond issue|constitutional amendment|citizen initiative|people's veto|party committee|state committee)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|green independent|libertarian|unenrolled|nonpartisan|dem|rep|grn|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|green independent|libertarian|nonpartisan|dem|rep|grn|lib)(?: party)?|\s*\((?:democratic|republican|green independent|libertarian|dem|rep|grn|lib|d|r|g|l)\))+$/u;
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
    /^(?:(?:congressional |senate |house |prosecutorial |commissioner )?(?:district|dist|subdivision) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function meCounty(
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

function meTownship(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:town|plantation) of /u, '')
    .replace(/ (?:town|plantation)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} town`, `${norm} plantation`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'township' && names.has(normaliseOfficeText(unit.name)),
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
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  'judge of probate': { type: 'trial-judge', suffix: 'judge of probate' },
  'probate judge': { type: 'trial-judge', suffix: 'judge of probate' },
  'register of probate': { type: 'county-row-other', suffix: 'register of probate' },
};

export const ME_RESULTS_CONTEST_RULES: readonly MeResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative to congress)(?: (?:congressional )?district (?<n>[12]))?|(?<ord>[12])(?:st|nd) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const alt = m.groups?.['ord'] ?? m.groups?.['n'] ?? '';
      const synthetic = Object.assign([], m, { groups: { n: alt } }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 2)(synthetic, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:maine )?governor(?: of maine)?'),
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
      String.raw`(?:maine )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const alt = m.groups?.['ord'] ?? m.groups?.['n'] ?? '';
      const synthetic = Object.assign([], m, { groups: { n: alt } }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 35)(synthetic, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:(?:maine )?state (?:representative|house)|representative to the legislature)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const alt = m.groups?.['ord'] ?? m.groups?.['n'] ?? '';
      const synthetic = Object.assign([], m, { groups: { n: alt } }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 151)(synthetic, row, parse);
    },
  },
  {
    id: 'district-attorney',
    test: rx(String.raw`district attorney(?: (?:prosecutorial )?district (?<n>[1-8]))?`),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 8) return null;
      const wanted = `district attorney, prosecutorial district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commissioner',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) )?(?:county )?commiss?ioner(?: district (?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = meCounty(m.groups?.['county'] ?? '', row, parse);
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
    id: 'register-of-deeds',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) )?(?:county )?register of deeds(?: (?<div1>north(?:ern)?|south(?:ern)?)(?: district)?)?`,
    ),
    resolve: (m, row, parse) => {
      const county = meCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const rawDiv = m.groups?.['div1'] ?? '';
      const div =
        rawDiv.startsWith('north') || /\bnorth(?:ern)?\b/iu.test(row.district_text ?? '')
          ? 'northern'
          : rawDiv.startsWith('south') || /\bsouth(?:ern)?\b/iu.test(row.district_text ?? '')
            ? 'southern'
            : '';
      const base = `${normaliseOfficeText(county.name)} register of deeds`;
      const wanted = div !== '' ? `${base}, ${div} district` : base;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-row-other' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) )?(?:county )?(?<role>sheriff|treasurer|judge of probate|probate judge|register of probate)`,
    ),
    resolve: (m, row, parse) => {
      const county = meCounty(m.groups?.['county'] ?? '', row, parse);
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
    id: 'county-budget-finance',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) )?(?:county )?(?<body1>budget committee|finance committee)(?: (?:district|subdivision) (?<n>[1-9]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = meCounty(m.groups?.['county'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (county === null || n === null) return null;
      const body = m.groups?.['body1'] ?? '';
      const label = body === 'finance committee' ? 'subdivision' : 'district';
      const wanted = `${normaliseOfficeText(county.name)} ${body}, ${label} ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-row-other' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'town-select-board',
    test: rx(
      String.raw`(?:(?:town of )?(?<town>[a-z ]+?) )?(?:select ?board(?: member)?|select(?:man|person|woman)|board of selectmen)`,
    ),
    resolve: (m, row, parse) => {
      const town = meTownship(m.groups?.['town'] ?? '', row, parse);
      if (town === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === town.key &&
            office.officeTypeId === 'township-board',
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'ME') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of ME_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
