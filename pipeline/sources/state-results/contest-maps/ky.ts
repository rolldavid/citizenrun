// Kentucky results contest map: federal, statewide constitutional offices, General Assembly,
// Supreme Court (Districts 1-7), Court of Appeals (Districts 1-7), Circuit Courts (1-57), District
// Courts (1-59), Commonwealth's Attorneys (1-57), county officers (including Jefferson and Fayette
// consolidated governments), municipal offices, school boards, and soil & water conservation
// districts matched against data/templates/ky/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:KY';
const STATE_FIPS = '21';

export type KyResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const ORDINAL_WORDS: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
  twentieth: 20,
  'twenty-first': 21,
  'twenty-second': 22,
  'twenty-third': 23,
  'twenty-fourth': 24,
  'twenty-fifth': 25,
  'twenty-sixth': 26,
  'twenty-seventh': 27,
  'twenty-eighth': 28,
  'twenty-ninth': 29,
  thirtieth: 30,
  'thirty-first': 31,
  'thirty-second': 32,
  'thirty-third': 33,
  'thirty-fourth': 34,
  'thirty-fifth': 35,
  'thirty-sixth': 36,
  'thirty-seventh': 37,
  'thirty-eighth': 38,
  'thirty-ninth': 39,
  fortieth: 40,
  'forty-first': 41,
  'forty-second': 42,
  'forty-third': 43,
  'forty-fourth': 44,
  'forty-fifth': 45,
  'forty-sixth': 46,
  'forty-seventh': 47,
  'forty-eighth': 48,
  'forty-ninth': 49,
  fiftieth: 50,
  'fifty-first': 51,
  'fifty-second': 52,
  'fifty-third': 53,
  'fifty-fourth': 54,
  'fifty-fifth': 55,
  'fifty-sixth': 56,
  'fifty-seventh': 57,
  'fifty-eighth': 58,
  'fifty-ninth': 59,
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ORDINAL_WORDS).map(([word, n]) => [n, word]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|constitutional amendment|local option|ballot (?:measure|question)|referendum)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|lib|d|r|l|np)\))+$/u;
const DIVISION_TAIL =
  /(?:\s*(?:,|-|\u2013|\u2014|\()?\s*(?:family court|division \d+|div\.? \d+|unexpired term|special(?: election)?|to fill (?:a )?vacancy)\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(DIVISION_TAIL, '')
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

function parseOrdOrNum(raw: string): number | null {
  const norm = raw.trim().toLowerCase().replace(/\s+/gu, '-');
  if (norm === '') return null;
  if (norm in ORDINAL_WORDS) return ORDINAL_WORDS[norm] ?? null;
  const digits = /^0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(norm)?.[1];
  if (digits === undefined) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function readNumber(m: RegExpExecArray, row: AllowedFilingRow, name = 'n'): number | null {
  const fromTitle = m.groups?.[name] ?? '';
  if (fromTitle !== '') {
    const parsed = parseOrdOrNum(fromTitle);
    if (parsed !== null) return parsed;
  }
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text);
  const parsed =
    /^(?:(?:congressional |senate |house |judicial |appellate |supreme court |magisterial |commissioner |school |council )?(?:district|dist|circuit|division|div|ward) )?([a-z0-9-]+)$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  return parseOrdOrNum(parsed);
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

function kyCounty(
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

function canonKyCityName(value: string): string {
  return normaliseOfficeText(value)
    .replace(/^(?:the )?city of /u, '')
    .replace(/^st\.?\s+/u, 'st ')
    .replace(/^saint\s+/u, 'st ')
    .replace(/^ft\.?\s+/u, 'fort ')
    .replace(/^mt\.?\s+/u, 'mount ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function matchKyCityCandidate(
  candidate: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const wanted = canonKyCityName(candidate);
  if (wanted === '') return null;
  if (wanted === 'louisville' || wanted === 'louisville metro') {
    const metro = parse.jurisdictions.filter(
      (unit) =>
        unit.kind === 'city' &&
        /louisville\/jefferson county metro/u.test(normaliseOfficeText(unit.name)),
    );
    if (metro.length === 1) return metro[0] ?? null;
  }
  if (wanted === 'lexington' || wanted === 'lexington-fayette') {
    const lex = parse.jurisdictions.filter(
      (unit) =>
        unit.kind === 'city' &&
        /lexington-fayette urban county/u.test(normaliseOfficeText(unit.name)),
    );
    if (lex.length === 1) return lex[0] ?? null;
  }
  const names = new Set([wanted, `${wanted} city`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(canonKyCityName(unit.name)),
  );
  if (found.length === 1) return found[0] ?? null;
  if (found.length > 1 && row.jurisdiction_text !== null) {
    const county = kyCounty('', row, parse);
    if (county !== null) {
      const inParent = found.filter((unit) => unit.parentKey === county.key);
      if (inParent.length === 1) return inParent[0] ?? null;
    }
  }
  return null;
}

function kyCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const full = canonKyCityName(raw);
  if (full === '') return null;
  // Try the full city name first so cities whose proper name ends in "City" (Calvert City,
  // Cave City, Central City, Clay City, Elkhorn City, Junction City, Park City) are preserved.
  const exactFull = matchKyCityCandidate(full, row, parse);
  if (exactFull !== null) return exactFull;
  const short = full.replace(/ city$/u, '').trim();
  if (short !== '' && short !== full) {
    return matchKyCityCandidate(short, row, parse);
  }
  return null;
}

function kySchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    normaliseOfficeText(raw)
      .replace(/ (?:independent |county )?school(?:s| district)?$/u, '')
      .replace(/ board of education$/u, '')
      .trim();
  const wanted = clean(named !== '' ? named : (row.jurisdiction_text ?? ''));
  if (wanted === '') return null;
  const exact = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && clean(unit.name) === wanted,
  );
  if (exact.length === 1) return exact[0] ?? null;
  const base = countyBase(wanted);
  if (base === '') return null;
  const countySchool = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'school_district' &&
      normaliseOfficeText(unit.name) === `${base} county school district`,
  );
  return countySchool.length === 1 ? (countySchool[0] ?? null) : null;
}

function seatMatches(office: ContestOffice, unitKey: string, label: string, num: number): boolean {
  const slugLabel = `${label}-${String(num)}`;
  const padded = String(num).padStart(3, '0');
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`) ||
    office.slug.endsWith(`-${padded}`) ||
    office.slug.endsWith(`-${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return (
    normTitle.endsWith(`, ${label} ${String(num)}`) ||
    normTitle.endsWith(` ${label} ${String(num)}`)
  );
}

const KY_COMPASS_DISTRICTS: ReadonlySet<string> = new Set([
  'central',
  'eastern',
  'western',
  'northeast',
  'northwest',
  'southeast',
  'southwest',
  'east',
  'north',
  'south',
  'west',
]);

function kyConstableSeatMatches(
  office: ContestOffice,
  unitKey: string,
  district:
    | { readonly kind: 'num'; readonly num: number }
    | { readonly kind: 'compass'; readonly name: string },
): boolean {
  if (district.kind === 'num') {
    return seatMatches(office, unitKey, 'district', district.num);
  }
  const slugLabel = `${district.name}-district`;
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`) ||
    office.slug.endsWith(`-${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return (
    normTitle.endsWith(`, ${district.name} district`) ||
    normTitle.endsWith(` ${district.name} district`)
  );
}

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  'judge/executive': { type: 'county-executive', suffix: 'judge/executive' },
  'judge-executive': { type: 'county-executive', suffix: 'judge/executive' },
  'judge executive': { type: 'county-executive', suffix: 'judge/executive' },
  'county judge/executive': { type: 'county-executive', suffix: 'judge/executive' },
  'county judge-executive': { type: 'county-executive', suffix: 'judge/executive' },
  'county judge executive': { type: 'county-executive', suffix: 'judge/executive' },
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  'county clerk': { type: 'county-clerk', suffix: 'clerk' },
  attorney: { type: 'district-attorney', suffix: 'attorney' },
  'county attorney': { type: 'district-attorney', suffix: 'attorney' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  jailer: { type: 'county-row-other', suffix: 'jailer' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  'property valuation administrator': {
    type: 'county-assessor',
    suffix: 'property valuation administrator',
  },
  pva: { type: 'county-assessor', suffix: 'property valuation administrator' },
  'circuit court clerk': { type: 'county-row-other', suffix: 'circuit court clerk' },
  'circuit clerk': { type: 'county-row-other', suffix: 'circuit court clerk' },
};

export const KY_RESULTS_CONTEST_RULES: readonly KyResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 6)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx(
      '(?:kentucky )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of kentucky)?',
    ),
    resolve: statewideByTitle('governor', 'governor of kentucky'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:kentucky )?(?:lieutenant|lt\\.?) governor(?: of kentucky)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of kentucky'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:kentucky )?attorney general(?: of kentucky)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of kentucky'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:kentucky )?secretary of state(?: of kentucky)?'),
    resolve: statewideByTitle('secretary-of-state', 'secretary of state of kentucky'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:kentucky )?(?:state )?treasurer(?: of kentucky)?'),
    resolve: statewideByTitle('state-treasurer', 'state treasurer of kentucky'),
  },
  {
    id: 'auditor-of-public-accounts',
    test: rx('(?:kentucky )?(?:auditor of public accounts|state auditor)(?: of kentucky)?'),
    resolve: statewideByTitle(
      'statewide-executive-other',
      'auditor of public accounts of kentucky',
    ),
  },
  {
    id: 'commissioner-of-agriculture',
    test: rx('(?:kentucky )?commissioner of agriculture(?: of kentucky)?'),
    resolve: statewideByTitle(
      'statewide-executive-other',
      'commissioner of agriculture of kentucky',
    ),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:kentucky )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 38)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:kentucky )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 100)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx(
      String.raw`(?:justice of the )?(?:kentucky )?supreme court(?: justice)?(?: of kentucky)?(?: (?:supreme court )?district (?<n>[1-7])| (?<ord>[1-7](?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh) (?:supreme court )?district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 7) return null;
      const key = `county_union:KY:court-supreme-district-${String(dist)}`;
      const ordWord = NUM_TO_ORDINAL[dist];
      const expected =
        ordWord !== undefined
          ? `justice of the supreme court of kentucky, ${ordWord} supreme court district`
          : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-appellate-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expected),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'court-of-appeals',
    test: rx(
      String.raw`(?:judge of the )?(?:kentucky )?court of appeals(?: judge)?(?: of kentucky)?(?: (?:appellate )?district (?<n>[1-7])| (?<ord>[1-7](?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh) (?:appellate )?district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 7) return null;
      const key = `county_union:KY:court-appeals-district-${String(dist)}`;
      const ordWord = NUM_TO_ORDINAL[dist];
      const expected =
        ordWord !== undefined
          ? `judge of the court of appeals of kentucky, ${ordWord} appellate district`
          : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-appellate-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expected),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'circuit-judge',
    test: rx(
      String.raw`circuit(?: court)? judge(?: (?:judicial )?circuit (?<n>\d{1,2})| (?<ord>[a-z0-9-]+) (?:judicial )?circuit)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const circuit = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (circuit === null || circuit < 1 || circuit > 57) return null;
      const key = `county_union:KY:court-circuit-${String(circuit)}`;
      const ordWord = NUM_TO_ORDINAL[circuit];
      const expected = ordWord !== undefined ? `circuit judge, ${ordWord} judicial circuit` : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expected),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'district-judge',
    test: rx(
      String.raw`district(?: court)? judge(?: (?:judicial )?district (?<n>\d{1,2})| (?<ord>[a-z0-9-]+) (?:judicial )?district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const district = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (district === null || district < 1 || district > 59) return null;
      const key = `county_union:KY:court-district-${String(district)}`;
      const ordWord = NUM_TO_ORDINAL[district];
      const expected = ordWord !== undefined ? `district judge, ${ordWord} judicial district` : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expected),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'commonwealths-attorney',
    test: rx(
      String.raw`commonwealth'?s attorney(?: (?:judicial )?circuit (?<n>\d{1,2})| (?<ord>[a-z0-9-]+) (?:judicial )?circuit)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const circuit = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (circuit === null || circuit < 1 || circuit > 57) return null;
      const key = `county_union:KY:ca-circuit-${String(circuit)}`;
      const ordWord = NUM_TO_ORDINAL[circuit];
      const expected =
        ordWord !== undefined ? `commonwealth's attorney, ${ordWord} judicial circuit` : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'district-attorney' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expected),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?:county commissioner|commissioner|magistrate(?:\/justice of the peace)?|justice of the peace)(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const county = kyCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        return pickOne(
          seats.filter((office) => seatMatches(office, county.key, 'district', n)),
          row,
          parse,
        );
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-constable',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?constable(?: (?:(?<ord>\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth) (?:magisterial )?(?:district|dist)|(?:magisterial )?(?:district|dist) (?<n>\d{1,2})|(?<compass>northeast|northwest|southeast|southwest|central|eastern|western|east|north|south|west)(?: magisterial)?(?: (?:district|dist))?)(?: (?:district [a-z]|\d{1,2}(?:st|nd|rd|th) (?:magisterial )?(?:district|dist)))?)?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county'] ?? '';
      const compassRaw = (m.groups?.['compass'] ?? '').toLowerCase();
      const ordRaw = m.groups?.['ord'] ?? '';
      const numRaw = m.groups?.['n'] ?? '';
      const distNum =
        ordRaw !== ''
          ? parseOrdOrNum(ordRaw)
          : numRaw !== ''
            ? parseOrdOrNum(numRaw)
            : readNumber(m, row);
      const compassFromDistrict =
        compassRaw === '' && row.district_text !== null
          ? (/\b(northeast|northwest|southeast|southwest|central|eastern|western|east|north|south|west)\b/iu
              .exec(normaliseOfficeText(row.district_text))?.[1]
              ?.toLowerCase() ?? '')
          : compassRaw;
      const district:
        | { readonly kind: 'num'; readonly num: number }
        | { readonly kind: 'compass'; readonly name: string }
        | null =
        compassFromDistrict !== '' && KY_COMPASS_DISTRICTS.has(compassFromDistrict)
          ? { kind: 'compass', name: compassFromDistrict }
          : distNum !== null
            ? { kind: 'num', num: distNum }
            : null;
      if (district === null) return null;

      const base = countyBase(named) || countyBase(row.jurisdiction_text ?? '');
      if (base === 'jefferson' || base === 'fayette') {
        const metroUnit = parse.jurisdictions.find(
          (unit) =>
            unit.kind === 'city' &&
            (base === 'jefferson'
              ? /louisville\/jefferson county metro/u.test(normaliseOfficeText(unit.name))
              : /lexington-fayette urban county/u.test(normaliseOfficeText(unit.name))),
        );
        if (metroUnit !== undefined) {
          const metroSeats = parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === metroUnit.key &&
              office.officeTypeId === 'county-row-other' &&
              /\bconstable\b/u.test(normaliseOfficeText(office.title)),
          );
          const placed = pickOne(
            metroSeats.filter((office) => kyConstableSeatMatches(office, metroUnit.key, district)),
            row,
            parse,
          );
          if (placed !== null) return placed;
        }
      }

      const county = kyCounty(named, row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-row-other' &&
          /\bconstable\b/u.test(normaliseOfficeText(office.title)),
      );
      return pickOne(
        seats.filter((office) => kyConstableSeatMatches(office, county.key, district)),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>county judge[/-]executive|county judge executive|judge[/-]executive|judge executive|property valuation administrator|pva|circuit court clerk|circuit clerk|county clerk|county attorney|clerk|attorney|sheriff|jailer|coroner|surveyor)`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county'] ?? '';
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
      if (role === undefined) return null;
      const base = countyBase(named) || countyBase(row.jurisdiction_text ?? '');
      if (base === 'jefferson' || base === 'fayette') {
        const wantedMetro = `${base} county ${role.suffix}`;
        const metro = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.officeTypeId === role.type &&
              normaliseOfficeText(office.title) === wantedMetro,
          ),
          row,
          parse,
        );
        if (metro !== null) return metro;
      }
      const county = kyCounty(named, row, parse);
      if (county === null) return null;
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
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<school>[a-z .'-]+?) )?(?:board of education|school board)(?: member)?(?: (?:division|div|district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const school = kySchoolDistrict(m.groups?.['school'] ?? '', row, parse);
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
          seats.filter((office) => seatMatches(office, school.key, 'division', n)),
          row,
          parse,
        );
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: (?:of (?:the )?)?(?:city of )?(?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city =
        (m.groups?.['city1'] ? kyCity(m.groups['city1'], row, parse) : null) ??
        (m.groups?.['city2'] ? kyCity(m.groups['city2'], row, parse) : null) ??
        kyCity('', row, parse);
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
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:(?:member of (?:the )?)?(?:(?<bodyPrefix>metro |urban county |city )?(?:council ?members?|council|commissioners?|alder(?:man|men)|legislative body)|board of commissioners?))(?: (?:of (?:the )?)?(?:city of )?(?<city2>[a-z .'-]+?))?(?: (?<atlarge>at[- ]large)| (?<kind>ward|district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city1 = m.groups?.['city1'] ?? '';
      const hasCityPrefix = (m.groups?.['bodyPrefix'] ?? '').trim() === 'city';
      const city =
        (city1 !== '' && hasCityPrefix
          ? matchKyCityCandidate(`${city1} city`, row, parse)
          : null) ??
        (city1 !== '' ? kyCity(city1, row, parse) : null) ??
        (m.groups?.['city2'] ? kyCity(m.groups['city2'], row, parse) : null) ??
        kyCity('', row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return pickOne(
          seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
      }
      const n = readNumber(m, row);
      if (n !== null) {
        const isWard = m.groups?.['kind'] === 'ward' || /\bward\b/iu.test(row.district_text ?? '');
        const byPrimary = seats.filter((office) =>
          seatMatches(office, city.key, isWard ? 'ward' : 'district', n),
        );
        if (byPrimary.length > 0) return pickOne(byPrimary, row, parse);
        return pickOne(
          seats.filter((office) => seatMatches(office, city.key, isWard ? 'district' : 'ward', n)),
          row,
          parse,
        );
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'soil-water-supervisor',
    test: rx(
      String.raw`(?:supervisors? (?:of )?)?(?:(?<county>[a-z .'-]+?) )?(?:county )?soil(?: (?:and|&) water)? conservation(?: district)?(?: supervisors?| board of supervisors)?`,
    ),
    resolve: (m, row, parse) => {
      const base = countyBase(m.groups?.['county'] || row.jurisdiction_text || '');
      if (base === '') return null;
      const units = parse.jurisdictions.filter((unit) => {
        const norm = normaliseOfficeText(unit.name);
        return (
          unit.kind === 'special_district' &&
          norm.startsWith(`${base} county `) &&
          norm.includes('conservation district')
        );
      });
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'soil-water-conservation-board',
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'KY') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of KY_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
