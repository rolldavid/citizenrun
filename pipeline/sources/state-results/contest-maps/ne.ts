// Nebraska results contest map: federal, statewide, unicameral Legislature, PSC, University of
// Nebraska Board of Regents, State Board of Education, Learning Community, county boards, row
// officers, weed boards, municipal councils, village boards, township boards, school boards,
// educational service units, community colleges, natural resources districts, public power
// districts, utilities, transit, and airport authorities matched against data/templates/ne/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:NE';
const STATE_FIPS = '31';

export type NeResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|initiative measure|referendum measure|proposed amendment|constitutional amendment|ballot (?:measure|question)|recall|retain(?:ed|ing)?|retention|shall .+ be retained|dissolve|abolish|bond issue|school bond|sales tax|levy override|keno|lottery)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|legal marijuana now|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|lib|d|r|l|np)\))+$/u;
const VOTE_FOR_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*\(?\s*vote for (?:\d+|one|two|three|four|five|six|seven)\s*\)?)+$/u;
const BARE_VILLAGE_VOTE_FOR = /\bvote for (?:up to )?(?:2|3|two|three)\b/iu;
const TRAILING_CONTEST_NUMBER = /\b\d+[a-z]?$/u;
const NON_VILLAGE_BARE_KEYWORD =
  /\b(?:county|city|township|twp|school|schools|district|dist|ward|precinct|nrd|ppd|esu|airport|hospital|fire|sanitary|reclamation|transit|utilities|utility|weed|senator|representative|governor|legislature|regent|commissioner|supervisor|sheriff|clerk|treasurer|attorney|assessor|surveyor|engineer|defender|mayor|council|judge|justice)\b/iu;
const TWO_YEAR_TERM = /\b(?:2[- ]?year|two[- ]?year)\s+term\b/u;
const TERM_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:\(?\s*(?:special(?: election)?|unexpired(?: term)?|to fill (?:a )?vacancy|short term|full term|(?:2|4|6|two|four|six)[- ]?(?:year(?:s)?|yr)(?: term)?)\s*\)?))+$/u;

const NE_NRD_ABBREVS: Readonly<Record<string, string>> = Object.freeze({
  cp: 'central platte',
  lb: 'little blue',
  lbb: 'lower big blue',
  lc: 'lewis and clark',
  le: 'lower elkhorn',
  ll: 'lower loup',
  ln: 'lower niobrara',
  lpn: 'lower platte north',
  lps: 'lower platte south',
  lr: 'lower republican',
  mn: 'middle niobrara',
  mr: 'middle republican',
  np: 'north platte',
  pmr: 'papio missouri river',
  sp: 'south platte',
  tb: 'tri basin',
  tp: 'twin platte',
  ubb: 'upper big blue',
  ue: 'upper elkhorn',
  ul: 'upper loup',
  unw: 'upper niobrara white',
  ur: 'upper republican',
});

const WARD_WORD_NUMBERS: Readonly<Record<string, string>> = Object.freeze({
  i: '1',
  ii: '2',
  iii: '3',
  iv: '4',
  v: '5',
  vi: '6',
  vii: '7',
  viii: '8',
  one: '1',
  two: '2',
  three: '3',
  four: '4',
  five: '5',
  six: '6',
  seven: '7',
  eight: '8',
  nine: '9',
  ten: '10',
  eleven: '11',
  twelve: '12',
});

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/^no\.?\s+\d+\s+(?=[a-z])/u, '')
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\blt\.?\s+/gu, 'lieutenant ')
    .replace(/\bsec\.?\s+of\s+state\b/gu, 'secretary of state')
    .replace(/\bno\.?\s+(?=\d)/gu, '')
    .replace(/\b(district|ward)\s*#\s*(\d+)/gu, '$1 $2')
    .replace(/\b(?:distr?\.?)(?=\s+\d|\s*$)/gu, 'district')
    .replace(/\bsubdist\.?(?=\s+\d|\s*$)/gu, 'subdistrict')
    .replace(/\bsubdiv\.?(?=\s+\d|\s*$)/gu, 'subdivision')
    .replace(/\bsubdiv\b/gu, 'subdivision')
    .replace(
      /\bco\.?\s+(?=(?:comm|supr|supv|clerk|treasurer|sheriff|attorney|assessor|surveyor|engineer|reg|register|public defender|weed|board))/gu,
      'county ',
    )
    .replace(/\bcomm\.?(?=[-\s]+district|\b)/gu, 'commissioner')
    .replace(/\b(?:suprv|supv|supr)\.?\b/gu, 'supervisor')
    .replace(/\breg\.?\s+of\s+deeds\b/gu, 'register of deeds')
    .replace(/\bvlg\.?\b|\bvill\.?\b/gu, 'village')
    .replace(/\btwp\.?\b/gu, 'township')
    .replace(/\bbd\.?\b/gu, 'board')
    .replace(/\bwd\.?\b/gu, 'ward')
    .replace(/\bat[- ]lg\.?\b/gu, 'at large')
    .replace(/\bsch\.?\s+(?=(?:board|district|dist))/gu, 'school ')
    .replace(/\bboe\b/gu, 'board of education')
    .replace(/\bsd(\d+)\b/gu, 'school district $1')
    .replace(/\bsd\b/gu, 'school district')
    .replace(
      /\b(central|metro(?:politan)?|mid[- ]?plains|northeast|southeast|western(?: nebraska)?)\s+cc\b/gu,
      '$1 community college',
    )
    .replace(
      /\bward\s+(\d+|i{1,3}|iv|vi{0,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+cc$/u,
      'city council ward $1',
    )
    .replace(
      /\bward\s+(i{1,3}|iv|vi{0,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gu,
      (_, token: string) => `ward ${WARD_WORD_NUMBERS[token] ?? token}`,
    )
    .replace(
      /^(cp|lb|lbb|lc|le|ll|ln|lpn|lps|lr|mn|mr|np|pmr|sp|tb|tp|ubb|ue|ul|unw|ur)\s+nrd\b/u,
      (_, code: string) => `${NE_NRD_ABBREVS[code] ?? code} natural resources district`,
    )
    .replace(/([a-z0-9])-(?=(?:district|subdistrict|subdivision|ward|at large)\b)/gu, '$1 ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/^for\s+/u, '')
    .replace(/^member(?:s)? of\s+(?=.+\b(?:village|township)\b)/u, '')
    .replace(/\s+for\s+(board\b)/gu, ' $1')
    .replace(PARTY_PREFIX, '')
    .replace(VOTE_FOR_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(TERM_TAIL, '')
    .replace(VOTE_FOR_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .replace(/\s+/gu, ' ')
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
  const norm = normaliseOfficeText(row.district_text)
    .replace(/\bno\.?\s+(?=\d)/gu, '')
    .trim();
  const parsed =
    /^(?:(?:congressional |legislative |election |sub)?(?:district|dist|division|council|ward|area|zone|seat) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function stripPlaceDots(name: string): string {
  return normaliseOfficeText(name).replace(/\bst\.\s+/gu, 'st ');
}

function neCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = stripPlaceDots(raw)
    .replace(/^city of /u, '')
    .replace(/ city$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(stripPlaceDots(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function neVillage(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  options?: { readonly requireCountyMatch?: boolean },
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = stripPlaceDots(raw)
    .replace(/^village of /u, '')
    .replace(/^village /u, '')
    .replace(/ village$/u, '')
    .replace(/ v$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} village`]);
  let found = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'city' &&
      stripPlaceDots(unit.name).endsWith(' village') &&
      names.has(stripPlaceDots(unit.name)),
  );
  if (found.length === 0) return null;
  const county = neCounty('', row, parse);
  if (county !== null) {
    const inCounty = found.filter((unit) => unit.parentKey === county.key);
    if (inCounty.length > 0) {
      found = inCounty;
    } else if (
      options?.requireCountyMatch === true &&
      found.some((unit) => unit.parentKey !== null)
    ) {
      return null;
    }
  }
  return found.length === 1 ? (found[0] ?? null) : null;
}

function neTownship(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^township of /u, '')
    .replace(/ township$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} township`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'township' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function cleanDistrictKey(value: string): string {
  return normaliseOfficeText(value)
    .replace(/\bnrd\b/gu, 'natural resources district')
    .replace(/\bppd\b/gu, 'public power district')
    .replace(/\b(?:board of (?:directors|trustees|governors)|board)\b/gu, '')
    .replace(/[-/&]+/gu, ' ')
    .replace(/\band\b/gu, ' ')
    .replace(/\bcounty\b/gu, ' ')
    .replace(/\brural\b/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function neSpecialDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  officeTypeId: string,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const exactNorm = normaliseOfficeText(raw).replace(/[-]+/gu, ' ').replace(/\s+/gu, ' ').trim();
  const looseNorm = cleanDistrictKey(raw);
  if (looseNorm === '') return null;

  const eligibleKeys = new Set(
    parse.offices
      .filter((office) => !office.placeholder && office.officeTypeId === officeTypeId)
      .map((office) => office.jurisdictionKey),
  );
  const candidates = parse.jurisdictions.filter((unit) => eligibleKeys.has(unit.key));
  const exact = candidates.filter(
    (unit) =>
      normaliseOfficeText(unit.name).replace(/[-]+/gu, ' ').replace(/\s+/gu, ' ').trim() ===
      exactNorm,
  );
  if (exact.length === 1) return exact[0] ?? null;
  const loose = candidates.filter((unit) => cleanDistrictKey(unit.name) === looseNorm);
  return loose.length === 1 ? (loose[0] ?? null) : null;
}

function neEsu(num: number, parse: ParseContext): ContestJurisdiction | null {
  const rxEsu = new RegExp(`^(?:educational serv(?:ice)? unit|esu)(?: no)? 0*${String(num)}$`, 'u');
  const found = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'school_district' &&
      rxEsu.test(normaliseOfficeText(unit.name).replace(/\bno\.?\s+/gu, 'no ')),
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
    const base = normaliseOfficeText(value)
      .replace(/[-/]+/gu, ' ')
      .replace(
        /\b(?:public schools?|consolidated schools?|community schools?|schools?|school district|community college(?: area)?)\b/gu,
        '',
      )
      .replace(/\s+/gu, ' ')
      .trim();
    return base === 'western' ? 'western nebraska' : base;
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
  'district court clerk': { type: 'county-row-other', suffix: 'clerk of the district court' },
  cdc: { type: 'county-row-other', suffix: 'clerk of the district court' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  engineer: { type: 'county-row-other', suffix: 'engineer' },
  'public defender': { type: 'county-row-other', suffix: 'public defender' },
};

export const NE_RESULTS_CONTEST_RULES: readonly NeResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative in congress|congress)(?: (?:congressional )?district 0*(?<n>[1-3]))?|(?<ord>[1-3])(?:st|nd|rd) congressional district(?: representative)?|congressional district 0*(?<n2>[1-3])`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || m.groups?.['n2'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 3)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx(
      '(?:nebraska )?governor(?:(?: (?:and|&))? |/)?lieutenant governor(?: of nebraska)?|(?:nebraska )?governor(?: of nebraska)?',
    ),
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
    test: rx('(?:nebraska )?(?:auditor of public accounts|state auditor)'),
    resolve: statewideByTitle('statewide-executive-other', 'nebraska auditor of public accounts'),
  },
  {
    id: 'legislature',
    test: rx(
      String.raw`(?:member of the legislature|state senat(?:or|e)|legislature)(?: (?:legislative )?(?:district|dist) 0*(?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) legislative district`,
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
    test: rx(String.raw`public service commission(?:er)?(?: district 0*(?<n>[1-5]))?`),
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
      String.raw`(?:university of nebraska board of regents|board of regents(?: university of nebraska)?|regent(?: of the university of nebraska)?)(?: district 0*(?<n>[1-8]))?`,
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
    test: rx(String.raw`(?:member of the )?state board of education(?: district 0*(?<n>[1-8]))?`),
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
    id: 'learning-community',
    test: rx(
      String.raw`(?:learning community of douglas (?:and|&) sarpy counties|douglas[- ]sarpy learning community)(?: coordinating council)?(?: subcouncil(?: district)? 0*(?<n>[1-6]))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 6) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'school-board' &&
            normaliseOfficeText(office.title).includes('learning community') &&
            seatMatches(office, STATE_KEY, 'subcouncil', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-weed-board',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?weed(?: control| district)?(?: authority)?(?: board)?(?: (?:rural|urban|city(?:/| or )village))?(?: member)?`,
    ),
    resolve: (m, row, parse) => {
      const county = neCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-row-other' &&
            normaliseOfficeText(office.title).includes('weed'),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-board',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?:board of (?:commissioners|supervisors)|commissioner|supervisor)(?: district 0*(?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = neCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        if (n > 7) return null;
        return pickOne(
          seats.filter((office) => seatMatches(office, county.key, 'district', n)),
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
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?:county )?(?<role0>clerk of (?:the )?district court|district court clerk|assessor(?:\s*\/\s*|\s+)register of deeds|register of deeds|public defender|county attorney|clerk|treasurer|sheriff|attorney|assessor|surveyor|engineer|cdc)|(?<county>[a-z .]+?) (?:county )?(?<role1>clerk of (?:the )?district court|district court clerk|assessor(?:\s*\/\s*|\s+)register of deeds|register of deeds|public defender|county attorney|clerk|treasurer|sheriff|attorney|assessor|surveyor|engineer|cdc))`,
    ),
    resolve: (m, row, parse) => {
      const county = neCounty(m.groups?.['county'] ?? '', row, parse);
      const rawRole = (m.groups?.['role0'] || m.groups?.['role1'] || '')
        .replace(/\s*\/\s*/u, ' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (county === null) return null;
      const roleKeys =
        rawRole === 'assessor register of deeds' ? ['assessor', 'register of deeds'] : [rawRole];
      for (const key of roleKeys) {
        const role = COUNTY_ROLES[key];
        if (role === undefined) continue;
        const wanted = `${normaliseOfficeText(county.name)} ${role.suffix}`;
        const hit = pickOne(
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
        if (hit !== null) return hit;
      }
      return null;
    },
  },
  {
    id: 'village-board',
    test: rx(
      String.raw`(?:village of (?<v1>[a-z .'-]+?)(?: (?:village )?(?:board of trustees|village board|board(?: members?)?|trustees?))?|village (?<v4>(?!board\b|of\b|trustees?\b)[a-z .'-]+?)(?: (?:board of trustees|village board|board(?: members?)?|trustees?))?|(?<v2>[a-z .'-]+?) village(?: (?:board of trustees|board(?: members?)?|trustees?))?|(?<v5>[a-z .'-]+?) v(?: (?:board of trustees|village board|board(?: members?)?|trustees?))?|village board of trustees(?: (?:village of |village )?(?<v3>[a-z .'-]+))?|board of trustees(?: (?:of )?(?:the )?(?:village of |village )?(?<v6>[a-z .'-]+?)(?: village| v)?))`,
    ),
    resolve: (m, row, parse) => {
      const candidate =
        m.groups?.['v1'] ||
        m.groups?.['v4'] ||
        m.groups?.['v2'] ||
        m.groups?.['v5'] ||
        m.groups?.['v3'] ||
        m.groups?.['v6'] ||
        '';
      if (candidate === '' || TRAILING_CONTEST_NUMBER.test(candidate.trim())) return null;
      const village = neVillage(candidate, row, parse);
      if (village === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === village.key &&
            office.officeTypeId === 'city-council',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'township-board',
    test: rx(
      String.raw`(?:(?<t1>[a-z .'-]+?) township(?: (?:board(?: of (?:trustees|supervisors))?(?: members?)?|officers?|trustees?))?|township (?:board|officers?)(?: (?:of )?(?<t2>[a-z .'-]+))?)`,
    ),
    resolve: (m, row, parse) => {
      const township = neTownship(m.groups?.['t1'] || m.groups?.['t2'] || '', row, parse);
      if (township === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === township.key &&
            office.officeTypeId === 'township-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-mayor',
    test: rx(String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: (?:city of )?(?<city2>[a-z .'-]+))?`),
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
      String.raw`(?:(?:city of )?(?<city1>[a-z .'-]+?) )?(?:city )?council(?: member|man|woman|person)?(?: (?<atlarge>at[- ]large)| (?<kind>district|ward) 0*(?<n>[1-9]\d?))?(?: (?:city of )?(?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = neCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (seats.length === 0) return null;
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return pickOne(
          seats.filter((office) => normaliseOfficeText(office.title).endsWith('at large')),
          row,
          parse,
        );
      }
      const n = readNumber(m, row);
      if (n !== null) {
        if (n > 12) return null;
        const kind = m.groups?.['kind'] === 'ward' ? 'ward' : 'district';
        const byKind = seats.filter(
          (office) =>
            seatMatches(office, city.key, kind, n) ||
            seatMatches(office, city.key, kind === 'ward' ? 'district' : 'ward', n),
        );
        return resolveBoardSeat({
          offices: seats,
          matched: byKind,
          seat: { kind, value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(
        seats.filter((office) => !/,\s*(?:district|ward)\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'natural-resources-district',
    test: rx(
      String.raw`(?:director )?(?<name>[a-z0-9 .&'-]+? (?:natural resources district|nrd))(?: board(?: of directors)?)?(?: (?<atlarge>at[- ]large)| (?:subdistrict|district) 0*(?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const unit = neSpecialDistrict(
        m.groups?.['name'] ?? '',
        row,
        parse,
        'soil-water-conservation-board',
      );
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
      if (n !== null) {
        const sub = seats.filter(
          (office) =>
            seatMatches(office, unit.key, 'subdistrict', n) ||
            seatMatches(office, unit.key, 'district', n),
        );
        if (sub.length > 0) return pickOne(sub, row, parse);
      }
      return pickOne(
        seats.filter(
          (office) =>
            !/,\s*(?:subdistrict|district)\s+\d+/iu.test(office.title) &&
            !normaliseOfficeText(office.title).endsWith('at large'),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'metropolitan-utilities-district',
    test: rx(
      String.raw`(?:director )?(?:omaha )?metropolitan utilities district(?: of omaha)?(?: board(?: of directors)?)?(?: (?:subdivision|district) 0*(?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const n = readNumber(m, row);
      if (n === null || n > 7) return null;
      const unit = neSpecialDistrict(
        'Omaha Metropolitan Utilities District',
        row,
        parse,
        'water-district-board',
      );
      if (unit === null) return null;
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
    id: 'public-power-district',
    test: rx(
      String.raw`(?:director )?(?<name>[a-z0-9 .&'-]+? (?:public power(?: (?:and|&) irrigation)? district|ppd))(?: board(?: of directors)?)?(?: (?<atlarge>at[- ]large)| (?:subdivision|subdistrict|district) 0*(?<n>\d{1,2})| (?<named>[a-z .'-]+ subdivision))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const unit = neSpecialDistrict(m.groups?.['name'] ?? '', row, parse, 'public-power-board');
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
        const byNamed = seats.filter((office) => seatMatchesLabel(office, unit.key, namedSub));
        if (byNamed.length > 0) return pickOne(byNamed, row, parse);
      }
      const n = readNumber(m, row);
      if (n !== null) {
        const sub = seats.filter(
          (office) =>
            seatMatches(office, unit.key, 'subdivision', n) ||
            seatMatches(office, unit.key, 'subdistrict', n) ||
            seatMatches(office, unit.key, 'district', n),
        );
        if (sub.length > 0) return pickOne(sub, row, parse);
      }
      return pickOne(
        seats.filter(
          (office) =>
            !/,\s*(?:subdivision|subdistrict|district)\s+\d+/iu.test(office.title) &&
            !normaliseOfficeText(office.title).endsWith('at large') &&
            !/\bsubdivision$/iu.test(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'reclamation-district',
    test: rx(
      String.raw`(?:director )?(?<board>[a-z0-9 .&'-]+? reclamation district)(?: board(?: of directors)?)?(?: subdivision 0*(?<n>[1-3]))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const unit = neSpecialDistrict(m.groups?.['board'] ?? '', row, parse, 'water-district-board');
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
    id: 'transit-authority',
    test: rx(
      String.raw`(?:omaha |regional )?metropolitan transit authority(?: of omaha)?(?: board(?: of directors)?)?(?: district 0*(?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 7) return null;
      const unit = neSpecialDistrict(
        'Omaha Metropolitan Transit Authority',
        row,
        parse,
        'transit-board',
      );
      if (unit === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'transit-board' &&
            seatMatches(office, unit.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'airport-authority',
    test: rx(
      String.raw`(?:(?<name>[a-z0-9 .'-]+?) )?airport authority(?: board(?: of (?:directors|members))?| members?)?`,
    ),
    resolve: (m, row, parse) => {
      const prefix = (m.groups?.['name'] ?? '').trim();
      const candidateName = prefix !== '' ? `${prefix} airport authority` : '';
      const unit = neSpecialDistrict(candidateName, row, parse, 'special-district-other');
      if (unit === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'special-district-other' &&
            normaliseOfficeText(office.title).includes('airport authority'),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'educational-service-unit',
    test: rx(
      String.raw`(?:member of )?(?:educational serv(?:ice)? unit|esu)(?: no\.?)? 0*(?<esu>\d{1,2})(?: board(?: of (?:directors|education))?)?(?: (?:election )?district 0*(?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      if (TWO_YEAR_TERM.test(normaliseOfficeText(row.office_text))) return null;
      const esuNum = Number(m.groups?.['esu'] ?? '');
      if (!Number.isSafeInteger(esuNum) || esuNum < 1 || esuNum > 19) return null;
      const unit = neEsu(esuNum, parse);
      if (unit === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'school-board',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        const sub = seats.filter((office) => seatMatches(office, unit.key, 'district', n));
        if (sub.length > 0) return pickOne(sub, row, parse);
      }
      return pickOne(
        seats.filter((office) => !/,\s*district\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'community-college-board',
    test: rx(
      String.raw`(?:member of the board of governors )?(?<school>[a-z0-9 .&'-]+? community college(?: area)?)(?: board of governors)?(?: (?<atlarge>at[- ]large)| district 0*(?<n>[1-5]))?`,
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
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => normaliseOfficeText(office.title).endsWith('at large')),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const n = readNumber(m, row);
      if (n === null || n > 5) return null;
      return resolveBoardSeat({
        offices: seats,
        matched: seats.filter((office) => seatMatches(office, school.key, 'district', n)),
        seat: { kind: 'district', value: n },
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:board of education (?<s0>[a-z0-9 ./'-]+?)(?: school)?(?: (?:district|ward) 0*(?<n0>\d{1,3}[a-z]?))?|(?:(?<school>[a-z0-9 ./'-]+?) )?(?:board of education|school board|schools board)(?: members?)?(?: (?:district|ward) 0*(?<n>[1-9]\d{0,2}[a-z]?))?|(?<s1>[a-z0-9 ./'-]+?) (?:public schools?|schools?)(?: (?:district|ward) 0*(?<n1>[1-9]\d{0,2}[a-z]?))?|(?<s2>[a-z0-9 ./'-]+?) school district 0*(?<d2>\d{1,3}[a-z]?)(?: (?:district|ward) 0*(?<n2>[1-9]))?)`,
    ),
    resolve: (m, row, parse) => {
      const schoolName =
        m.groups?.['s0'] || m.groups?.['school'] || m.groups?.['s1'] || m.groups?.['s2'] || '';
      const school = neSchool(schoolName, row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const seatGroup =
        m.groups?.['n0'] || m.groups?.['n'] || m.groups?.['n1'] || m.groups?.['n2'] || '';
      const merged =
        seatGroup !== ''
          ? (Object.assign([], m, { groups: { n: seatGroup } }) as RegExpExecArray)
          : m;
      const n = readNumber(merged, row);
      if (n !== null && n <= 12) {
        const sub = seats.filter(
          (office) =>
            seatMatches(office, school.key, 'district', n) ||
            seatMatches(office, school.key, 'ward', n),
        );
        return resolveBoardSeat({
          offices: seats,
          matched: sub,
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(
        seats.filter((office) => !/,\s*(?:district|ward)\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'village-board-bare',
    test: rx(String.raw`(?<bare>[a-z][a-z .'-]{1,40})(?: (?:board of trustees|board|trustees?))?`),
    resolve: (m, row, parse) => {
      const rawOffice = normaliseOfficeText(row.office_text);
      if (!BARE_VILLAGE_VOTE_FOR.test(rawOffice)) return null;
      const bare = (m.groups?.['bare'] ?? '').trim();
      if (bare === '' || /\d/u.test(bare) || NON_VILLAGE_BARE_KEYWORD.test(bare)) return null;
      const beforeVoteFor = rawOffice.replace(/\s*\(?\s*vote for\b.*$/iu, '').trim();
      if (TRAILING_CONTEST_NUMBER.test(beforeVoteFor)) return null;
      const village = neVillage(bare, row, parse, { requireCountyMatch: true });
      if (village === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === village.key &&
            office.officeTypeId === 'city-council',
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
  if (parse.state !== 'NE') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of NE_RESULTS_CONTEST_RULES) {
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
