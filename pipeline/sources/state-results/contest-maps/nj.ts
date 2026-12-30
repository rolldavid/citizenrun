// New Jersey results contest map: federal, Governor & Lieutenant Governor, Legislature (State
// Senate & General Assembly), county offices (Board of County Commissioners / former Freeholders,
// County Executive, Clerk, Surrogate, Sheriff, Registrar of Deeds), municipal mayors & councils
// (including numbered & lettered wards and at-large), school boards, and fire districts matched
// against data/templates/nj/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:NJ';
const STATE_FIPS = '34';

export type NjResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|public question|state question|county question|municipal question|constitutional amendment|referendum|ballot (?:measure|question)|county committee|state committee|delegate)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|d|r|l|np)\))+$/u;
const TERM_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:full term|unexpired (?:\d+[- ]year )?term|\d+[- ]year term|special(?: election)?|to fill (?:a )?vacancy)\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(TERM_TAIL, '')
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
    /^(?:(?:congressional |legislative |senate |assembly |commissioner |council )?(?:district|dist|ward) )?0*(\d{1,2})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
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

function njCounty(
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

function njMunicipality(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const rawNorm = normaliseOfficeText(raw)
    .replace(/^(?:city|borough|town|township|village) of /u, '')
    .trim();
  const stripped = rawNorm.replace(/ (?:city|borough|town|township|village)$/u, '').trim();
  if (rawNorm === '') return null;
  const names = new Set([
    rawNorm,
    `${rawNorm} city`,
    `${rawNorm} borough`,
    `${rawNorm} town`,
    `${rawNorm} township`,
    `${rawNorm} village`,
  ]);
  if (stripped !== '') {
    names.add(stripped);
    names.add(`${stripped} city`);
    names.add(`${stripped} borough`);
    names.add(`${stripped} town`);
    names.add(`${stripped} township`);
    names.add(`${stripped} village`);
  }
  const found = parse.jurisdictions.filter(
    (unit) =>
      (unit.kind === 'city' || unit.kind === 'township') &&
      names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function njSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    normaliseOfficeText(raw)
      .replace(/^(?:city|borough|town|township) of /u, '')
      .replace(/ (?:public )?school(?:s| district)?$/u, '')
      .replace(/ board of education$/u, '')
      .trim();
  const wanted = clean(named !== '' ? named : (row.jurisdiction_text ?? ''));
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && clean(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function seatMatches(
  office: ContestOffice,
  unitKey: string,
  label: string,
  value: string,
): boolean {
  const slugLabel = `${label}-${value.toLowerCase()}`;
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return (
    normTitle.endsWith(`, ${label} ${value.toLowerCase()}`) ||
    normTitle.endsWith(` ${label} ${value.toLowerCase()}`)
  );
}

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  surrogate: { type: 'county-row-other', suffix: 'surrogate' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  executive: { type: 'county-executive', suffix: 'executive' },
  'registrar of deeds': { type: 'county-row-other', suffix: 'registrar of deeds' },
  'register of deeds': { type: 'county-row-other', suffix: 'registrar of deeds' },
  'register of deeds and mortgages': { type: 'county-row-other', suffix: 'registrar of deeds' },
};

export const NJ_RESULTS_CONTEST_RULES: readonly NjResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) (?:representative|house of representatives)|house of representatives|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 12)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx(
      '(?:new jersey )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of new jersey)?',
    ),
    resolve: statewideByTitle('governor', 'governor of new jersey'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:new jersey )?(?:lieutenant|lt\\.?) governor(?: of new jersey)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of new jersey'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:new jersey )?(?:state )?senat(?:or|e)(?: (?:legislative |senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:legislative |state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 40)(merged, row, parse);
    },
  },
  {
    id: 'general-assembly',
    test: rx(
      String.raw`(?:member(?:s)? of (?:the )?)?(?:new jersey )?(?:general )?assembly(?: (?:legislative |assembly )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:legislative |assembly )?district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 40)(merged, row, parse);
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:(?:members? of (?:the )?)?(?:board of (?:county commissioners|chosen freeholders)|county commissioners?|chosen freeholders?)|(?<county>[a-z .'-]+?) (?:county )?(?:members? of (?:the )?)?(?:board of (?:county commissioners|chosen freeholders)|county commissioners?|chosen freeholders?))(?: (?<atlarge>at[- ]large)| (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const county = njCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) =>
            /at[- ]large$/iu.test(normaliseOfficeText(office.title)),
          ),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const n = readNumber(m, row);
      if (n !== null) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, county.key, 'district', String(n))),
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>register of deeds and mortgages|registrar of deeds|register of deeds|surrogate|executive|sheriff|clerk)`,
    ),
    resolve: (m, row, parse) => {
      const county = njCounty(m.groups?.['county'] ?? '', row, parse);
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
    test: rx(
      String.raw`(?:(?<muni1>[a-z .'-]+?) )?mayor(?: (?:city|borough|town|township|village) of (?<muni2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const muni = njMunicipality(m.groups?.['muni1'] || m.groups?.['muni2'] || '', row, parse);
      if (muni === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === muni.key &&
            office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-council',
    test: rx(
      String.raw`(?:(?<muni1>[a-z .'-]+?) )?(?:(?<ord>\d{1,2})(?:st|nd|rd|th) ward )?(?:members? of (?:the )?(?:city |borough |town |municipal )?council|council[- ]?members?(?:[- ]at[- ]large)?|council(?:m[ae]n|wom[ae]n|persons?)(?:[- ]at[- ]large)?|(?:city |borough |town )?council)(?: (?<atlarge>at[- ]large)| ward (?<ward>[a-z0-9]{1,2}))?(?: (?:city|borough|town|township|village) of (?<muni2>[a-z .'-]+))?(?: ward (?<ward2>[a-z0-9]{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const muni = njMunicipality(m.groups?.['muni1'] || m.groups?.['muni2'] || '', row, parse);
      if (muni === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === muni.key &&
          office.officeTypeId === 'city-council',
      );
      if (
        m.groups?.['atlarge'] ||
        /at[- ]large/iu.test(cleanHeading(row.office_text)) ||
        /at[- ]large/iu.test(row.district_text ?? '')
      ) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) =>
            /at[- ]large$/iu.test(normaliseOfficeText(office.title)),
          ),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const ward = m.groups?.['ord'] || m.groups?.['ward'] || m.groups?.['ward2'] || '';
      if (ward !== '') {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, muni.key, 'ward', ward)),
          seat: { kind: 'ward', value: ward },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const distText = normaliseOfficeText(row.district_text ?? '');
      const fromDist = /^ward ([a-z0-9]{1,2})$/u.exec(distText)?.[1];
      if (fromDist !== undefined) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, muni.key, 'ward', fromDist)),
          seat: { kind: 'ward', value: fromDist },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?:members? of (?:the )?)?board of education (?:city|borough|town|township) of (?<school2>[a-z .'-]+)|(?:(?<school1>(?!members? of\b)[a-z .'-]+?) )?(?:members? of (?:the )?)?board of education)`,
    ),
    resolve: (m, row, parse) => {
      const school = njSchoolDistrict(
        m.groups?.['school1'] || m.groups?.['school2'] || '',
        row,
        parse,
      );
      if (school === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === school.key &&
            office.officeTypeId === 'school-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'fire-district',
    test: rx(String.raw`(?:(?<dist>[a-z0-9 .'-]+?) )?(?:board of )?fire commissioners?`),
    resolve: (m, row, parse) => {
      const wanted = normaliseOfficeText(m.groups?.['dist'] || row.jurisdiction_text || '').trim();
      if (wanted === '') return null;
      const units = parse.jurisdictions.filter(
        (unit) =>
          unit.kind === 'special_district' && normaliseOfficeText(unit.name).includes(wanted),
      );
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'fire-district-board',
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'NJ') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of NJ_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) {
        return typeof placed === 'string' ? { officeSlug: placed, seatLabel: null } : placed;
      }
    }
  }
  return null;
}

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveOfficeWithSeat(row, parse)?.officeSlug ?? null;
}
