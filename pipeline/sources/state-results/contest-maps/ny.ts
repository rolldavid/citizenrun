// New York results contest map: federal, statewide, legislative, Supreme Court (1st-13th Judicial
// Districts), county/surrogate/family/city/town courts, county officers, NYC offices, municipal
// offices, town offices, and school boards matched against data/templates/ny/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:NY';
const STATE_FIPS = '36';

export type NyResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const JUDICIAL_ORDINALS: Readonly<Record<number, string>> = {
  1: 'first',
  2: 'second',
  3: 'third',
  4: 'fourth',
  5: 'fifth',
  6: 'sixth',
  7: 'seventh',
  8: 'eighth',
  9: 'ninth',
  10: 'tenth',
  11: 'eleventh',
  12: 'twelfth',
  13: 'thirteenth',
};

const WORD_TO_NUM: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(JUDICIAL_ORDINALS).map(([n, word]) => [word, Number(n)]),
);

const NYC_BOROUGHS: Readonly<Record<string, string>> = {
  bronx: 'bronx',
  kings: 'kings',
  brooklyn: 'kings',
  'new york': 'new york',
  manhattan: 'new york',
  queens: 'queens',
  richmond: 'richmond',
  'staten island': 'richmond',
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|proposal \d|proposition \d|ballot (?:measure|question)|constitutional amendment|referendum|judicial convention|county committee|state committee|delegate to)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|conservative|working families|libertarian|green|independence|nonpartisan|dem|rep|con|wfp)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|conservative|working families|nonpartisan|dem|rep|con|wfp)(?: party)?|\s*\((?:democratic|republican|conservative|working families|dem|rep|con|wfp|d|r|c|wf)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired term|to fill (?:a )?vacancy|tfv))+$/u;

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
  return new RegExp(`^${source}$`, 'u');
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
    /^(?:(?:congressional |senate |assembly |council |judicial |sub)?(?:district|dist|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function nyCounty(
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

function nyCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:city|village) of /u, '')
    .replace(/ (?:city|village)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`, `${norm} village`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function nyTown(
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

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  executive: { type: 'county-executive', suffix: 'executive' },
  comptroller: { type: 'county-row-other', suffix: 'comptroller' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  'district attorney': { type: 'district-attorney', suffix: 'district attorney' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  'court judge': { type: 'trial-judge', suffix: 'court judge' },
  surrogate: { type: 'trial-judge', suffix: 'surrogate' },
  'family court judge': { type: 'trial-judge', suffix: 'family court judge' },
};

export const NY_RESULTS_CONTEST_RULES: readonly NyResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2})| (?<ord2>\d{1,2})(?:st|nd|rd|th) congressional district)?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 26)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:new york )?governor(?: (?:and|&) lieutenant governor)?(?: of new york)?'),
    resolve: statewideByTitle('governor', 'governor of new york'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:new york )?lieutenant governor(?: of new york)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of new york'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:new york )?attorney general(?: of new york)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of new york'),
  },
  {
    id: 'state-comptroller',
    test: rx('(?:new york )?(?:state )?comptroller'),
    resolve: statewideByTitle('state-treasurer', 'new york state comptroller'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:new york )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 63)(merged, row, parse);
    },
  },
  {
    id: 'state-assembly',
    test: rx(
      String.raw`(?:member of (?:the )?(?:state )?assembly|state assembly(?: member)?)(?: (?:assembly )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) assembly district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 150)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court-justice',
    test: rx(
      String.raw`justice of the supreme court(?: (?<ord>\d{1,2})(?:st|nd|rd|th)| (?<word>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth)| district (?<num>\d{1,2}))(?: judicial district)?`,
    ),
    resolve: (m, row, parse) => {
      const wordRaw = m.groups?.['word'] ?? '';
      const numRaw = m.groups?.['ord'] || m.groups?.['num'] || '';
      const dist = wordRaw !== '' ? (WORD_TO_NUM[wordRaw] ?? null) : Number(numRaw);
      if (dist === null || !Number.isSafeInteger(dist) || dist < 1 || dist > 13) return null;
      const ordWord = JUDICIAL_ORDINALS[dist];
      if (ordWord === undefined) return null;
      return statewideByTitle(
        'trial-judge',
        `justice of the supreme court, ${ordWord} judicial district`,
      )(m, row, parse);
    },
  },
  {
    id: 'nyc-borough-or-da',
    test: rx(
      String.raw`(?:(?<b1>bronx|kings|brooklyn|new york|manhattan|queens|richmond|staten island)(?: county)? )?(?<role>borough president|district attorney)(?: (?<b2>bronx|kings|brooklyn|new york|manhattan|queens|richmond|staten island)(?: county)?)?`,
    ),
    resolve: (m, row, parse) => {
      const boroughKey = NYC_BOROUGHS[m.groups?.['b1'] || m.groups?.['b2'] || ''];
      if (boroughKey === undefined) return null;
      const role = m.groups?.['role'] ?? '';
      const wanted =
        role === 'borough president'
          ? `${boroughKey} borough president`
          : `${boroughKey} county district attorney`;
      const type = role === 'borough president' ? 'county-executive' : 'district-attorney';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === type &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'nyc-citywide-and-council',
    test: rx(
      String.raw`(?:new york city |nyc )?(?<role>public advocate|city comptroller|member of the city council)(?: (?<ord>\d{1,2})(?:st|nd|rd|th) council district| council district (?<n>\d{1,2})| district (?<n2>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const nyc = parse.jurisdictions.find(
        (u) => u.kind === 'city' && normaliseOfficeText(u.name) === 'new york city',
      );
      if (nyc === undefined) return null;
      const role = m.groups?.['role'] ?? '';
      if (role === 'public advocate' || role === 'city comptroller') {
        const wanted =
          role === 'public advocate'
            ? 'new york city public advocate'
            : 'new york city comptroller';
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === nyc.key &&
              office.officeTypeId === 'city-officer' &&
              normaliseOfficeText(office.title) === wanted,
          ),
          row,
          parse,
        );
      }
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || m.groups?.['n2'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n === null || n > 51) return null;
      const wanted = `new york city council member, district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === nyc.key &&
            office.officeTypeId === 'city-council' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-legislature',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?:(?:member of (?:the )?)?(?:county )?(?:legislature|legislator|board of legislators|board of representatives|representative))(?: (?<ord>\d{1,2})(?:st|nd|rd|th)(?: legislative| county)?(?: district| dist)| (?:legislative |county |representative )?(?:district|dist) (?<n>\d{1,2})| (?<bare>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const county = nyCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      if (seats.length === 0) return null;
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || m.groups?.['bare'] || '' },
      }) as RegExpExecArray;
      const dist = readNumber(merged, row);
      if (dist !== null) {
        const byDistrict = seats.filter((office) => {
          const normTitle = normaliseOfficeText(office.title);
          return (
            office.districtKey === `parent_fallback:${county.key}:district-${String(dist)}` ||
            office.districtKey.endsWith(`:district-${String(dist)}`) ||
            normTitle.endsWith(`, district ${String(dist)}`) ||
            normTitle.endsWith(` district ${String(dist)}`) ||
            office.slug.endsWith(`-${String(dist).padStart(3, '0')}`) ||
            office.slug.endsWith(`-district-${String(dist)}`)
          );
        });
        const placed = pickOne(byDistrict, row, parse);
        if (placed !== null) return placed;
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-row-and-court',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?<role>district attorney|family court judge|court judge|executive|comptroller|sheriff|clerk|treasurer|surrogate)`,
    ),
    resolve: (m, row, parse) => {
      const county = nyCounty(m.groups?.['county'] ?? '', row, parse);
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
    id: 'town-office',
    test: rx(
      String.raw`(?:town of )?(?<town>[a-z .]+?) (?:town )?(?<role>supervisor|clerk|superintendent of highways|justice)`,
    ),
    resolve: (m, row, parse) => {
      const town = nyTown(m.groups?.['town'] ?? '', row, parse);
      if (town === null) return null;
      const role = m.groups?.['role'] ?? '';
      if (role === 'justice') {
        const wanted = `town justice of ${normaliseOfficeText(town.name)}`;
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === town.key &&
              office.officeTypeId === 'trial-judge' &&
              normaliseOfficeText(office.title) === wanted,
          ),
          row,
          parse,
        );
      }
      const type = role === 'supervisor' ? 'township-board' : 'township-officer';
      const wanted = `${normaliseOfficeText(town.name)} ${role}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === town.key &&
            office.officeTypeId === type &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-or-village-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .]+?) )?(?:village )?mayor(?: (?:city|village) of (?<city2>[a-z .]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = nyCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'NY') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of NY_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
