// Montana results contest map: federal, statewide, PSC, legislative, Supreme Court and District
// Court judges, county row officers, Butte-Silver Bow consolidated government, and municipal/school
// contests matched against data/templates/mt/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:MT';
const STATE_FIPS = '30';

export type MtResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|constitutional initiative|constitutional amendment|ballot (?:measure|question|issue)|initiative|referendum|lr-\d|ci-\d|recall|precinct committee)\b/u;

const MT_RETENTION_UNWRAP =
  /^shall (?:chief justice|justice|judge) .+? of the (?<office>.+?)(?: of the state of montana)? be retained(?: in office(?: for another term)?)?\??$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib|grn)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib|grn)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|lib|grn|d|r|l|g|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:\((?:(?:\d+[- ]year )?(?:unexpired|partial|short|full) term|\d+[- ]year term|special(?: election)?|to fill (?:a )?vacancy)\)|(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|(?:\d+[- ]year )?(?:unexpired|partial|short|full) term|\d+[- ]year term|unexpired|to fill (?:a )?vacancy)))+$/u;

function cleanHeading(raw: string): string {
  const normalized = normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  const unwrapped = MT_RETENTION_UNWRAP.exec(normalized)?.groups?.['office']?.trim() ?? normalized;
  return unwrapped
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

function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${String(n)}th`;
  const suffix = ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${String(n)}${suffix}`;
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
    /^(?:(?:congressional |senate |house |commissioner |judicial |psc )?(?:district|dist|no\.?|#|seat) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function mtCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const fromRow = countyBase(row.jurisdiction_text ?? '');
  if (fromNamed !== '' && fromRow !== '' && fromNamed !== fromRow) {
    return null;
  }
  const wanted = fromNamed !== '' ? fromNamed : fromRow;
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/**
 * Resolves either an ordinary Montana county or one of Montana's two consolidated city-county
 * governments (`Butte-Silver Bow` for Silver Bow County, `Anaconda-Deer Lodge County` for Deer
 * Lodge County).
 */
function mtCountyOrConsolidated(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const fromRow = countyBase(row.jurisdiction_text ?? '');
  if (fromNamed !== '' && fromRow !== '' && fromNamed !== fromRow) {
    return null;
  }
  const ordinary = mtCounty(named, row, parse);
  if (ordinary !== null) return ordinary;
  const wanted = fromNamed !== '' ? fromNamed : fromRow;
  if (wanted === 'silver bow' || wanted === 'butte-silver bow') {
    const found = parse.jurisdictions.filter(
      (unit) => normaliseOfficeText(unit.name) === 'butte-silver bow',
    );
    return found.length === 1 ? (found[0] ?? null) : null;
  }
  if (wanted === 'deer lodge' || wanted === 'anaconda-deer lodge') {
    const found = parse.jurisdictions.filter(
      (unit) => countyBase(unit.name) === 'anaconda-deer lodge',
    );
    return found.length === 1 ? (found[0] ?? null) : null;
  }
  return null;
}

function mtCity(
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

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  'board of county commissioners': {
    type: 'county-commission',
    suffix: 'board of county commissioners',
  },
  commissioner: { type: 'county-commission', suffix: 'board of county commissioners' },
  'county attorney': { type: 'district-attorney', suffix: 'county attorney' },
  attorney: { type: 'district-attorney', suffix: 'county attorney' },
  'clerk of the district court': {
    type: 'county-row-other',
    suffix: 'clerk of the district court',
  },
  'clerk of district court': { type: 'county-row-other', suffix: 'clerk of the district court' },
  'clerk of court': { type: 'county-row-other', suffix: 'clerk of the district court' },
  'district court clerk': { type: 'county-row-other', suffix: 'clerk of the district court' },
  'clerk and recorder': { type: 'county-clerk', suffix: 'clerk and recorder' },
  'clerk & recorder': { type: 'county-clerk', suffix: 'clerk and recorder' },
  'clerk/recorder': { type: 'county-clerk', suffix: 'clerk and recorder' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  'sheriff/coroner': { type: 'sheriff', suffix: 'sheriff' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  auditor: { type: 'county-row-other', suffix: 'auditor' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  'public administrator': { type: 'county-row-other', suffix: 'public administrator' },
  'superintendent of schools': {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
  'superintendent of school': {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
  'supt of schools': {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
  'supt. of schools': {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
  'supt of school': {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
  'supt. of school': {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
  superintendent: {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
  supt: {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
  'supt.': {
    type: 'school-superintendent',
    suffix: 'superintendent of schools',
  },
};

export const MT_RESULTS_CONTEST_RULES: readonly MtResultsContestRule[] = [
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
      return tigerSeat('us-house', 'cd', 2, 2)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:montana )?governor(?: (?:and|&) (?:lt\\.?|lieutenant) governor)?(?: of montana)?'),
    resolve: statewideByTitle('governor', 'governor of montana'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:montana )?secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'montana secretary of state'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:montana )?attorney general(?: of montana)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of montana'),
  },
  {
    id: 'state-auditor',
    test: rx('(?:montana )?state auditor'),
    resolve: statewideByTitle('statewide-executive-other', 'montana state auditor'),
  },
  {
    id: 'superintendent-public-instruction',
    test: rx('(?:montana )?(?:state )?superintendent of public instruction'),
    resolve: statewideByTitle('state-education-board', 'superintendent of public instruction'),
  },
  {
    id: 'clerk-supreme-court',
    test: rx('clerk of (?:the )?(?:montana )?supreme court'),
    resolve: statewideByTitle('statewide-executive-other', 'clerk of the montana supreme court'),
  },
  {
    id: 'psc',
    test: rx(String.raw`(?:montana )?public service commission(?:er)?(?: district (?<n>[1-5]))?`),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 5) return null;
      return statewideByTitle(
        'utility-commission',
        `montana public service commissioner, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:montana )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 50)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:montana )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 100)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court-chief',
    test: rx('(?:(?:montana )?supreme court )?chief justice(?: of the montana supreme court)?'),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'chief justice of the montana supreme court',
    ),
  },
  {
    id: 'supreme-court-justice',
    test: rx(String.raw`(?:montana )?supreme court justice(?: (?:no\.?|#|seat) ?(?<n>[1-6]))?`),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 6) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `montana supreme court justice no. ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'district-court-judge',
    test: rx(
      String.raw`(?:montana )?district court judge(?: (?:judicial )?district (?<d1>\d{1,2})| (?<d2>\d{1,2})(?:st|nd|rd|th) judicial district)(?: (?:department|dept\.?) (?<dept>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const distRaw = m.groups?.['d1'] || m.groups?.['d2'] || '';
      const dist = Number(distRaw);
      if (!Number.isSafeInteger(dist) || dist < 1 || dist > 22) return null;
      const dept = m.groups?.['dept'] ? Number(m.groups['dept']) : 1;
      if (!Number.isSafeInteger(dept) || dept < 1 || dept > 10) return null;
      const wanted = `montana district court judge, ${ordinal(dist)} judicial district, department ${String(dept)}`;
      return statewideByTitle('trial-judge', wanted)(m, row, parse);
    },
  },
  {
    id: 'butte-silver-bow',
    test: rx(
      String.raw`(?:(?<bsb>butte[- ]silver bow) )?(?<role>chief executive|council of commissioners|commissioner)(?: (?:district|dist\.?) (?:# ?|no\.? )?(?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const fromPlace = countyBase(row.jurisdiction_text ?? '');
      const isBsbPlace = fromPlace === 'silver bow' || fromPlace === 'butte-silver bow';
      if (!m.groups?.['bsb'] && !isBsbPlace) return null;
      const bsb = parse.jurisdictions.find(
        (unit) => normaliseOfficeText(unit.name) === 'butte-silver bow',
      );
      if (bsb === undefined) return null;
      if (m.groups?.['role'] === 'chief executive') {
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === bsb.key &&
              office.officeTypeId === 'county-executive',
          ),
          row,
          parse,
        );
      }
      const n = readNumber(m, row);
      if (n === null || n > 12) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === bsb.key &&
            office.officeTypeId === 'county-commission' &&
            (office.districtKey.endsWith(`district-${String(n)}`) ||
              normaliseOfficeText(office.title).endsWith(`district ${String(n)}`)),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commissioner',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?:board of county commissioners|commissioner)(?: (?:(?:commissioner )?(?:district|dist\.?) (?:# ?|no\.? )?(?:\d{1,2}|[ivx]{1,4}|[a-z]+(?: [a-z]+)?)|# ?\d{1,2}|[ivx]{1,3}|west end|east end|north end|south end|north|south|east|west|central))?`,
    ),
    resolve: (m, row, parse) => {
      const county = mtCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const wanted = `${normaliseOfficeText(county.name)} board of county commissioners`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'justice-of-the-peace',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?justice of the peace(?: (?:dept\.?|department|court|district|dist\.?)? ?(?:# ?|no\.? )?(?<dept>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const county = mtCountyOrConsolidated(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const dept = m.groups?.['dept'] ? Number(m.groups['dept']) : null;
      const candidates = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'trial-judge' &&
          normaliseOfficeText(office.title).includes('justice of the peace'),
      );
      if (dept !== null) {
        const deptMatch = candidates.filter((office) =>
          new RegExp(`(?:dept\\.?|department|court|district)\\s*#?0*${String(dept)}$`, 'u').test(
            normaliseOfficeText(office.title),
          ),
        );
        if (deptMatch.length === 1 && deptMatch[0] !== undefined) return deptMatch[0].slug;
        if (
          candidates.some((office) =>
            /(?:dept\.?|department|court|district)\s*#?\d+$/u.test(
              normaliseOfficeText(office.title),
            ),
          )
        ) {
          return null;
        }
      }
      const wanted = `${normaliseOfficeText(county.name)} justice of the peace`;
      const exact = candidates.filter((office) => normaliseOfficeText(office.title) === wanted);
      return pickOne(exact.length > 0 ? exact : candidates, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?<role>board of county commissioners|commissioner|county attorney|attorney|clerk of (?:the )?(?:district )?court|district court clerk|clerk (?:and|&|\/) recorder|sheriff(?:/coroner)?|treasurer|auditor|surveyor|assessor|coroner|public administrator|superintendent of schools?|supt\.? of schools?|superintendent|supt\.?)`,
    ),
    resolve: (m, row, parse) => {
      const county = mtCounty(m.groups?.['county'] ?? '', row, parse);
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
    test: rx(String.raw`(?:(?<city1>[a-z .]+?) )?mayor(?: (?:city|town) of (?<city2>[a-z .]+))?`),
    resolve: (m, row, parse) => {
      const city = mtCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
  if (parse.state !== 'MT') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of MT_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
