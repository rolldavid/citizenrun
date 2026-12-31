// Utah results contest map: federal, statewide constitutional offices, State Board of Education
// (Districts 1-15), Legislature, Supreme Court, Court of Appeals, Business and Chancery Court,
// District Courts & Juvenile Courts (1st-8th Judicial Districts), county officers (Commission,
// Executive/Mayor, Attorney/DA, Assessor, Auditor, Clerk, Recorder, Sheriff, Surveyor, Treasurer),
// municipal offices, and school boards matched against data/templates/ut/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:UT';
const STATE_FIPS = '49';

export type UtResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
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
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ORDINAL_WORDS).map(([word, n]) => [n, word]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|constitutional amendment|amendment [a-z]|proposition \d|ballot (?:measure|question)|referendum)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|constitution|united utah|independent american|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|d|r|l|np)\))+$/u;
const NOTE_TAIL =
  /(?:\s*\((?:multi-county|\d+[- ]?(?:year|yr)s?(?:\s+(?:unexpired|short|partial))?(?:\s+term)?|unexpired(?:\s+term)?|short(?:\s+term)?|partial(?:\s+term)?|special(?:\s+election)?|retention)\)|\s*(?:-|\u2013|\u2014)?\s*(?:\d+[- ]?(?:year|yr)s?(?:\s+(?:unexpired|short|partial))?(?:\s+term)?|seat [a-z0-9]+|unexpired(?:\s+term)?|short(?:\s+term)?|partial(?:\s+term)?|special(?: election)?|to fill (?:a |the )?vacancy|retention))+$/u;

const SEAT_TAIL_FROM_RAW =
  /\b(?:(?:municipal\s+|council\s+|school\s+board\s+)?(?<kind>district|dist\.?|ward|precinct|pct\.?|area|seat|position|pos\.?)\s*(?:#|no\.?\s*)?(?<val>[a-z0-9]+)|citywide(?:\s+(?<cw>[a-z0-9]+))?|at[- ]large(?:\s+(?:seat\s+)?(?<al>[a-z0-9]+))?)\b/iu;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s*\/\s*/gu, '/')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(NOTE_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .replace(/\s+county$/u, '')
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
  const norm = raw.trim().toLowerCase();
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
    /^(?:(?:congressional |senate |house |judicial |juvenile court |school board |council )?(?:district|dist|ward) )?([a-z0-9-]+)(?: (?:judicial|juvenile court) district)?$/u.exec(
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

function utCounty(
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

function utCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const cleanedNamed = normaliseOfficeText(named);
  const genericNamed =
    cleanedNamed === '' ||
    cleanedNamed === 'city' ||
    cleanedNamed === 'town' ||
    cleanedNamed === 'municipal';
  const raw = !genericNamed ? named : (row.jurisdiction_text ?? '');
  const rawNorm = normaliseOfficeText(raw)
    .replace(/^(?:the )?(?:city|town|municipality) of /u, '')
    .trim();
  if (rawNorm === '' || /\bcounty$/u.test(rawNorm)) return null;
  // DN-60 guard: Ogden Valley City is distinct from Ogden City; never let either match the other.
  const isOgdenValley =
    /\bogden\s+valley\b/iu.test(rawNorm) || /\bogden\s+valley\b/iu.test(row.office_text);
  if (isOgdenValley) {
    const ovFound = parse.jurisdictions.filter(
      (unit) => unit.kind === 'city' && /\bogden\s+valley\b/iu.test(normaliseOfficeText(unit.name)),
    );
    return ovFound.length === 1 ? (ovFound[0] ?? null) : null;
  }
  const stripped = rawNorm.replace(/ (?:city|town|municipal|municipality)$/u, '').trim();
  const names = new Set([rawNorm, `${rawNorm} city`, `${rawNorm} town`]);
  if (stripped !== '') {
    names.add(stripped);
    names.add(`${stripped} city`);
    names.add(`${stripped} town`);
  }
  const found = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'city' &&
      !/\bogden\s+valley\b/iu.test(normaliseOfficeText(unit.name)) &&
      names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function utSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const rawNorm = normaliseOfficeText(raw)
    .replace(/\b(?:local )?school (?:board|district)\b/gu, '')
    .replace(/\bboard of education\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (rawNorm === '' || /\bcounty$/u.test(rawNorm)) return null;
  const stripped = rawNorm
    .replace(/\b(?:county )?(?:school district|schools|district)\b$/u, '')
    .trim();
  const names = new Set([
    rawNorm,
    `${rawNorm} school district`,
    `${rawNorm} county school district`,
  ]);
  if (stripped !== '') {
    names.add(stripped);
    names.add(`${stripped} school district`);
    names.add(`${stripped} county school district`);
    names.add(`${stripped} city school district`);
  }
  const found = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'school_district') return false;
    const uNorm = normaliseOfficeText(unit.name);
    const uStripped = uNorm
      .replace(/\b(?:county )?school district\b/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    return names.has(uNorm) || uStripped === rawNorm || (stripped !== '' && uStripped === stripped);
  });
  return found.length === 1 ? (found[0] ?? null) : null;
}

function isWholeBodyOffice(office: ContestOffice): boolean {
  if (office.districtKey.startsWith('parent_fallback:')) return false;
  if (office.districtKey.startsWith('ward:')) return false;
  const norm = normaliseOfficeText(office.title);
  return !/\b(?:district|ward|precinct|seat|area|position)\s+[a-z0-9]+$/u.test(norm);
}

function seatMatches(
  office: ContestOffice,
  unitKey: string,
  labels: readonly string[],
  value: string,
): boolean {
  const val = value.toLowerCase();
  const normTitle = normaliseOfficeText(office.title);
  for (const label of labels) {
    const slugLabel = `${label}-${val}`;
    if (
      office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
      office.districtKey.endsWith(`:${slugLabel}`)
    ) {
      return true;
    }
    if (normTitle.endsWith(`, ${label} ${val}`) || normTitle.endsWith(` ${label} ${val}`)) {
      return true;
    }
  }
  return false;
}

function extractSeatSelector(
  m: RegExpExecArray,
  row: AllowedFilingRow,
): { readonly labels: readonly string[]; readonly value: string } | null {
  const directNum = readNumber(m, row);
  if (directNum !== null) {
    return {
      labels: ['district', 'ward', 'seat', 'precinct', 'area', 'position'],
      value: String(directNum),
    };
  }
  const rawMatch = SEAT_TAIL_FROM_RAW.exec(normaliseOfficeText(row.office_text));
  const rawVal = rawMatch?.groups?.['val']?.trim() ?? '';
  if (rawVal !== '') {
    const parsed = parseOrdOrNum(rawVal);
    const val = parsed !== null ? String(parsed) : rawVal.toLowerCase();
    return {
      labels: ['district', 'ward', 'seat', 'precinct', 'area', 'position'],
      value: val,
    };
  }
  if (row.district_text !== null) {
    const norm = normaliseOfficeText(row.district_text);
    const seatMatch =
      /^(?:(?:council |school board |municipal )?(?:district|dist|ward|precinct|pct|area|seat|position|pos) )?([a-z0-9]+)$/u.exec(
        norm,
      );
    const v = seatMatch?.[1];
    if (v !== undefined) {
      const parsed = parseOrdOrNum(v);
      return {
        labels: ['district', 'ward', 'seat', 'precinct', 'area', 'position'],
        value: parsed !== null ? String(parsed) : v.toLowerCase(),
      };
    }
  }
  return null;
}

const COUNTY_ROLES: Readonly<
  Record<
    string,
    { readonly type: string; readonly suffixes: readonly string[]; readonly fallbackType?: string }
  >
> = {
  commission: { type: 'county-commission', suffixes: ['commission'] },
  commissioner: { type: 'county-commission', suffixes: ['commission'] },
  'commissioner/surveyor': { type: 'county-commission', suffixes: ['commission'] },
  'commissioner-surveyor': { type: 'county-commission', suffixes: ['commission'] },
  executive: { type: 'county-executive', suffixes: ['executive', 'executive/surveyor'] },
  'executive/surveyor': { type: 'county-executive', suffixes: ['executive/surveyor', 'executive'] },
  'executive-surveyor': { type: 'county-executive', suffixes: ['executive/surveyor', 'executive'] },
  'county mayor': { type: 'county-executive', suffixes: ['executive'] },
  assessor: { type: 'county-assessor', suffixes: ['assessor'] },
  attorney: { type: 'district-attorney', suffixes: ['attorney'] },
  'county attorney': { type: 'district-attorney', suffixes: ['attorney'] },
  'district attorney': { type: 'district-attorney', suffixes: ['district attorney'] },
  auditor: { type: 'county-row-other', suffixes: ['auditor'] },
  controller: { type: 'county-row-other', suffixes: ['controller', 'auditor'] },
  'county controller': { type: 'county-row-other', suffixes: ['controller', 'auditor'] },
  clerk: { type: 'county-clerk', suffixes: ['clerk', 'clerk/auditor'] },
  'clerk/auditor': { type: 'county-clerk', suffixes: ['clerk/auditor', 'clerk'] },
  'clerk-auditor': { type: 'county-clerk', suffixes: ['clerk/auditor', 'clerk'] },
  'clerk and auditor': { type: 'county-clerk', suffixes: ['clerk/auditor', 'clerk'] },
  'clerk & auditor': { type: 'county-clerk', suffixes: ['clerk/auditor', 'clerk'] },
  recorder: {
    type: 'county-row-other',
    suffixes: ['recorder', 'recorder/surveyor', 'recorder/treasurer'],
  },
  'recorder/surveyor': { type: 'county-row-other', suffixes: ['recorder/surveyor', 'recorder'] },
  'recorder-surveyor': { type: 'county-row-other', suffixes: ['recorder/surveyor', 'recorder'] },
  'recorder and surveyor': {
    type: 'county-row-other',
    suffixes: ['recorder/surveyor', 'recorder'],
  },
  'recorder & surveyor': { type: 'county-row-other', suffixes: ['recorder/surveyor', 'recorder'] },
  'recorder/treasurer': {
    type: 'county-row-other',
    suffixes: ['recorder/treasurer', 'recorder'],
    fallbackType: 'county-treasurer',
  },
  'recorder-treasurer': {
    type: 'county-row-other',
    suffixes: ['recorder/treasurer', 'recorder'],
    fallbackType: 'county-treasurer',
  },
  'treasurer/recorder': {
    type: 'county-row-other',
    suffixes: ['recorder/treasurer', 'recorder'],
    fallbackType: 'county-treasurer',
  },
  'treasurer-recorder': {
    type: 'county-row-other',
    suffixes: ['recorder/treasurer', 'recorder'],
    fallbackType: 'county-treasurer',
  },
  sheriff: { type: 'sheriff', suffixes: ['sheriff'] },
  surveyor: { type: 'county-row-other', suffixes: ['surveyor'] },
  treasurer: { type: 'county-treasurer', suffixes: ['treasurer'] },
};

export const UT_RESULTS_CONTEST_RULES: readonly UtResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) (?:representative|house)|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 4)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:utah )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of utah)?'),
    resolve: statewideByTitle('governor', 'governor of utah'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:utah )?(?:lieutenant|lt\\.?) governor(?: of utah)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of utah'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:utah )?attorney general(?: of utah)?'),
    resolve: statewideByTitle('attorney-general', 'utah attorney general'),
  },
  {
    id: 'state-auditor',
    test: rx('(?:utah )?(?:state )?auditor(?: of utah)?'),
    resolve: statewideByTitle('statewide-executive-other', 'utah state auditor'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:utah )?(?:state )?treasurer(?: of utah)?'),
    resolve: statewideByTitle('state-treasurer', 'utah state treasurer'),
  },
  {
    id: 'state-school-board',
    test: rx(
      String.raw`(?:utah )?state (?:board of education|school board)(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n < 1 || n > 15) return null;
      return statewideByTitle(
        'state-education-board',
        `state board of education, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:utah )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 29)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:utah )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 75)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx('(?:justice of the )?(?:utah )?supreme court(?: of utah)?(?: justice)?'),
    resolve: statewideByTitle('state-appellate-judge', 'justice of the utah supreme court'),
  },
  {
    id: 'court-of-appeals',
    test: rx('(?:judge of the )?(?:utah )?court of appeals(?: of utah)?(?: judge)?'),
    resolve: statewideByTitle('state-appellate-judge', 'judge of the utah court of appeals'),
  },
  {
    id: 'business-and-chancery-court',
    test: rx(
      '(?:judge of the )?(?:utah )?business (?:and|&) chancery court(?: of utah)?(?: judge)?',
    ),
    resolve: statewideByTitle('trial-judge', 'judge of the utah business and chancery court'),
  },
  {
    id: 'district-court',
    test: rx(
      String.raw`(?:judge of the )?district court(?: judge)?(?: of the)?(?: (?<ord>[1-8](?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth) judicial district| judicial district (?<n>[1-8])| district (?<n2>[1-8]))?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['ord'] || m.groups?.['n'] || m.groups?.['n2'] || '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 8) return null;
      const ordWord = NUM_TO_ORDINAL[dist];
      if (ordWord === undefined) return null;
      return statewideByTitle(
        'trial-judge',
        `judge of the district court, ${ordWord} judicial district`,
      )(m, row, parse);
    },
  },
  {
    id: 'juvenile-court',
    test: rx(
      String.raw`(?:judge of the )?juvenile court(?: judge)?(?: of the)?(?: (?<ord>[1-8](?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth) (?:juvenile court|judicial) district| (?:juvenile court|judicial) district (?<n>[1-8])| district (?<n2>[1-8]))?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['ord'] || m.groups?.['n'] || m.groups?.['n2'] || '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 8) return null;
      const ordWord = NUM_TO_ORDINAL[dist];
      if (ordWord === undefined) return null;
      return statewideByTitle(
        'trial-judge',
        `judge of the juvenile court, ${ordWord} judicial district`,
      )(m, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>district attorney|county attorney|county mayor|county controller|commissioner\/surveyor|commissioner-surveyor|executive\/surveyor|executive-surveyor|clerk\/auditor|clerk-auditor|clerk (?:and|&) auditor|recorder\/surveyor|recorder-surveyor|recorder (?:and|&) surveyor|recorder\/treasurer|recorder-treasurer|treasurer\/recorder|treasurer-recorder|commissioner|commission|executive|assessor|attorney|auditor|controller|recorder|sheriff|surveyor|treasurer|clerk)`,
    ),
    resolve: (m, row, parse) => {
      const county = utCounty(m.groups?.['county'] ?? '', row, parse);
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
      if (county === null || role === undefined) return null;
      const countyNorm = normaliseOfficeText(county.name);
      for (const suffix of role.suffixes) {
        const wanted = `${countyNorm} ${suffix}`;
        const matched = pickOne(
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
        if (matched !== null) return matched;
      }
      if (role.fallbackType !== undefined) {
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === county.key &&
              office.officeTypeId === role.fallbackType,
          ),
          row,
          parse,
        );
      }
      return null;
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:municipal )?mayor(?: (?:(?:city|town) of |of )?(?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = utCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:council(?: ?members?|man|woman|person)?|town board)(?: (?:(?:city|town) of |of )?(?<city2>[a-z .'-]+?))?(?: (?:at[- ]large|citywide)(?: [a-z0-9]+)?)?(?: (?:municipal |council )?(?:district|dist\.?|ward|area|precinct|pct\.?|position|pos\.?|seat) (?<n>[a-z0-9]+))?(?: (?:at[- ]large|citywide)(?: [a-z0-9]+)?)?`,
    ),
    resolve: (m, row, parse) => {
      const city = utCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (seats.length === 0) return null;
      const selector = extractSeatSelector(m, row);
      if (selector !== null) {
        const resolved = resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) =>
            seatMatches(office, city.key, selector.labels, selector.value),
          ),
          seat: { kind: 'district', value: selector.value },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
        if (resolved !== null) return resolved;
        // When a city is modeled as a single whole-body council (e.g. graduated from verified
        // board sizes without per-district office rows), district/ward/seat contests land on it.
        const wholeBody = seats.filter(isWholeBodyOffice);
        if (seats.length === 1 && wholeBody.length === 1) {
          return wholeBody[0]?.slug ?? null;
        }
        return null;
      }
      const wholeBody = seats.filter(isWholeBodyOffice);
      if (wholeBody.length === 1) {
        return wholeBody[0]?.slug ?? null;
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'local-school-board',
    test: rx(
      String.raw`(?:(?<district>[a-z .'-]+?) )?(?:school board|board of education)(?: member)?(?: (?:(?:school board |local )?(?:district|dist\.?|precinct|pct\.?|seat|area) (?<n>[a-z0-9]+)))?`,
    ),
    resolve: (m, row, parse) => {
      const district = utSchoolDistrict(m.groups?.['district'] ?? '', row, parse);
      if (district === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === district.key &&
          office.officeTypeId === 'school-board',
      );
      if (seats.length === 0) return null;
      const selector = extractSeatSelector(m, row);
      if (selector !== null) {
        const resolved = resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) =>
            seatMatches(office, district.key, selector.labels, selector.value),
          ),
          seat: { kind: 'district', value: selector.value },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
        if (resolved !== null) return resolved;
        const wholeBody = seats.filter(isWholeBodyOffice);
        if (seats.length === 1 && wholeBody.length === 1) {
          return wholeBody[0]?.slug ?? null;
        }
        return null;
      }
      return pickOne(seats, row, parse);
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'UT') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of UT_RESULTS_CONTEST_RULES) {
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
