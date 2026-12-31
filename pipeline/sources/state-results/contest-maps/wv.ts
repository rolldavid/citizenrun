// West Virginia results contest map: federal, statewide constitutional offices, Legislature
// (State Senate & House of Delegates), Supreme Court of Appeals, Intermediate Court of Appeals,
// Circuit Courts (1st-30th), Family Courts (1st-27th), County Magistrates, Municipal Judges,
// county officers (Commission, Clerk, Circuit Clerk, Sheriff, Prosecuting Attorney, Assessor,
// Surveyor), municipal mayors/recorders, county boards of education, and conservation district
// supervisors matched against data/templates/wv/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:WV';
const STATE_FIPS = '54';

export type WvResultsContestRule = {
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
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ORDINAL_WORDS).map(([word, n]) => [n, word]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|amendment \d|constitutional amendment|excess levy|bond levy|ballot (?:measure|question)|referendum|executive committee|delegate to the)\b|^president$/u;

const LEADING_FOR = /^for\s+/u;
const PARTY_PREFIX =
  /^(?:(?:np ballot|non-?partisan|municipal(?!\s+judge\b)|democratic|republican|libertarian|mountain|dem|rep|lib|mtn|lbn)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|mountain|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|d|r|l|np)\))+$/u;
const DIVISION_TAIL =
  /(?:\s*(?:,|-|\u2013|\u2014|\()?\s*(?:division \d+|div\.? \d+|(?:[a-z]+ )?magisterial district(?: \d+)?|(?:\d+[- ]year )?(?:unexpired|partial|short|full) term|\d+[- ]year term|unexpired|special(?: election)?|to fill (?:a )?vacancy)\)?)+$/u;
const COMMISSION_DISTRICT_TAIL =
  /(?:\s*(?:,|-|\u2013|\u2014|\()?\s*(?:(?:eastern|western|northern|southern|central|first|second|third|fourth|fifth) district|district \d+)\)?)$/u;

function cleanHeading(raw: string): string {
  const cleaned = normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\bcommisioner\b/gu, 'commissioner')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(LEADING_FOR, '')
    .replace(PARTY_PREFIX, '')
    .replace(/^for\s+/u, '')
    .replace(PARTY_TAIL, '')
    .replace(DIVISION_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .trim();
  return /\bcounty commission(?:er)?\b|\bcommissioner of the county commission\b/u.test(cleaned)
    ? cleaned.replace(COMMISSION_DISTRICT_TAIL, '').trim()
    : cleaned;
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
    /^(?:(?:congressional |senate |senatorial |delegate |house |judicial |family court )?(?:district|dist|circuit) )?([a-z0-9-]+)$/u.exec(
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

function wvCounty(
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

function wvCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:city|town|village) of /u, '')
    .replace(/ (?:city|town|village|corporation)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([
    norm,
    `${norm} city`,
    `${norm} town`,
    `${norm} village`,
    `${norm} corporation`,
  ]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function wvSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    countyBase(
      normaliseOfficeText(raw)
        .replace(/ (?:county )?(?:public )?school(?:s| district)?$/u, '')
        .replace(/ board of education$/u, '')
        .trim(),
    );
  const wanted = clean(named !== '' ? named : (row.jurisdiction_text ?? ''));
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && clean(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  commission: { type: 'county-commission', suffix: 'commission' },
  commissioner: { type: 'county-commission', suffix: 'commission' },
  'county commission': { type: 'county-commission', suffix: 'commission' },
  'county commissioner': { type: 'county-commission', suffix: 'commission' },
  'county commission member': { type: 'county-commission', suffix: 'commission' },
  'member of county commission': { type: 'county-commission', suffix: 'commission' },
  'commissioner of the county commission': { type: 'county-commission', suffix: 'commission' },
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  'county clerk': { type: 'county-clerk', suffix: 'clerk' },
  'clerk of the county commission': { type: 'county-clerk', suffix: 'clerk' },
  'circuit clerk': { type: 'county-row-other', suffix: 'circuit clerk' },
  'clerk of the circuit court': { type: 'county-row-other', suffix: 'circuit clerk' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  'prosecuting attorney': { type: 'district-attorney', suffix: 'prosecuting attorney' },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  'surveyor of lands': { type: 'county-row-other', suffix: 'surveyor' },
};

export const WV_RESULTS_CONTEST_RULES: readonly WvResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) (?:representative|house of representatives)|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 2)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:west virginia )?governor(?: of west virginia)?'),
    resolve: statewideByTitle('governor', 'governor of west virginia'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:west virginia )?secretary of state(?: of west virginia)?'),
    resolve: statewideByTitle('secretary-of-state', 'west virginia secretary of state'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:west virginia )?attorney general(?: of west virginia)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of west virginia'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:west virginia )?(?:state )?treasurer(?: of west virginia)?'),
    resolve: statewideByTitle('state-treasurer', 'west virginia state treasurer'),
  },
  {
    id: 'state-auditor',
    test: rx('(?:west virginia )?(?:state )?auditor(?: of west virginia)?'),
    resolve: statewideByTitle('statewide-executive-other', 'west virginia state auditor'),
  },
  {
    id: 'commissioner-of-agriculture',
    test: rx('(?:west virginia )?commissioner of agriculture(?: of west virginia)?'),
    resolve: statewideByTitle(
      'statewide-executive-other',
      'west virginia commissioner of agriculture',
    ),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:west virginia )?state senat(?:or|e)(?: (?:senate |senatorial )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senat(?:e|orial) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 17)(merged, row, parse);
    },
  },
  {
    id: 'house-of-delegates',
    test: rx(
      String.raw`(?:member of the )?(?:west virginia )?house of delegates(?: (?:delegate )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) delegate district`,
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
      '(?:justice of the )?(?:west virginia )?supreme court of appeals(?: of west virginia)?(?: justice)?',
    ),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'justice of the supreme court of appeals of west virginia',
    ),
  },
  {
    id: 'intermediate-court',
    test: rx(
      '(?:judge of the )?(?:west virginia )?intermediate court of appeals(?: of west virginia)?(?: judge)?',
    ),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'judge of the intermediate court of appeals of west virginia',
    ),
  },
  {
    id: 'circuit-court',
    test: rx(
      String.raw`(?:judge of the )?circuit(?: court)? judge(?: (?:judicial )?(?:circuit|district) (?<n>\d{1,2})| (?<ord>[a-z0-9-]+) (?:judicial )?(?:circuit|district))?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const circuit = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (circuit === null || circuit < 1 || circuit > 30) return null;
      const key = `county_union:WV:court-circuit-${String(circuit)}`;
      const ordWord = NUM_TO_ORDINAL[circuit];
      const expected =
        ordWord !== undefined ? `judge of the circuit court, ${ordWord} judicial circuit` : '';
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
    id: 'family-court',
    test: rx(
      String.raw`family court judge(?: (?:family court )?(?:circuit|district) (?<n>\d{1,2})| (?<ord>[a-z0-9-]+) (?:family court )?(?:circuit|district))?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const circuit = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (circuit === null || circuit < 1 || circuit > 27) return null;
      const key = `county_union:WV:court-family-${String(circuit)}`;
      const ordWord = NUM_TO_ORDINAL[circuit];
      const expected =
        ordWord !== undefined ? `family court judge, ${ordWord} family court circuit` : '';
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
    id: 'magistrate',
    test: rx(String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?magistrate`),
    resolve: (m, row, parse) => {
      const county = wvCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const wanted = `${normaliseOfficeText(county.name)} magistrate`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'trial-judge' &&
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
      String.raw`(?:(?<role0>commissioner of the county commission|member of county commission|clerk of the county commission|clerk of the circuit court|county commission member|county commissioner|county commission|prosecuting attorney|surveyor of lands|circuit clerk|county clerk|commissioner|commission|sheriff|assessor|surveyor|clerk)|(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>commissioner of the county commission|member of county commission|clerk of the county commission|clerk of the circuit court|county commission member|county commissioner|county commission|prosecuting attorney|surveyor of lands|circuit clerk|county clerk|commissioner|commission|sheriff|assessor|surveyor|clerk))`,
    ),
    resolve: (m, row, parse) => {
      const roleKey = m.groups?.['role0'] || m.groups?.['role'] || '';
      const county = wvCounty(m.groups?.['county'] ?? '', row, parse);
      const role = COUNTY_ROLES[roleKey];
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
    id: 'school-board',
    test: rx(String.raw`(?:(?<school>[a-z .'-]+?) )?(?:county )?board of education(?: member)?`),
    resolve: (m, row, parse) => {
      const school = wvSchoolDistrict(m.groups?.['school'] ?? '', row, parse);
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
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>(?!(?:city|town|village) (?!of ))[a-z .'-]+?) )?(?:city |town |village )?mayor(?: (?:city|town|village) of (?<city2>[a-z .'-]+)| (?<city3>(?!(?:city|town|village) of )[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = wvCity(
        m.groups?.['city2'] || m.groups?.['city3'] || m.groups?.['city1'] || '',
        row,
        parse,
      );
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
    id: 'city-recorder',
    test: rx(
      String.raw`(?:(?<city1>(?!(?:city|town|village) (?!of ))[a-z .'-]+?) )?(?:city |town |village )?recorder(?: (?:city|town|village) of (?<city2>[a-z .'-]+)| (?<city3>(?!(?:city|town|village) of )[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = wvCity(
        m.groups?.['city2'] || m.groups?.['city3'] || m.groups?.['city1'] || '',
        row,
        parse,
      );
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title).includes('recorder'),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-treasurer',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:city |town )?treasurer(?: (?:city|town|village) of (?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = wvCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title).includes('treasurer'),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-municipal-judge',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:city |town )?municipal judge(?: (?:city|town|village) of (?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = wvCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'trial-judge',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-council-ward',
    test: rx(
      String.raw`(?:(?<city1>(?!(?:city|town|village) )[a-z .'-]+?) )?(?:city |town |village |common )?council(?:m[ae]n|members?|persons?| members?| persons?)?(?: (?:ward|dist(?:rict)?)\.? (?:no\.? )?(?<ward>\d{1,2})| (?<wardOrd>\d{1,2})(?:st|nd|rd|th) ward)(?: (?:city|town|village) of (?<city2>[a-z .'-]+)| (?<city3>(?!(?:city|town|village) of )[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = wvCity(
        m.groups?.['city2'] || m.groups?.['city3'] || m.groups?.['city1'] || '',
        row,
        parse,
      );
      const ward = parseOrdOrNum(m.groups?.['ward'] || m.groups?.['wardOrd'] || '');
      if (city === null || ward === null) return null;
      const wardSuffix = `ward ${String(ward)}`;
      const councilOffices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      const specificWard = pickOne(
        councilOffices.filter((office) => normaliseOfficeText(office.title).endsWith(wardSuffix)),
        row,
        parse,
      );
      if (specificWard !== null) return specificWard;
      // When the municipality models a single whole-council office without separate ward offices,
      // route non-unexpired ward contests to that council office so history.ts can combine distinct wards.
      if (/\bunexp/iu.test(row.office_text)) return null;
      return pickOne(councilOffices, row, parse);
    },
  },
  {
    id: 'city-council-at-large',
    test: rx(
      String.raw`(?:(?<city1>(?!(?:city|town|village) )[a-z .'-]+?) )?(?:city |town |village |common )?council(?:m[ae]n|members?|persons?| members?| persons?)? at[- ]large(?: (?:city|town|village) of (?<city2>[a-z .'-]+)| (?<city3>(?!(?:city|town|village) of )[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = wvCity(
        m.groups?.['city2'] || m.groups?.['city3'] || m.groups?.['city1'] || '',
        row,
        parse,
      );
      if (city === null) return null;
      const councilOffices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      const explicitAtLarge = pickOne(
        councilOffices.filter((office) =>
          /\bat[- ]large\b/u.test(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
      return explicitAtLarge ?? pickOne(councilOffices, row, parse);
    },
  },
  {
    id: 'city-council-plain',
    test: rx(
      String.raw`(?:(?<city1>(?!(?:city|town|village|common) )[a-z .'-]+?) )?(?:(?:city|town|village|common) )?council(?:m[ae]n|members?|persons?| members?| persons?)?(?: (?:city|town|village) of (?<city2>[a-z .'-]+)| (?<city3>(?!(?:city|town|village) of )[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      if (/\bunexp/iu.test(row.office_text)) return null;
      const city = wvCity(
        m.groups?.['city2'] || m.groups?.['city3'] || m.groups?.['city1'] || '',
        row,
        parse,
      );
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
  {
    id: 'conservation-supervisor',
    test: rx(
      String.raw`(?:(?<county1>[a-z .'-]+?) county )?conservation district supervisors?(?: (?<county2>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const base = countyBase(
        m.groups?.['county1'] || m.groups?.['county2'] || row.jurisdiction_text || '',
      );
      if (base === '') return null;
      const tail = `supervisors, ${base} county`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'soil-water-conservation-board' &&
            normaliseOfficeText(office.title).endsWith(tail),
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'WV') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of WV_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
