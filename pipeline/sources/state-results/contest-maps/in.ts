// Indiana results contest map: federal, statewide constitutional offices (including State
// Comptroller / former Auditor of State), General Assembly, Supreme Court, Court of Appeals, Tax
// Court, county Circuit/Superior Courts (including numbered divisions), City/Town Courts, county
// officers (including Marion County & Dearborn-Ohio Prosecuting Attorney), municipal offices
// (including Indianapolis), and township offices matched against data/templates/in/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:IN';
const STATE_FIPS = '18';

export type InResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const ORDINAL_TO_WORD: Readonly<Record<string, string>> = {
  '1': 'first',
  first: 'first',
  '2': 'second',
  second: 'second',
  '3': 'third',
  third: 'third',
  '4': 'fourth',
  fourth: 'fourth',
  '5': 'fifth',
  fifth: 'fifth',
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|public question|constitutional amendment|referendum|ballot (?:measure|question)|precinct committeem[ae]n|state convention delegate|convention delegate)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|lib|d|r|l|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:unexpired term|special(?: election)?|to fill (?:a )?vacancy|retention)\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\bdist\.?\s*#?\s*(\d{1,2})\b/gu, 'district $1')
    .replace(/\bdistrict\s*#\s*(\d{1,2})\b/gu, 'district $1')
    .replace(/\bcomm+is+ion+er(s?)\b|\bcommssioner(s?)\b|\bcommisioner(s?)\b/gu, 'commissioner$1')
    .replace(/\btownshiptrustee\b/gu, 'township trustee')
    .replace(/\btwp\.?(?=\s|$|[,;:])/gu, 'township')
    .replace(/\badivosry\b/gu, 'advisory')
    .replace(/\bcommom\b/gu, 'common')
    .replace(/\bclerk\s*[-/'’]+\s*treas?u?e?r(?:er)?\b/gu, 'clerk-treasurer')
    .replace(/\bcity-clerk\s+treasurer\b/gu, 'city clerk-treasurer')
    .replace(/\bjkudge\b/gu, 'judge')
    .replace(/\bschool\s+(?:boar|baord)\b/gu, 'school board')
    .replace(/\b(city|town|county) council council\b/gu, '$1 council')
    .replace(/\bcouncil\s+council\b/gu, 'county council')
    .replace(/\([^)]*\)\s*$/u, '')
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
    /^(?:(?:congressional |senate |house |council )?(?:district|dist|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function inCounty(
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

const IN_CITY_ABBREVS: Readonly<Record<string, string>> = {
  ec: 'east chicago',
  cl: 'cedar lake',
};

function canonInCityName(value: string): string {
  const norm = normaliseOfficeText(value)
    .replace(/^(?:the )?(?:city|town) of /u, '')
    .replace(/ \(balance\)$/u, '')
    .replace(/^st\.?\s+/u, 'st ')
    .replace(/^saint\s+/u, 'st ')
    .replace(/^mt\.?\s+/u, 'mount ')
    .replace(/^ft\.?\s+/u, 'fort ')
    .replace(/\s+/gu, ' ')
    .trim();
  return IN_CITY_ABBREVS[norm] ?? norm;
}

/** Indiana municipalities spanning two or more counties (canonical city base -> county bases). */
const IN_MULTI_COUNTY_CITIES: Readonly<Record<string, readonly string[]>> = {
  albany: ['delaware', 'randolph'],
  ashley: ['dekalb', 'steuben'],
  batesville: ['franklin', 'ripley'],
  chesterfield: ['delaware', 'madison'],
  clermont: ['hendricks', 'marion'],
  converse: ['grant', 'miami'],
  cumberland: ['hancock', 'marion'],
  dunkirk: ['blackford', 'jay'],
  edinburgh: ['bartholomew', 'johnson', 'shelby'],
  elwood: ['madison', 'tipton'],
  fortville: ['hancock', 'madison'],
  glenwood: ['fayette', 'rush'],
  hamilton: ['dekalb', 'steuben'],
  jamestown: ['boone', 'hendricks'],
  markle: ['huntington', 'wells'],
  milltown: ['crawford', 'harrison'],
  nappanee: ['elkhart', 'kosciusko'],
  otterbein: ['benton', 'tippecanoe'],
  shirley: ['hancock', 'henry'],
  'st paul': ['decatur', 'shelby'],
  sunman: ['dearborn', 'ripley'],
  wolcottville: ['lagrange', 'noble'],
  zanesville: ['allen', 'wells'],
};

function cityLiesInCounty(city: ContestJurisdiction, county: ContestJurisdiction): boolean {
  if (city.parentKey === null) return true;
  if (city.parentKey === county.key) return true;
  const base = canonInCityName(city.name)
    .replace(/ (?:city|town)$/u, '')
    .trim();
  const multi = IN_MULTI_COUNTY_CITIES[base];
  return multi !== undefined && multi.includes(countyBase(county.name));
}

function matchInCityCandidate(
  candidate: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const wanted = canonInCityName(candidate);
  if (wanted === '') return null;
  const names = new Set([wanted, `${wanted} city`, `${wanted} town`]);
  const compact = wanted.replace(/\s+/gu, '');
  const found = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'city') return false;
    const unitCanon = canonInCityName(unit.name);
    if (names.has(unitCanon)) return true;
    const unitBase = unitCanon.replace(/ (?:city|town)$/u, '').trim();
    return unitBase === wanted || unitBase.replace(/\s+/gu, '') === compact;
  });
  const county = row.jurisdiction_text !== null ? inCounty('', row, parse) : null;
  if (found.length === 1) {
    const only = found[0] ?? null;
    if (only === null) return null;
    if (county !== null && !cityLiesInCounty(only, county)) {
      return null;
    }
    return only;
  }
  if (found.length > 1 && county !== null) {
    const inParent = found.filter((unit) => cityLiesInCounty(unit, county));
    if (inParent.length === 1) return inParent[0] ?? null;
  }
  // County-scoped unique municipal prefix fallback for abbreviated ENR town names
  // (e.g. "Fairview" in Vermillion County -> "Fairview Park", "State Line" in Warren County ->
  // "State Line City"). Requires an exact county parent match and strictly one matching place.
  if (found.length === 0 && row.jurisdiction_text !== null) {
    const county = inCounty('', row, parse);
    if (county !== null) {
      const prefixMatches = parse.jurisdictions.filter((unit) => {
        if (unit.kind !== 'city' || unit.parentKey !== county.key) return false;
        const unitNorm = normaliseOfficeText(unit.name)
          .replace(/ (?:city|town)(?: \(balance\))?$/u, '')
          .trim();
        return unitNorm.startsWith(`${wanted} `);
      });
      if (prefixMatches.length === 1) return prefixMatches[0] ?? null;
    }
  }
  return null;
}

function inCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const cleaned = canonInCityName(raw);
  if (cleaned === '') return null;
  // Try full name first to preserve municipalities ending in "City" (Tell City, Gas City,
  // Hartford City, Michigan City, Oakland City, Union City, Columbia City, Clay City, State Line City).
  const exact = matchInCityCandidate(cleaned, row, parse);
  if (exact !== null) return exact;
  // Also try adding "city" for truncated titles like "State Line Town Council".
  const stripped = cleaned.replace(/ (?:city|town)$/u, '').trim();
  if (stripped !== '' && stripped !== cleaned) {
    const shortMatch = matchInCityCandidate(stripped, row, parse);
    if (shortMatch !== null) return shortMatch;
  }
  const withCity = matchInCityCandidate(`${cleaned} city`, row, parse);
  if (withCity !== null) return withCity;
  return null;
}

function inTownship(
  named: string,
  countyNamed: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/(?: civil)? (?:township|twp\.?)$/u, '')
    .trim();
  if (norm === '') return null;
  const compact = norm.replace(/\s+/gu, '');
  const matches = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'township') return false;
    const unitBase = normaliseOfficeText(unit.name)
      .replace(/(?: civil)? township$/u, '')
      .trim();
    return unitBase === norm || unitBase.replace(/\s+/gu, '') === compact;
  });
  if (matches.length === 0) return null;
  const county =
    countyNamed !== '' || (named !== '' && row.jurisdiction_text !== null)
      ? inCounty(countyNamed, row, parse)
      : null;
  if (county !== null) {
    const inParent = matches.filter((unit) => unit.parentKey === county.key);
    if (inParent.length === 1) return inParent[0] ?? null;
    if (matches.some((unit) => unit.parentKey !== null)) return null;
  }
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

const SCHOOL_SUFFIX =
  /\s+(?:consolidated school corporation|community school corporation|united school corporation|county school corporation|community school corp|school corporation|school corp|community schools|comm schools|community school|consolidated schools|consolidated school|metropolitan school district|public schools|school district|school city|schools|school|community|consolidated|united|metropolitan|public|csc|msd|corp|corporation)$/u;
const SCHOOL_PREFIX =
  /^(?:(?:the )?(?:metropolitan school district|msd|(?:community |consolidated |united )?school (?:corporation|corp|city|town)) of )\s*/u;
const SCHOOL_AREA_TAIL =
  /\s+(?:[a-z]+ township|(?:district|dist|seat|area|zone)\s+(?:\d{1,2}|[a-z])|at[- ]large|[a-z])$/u;

function schoolBase(name: string): string {
  let prev = normaliseOfficeText(name)
    .replace(/\bcomm\.?\b/gu, 'community')
    .replace(/\bconsol\.?\b/gu, 'consolidated')
    .replace(/\bcorp\.?\b/gu, 'corporation')
    .replace(/\bmetropolitan school district\b/gu, 'msd')
    .trim();
  prev = prev.replace(SCHOOL_PREFIX, '').trim();
  for (let i = 0; i < 4; i += 1) {
    const next = prev.replace(SCHOOL_AREA_TAIL, '').replace(SCHOOL_SUFFIX, '').trim();
    if (next === prev || next === '') break;
    prev = next;
  }
  return prev;
}

function stripLeadingCountyName(raw: string, row: AllowedFilingRow): string | null {
  const county = countyBase(row.jurisdiction_text ?? '');
  if (county === '') return null;
  const norm = normaliseOfficeText(raw).trim();
  if (norm.startsWith(`${county} `) && norm.length > county.length + 1) {
    return norm.slice(county.length + 1).trim();
  }
  return null;
}

function inSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const candidates: string[] = [raw];
  const withoutCountyPrefix = stripLeadingCountyName(raw, row);
  if (withoutCountyPrefix !== null) candidates.push(withoutCountyPrefix);
  const withoutCountyTail = normaliseOfficeText(raw)
    .replace(/\s+[a-z .'-]+? county$/u, '')
    .trim();
  if (withoutCountyTail !== '' && withoutCountyTail !== normaliseOfficeText(raw)) {
    candidates.push(withoutCountyTail);
    const withoutBoth = stripLeadingCountyName(withoutCountyTail, row);
    if (withoutBoth !== null) candidates.push(withoutBoth);
  }

  for (const cand of candidates) {
    const exactNorm = normaliseOfficeText(cand).trim();
    if (exactNorm === '') continue;
    const exact = parse.jurisdictions.filter(
      (unit) => unit.kind === 'school_district' && normaliseOfficeText(unit.name) === exactNorm,
    );
    if (exact.length === 1) return exact[0] ?? null;
  }

  for (const cand of candidates) {
    const base = schoolBase(cand);
    if (base === '') continue;
    const baseNoCounty = base.replace(/\s+county$/u, '').trim();
    const baseCompact = base.replace(/[^a-z0-9]/gu, '');
    const found = parse.jurisdictions.filter((unit) => {
      if (unit.kind !== 'school_district') return false;
      const uBase = schoolBase(unit.name);
      if (uBase === base) return true;
      const uNoCounty = uBase.replace(/\s+county$/u, '').trim();
      if (baseNoCounty !== '' && uNoCounty === baseNoCounty) return true;
      return baseCompact.length >= 4 && uBase.replace(/[^a-z0-9]/gu, '') === baseCompact;
    });
    if (found.length === 1) return found[0] ?? null;
  }
  return null;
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
  'board of county commissioners': { type: 'county-executive', suffix: 'board of commissioners' },
  'county board of commissioners': { type: 'county-executive', suffix: 'board of commissioners' },
  'board of commissioners': { type: 'county-executive', suffix: 'board of commissioners' },
  commissioners: { type: 'county-executive', suffix: 'board of commissioners' },
  commissioner: { type: 'county-executive', suffix: 'board of commissioners' },
  auditor: { type: 'county-clerk', suffix: 'auditor' },
  recorder: { type: 'county-row-other', suffix: 'recorder' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  'clerk of the circuit court': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  'circuit court clerk': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  'county clerk': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  clerk: {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  'prosecuting attorney': { type: 'district-attorney', suffix: 'prosecuting attorney' },
};

export const IN_RESULTS_CONTEST_RULES: readonly InResultsContestRule[] = [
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
      return tigerSeat('us-house', 'cd', 2, 9)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:indiana )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of indiana)?'),
    resolve: statewideByTitle('governor', 'governor of indiana'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:indiana )?(?:lieutenant|lt\\.?) governor(?: of indiana)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of indiana'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:indiana )?attorney general(?: of indiana)?'),
    resolve: statewideByTitle('attorney-general', 'indiana attorney general'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:indiana )?secretary of state(?: of indiana)?'),
    resolve: statewideByTitle('secretary-of-state', 'indiana secretary of state'),
  },
  {
    id: 'state-comptroller',
    test: rx(
      '(?:indiana )?(?:state comptroller|comptroller|auditor of state|state auditor)(?: of indiana)?',
    ),
    resolve: statewideByTitle('statewide-executive-other', 'indiana state comptroller'),
  },
  {
    id: 'treasurer-of-state',
    test: rx('(?:indiana )?(?:treasurer of state|state treasurer)(?: of indiana)?'),
    resolve: statewideByTitle('state-treasurer', 'indiana treasurer of state'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:indiana )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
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
      String.raw`(?:indiana )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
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
    test: rx('(?:justice(?: of the)? )?indiana supreme court(?: justice)?|supreme court justice'),
    resolve: statewideByTitle('state-appellate-judge', 'justice, indiana supreme court'),
  },
  {
    id: 'court-of-appeals',
    test: rx(
      String.raw`(?:judge(?: of the)? )?(?:indiana )?court of appeals(?: of indiana)? (?:(?<word>first|second|third|fourth|fifth)|(?<ord>[1-5])(?:st|nd|rd|th)|district (?<n>[1-5]))(?: district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['word'] || m.groups?.['ord'] || m.groups?.['n'] || '';
      const ordWord = ORDINAL_TO_WORD[raw];
      if (ordWord === undefined) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `judge, court of appeals of indiana, ${ordWord} district`,
      )(m, row, parse);
    },
  },
  {
    id: 'tax-court',
    test: rx('(?:judge(?: of the)? )?(?:indiana )?tax court(?: judge)?'),
    resolve: statewideByTitle('state-appellate-judge', 'judge, indiana tax court'),
  },
  {
    id: 'marion-small-claims-court',
    test: rx(
      String.raw`(?:judge(?: of(?: the)?)? )?(?:(?:marion(?: county)? )?small claims(?: court)?(?: judge)? (?<twp1>[a-z .'-]+?) (?:township|twp\.?)|(?<twp2>[a-z .'-]+?) (?:township|twp\.?) (?:marion(?: county)? )?small claims(?: court)?(?: judge)?)`,
    ),
    resolve: (m, row, parse) => {
      const twp = (m.groups?.['twp1'] || m.groups?.['twp2'] || '').trim();
      if (twp === '') return null;
      const wanted = `judge, marion county small claims court, ${twp} township`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-town-court',
    test: rx(
      String.raw`(?:judge(?: of(?: the)?)? )?(?<place>[a-z .'-]+?) (?<kind>city|town) (?:court(?: judge)?|judge)|(?<kind2>city|town)(?: court)? judge (?:of(?: the)? (?:(?:city|town) of )?)?(?<place2>[a-z .'-]+)|(?<kind3>city|town) of (?<place3>[a-z .'-]+?) (?:(?:city|town) )?(?:court )?judge`,
    ),
    resolve: (m, row, parse) => {
      const rawPlace = (m.groups?.['place'] || m.groups?.['place2'] || m.groups?.['place3'] || '')
        .replace(/^(?:the )?(?:city|town) of /u, '')
        .replace(/ (?:city|town)$/u, '')
        .trim();
      const kind = m.groups?.['kind'] || m.groups?.['kind2'] || m.groups?.['kind3'] || '';
      if (rawPlace === '' || kind === '') return null;
      const wanted = `judge, ${rawPlace} ${kind} court`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'trial-court',
    test: rx(
      String.raw`(?:judge(?: of the)? )?(?:(?<court>circuit|superior|probate) court(?: judge)?(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?(?: (?:no\.? |number |division |div\.? )?(?<num>\d{1,2}))?(?: judge)?(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?|\d{1,2}(?:st|nd|rd|th) judicial circuit(?: (?<jcourt>circuit) court)?(?: judge)?|(?<county>[a-z .'/-]+?) (?:county )?(?<court2>circuit|superior|probate) court(?: judge)?(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?(?: (?:no\.? |number |division |div\.? )?(?<num2>\d{1,2}))?(?: judge)?(?: \d{1,2}(?:st|nd|rd|th) judicial circuit)?)`,
    ),
    resolve: (m, row, parse) => {
      const rawCounty = (m.groups?.['county'] ?? '')
        .replace(/\b\d{1,2}(?:st|nd|rd|th) judicial circuit\b/gu, '')
        .replace(/\s*[/&]\s*/gu, ' and ')
        .replace(/\s+/gu, ' ')
        .trim();
      const base = countyBase(rawCounty !== '' ? rawCounty : (row.jurisdiction_text ?? ''));
      const court =
        m.groups?.['court'] || m.groups?.['court2'] || m.groups?.['jcourt'] || 'circuit';
      if (base === '' || court === '') return null;
      const num = m.groups?.['num'] || m.groups?.['num2'] || '';
      const wanted =
        num !== ''
          ? `judge, ${base} ${court} court no. ${String(Number(num))}`
          : `judge, ${base} ${court} court`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'dearborn-ohio-prosecutor',
    test: rx(
      String.raw`prosecuting attorney(?: of)? dearborn (?:and|&|\/) ohio counties(?: \d{1,2}(?:st|nd|rd|th) judic(?:ia|a)l (?:circuit|district))?|dearborn (?:and|&|\/) ohio(?: counties)? prosecuting attorney(?: \d{1,2}(?:st|nd|rd|th) judic(?:ia|a)l (?:circuit|district))?`,
    ),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(office.title) ===
              'prosecuting attorney, dearborn and ohio counties',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'indianapolis-council',
    test: rx(
      String.raw`(?:indianapolis )?city-county council(?: members?)?(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n < 1 || n > 25) return null;
      const indy = inCity('indianapolis', row, parse);
      if (indy === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === indy.key &&
            office.officeTypeId === 'city-council' &&
            seatMatches(office, indy.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-town-council',
    test: rx(
      String.raw`(?:(?<place1>[a-z .'-]+?) (?<kind1>city common|city|town|common)? ?(?:council|town board)(?: members?)?(?: (?<atlarge>at[- ]large(?:\s+\d{1,2}|\s+municipal|\s+formally.*)?)| (?:(?:council )?(?:district|dist|ward|seat) (?<n>\d{1,2}|[a-z])|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)|(?<bareN>\d{1,2})|(?:north(?:ern)?|south(?:ern)?|east(?:ern)?|west(?:ern)?|central|center)(?: (?:ward|district|dist))?)| staggered)?(?: [a-z .'-]+? county)?|(?:city common|city|town|common) (?:council|board)(?: members?)?(?: (?<atlarge2>at[- ]large(?:\s+\d{1,2}|\s+municipal)?)| (?:(?:council )?(?:district|dist|ward|seat) (?<n2>\d{1,2}|[a-z])|(?<ord2>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))?(?: (?:of(?: the)? )?(?:(?:city|town) of )?(?<place2>[a-z .'-]+?))?(?: (?<atlarge3>at[- ]large(?:\s+\d{1,2}|\s+municipal)?)| (?:(?:council )?(?:district|dist|ward|seat) (?<n3>\d{1,2}|[a-z])|(?<ord3>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))?(?: [a-z .'-]+? county)?|(?:at[- ]large )?(?:common )?council(?: members?)?(?: (?<atlarge4>at[- ]large(?:\s+\d{1,2}|\s+municipal)?)| (?:(?:council )?(?:district|dist|ward|seat) (?<n4>\d{1,2}|[a-z])|(?<ord4>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))?(?: (?:of(?: the)? )?(?:city|town) of (?<place3>[a-z .'-]+?))?(?: (?<atlarge5>at[- ]large(?:\s+\d{1,2}|\s+municipal)?)| (?:(?:council )?(?:district|dist|ward|seat) (?<n5>\d{1,2}|[a-z])|(?<ord5>\d{1,2})(?:st|nd|rd|th) (?:district|dist|ward)))?|(?<place4>[a-z .'-]+?) (?:ward|district) (?<n6>\d{1,2}))`,
    ),
    resolve: (m, row, parse) => {
      const rawPlace = (
        m.groups?.['place1'] ||
        m.groups?.['place2'] ||
        m.groups?.['place3'] ||
        m.groups?.['place4'] ||
        ''
      ).trim();
      if (/\b(?:county|school|township|congressional|senate|house)\b/iu.test(rawPlace)) return null;
      // Quarantine township-board category collisions (e.g. Borden town council title paired with
      // Wood Township / Township Board jurisdiction).
      if (row.jurisdiction_text !== null && /\btownship\b/iu.test(row.jurisdiction_text)) {
        return null;
      }
      const kind1 = (m.groups?.['kind1'] ?? '').trim();
      const city =
        (rawPlace !== '' && (kind1 === 'city' || kind1 === 'city common')
          ? matchInCityCandidate(`${rawPlace} city`, row, parse)
          : null) ?? inCity(rawPlace, row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (seats.length === 0) return null;
      const isAtLarge = Boolean(
        m.groups?.['atlarge'] ||
        m.groups?.['atlarge2'] ||
        m.groups?.['atlarge3'] ||
        m.groups?.['atlarge4'] ||
        m.groups?.['atlarge5'] ||
        /^at[- ]large\b/iu.test(m[0]) ||
        /at[- ]large/iu.test(row.district_text ?? ''),
      );
      if (isAtLarge) {
        const atLarge = pickOne(
          seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
        if (atLarge !== null) return atLarge;
      }
      const numStr =
        m.groups?.['ord'] ||
        m.groups?.['n'] ||
        m.groups?.['bareN'] ||
        m.groups?.['ord2'] ||
        m.groups?.['n2'] ||
        m.groups?.['ord3'] ||
        m.groups?.['n3'] ||
        m.groups?.['ord4'] ||
        m.groups?.['n4'] ||
        m.groups?.['ord5'] ||
        m.groups?.['n5'] ||
        m.groups?.['n6'] ||
        '';
      if (/^\d{1,2}$/u.test(numStr)) {
        const merged = Object.assign([], m, {
          groups: { n: numStr },
        }) as RegExpExecArray;
        const n = readNumber(merged, row);
        if (n !== null) {
          const byDistrict = pickOne(
            seats.filter(
              (office) =>
                seatMatches(office, city.key, 'district', n) ||
                seatMatches(office, city.key, 'ward', n),
            ),
            row,
            parse,
          );
          if (byDistrict !== null) return byDistrict;
        }
      }
      const undivided = pickOne(
        seats.filter(
          (office) =>
            !office.districtKey.includes(':district-') &&
            !office.districtKey.includes(':ward-') &&
            !/\b(?:district|ward) \d+\b/iu.test(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
      if (undivided !== null) return undivided;
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-council',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?county council(?: members?)?(?: (?:of )?(?:(?<atlarge>at[- ]large)|(?:district|dist) (?<n>\d{1,2}|[a-z])|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:district|dist)))?(?: (?:of )?(?<county2>[a-z .'-]+?) county)?|council(?: members?)? (?:(?:district|dist) (?<nBare>\d{1,2})|(?<ordBare>\d{1,2})(?:st|nd|rd|th) (?:district|dist))|(?:district|dist) (?<nLead>\d{1,2}) (?:county )?council|council(?: members?)?(?: (?<atlarge2>at[- ]large)| (?:district|dist) (?<n2>\d{1,2}|[a-z]))? (?:of )?(?<county3>[a-z .'-]+?) county`,
    ),
    resolve: (m, row, parse) => {
      if (/\bward\b/iu.test(m[0])) return null;
      const named = m.groups?.['county'] || m.groups?.['county2'] || m.groups?.['county3'] || '';
      if (/\b(?:city|town|common)\b/iu.test(named)) return null;
      const county = inCounty(named, row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      if (seats.length === 0) return null;
      const hasSplitSeats = seats.some(
        (office) =>
          office.districtKey.includes(':district-') ||
          /\bdistrict \d+\b/iu.test(normaliseOfficeText(office.title)) ||
          /at[- ]large$/iu.test(normaliseOfficeText(office.title)),
      );
      if (
        m.groups?.['atlarge'] ||
        m.groups?.['atlarge2'] ||
        /at[- ]large/iu.test(row.district_text ?? '')
      ) {
        const atLarge = pickOne(
          seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
        if (atLarge !== null) return atLarge;
        if (!hasSplitSeats) return pickOne(seats, row, parse);
        return null;
      }
      const numRaw =
        m.groups?.['nLead'] ||
        m.groups?.['nBare'] ||
        m.groups?.['ordBare'] ||
        m.groups?.['ord'] ||
        m.groups?.['n2'] ||
        m.groups?.['n'] ||
        '';
      const merged = Object.assign([], m, {
        groups: { n: /^\d{1,2}$/u.test(numRaw) ? numRaw : '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        const byDistrict = pickOne(
          seats.filter((office) => seatMatches(office, county.key, 'district', n)),
          row,
          parse,
        );
        if (byDistrict !== null) return byDistrict;
        if (!hasSplitSeats) return pickOne(seats, row, parse);
        return null;
      }
      if (!hasSplitSeats) return pickOne(seats, row, parse);
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:district (?<nLead>\d{1,2}) )?(?:county )?(?<role0>board of county commissioners|county board of commissioners|board of commissioners|commissioners?|clerk of the circuit court|circuit court clerk|county clerk|clerk|prosecuting attorney|auditor|recorder|treasurer|sheriff|coroner|surveyor|assessor)(?: (?:of )?(?:(?:district|dist) (?<n0>\d{1,2}|north(?:ern)?|south(?:ern)?|east(?:ern)?|west(?:ern)?|central|center|middle|upper|lower)|(?<ord0>\d{1,2})(?:st|nd|rd|th) (?:district|dist)|(?:north(?:ern)?|south(?:ern)?|east(?:ern)?|west(?:ern)?|central|center|middle|upper|lower) (?:district|dist)))?(?: (?:of )?(?<county2>[a-z .'-]+?) county)?(?: \d{1,2}(?:st|nd|rd|th) judic(?:ia|a)l (?:circuit|district))?|(?<county>[a-z .'-]+?) (?:county )?(?<role>board of county commissioners|county board of commissioners|board of commissioners|commissioners?|clerk of the circuit court|circuit court clerk|county clerk|clerk|prosecuting attorney|auditor|recorder|treasurer|sheriff|coroner|surveyor|assessor)(?: (?:of )?(?:(?:district|dist) (?<n>\d{1,2}|north(?:ern)?|south(?:ern)?|east(?:ern)?|west(?:ern)?|central|center|middle|upper|lower)|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:district|dist)|(?:north(?:ern)?|south(?:ern)?|east(?:ern)?|west(?:ern)?|central|center|middle|upper|lower) (?:district|dist)))?(?: [a-z .'-]+? county)?(?: \d{1,2}(?:st|nd|rd|th) judic(?:ia|a)l (?:circuit|district))?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county'] || m.groups?.['county2'] || '';
      const roleKey = m.groups?.['role0'] || m.groups?.['role'] || '';
      const role = COUNTY_ROLES[roleKey];
      if (role === undefined) return null;
      // Never let a city/town clerk match the county Circuit Court Clerk rule.
      if (roleKey === 'clerk' && /\b(?:city|town)\b/iu.test(named)) return null;
      const base = countyBase(named !== '' ? named : (row.jurisdiction_text ?? ''));
      if (base === 'marion') {
        const wantedMarion = `marion county ${role.suffix}`;
        const marion = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.officeTypeId === role.type &&
              normaliseOfficeText(office.title) === wantedMarion,
          ),
          row,
          parse,
        );
        if (marion !== null) return marion;
      }
      const county = inCounty(named, row, parse);
      if (county === null) return null;
      const numRaw =
        m.groups?.['nLead'] ||
        m.groups?.['ord0'] ||
        m.groups?.['ord'] ||
        m.groups?.['n0'] ||
        m.groups?.['n'] ||
        '';
      const merged = Object.assign([], m, {
        groups: { n: /^\d{1,2}$/u.test(numRaw) ? numRaw : '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      const candidates = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === role.type,
      );
      if (n !== null && role.type === 'county-executive') {
        const byDistrict = pickOne(
          candidates.filter((office) => seatMatches(office, county.key, 'district', n)),
          row,
          parse,
        );
        if (byDistrict !== null) return byDistrict;
      }
      const wanted = `${normaliseOfficeText(county.name)} ${role.suffix}`;
      return pickOne(
        candidates.filter((office) => normaliseOfficeText(office.title) === wanted),
        row,
        parse,
      );
    },
  },
  {
    id: 'township-office',
    test: rx(
      String.raw`(?:(?<countyLead>[a-z .'-]+?) county )?(?:(?<twp>[a-z .'-]+?) (?:township|twp\.?|town) (?<role>trustee|advisory board|board|assessor|constable)(?: members?)?|(?:township|twp\.?) (?<role2>trustee|advisory board|board|assessor|constable)(?: members?)?(?: (?:of )?(?<twp2>[a-z .'-]+?) (?:township|twp\.?))?|(?<role3>constable) of(?: the)?(?: marion(?: county)?)? small claims(?: court)? (?<twp3>[a-z .'-]+?) (?:township|twp\.?)|(?<twpBare>[a-z .'-]+?) (?<roleBare>advisory board|trustee))(?: (?<county>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const bareTwp = m.groups?.['twpBare'] ?? '';
      if (
        bareTwp !== '' &&
        /\b(?:township|twp|school|library|town|city|county|fire|park|hospital|cemetery|board|council|district|sanitary|conservancy|utility)\b/iu.test(
          bareTwp,
        )
      ) {
        return null;
      }
      const twp = inTownship(
        m.groups?.['twp'] || bareTwp || m.groups?.['twp2'] || m.groups?.['twp3'] || '',
        m.groups?.['county'] || m.groups?.['countyLead'] || '',
        row,
        parse,
      );
      const rawRole =
        m.groups?.['role'] ||
        m.groups?.['roleBare'] ||
        m.groups?.['role2'] ||
        m.groups?.['role3'] ||
        '';
      const role = rawRole === 'advisory board' ? 'board' : rawRole;
      if (twp === null || role === '') return null;
      const type = role === 'board' ? 'township-board' : 'township-officer';
      const wanted = `${normaliseOfficeText(twp.name)} ${role}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === twp.key &&
            office.officeTypeId === type &&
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
      String.raw`(?:(?<school1>[a-z0-9 .'-]+?) (?:school board(?: members?| trustees?)?|board of school trustees|board of education(?: members?)?)(?<tail1>(?: at[- ]large| (?:[a-z]+ )?(?:district|dist|seat|area|zone) (?:\d{1,2}|[a-z0-9 .'-]+)| [a-z0-9 .'-]+)?)|(?:school board(?: members?| trustees?)?|board of school trustees) (?:of )?(?<school2>[a-z0-9 .'-]+?)(?<tail2>(?: at[- ]large| (?:district|dist|seat|area|zone) (?:\d{1,2}|[a-z]))?)|(?<school3>(?:[a-z0-9 .'-]+? )?(?:(?:community|consolidated|united|county) school(?:s| corporation| corp)?|school corporation|metropolitan school district|msd of [a-z0-9 .'-]+?)(?: board)?)(?<tail3>(?: at[- ]large| (?:[a-z]+ )?(?:district|dist|seat|area|zone) (?:\d{1,2}|[a-z0-9 .'-]+)| [a-z0-9 .'-]+)?))`,
    ),
    resolve: (m, row, parse) => {
      const rawSchool = (
        m.groups?.['school1'] ||
        m.groups?.['school2'] ||
        m.groups?.['school3'] ||
        ''
      ).trim();
      const district = inSchoolDistrict(rawSchool, row, parse);
      if (district === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === district.key &&
          office.officeTypeId === 'school-board',
      );
      if (seats.length === 0) return null;
      const tail = m.groups?.['tail1'] || m.groups?.['tail2'] || m.groups?.['tail3'] || '';
      if (/\bat[- ]large\b/iu.test(tail) || /at[- ]large/iu.test(row.district_text ?? '')) {
        const atLarge = pickOne(
          seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
        if (atLarge !== null) return atLarge;
      }
      const distNum = /\b(?:district|dist|seat|area|zone)\s+0*(\d{1,2})\b/iu.exec(tail)?.[1] ?? '';
      const merged = Object.assign([], m, { groups: { n: distNum } }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        const byDistrict = pickOne(
          seats.filter((office) => seatMatches(office, district.key, 'district', n)),
          row,
          parse,
        );
        if (byDistrict !== null) return byDistrict;
      }
      const undivided = pickOne(
        seats.filter(
          (office) =>
            !office.districtKey.includes(':district-') &&
            !/\bdistrict \d+\b/iu.test(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
      if (undivided !== null) return undivided;
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:city |town )?mayor(?: (?:of(?: the)?(?: (?:city|town))?(?: of)? )?(?<city2>[a-z .'-]+?))?(?: [a-z .'-]+? county)?|(?<city1>[a-z .'-]+?) (?:city |town )?mayor(?: [a-z .'-]+? county)?`,
    ),
    resolve: (m, row, parse) => {
      const city = inCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
    id: 'city-clerk-treasurer',
    test: rx(
      String.raw`(?:(?<kind0>city|town) )?(?:clerk[- ]treasurer|clerk)(?: (?:of(?: the)?(?: (?:city|town))?(?: of)? )?(?<city2>[a-z .'-]+?))?(?: [a-z .'-]+? county)?|(?<city1>[a-z .'-]+?) (?<kind1>city|town)? ?(?:clerk[- ]treasurer|clerk)(?: [a-z .'-]+? county)?`,
    ),
    resolve: (m, row, parse) => {
      const rawCity = (m.groups?.['city1'] || m.groups?.['city2'] || '').trim();
      const kind1 = (m.groups?.['kind1'] ?? '').trim();
      const city =
        (rawCity !== '' && kind1 === 'city'
          ? matchInCityCandidate(`${rawCity} city`, row, parse)
          : null) ?? inCity(rawCity, row, parse);
      if (city === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer',
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'IN') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  // Skip malformed person-as-title contests (e.g. Jay County assessor person-title quirk).
  const candidateNorm = normaliseOfficeText(row.name);
  if (candidateNorm !== '' && raw === candidateNorm) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of IN_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
