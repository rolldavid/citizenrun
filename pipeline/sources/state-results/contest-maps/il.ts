// Illinois results contest map: federal, statewide constitutional offices, General Assembly,
// Supreme Court & Appellate Court (1st-5th Districts, election & retention), Circuit Courts
// (Cook County, numbered circuits, resident circuit judges), Cook County charter offices & Board
// of Review, county row officers, municipal & township offices, school & community college boards,
// and special districts matched against data/templates/il/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { cleanCanvassContestTitle } from '../read.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:IL';
const STATE_FIPS = '17';

export type IlResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const ORDINAL_TO_NUM: Readonly<Record<string, number>> = {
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
  'twenty first': 21,
  'twenty-second': 22,
  'twenty second': 22,
  'twenty-third': 23,
  'twenty third': 23,
  'twenty-fourth': 24,
  'twenty fourth': 24,
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = {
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
  14: 'fourteenth',
  15: 'fifteenth',
  16: 'sixteenth',
  17: 'seventeenth',
  18: 'eighteenth',
  19: 'nineteenth',
  20: 'twentieth',
  21: 'twenty-first',
  22: 'twenty-second',
  23: 'twenty-third',
  24: 'twenty-fourth',
};

const CARDINAL_TO_NUM: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteenth: 15,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};

const WARD_OR_DIST_NUM = String.raw`(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)`;

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|constitutional amendment|advisory question|referendum|proposition|ballot (?:measure|question)|precinct committeeperson|committeem[ae]n|ward committeeperson|township committeeperson|delegate to the)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const LEADING_FOR = /^for (?:the )?/u;
const LEADING_UNXP = /^(?:unxp|unexpired)\s+/u;
const VOTE_FOR_CLAUSE =
  /\s*(?:-|\u2013|\u2014|,|\()?\s*(?:vote for|elect|choose|select)(?: up to| not more than| no more than| at most)? (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\)?/gu;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|d|r|l|np)\))+$/u;
const INLINE_TERM_CLAUSE =
  /\b(?:to serve (?:an? )?)?(?:(?:full|unexpired|un-?expired|unxp|partial|short) )?(?:(?:\d{1,2}|one|two|three|four|five|six|eight)[- ]?(?:year|yr)s?(?: (?:full|unexpired|un-?expired|unxp|partial))? )?term(?:\s+(?:ending|expiring|commencing)\s+[\d/-]+)?\b|\b(?:unexpired|un-?expired|unxp)\s+(?:\d{1,2}|one|two|three|four|five|six)[- ]?(?:year|yr)s?\b/gu;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\(|,)?\s*(?:(?:to serve (?:an? )?|for (?:an? )?)?(?:(?:full|unexpired|un-?expired|unxp|partial|short) )?(?:(?:\d{1,2}|one|two|three|four|five|six|eight)[- ]?(?:year|yr)s?(?: (?:full|unexpired|un-?expired|unxp|partial))? )?term(?:\s+(?:ending|expiring|commencing)\s+[\d/-]+)?|(?:unexpired|un-?expired|unxp)(?:\s+(?:\d{1,2}|one|two|three|four|five|six)[- ]?(?:year|yr)s?)?(?:\s+term)?|partial term(?:\s+(?:ending|expiring)\s+[\d/-]+)?|special(?: election)?|to fill (?:a |the )?vacancy|ute)\)?)+$/u;

function expandCompactIlAbbreviations(text: string): string {
  let out = text
    .replace(/\bdu page\b/gu, 'dupage')
    .replace(/\bof of\b/gu, 'of')
    .replace(/\bfor of\b/gu, 'of')
    .replace(/\bco\.?\s*commissioner\b/gu, 'county commissioner')
    .replace(/\bpark dist\b/gu, 'park district')
    .replace(/\bdist\.\s*(\d)/gu, 'district $1')
    .replace(/\bdist\s+(\d)/gu, 'district $1');
  if (/^c loves prk\b/u.test(out)) {
    out = out.replace(/^c loves prk\b/u, 'city of loves park');
  } else if (/^c so beloit\b/u.test(out)) {
    out = out.replace(/^c so beloit\b/u, 'city of south beloit');
  } else if (
    /^c [a-z]/u.test(out) &&
    /\b(?:mayor|clerk|treasurer|ward|ald|alder|commissioner)\b/u.test(out)
  ) {
    out = out.replace(/^c /u, 'city of ');
  } else if (
    /^v [a-z]/u.test(out) &&
    /\b(?:president|mayor|clerk|treasurer|trustee|district|dist)\b/u.test(out)
  ) {
    out = out.replace(/^v /u, 'village of ');
  }
  return out
    .replace(/\bald$/u, 'alderperson')
    .replace(/\bbd mem$/u, 'board member')
    .replace(/\bcomm$/u, 'commissioner');
}

function cleanHeading(raw: string): string {
  const preCleaned = cleanCanvassContestTitle(raw);
  const source = preCleaned !== '' ? preCleaned : raw;
  let text = normaliseOfficeText(source)
    .replace(/^for\s+/u, '')
    .replace(LEADING_UNXP, '')
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\bun-expired\b/gu, 'unexpired')
    .replace(/\bunxp\b/gu, 'unexpired')
    .replace(/(\d)(yr|year)\b/gu, '$1 $2')
    .replace(/,\s*/gu, ' ')
    .replace(VOTE_FOR_CLAUSE, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(LEADING_FOR, '')
    .replace(LEADING_UNXP, '');
  // Strip inline term qualifiers (`To Serve A 4-Year Term`, `Unexpired 2 Year`) while keeping
  // trailing district/ward/unit tokens intact (`Park Commissioner To Serve An Unexpired 4-Year Term Seward Park`).
  text = text.replace(INLINE_TERM_CLAUSE, ' ');
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(PARTY_TAIL, '').replace(SPECIAL_TAIL, '').trim();
    if (next === text) break;
    text = next;
  }
  // Normalize Illinois county abstract headings that insert `FOR` between place and office
  // (e.g. `CITY OF CANTON FOR MAYOR`, `BELLEVILLE TOWNSHIP FOR SUPERVISOR`, `CITY OF BELLEVILLE FOR ALDERMAN WARD 1`).
  text = text
    .replace(
      /^((?:city|village|town) of [a-z .'-]+?|[a-z .'-]+? (?:township|park district|(?:public )?library district|fire protection district|school district|cusd|ccsd|chsd|thsd|esd|hsd|csd|usd|sd)(?: (?:#|no\.? )?\d+)?) for ((?:city |village |township |road district )?(?:mayor|president|clerk|treasurer|alder(?:person|man|woman)s?|council(?: ?members?)?|trustees?|board of (?:trustees|education|commissioners)|supervisor|highway commissioner|assessor|commissioners?|school board|directors?|ward \d|\d+(?:st|nd|rd|th) ward)\b.*)$/u,
      '$1 $2',
    )
    .replace(/\(\s*\)/gu, '')
    .replace(/\s*(?:-|\u2013|\u2014)\s*/gu, ' ')
    .replace(/(?:\s*[-–—]\s*)+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  // Collapse duplicated ward labels (`city of batavia ward 1 for alderperson ward 1` -> `city of batavia for alderperson ward 1`).
  text = text
    .replace(new RegExp(`\\bward (${WARD_OR_DIST_NUM})\\b(?=.*\\bward \\1\\b)`, 'u'), '')
    .replace(/\s+/gu, ' ')
    .trim();
  return expandCompactIlAbbreviations(text);
}

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function inferredTermYears(office: ContestOffice, sameMonthYears: readonly number[]): number {
  if (sameMonthYears.length >= 2) {
    let minGap = Number.POSITIVE_INFINITY;
    for (let i = 1; i < sameMonthYears.length; i += 1) {
      const gap = (sameMonthYears[i] ?? 0) - (sameMonthYears[i - 1] ?? 0);
      if (gap === 2 || gap === 4 || gap === 6) {
        minGap = Math.min(minGap, gap);
      }
    }
    if (Number.isFinite(minGap)) return minGap;
  }
  const titleTerm = /\b(2|4|6)[- ]?year\b/iu.exec(office.title)?.[1];
  if (titleTerm !== undefined) return Number(titleTerm);
  return 4;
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
  if (dated.length === 1 && first !== undefined) return first.slug;

  // Disambiguate staggered seats of the same ward/board (e.g. Illinois two-alderman wards on
  // 4-year staggered April cycles: 2027-4=2023 vs 2029-4=2025) by checking each seat's upcoming
  // general election date minus its term length against the contest's election date.
  if (real.length >= 2 && /^\d{4}-\d{2}-\d{2}$/u.test(row.election_date)) {
    const contestYear = Number(row.election_date.slice(0, 4));
    const contestMonth = row.election_date.slice(5, 7);
    const electionYearsByOffice = real.map((office) => {
      const years = [
        ...new Set(
          parse.elections
            .filter(
              (e) =>
                e.officeSlug === office.slug &&
                e.kind === 'general' &&
                e.date.slice(5, 7) === contestMonth,
            )
            .map((e) => Number(e.date.slice(0, 4))),
        ),
      ].sort((a, b) => a - b);
      return { office, years };
    });
    if (electionYearsByOffice.every((entry) => entry.years.length > 0)) {
      const cycleMatched = electionYearsByOffice.filter(({ office, years }) => {
        const term = inferredTermYears(office, years);
        return years.some((y) => Math.abs(y - contestYear) % term === 0);
      });
      if (cycleMatched.length === 1 && cycleMatched[0] !== undefined) {
        return cycleMatched[0].office.slug;
      }
    }
  }
  return null;
}

function parseOrdOrNum(raw: string): number | null {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === '') return null;
  if (trimmed in ORDINAL_TO_NUM) return ORDINAL_TO_NUM[trimmed] ?? null;
  if (trimmed in CARDINAL_TO_NUM) return CARDINAL_TO_NUM[trimmed] ?? null;
  const n = Number(trimmed);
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
    /^(?:(?:congressional |senate |representative |house |judicial |appellate |board of review |county board |ward |council )?(?:district|dist|circuit|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function ilCounty(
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

function disambiguateByCounty(
  found: readonly ContestJurisdiction[],
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  if (found.length === 0) return null;
  const county = ilCounty('', row, parse);
  if (county !== null) {
    const inCounty = found.filter(
      (unit) => unit.parentKey === null || unit.parentKey === county.key,
    );
    if (inCounty.length === 1) return inCounty[0] ?? null;
    const exactCounty = inCounty.filter((unit) => unit.parentKey === county.key);
    if (exactCounty.length === 1) return exactCounty[0] ?? null;
    return null;
  }
  return found.length === 1 ? (found[0] ?? null) : null;
}

function ilCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:city|village|town) of /u, '')
    .replace(/ (?:city|village|town)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`, `${norm} village`, `${norm} town`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return disambiguateByCounty(found, row, parse);
}

function ilTownship(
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
  return disambiguateByCounty(found, row, parse);
}

function normalizeIlSchoolName(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/-/gu, ' ')
    .replace(/#\s*(\d+)/gu, '$1')
    .replace(/\bno\.?\s+(\d+)/gu, '$1')
    .replace(/\bc\.?u\.?s\.?d\.?\b/gu, 'community unit school district')
    .replace(/\bc\.?c\.?s\.?d\.?\b/gu, 'community consolidated school district')
    .replace(/\bc\.?h\.?s\.?d\.?\b/gu, 'community high school district')
    .replace(/\bt\.?h\.?s\.?d\.?\b/gu, 'township high school district')
    .replace(/\be\.?s\.?d\.?\b/gu, 'elementary school district')
    .replace(/\bh\.?s\.?d\.?\b/gu, 'high school district')
    .replace(/\bc\.?s\.?d\.?\b/gu, 'consolidated school district')
    .replace(/\bu\.?s\.?d\.?\b/gu, 'unit school district')
    .replace(/\bs\.?d\.?\b/gu, 'school district')
    .replace(/\bsch(?:ool)?\.?\s*dist(?:rict)?\.?\b/gu, 'school district')
    .replace(/\bc\.?c\.?d\.?\b/gu, 'community college district')
    .replace(
      /\bcomm(?:unity)?\.?\s*coll(?:ege)?\.?\s*dist(?:rict)?\.?\b/gu,
      'community college district',
    )
    .replace(
      /^(?:members? of the |member of the )?(?:board of education|board of trustees|school board)(?: (?:of|for)(?: the)?)? /u,
      '',
    )
    .replace(
      / (?:board of education|board of trustees|school board|board member|board|trustees?|members?)$/u,
      '',
    )
    .replace(/\s+/gu, ' ')
    .trim();
}

function schoolNameLoosened(norm: string): string {
  return norm
    .replace(/\bschool district\b/gu, 'district')
    .replace(/\s+/gu, ' ')
    .trim();
}

function ilSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const wanted = normalizeIlSchoolName(named !== '' ? named : (row.jurisdiction_text ?? ''));
  if (wanted === '') return null;
  const exact = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && normalizeIlSchoolName(unit.name) === wanted,
  );
  if (exact.length > 0) return disambiguateByCounty(exact, row, parse);
  const looseWanted = schoolNameLoosened(wanted);
  const loose = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'school_district' &&
      schoolNameLoosened(normalizeIlSchoolName(unit.name)) === looseWanted,
  );
  return disambiguateByCounty(loose, row, parse);
}

function normalizeIlSpecialDistrictName(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/-/gu, ' ')
    .replace(/#\s*(\d+)/gu, '$1')
    .replace(/\bno\.?\s+(\d+)/gu, '$1')
    .replace(/\bf\.?p\.?d\.?\b/gu, 'fire protection district')
    .replace(/\bp\.?l\.?d\.?\b/gu, 'public library district')
    .replace(/\bdist\.?\b/gu, 'district')
    .replace(/\s+/gu, ' ')
    .trim();
}

function ilSpecialDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const wanted = normalizeIlSpecialDistrictName(
    named !== '' ? named : (row.jurisdiction_text ?? ''),
  );
  if (wanted === '') return null;
  const exact = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'special_district' && normalizeIlSpecialDistrictName(unit.name) === wanted,
  );
  if (exact.length > 0) return disambiguateByCounty(exact, row, parse);
  const looseWanted = wanted.replace(/\bpublic library district\b/gu, 'library district');
  const loose = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'special_district' &&
      normalizeIlSpecialDistrictName(unit.name).replace(
        /\bpublic library district\b/gu,
        'library district',
      ) === looseWanted,
  );
  return disambiguateByCounty(loose, row, parse);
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
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  'clerk and recorder': { type: 'county-clerk', suffix: 'clerk' },
  'clerk & recorder': { type: 'county-clerk', suffix: 'clerk' },
  'clerk and ex officio recorder': { type: 'county-clerk', suffix: 'clerk' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  'treasurer and collector': { type: 'county-treasurer', suffix: 'treasurer' },
  'treasurer & collector': { type: 'county-treasurer', suffix: 'treasurer' },
  'treasurer and ex officio collector': { type: 'county-treasurer', suffix: 'treasurer' },
  'treasurer and tax collector': { type: 'county-treasurer', suffix: 'treasurer' },
  "state's attorney": { type: 'district-attorney', suffix: "state's attorney" },
  'states attorney': { type: 'district-attorney', suffix: "state's attorney" },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  recorder: { type: 'county-row-other', suffix: 'recorder' },
  'clerk of the circuit court': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  'circuit clerk': { type: 'county-row-other', suffix: 'clerk of the circuit court' },
  auditor: { type: 'county-row-other', suffix: 'auditor' },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  'supervisor of assessments': { type: 'county-assessor', suffix: 'assessor' },
};

const CIRCUIT_ORDINAL_PATTERN =
  'first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|twenty[- ]first|twenty[- ]second|twenty[- ]third|twenty[- ]fourth';

export const IL_RESULTS_CONTEST_RULES: readonly IlResultsContestRule[] = [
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
      return tigerSeat('us-house', 'cd', 2, 17)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx(
      '(?:illinois )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of illinois)?',
    ),
    resolve: statewideByTitle('governor', 'governor of illinois'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:illinois )?(?:lieutenant|lt\\.?) governor(?: of illinois)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of illinois'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:illinois )?attorney general(?: of illinois)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of illinois'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:illinois )?secretary of state(?: of illinois)?'),
    resolve: statewideByTitle('secretary-of-state', 'illinois secretary of state'),
  },
  {
    id: 'comptroller',
    test: rx('(?:illinois )?(?:state )?comptroller(?: of illinois)?'),
    resolve: statewideByTitle('statewide-executive-other', 'illinois comptroller'),
  },
  {
    id: 'treasurer',
    test: rx('(?:illinois )?(?:state )?treasurer(?: of illinois)?'),
    resolve: statewideByTitle('state-treasurer', 'illinois treasurer'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:illinois )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 59)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:illinois )?(?:state )?representative(?: in the general assembly)?(?: (?:representative |house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) representative district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 118)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx(
      String.raw`(?:illinois )?(?:justice of the )?supreme court(?: justice)? (?:(?<word>first|second|third|fourth|fifth)|(?<ord>[1-5])(?:st|nd|rd|th)|judicial district (?<n>[1-5])|district (?<n2>[1-5]))(?: judicial)?(?: district)?(?: \(?(?<ret>retention)\)?)?`,
    ),
    resolve: (m, row, parse) => {
      const raw =
        m.groups?.['word'] || m.groups?.['ord'] || m.groups?.['n'] || m.groups?.['n2'] || '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 5) return null;
      const ordWord = NUM_TO_ORDINAL[dist];
      if (ordWord === undefined) return null;
      const suffix = m.groups?.['ret'] ? ' (retention)' : '';
      return statewideByTitle(
        'state-appellate-judge',
        `illinois supreme court justice, ${ordWord} district${suffix}`,
      )(m, row, parse);
    },
  },
  {
    id: 'appellate-court',
    test: rx(
      String.raw`(?:illinois )?(?:judge|justice) of the appellate court(?: (?:(?<word1>first|second|third|fourth|fifth)|(?<ord1>[1-5])(?:st|nd|rd|th)) (?:judicial )?district| district (?<n1>[1-5]))(?: \(?(?<ret1>retention)\)?)?|(?:illinois )?appellate court (?:justice|judge) (?:(?<word2>first|second|third|fourth|fifth)|(?<ord2>[1-5])(?:st|nd|rd|th)|district (?<n2>[1-5]))(?: judicial)?(?: district)?(?: \(?(?<ret2>retention)\)?)?`,
    ),
    resolve: (m, row, parse) => {
      const raw =
        m.groups?.['word1'] ||
        m.groups?.['ord1'] ||
        m.groups?.['n1'] ||
        m.groups?.['word2'] ||
        m.groups?.['ord2'] ||
        m.groups?.['n2'] ||
        '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 5) return null;
      const ordWord = NUM_TO_ORDINAL[dist];
      if (ordWord === undefined) return null;
      const isRet = Boolean(m.groups?.['ret1'] || m.groups?.['ret2']);
      const suffix = isRet ? ' (retention)' : '';
      return statewideByTitle(
        'state-appellate-judge',
        `illinois appellate court justice, ${ordWord} district${suffix}`,
      )(m, row, parse);
    },
  },
  {
    id: 'cook-circuit-court',
    test: rx(
      String.raw`(?:judge of the )?(?:cook county )?circuit court(?: of cook county)?(?: judge)?`,
    ),
    resolve: (_m, row, parse) =>
      statewideByTitle('trial-judge', 'judge of the circuit court of cook county')(_m, row, parse),
  },
  {
    id: 'resident-circuit-judge',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) county )?resident circuit judge (?:(?<word>${CIRCUIT_ORDINAL_PATTERN})|(?<ord>\d{1,2})(?:st|nd|rd|th)|circuit (?<n>\d{1,2}))(?: judicial)?(?: circuit)?`,
    ),
    resolve: (m, row, parse) => {
      const county = ilCounty(m.groups?.['county'] ?? '', row, parse);
      const raw = m.groups?.['word'] || m.groups?.['ord'] || m.groups?.['n'] || '';
      const num = raw !== '' ? parseOrdOrNum(raw) : null;
      if (county === null || num === null || num < 1 || num > 24) return null;
      const ordWord = NUM_TO_ORDINAL[num];
      if (ordWord === undefined) return null;
      const wanted = `${normaliseOfficeText(county.name)} resident circuit judge, ${ordWord} circuit`;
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
    id: 'circuit-court-judge',
    test: rx(
      String.raw`(?:judge of the )?circuit court(?: judge)? (?:(?<word>${CIRCUIT_ORDINAL_PATTERN})|(?<ord>\d{1,2})(?:st|nd|rd|th)|circuit (?<n>\d{1,2}))(?: judicial)?(?: circuit)?(?: \(?(?<ret>retention)\)?)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['word'] || m.groups?.['ord'] || m.groups?.['n'] || '';
      const num = raw !== '' ? parseOrdOrNum(raw) : null;
      if (num === null || num < 1 || num > 24) return null;
      const ordWord = NUM_TO_ORDINAL[num];
      if (ordWord === undefined) return null;
      const suffix = m.groups?.['ret'] ? ' (retention)' : '';
      return statewideByTitle(
        'trial-judge',
        `judge of the circuit court, ${ordWord} circuit${suffix}`,
      )(m, row, parse);
    },
  },
  {
    id: 'cook-board-president',
    test: rx(
      String.raw`president(?: of the)? cook county board(?: of commissioners)?|cook county board president`,
    ),
    resolve: (_m, row, parse) => {
      const cook = ilCounty('cook', row, parse);
      if (cook === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === cook.key &&
            office.officeTypeId === 'county-executive',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'cook-board-of-review',
    test: rx(
      String.raw`(?:cook county )?(?:commissioner of the )?board of review(?: (?:district|dist) (?<n>[1-3]))?`,
    ),
    resolve: (m, row, parse) => {
      const cook = ilCounty('cook', row, parse);
      const n = readNumber(m, row);
      if (cook === null || n === null || n < 1 || n > 3) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === cook.key &&
            office.officeTypeId === 'board-of-review' &&
            seatMatches(office, cook.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:members? (?:of (?:the )?)?)?(?:(?<county>[a-z .'-]+?) )?(?:county )?(?:board of (?:county )?commissioners|county board|county commissioners?)(?: members?| commissioners?)?(?: at[- ]large)?(?: (?:district|dist|no) (?<n>\d{1,2})| (?<ord>\d{1,2})(?:st|nd|rd|th) district)?`,
    ),
    resolve: (m, row, parse) => {
      const county = ilCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['n'] || m.groups?.['ord'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, county.key, 'district', n)),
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
      String.raw`(?:(?:county )?(?<role1>clerk of the circuit court|circuit clerk|state'?s attorney|sheriff|coroner|recorder|auditor|supervisor of assessments)|county (?<role3>clerk(?: (?:and|&) (?:ex officio )?recorder)?|treasurer(?: (?:and|&) (?:ex officio )?(?:tax )?collector)?|assessor)|(?<county>[a-z .'-]+?) county (?<role2>clerk of the circuit court|circuit clerk|state'?s attorney|sheriff|coroner|clerk(?: (?:and|&) (?:ex officio )?recorder)?|treasurer(?: (?:and|&) (?:ex officio )?(?:tax )?collector)?|recorder|auditor|assessor|supervisor of assessments))`,
    ),
    resolve: (m, row, parse) => {
      const county = ilCounty(m.groups?.['county'] ?? '', row, parse);
      const roleKey = m.groups?.['role1'] || m.groups?.['role2'] || m.groups?.['role3'] || '';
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
    id: 'township-office',
    test: rx(
      String.raw`(?:(?<twp1>[a-z .'-]+?) )?township (?:for )?(?:road district )?(?:township )?(?<role1>supervisor|clerk|board of trustees|trustees?|highway commissioner|assessor)|(?:township )?(?:road district )?(?<role2>supervisor|clerk|board of trustees|trustees?|highway commissioner|assessor)(?: (?:of|for)(?: the)?)? (?<twp2>[a-z .'-]+?) township`,
    ),
    resolve: (m, row, parse) => {
      const twp = ilTownship(m.groups?.['twp1'] || m.groups?.['twp2'] || '', row, parse);
      if (twp === null) return null;
      const roleRaw = m.groups?.['role1'] || m.groups?.['role2'] || '';
      let type = 'township-officer';
      let suffix = roleRaw;
      if (roleRaw === 'supervisor') {
        type = 'township-board';
        suffix = 'supervisor';
      } else if (roleRaw.includes('trustee')) {
        type = 'township-board';
        suffix = 'board of trustees';
      } else if (roleRaw === 'assessor') {
        type = 'county-assessor';
        suffix = 'assessor';
      }
      const wanted = `${normaliseOfficeText(twp.name)} ${suffix}`;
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
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?:city mayor|village president|mayor|president) (?:(?:for|of) (?:the )?)?(?:(?<dup>[a-z .'-]+?) )?(?:city|village|town) of (?<city2>[a-z .'-]+)|(?:city|village|town) of (?<city3>[a-z .'-]+?) (?:for )?(?:city mayor|village president|mayor|president)|(?:(?<city1>(?!city\b|village\b|town\b)[a-z .'-]+?) )?(?:city mayor|village president|village mayor|mayor))`,
    ),
    resolve: (m, row, parse) => {
      const city = ilCity(
        m.groups?.['city1'] || m.groups?.['city2'] || m.groups?.['city3'] || '',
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
    id: 'city-officer',
    test: rx(
      String.raw`(?:(?:city |village )?(?<role1>clerk|treasurer) (?:(?:for|of) (?:the )?)?(?:(?<dup>[a-z .'-]+?) )?(?:city|village|town) of (?<city2>[a-z .'-]+)|(?:city|village|town) of (?<city3>[a-z .'-]+?) (?:for )?(?:city |village )?(?<role3>clerk|treasurer)|(?:(?<city1>(?!city\b|village\b|town\b)[a-z .'-]+?) )?(?:city |village )?(?<role2>clerk|treasurer))`,
    ),
    resolve: (m, row, parse) => {
      const city = ilCity(
        m.groups?.['city1'] || m.groups?.['city2'] || m.groups?.['city3'] || '',
        row,
        parse,
      );
      const role = m.groups?.['role1'] || m.groups?.['role2'] || m.groups?.['role3'] || '';
      if (city === null || role === '') return null;
      const wanted = `${normaliseOfficeText(city.name)} ${role}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-council',
    test: rx(
      String.raw`(?:(?:city|village|town) of (?<city3>[a-z .'-]+?)(?: (?:ward (?<w3>${WARD_OR_DIST_NUM})|district (?<d3>${WARD_OR_DIST_NUM})))? (?:for )?|(?:(?<city1>(?!city\b|village\b|town\b|ward\b|\d+(?:st|nd|rd|th)\s+ward\b)[a-z .'-]+?)(?: (?:ward (?<w1>${WARD_OR_DIST_NUM})|district (?<d1>${WARD_OR_DIST_NUM})))? ))?(?:(?:ward (?<nPre>\d{1,2})|(?<ordPre>\d{1,2})(?:st|nd|rd|th) ward) )?(?:alder(?:person|man|woman)s?|(?:city )?council(?: ?(?:member|person)s?)?|(?:village |city )?trustees?|board of trustees|city commissioners?|commissioners?)(?: (?:for )?(?:(?<atlarge>at[- ]large)|ward (?<n>${WARD_OR_DIST_NUM})|(?<ord>\d{1,2})(?:st|nd|rd|th) ward|district (?<d2>${WARD_OR_DIST_NUM})))?(?: (?:(?:for|of) (?:the )?)?(?:city|village|town) of (?<city2>[a-z .'-]+?)(?: (?:ward (?<w2>${WARD_OR_DIST_NUM})|district (?<d4>${WARD_OR_DIST_NUM})))?)?`,
    ),
    resolve: (m, row, parse) => {
      const rawCity = m.groups?.['city1'] || m.groups?.['city2'] || m.groups?.['city3'] || '';
      if (
        /\b(?:park\s+district|library|fire|school|water|sanitary|township|county|regional)\b/u.test(
          rawCity,
        )
      ) {
        return null;
      }
      const city = ilCity(rawCity, row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      const isAtLarge = Boolean(
        m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? ''),
      );
      if (isAtLarge) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => normaliseOfficeText(office.title).endsWith('at large')),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const wardRaw =
        m.groups?.['ord'] ||
        m.groups?.['n'] ||
        m.groups?.['ordPre'] ||
        m.groups?.['nPre'] ||
        m.groups?.['w1'] ||
        m.groups?.['w2'] ||
        m.groups?.['w3'] ||
        '';
      const distRaw =
        m.groups?.['d1'] || m.groups?.['d2'] || m.groups?.['d3'] || m.groups?.['d4'] || '';
      const merged = Object.assign([], m, {
        groups: { n: wardRaw || distRaw },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        const bySlot = seats.filter(
          (office) =>
            seatMatches(office, city.key, 'ward', n) ||
            seatMatches(office, city.key, 'district', n),
        );
        return resolveBoardSeat({
          offices: seats,
          matched: bySlot,
          seat: { kind: wardRaw !== '' ? 'ward' : 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'regional-school-board',
    test: rx(
      String.raw`(?:members? (?:of (?:the )?)?)?(?:(?<county1>[a-z .'-]+?) (?:county )?)?regional (?:board of school trustees|school board trustees?)(?: (?:of|for) (?<county2>[a-z .'-]+?) county)?|(?<county3>[a-z .'-]+?) county for regional board of school trustees`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county1'] || m.groups?.['county2'] || m.groups?.['county3'] || '';
      if (/\band\b|&/u.test(named)) return null;
      const county = ilCounty(named, row, parse);
      if (county === null) return null;
      const wanted = `regional board of school trustees of ${normaliseOfficeText(county.name)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'school-board' &&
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
      String.raw`(?:(?:members? (?:of (?:the )?)?)?(?:board of education|school board|board of trustees)(?: members?)?(?: (?:of|for)(?: the)?)? (?<school2>[a-z0-9 #.\/'-]+)|(?<school1>[a-z0-9 #.\/'-]+?) (?:for )?(?:members? (?:of (?:the )?)?)?(?:(?:board of education|board of trustees|school board)(?: members?)?|community college(?: district)?(?: board of trustees| trustees?)?|board(?: member| members)?|trustees?)|(?:board of education|board of trustees|school board|community college(?: district)?(?: board of trustees)?)(?: members?)?)`,
    ),
    resolve: (m, row, parse) => {
      const rawSchool = m.groups?.['school1'] || m.groups?.['school2'] || '';
      if (
        /\b(?:library|park\s+district|fire|water|sanitary|village|township|congressional townships?)\b/u.test(
          rawSchool,
        )
      ) {
        return null;
      }
      const school = ilSchoolDistrict(rawSchool, row, parse);
      if (school === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === school.key &&
            (office.officeTypeId === 'school-board' ||
              office.officeTypeId === 'community-college-board'),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'special-district',
    test: rx(
      String.raw`(?:(?:(?:park |public library |library |fire |water )?(?:board )?(?:commissioners?|trustees?|directors?|board of (?:commissioners|trustees)))(?: (?:of|for)(?: the)?)? (?<sd2>[a-z0-9 &#.\/'-]+? (?:park(?: district)?|(?:public )?library district|fire protection district|water(?: reclamation| rec| conservancy)? district|sanitary district|fpd|pld))|(?<sd1>[a-z0-9 &#.\/'-]+? (?:park district|(?:public )?library district|fire protection district|water(?: reclamation| rec| conservancy)? district|sanitary district|fpd|pld))(?: (?:for )?(?:park |public library |library |fire |water )?(?:board of )?(?:commissioners?|trustees?|directors?|board))?(?: district (?<n>\d{1,2}))?|(?:city|village|town) of (?<muniLib>[a-z .'-]+?) (?:public )?library trustees?)`,
    ),
    resolve: (m, row, parse) => {
      const rawSd =
        m.groups?.['sd1'] ||
        m.groups?.['sd2'] ||
        (m.groups?.['muniLib'] ? `${m.groups['muniLib']} public library district` : '');
      const district = ilSpecialDistrict(
        rawSd.endsWith(' park') ? `${rawSd} district` : rawSd,
        row,
        parse,
      );
      if (district === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === district.key &&
            (office.officeTypeId === 'special-district-other' ||
              office.officeTypeId === 'fire-district-board' ||
              office.officeTypeId === 'water-district-board'),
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
  if (parse.state !== 'IL') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of IL_RESULTS_CONTEST_RULES) {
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
