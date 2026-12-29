// Massachusetts results contest map: federal, statewide constitutional offices, Governor's
// Council, General Court (named Senate and House districts mapped via MA_UPPER/MA_LOWER),
// District Attorneys, Sheriffs, Registers of Probate/Deeds, Clerks of Courts, County
// Commissioners, municipal offices, town officers, and school committees matched against
// data/templates/ma/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { MA_LOWER, MA_UPPER } from '../../openstates-districts/ma.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:MA';
const STATE_FIPS = '25';

export type MaResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const WORD_ORDINAL_TO_NUM: Readonly<Record<string, string>> = {
  first: '1st',
  second: '2nd',
  third: '3rd',
  fourth: '4th',
  fifth: '5th',
  sixth: '6th',
  seventh: '7th',
  eighth: '8th',
  ninth: '9th',
  tenth: '10th',
  eleventh: '11th',
  twelfth: '12th',
  thirteenth: '13th',
  fourteenth: '14th',
  fifteenth: '15th',
  sixteenth: '16th',
  seventeenth: '17th',
  eighteenth: '18th',
  nineteenth: '19th',
  twentieth: '20th',
  'twenty-first': '21st',
  'twenty-second': '22nd',
  'twenty-third': '23rd',
  'twenty-fourth': '24th',
  'twenty-fifth': '25th',
  'twenty-sixth': '26th',
  'twenty-seventh': '27th',
  'twenty-eighth': '28th',
  'twenty-ninth': '29th',
  thirtieth: '30th',
  'thirty-first': '31st',
  'thirty-second': '32nd',
  'thirty-third': '33rd',
  'thirty-fourth': '34th',
  'thirty-fifth': '35th',
  'thirty-sixth': '36th',
  'thirty-seventh': '37th',
};

const ORDINAL_NUM_MAP: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
};

function foldLegDistrict(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/&/gu, ' ')
    .replace(/[,/-]+/gu, ' ')
    .replace(/\band\b/gu, ' ')
    .replace(/\bdistrict$/u, '')
    .replace(
      /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty-first|twenty-second|twenty-third|twenty-fourth|twenty-fifth|twenty-sixth|twenty-seventh|twenty-eighth|twenty-ninth|thirtieth|thirty-first|thirty-second|thirty-third|thirty-fourth|thirty-fifth|thirty-sixth|thirty-seventh)\b/gu,
      (word) => WORD_ORDINAL_TO_NUM[word] ?? word,
    )
    .replace(/\s+/gu, ' ')
    .trim();
}

const MA_UPPER_INDEX = new Map<string, string>(
  Object.entries(MA_UPPER).map(([label, geoid]) => [foldLegDistrict(label), geoid]),
);

const MA_LOWER_INDEX = new Map<string, string>(
  Object.entries(MA_LOWER).map(([label, geoid]) => [foldLegDistrict(label), geoid]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|question \d|ballot (?:measure|question)|referendum|state committee|ward committee|town committee)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green-rainbow|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green-rainbow|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|d|r|l|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:special(?: election)?|unexpired term|to fill (?:a )?vacancy)\)?)+$/u;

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
    if (fromTitle in ORDINAL_NUM_MAP) return ORDINAL_NUM_MAP[fromTitle] ?? null;
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text)
    .replace(/\s+(?:district|dist)$/u, '')
    .trim();
  if (norm in ORDINAL_NUM_MAP) return ORDINAL_NUM_MAP[norm] ?? null;
  const parsed =
    /^(?:(?:congressional |councillor |council |school )?(?:district|dist|ward) )?0*(\d{1,2})(?:st|nd|rd|th)?$/u.exec(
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

function countyBase(name: string): string {
  const norm = normaliseOfficeText(name)
    .replace(/\s*\(?(?:to fill (?:a )?vacancy|unexpired term)\)?$/u, '')
    .replace(/\s+county$/u, '')
    .trim();
  return norm === 'county' ? '' : norm;
}

function rowCountyBase(named: string, row: AllowedFilingRow): string {
  return (
    countyBase(named) ||
    countyBase(row.jurisdiction_text ?? '') ||
    countyBase(row.district_text ?? '')
  );
}

function isSuffolkOrBlank(row: AllowedFilingRow): boolean {
  const county = rowCountyBase('', row);
  return county === '' || county === 'suffolk';
}

function maCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const wanted = rowCountyBase(named, row);
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function maCity(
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

function maTown(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^town of /u, '')
    .replace(/ town$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} town`]);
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

const MA_DA_DISTRICTS: ReadonlySet<string> = new Set([
  'suffolk',
  'northern',
  'eastern',
  'norfolk',
  'plymouth',
  'bristol',
  'cape and islands',
  'middle',
  'berkshire',
  'hampden',
  'northwestern',
]);

export const MA_RESULTS_CONTEST_RULES: readonly MaResultsContestRule[] = [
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
      const n = readNumber(merged, row);
      if (n === null || n < 1 || n > 9) return null;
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
    test: rx(
      '(?:massachusetts )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of massachusetts)?',
    ),
    resolve: statewideByTitle('governor', 'governor of massachusetts'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:massachusetts )?(?:lieutenant|lt\\.?) governor(?: of massachusetts)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of massachusetts'),
  },
  {
    id: 'secretary-of-the-commonwealth',
    test: rx(
      '(?:massachusetts )?secretary of (?:the )?(?:commonwealth|state)(?: of massachusetts)?',
    ),
    resolve: statewideByTitle(
      'secretary-of-state',
      'secretary of the commonwealth of massachusetts',
    ),
  },
  {
    id: 'attorney-general',
    test: rx('(?:massachusetts )?attorney general(?: of massachusetts)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of massachusetts'),
  },
  {
    id: 'treasurer',
    test: rx(
      '(?:massachusetts )?(?:state )?treasurer(?: and receiver[- ]general)?(?: of massachusetts)?',
    ),
    resolve: statewideByTitle('state-treasurer', 'treasurer and receiver-general of massachusetts'),
  },
  {
    id: 'auditor',
    test: rx('(?:massachusetts )?(?:state )?auditor(?: of massachusetts)?'),
    resolve: statewideByTitle('statewide-executive-other', 'state auditor of massachusetts'),
  },
  {
    id: 'governors-council',
    test: rx(
      String.raw`(?:governor'?s councill?(?:or)?|councill?or)(?: (?:district|dist) (?<n>[1-8])| (?<ord>[1-8](?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth)(?: district)?)?`,
    ),
    resolve: (m, row, parse) => {
      const ordRaw = (m.groups?.['ord'] ?? '').replace(/^([1-8])(?:st|nd|rd|th)$/u, '$1');
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['n'] || ordRaw },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n === null || n < 1 || n > 8) return null;
      return statewideByTitle(
        'statewide-executive-other',
        `governor's councillor, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(String.raw`(?:state )?senat(?:or|e)(?: in general court)?(?: (?<dist>.+))?`),
    resolve: (m, row, parse) => {
      const raw = (m.groups?.['dist'] ?? '').trim() || (row.district_text ?? '');
      const geoid = MA_UPPER_INDEX.get(foldLegDistrict(raw));
      if (geoid === undefined) return null;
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
    test: rx(String.raw`(?:state )?representative(?: in general court)?(?: (?<dist>.+))?`),
    resolve: (m, row, parse) => {
      const raw = (m.groups?.['dist'] ?? '').trim() || (row.district_text ?? '');
      const geoid = MA_LOWER_INDEX.get(foldLegDistrict(raw));
      if (geoid === undefined) return null;
      const key = `tiger:sldl:${geoid}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-house' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'district-attorney',
    test: rx(String.raw`district attorney(?: (?<dist>[a-z &]+?)(?: district)?)?`),
    resolve: (m, row, parse) => {
      const raw = (m.groups?.['dist'] ?? '').trim() || (row.district_text ?? '');
      const norm = normaliseOfficeText(raw)
        .replace(/&/gu, 'and')
        .replace(/ district$/u, '')
        .replace(/\s+/gu, ' ')
        .trim();
      if (!MA_DA_DISTRICTS.has(norm)) return null;
      return statewideByTitle('district-attorney', `district attorney, ${norm} district`)(
        m,
        row,
        parse,
      );
    },
  },
  {
    id: 'county-sheriff',
    test: rx(
      String.raw`(?:(?<county1>[a-z .'-]+?) county )?(?:county )?sheriff(?: (?<county2>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county1'] || m.groups?.['county2'] || '';
      const base = rowCountyBase(named, row);
      if (base === '') return null;
      return statewideByTitle('sheriff', `${base} county sheriff`)(m, row, parse);
    },
  },
  {
    id: 'register-of-probate',
    test: rx(
      String.raw`(?:(?<county1>[a-z .'-]+?) county )?register of probate(?: (?:and|&) insolvency)?(?: (?<county2>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county1'] || m.groups?.['county2'] || '';
      const base = rowCountyBase(named, row);
      if (base === '') return null;
      return statewideByTitle('county-row-other', `${base} county register of probate`)(
        m,
        row,
        parse,
      );
    },
  },
  {
    id: 'suffolk-clerk-sjc',
    test: rx('clerk of (?:the )?supreme judicial court(?: (?:for )?suffolk(?: county)?)?'),
    resolve: (m, row, parse) => {
      if (!isSuffolkOrBlank(row)) return null;
      return statewideByTitle(
        'county-row-other',
        'clerk of the supreme judicial court for suffolk county',
      )(m, row, parse);
    },
  },
  {
    id: 'suffolk-clerk-superior-civil',
    test: rx(
      'clerk of (?:the )?superior(?: civil court| court(?: (?:for )?\\(?civil(?: business)?\\)?))(?: (?:for )?suffolk(?: county)?)?',
    ),
    resolve: (m, row, parse) => {
      if (!isSuffolkOrBlank(row)) return null;
      return statewideByTitle(
        'county-row-other',
        'clerk of the superior court for civil business, suffolk county',
      )(m, row, parse);
    },
  },
  {
    id: 'suffolk-clerk-superior-criminal',
    test: rx(
      'clerk of (?:the )?superior(?: criminal court| court(?: (?:for )?\\(?criminal(?: business)?\\)?))(?: (?:for )?suffolk(?: county)?)?',
    ),
    resolve: (m, row, parse) => {
      if (!isSuffolkOrBlank(row)) return null;
      return statewideByTitle(
        'county-row-other',
        'clerk of the superior court for criminal business, suffolk county',
      )(m, row, parse);
    },
  },
  {
    id: 'clerk-of-courts',
    test: rx(
      String.raw`(?:(?<county1>[a-z .'-]+?) county )?clerk of (?:the )?courts?(?: (?<county2>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county1'] || m.groups?.['county2'] || '';
      const base = rowCountyBase(named, row);
      if (base === '') return null;
      return statewideByTitle('county-row-other', `${base} county clerk of courts`)(m, row, parse);
    },
  },
  {
    id: 'register-of-deeds',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) county )?register of deeds(?: (?<dist>[a-z .'-]+?)(?: district)?)?`,
    ),
    resolve: (m, row, parse) => {
      const distRaw = (m.groups?.['dist'] ?? '').trim() || (row.district_text ?? '');
      if (distRaw !== '') {
        const stripped = normaliseOfficeText(distRaw)
          .replace(/\s*\(?(?:to fill (?:a )?vacancy|unexpired term)\)?$/u, '')
          .replace(/ district$/u, '')
          .trim();
        const cleanDist = stripped === 'fall river' ? 'bristol fall river' : stripped;
        const districted = statewideByTitle(
          'county-row-other',
          `register of deeds, ${cleanDist} district`,
        )(m, row, parse);
        if (districted !== null) return districted;
      }
      const named = m.groups?.['county'] ?? '';
      const base = rowCountyBase(named, row);
      if (base === '') return null;
      const statewideMatch = statewideByTitle(
        'county-row-other',
        `${base} county register of deeds`,
      )(m, row, parse);
      if (statewideMatch !== null) return statewideMatch;
      const county = maCounty(named, row, parse);
      if (county === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-row-other' &&
            normaliseOfficeText(office.title) === `${base} county register of deeds`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commissioner',
    test: rx(String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?:regional )?commissioners?`),
    resolve: (m, row, parse) => {
      const county = maCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            /\bcommissioner\b/u.test(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-treasurer',
    test: rx(String.raw`(?:(?<county>[a-z .'-]+?) )?county treasurer`),
    resolve: (m, row, parse) => {
      const county = maCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-treasurer',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-mayor',
    test: rx(String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: city of (?<city2>[a-z .'-]+))?`),
    resolve: (m, row, parse) => {
      const city = maCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
      String.raw`(?:(?<city>[a-z .'-]+?) )?(?:city )?councill?(?:or| member)?(?: (?<atlarge>at[- ]large)| (?<kind>district|ward) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city = maCity(m.groups?.['city'] ?? '', row, parse);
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
        const kind =
          m.groups?.['kind'] || (/ward/iu.test(row.district_text ?? '') ? 'ward' : 'district');
        return pickOne(
          seats.filter((office) => seatMatches(office, city.key, kind, n)),
          row,
          parse,
        );
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'town-officer',
    test: rx(
      String.raw`(?:(?<town>[a-z .'-]+?) )?(?<role>town clerk|town treasurer|tree warden|moderator)`,
    ),
    resolve: (m, row, parse) => {
      const town = maTown(m.groups?.['town'] ?? '', row, parse);
      const role = m.groups?.['role'] ?? '';
      if (town === null || role === '') return null;
      const wanted = `${normaliseOfficeText(town.name)} ${role}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === town.key &&
            office.officeTypeId === 'township-officer' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-committee',
    test: rx(
      String.raw`(?:(?<place>[a-z .'-]+?) )?school committee(?: (?<atlarge>at[- ]large)| district (?<dist>[a-z0-9]{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const placeRaw = normaliseOfficeText(m.groups?.['place'] || row.jurisdiction_text || '')
        .replace(/^(?:city|town) of /u, '')
        .replace(/ (?:city|town)$/u, '')
        .trim();
      if (placeRaw === '') return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.officeTypeId === 'school-board' &&
          normaliseOfficeText(office.title).startsWith(`${placeRaw} school committee`),
      );
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return pickOne(
          seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
      }
      const dist = (m.groups?.['dist'] ?? '').trim().toLowerCase();
      if (dist !== '') {
        return pickOne(
          seats.filter((office) => normaliseOfficeText(office.title).endsWith(`district ${dist}`)),
          row,
          parse,
        );
      }
      return pickOne(seats, row, parse);
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'MA') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of MA_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
