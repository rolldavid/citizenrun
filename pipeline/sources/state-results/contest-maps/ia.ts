// Iowa's results contest map (PIPE-results-state): federal, statewide, legislative, county, and
// municipal contests from Iowa Clarity ENR exports (`ia-clarity-results`) and Secretary of State
// canvass files (`ia-sos-results`). Every office type and title matches data/templates/ia/*.yaml
// and s04-expand; placeholder offices never qualify. Presidential tickets, judicial retention
// ballots, public measures, and ambiguous or out-of-range contests return null.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:IA';
const STATE_FIPS = '19';

/** One family of IA results contest names: its test over normalised text and resolver. */
export type IaResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

/** Optional trailing party marker in Clarity primary exports (` - Democratic`, ` - Democratic Party`, ` (REP)`). */
const PARTY_TAIL = String.raw`(?: (?:- )?(?:(?:democratic|republican|libertarian)(?: party)?|dem|rep|lib)| \((?:dem|rep|lib|democratic|republican|libertarian)\))?`;
/** Optional vacancy marker on single-seat county, city, school, or legislative contests (`To Fill a Vacancy`, `- To Fill Vacancy`, `Unexpired Term`). */
const VACANCY_TAIL = String.raw`(?:(?:\s*-\s*|\s+)(?:to fill (?:a |the )?vacan(?:cy|cncy|cny)|(?:unexpired|partial|short)(?: \d{1,2}[- ]?(?:year|yr)s?)? term))?`;
/** Optional trailing term-length suffix printed on some city and school contests (`2-year`, `4-year Term`). */
const TERM_TAIL = String.raw`(?: \d{1,2}[- ]year(?: term)?)?`;
/** Optional printed term length in Iowa special-district contest titles (`- 6 Year Term`, `(4 Year)`, `2 Yr`). */
const TERM_YEARS_TAIL = String.raw`(?:(?:, | - | )?(?:\()?for )?(?:(?:, | - | )?\(?(?:\d{1,2}|one|two|three|four|five|six|eight)[- ]?(?:year|yr)s?(?: (?:unexpired |partial |short )?term)?\)?)?`;
/** Separator between an office title and a district/ward label (` `, `, `, ` - `). */
const SEP = String.raw`(?:, | - | )`;
/** Non-office ballot measure headings that must never resolve to an office. */
const IA_MEASURE_RE =
  /\b(?:public measure|constitutional amendment|referendum|proposition|question)\b/u;

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** The one qualifying non-placeholder office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  const [only] = real;
  if (real.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** A positive integer district number from the regex capture or from `row.district_text`. */
function readNumber(m: RegExpExecArray, row: AllowedFilingRow, name = 'n'): number | null {
  const fromTitle = group(m, name);
  if (fromTitle !== '') {
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text);
  const parsed = /^(?:(?:congressional |senate |house )?district |ward )?0*(\d{1,3})$/u.exec(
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
  return normaliseOfficeText(name).replace(/\s+county$/u, '');
}

/** The one Iowa county matching `named` or `row.jurisdiction_text`; null for none or several. */
function iaCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const wanted = countyBase(raw);
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

const IA_TOWNSHIP_SPELLING_ALIASES: Readonly<Record<string, string>> = {
  'crawford|soilder': 'soldier',
  'fayette|pleas valley': 'pleasant valley',
  'floyd|st charles': 'st charles',
  'hancock|twin lake': 'twin lakes',
  'howard|oak dale': 'oakdale',
  'jasper|lynngrove': 'lynn grove',
  'jones|scotch gove': 'scotch grove',
  'lucas|ottercreek': 'otter creek',
  'muscatine|wapsinonic': 'wapsinonoc',
  'scott|allens grove': 'allens grove',
  'wayne|southfork': 'south fork',
  'woodbury|westfork': 'west fork',
};

function townshipBase(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/['’]/gu, '')
    .replace(/\b(?:township|twp\.?)\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

/**
 * The one Iowa township inside `county` matching `raw`. Never cross-matches a namesake township
 * in another county: requires a resolved parent county and either `unit.parentKey === county.key`
 * or a TIGER COUSUB key (`tiger:cousub:<countyFips>*`) matching the county's TIGER FIPS code.
 */
function iaTownship(
  raw: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const county = iaCounty('', row, parse);
  if (county === null) return null;
  const base = townshipBase(raw);
  if (base === '') return null;
  const cBase = countyBase(county.name);
  const canonical = IA_TOWNSHIP_SPELLING_ALIASES[`${cBase}|${base}`] ?? base;
  const countyDistrict = parse.districts.find(
    (d) => d.jurisdictionKey === county.key && /^tiger:county:(19\d{3})$/u.test(d.key),
  );
  const countyFips = countyDistrict?.key.slice('tiger:county:'.length) ?? null;
  const found = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'township' &&
      (unit.parentKey === county.key ||
        (countyFips !== null && unit.key.startsWith(`tiger:cousub:${countyFips}`))) &&
      townshipBase(unit.name) === canonical,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The one Iowa city matching `raw` (`Des Moines`, `Des Moines city`, `City of Des Moines`). */
function iaCity(raw: string, parse: ParseContext): ContestJurisdiction | null {
  const norm = normaliseOfficeText(raw)
    .replace(/^city of /u, '')
    .replace(/\s*-\s*$/u, '')
    .replace(/ city$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  if (found.length === 1) return found[0] ?? null;
  if (found.length === 0) {
    const dotless = norm.replace(/\./gu, '');
    const dotlessNames = new Set([dotless, `${dotless} city`]);
    const relaxed = parse.jurisdictions.filter(
      (unit) =>
        unit.kind === 'city' &&
        dotlessNames.has(normaliseOfficeText(unit.name).replace(/\./gu, '')),
    );
    if (relaxed.length === 1) return relaxed[0] ?? null;
  }
  return null;
}

const IA_SCHOOL_SPELLING_ALIASES: Readonly<Record<string, string>> = {
  'belle plain': 'belle plaine',
};

/** The one Iowa school district matching `raw` (`Des Moines`, `Des Moines CSD`, `Des Moines Community School District`). */
function iaSchoolDistrict(raw: string, parse: ParseContext): ContestJurisdiction | null {
  const stripped = normaliseOfficeText(raw)
    .replace(
      /\s+(?:community school district|independent school district|school district|csd|isd)$/u,
      '',
    )
    .trim();
  const norm = IA_SCHOOL_SPELLING_ALIASES[stripped] ?? stripped;
  if (norm === '') return null;
  const names = new Set([
    norm,
    `${norm} community school district`,
    `${norm} school district`,
    `${norm} independent school district`,
    `${norm} independent community school district`,
  ]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The one Iowa community college matching `raw`. */
function iaCommunityCollege(raw: string, parse: ParseContext): ContestJurisdiction | null {
  const norm = normaliseOfficeText(raw);
  const canonical = norm === 'dmacc' ? 'des moines area community college' : norm;
  if (canonical === '') return null;
  const names = new Set([canonical, `${canonical} district`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The one Iowa sanitary, lighting, or recreational lake special district matching `raw`. */
function iaSanitaryLightLakeDistrict(raw: string, parse: ParseContext): ContestJurisdiction | null {
  const norm = normaliseOfficeText(raw).trim();
  if (norm === '') return null;
  const variants = new Set<string>([norm]);
  if (norm.endsWith(' sanitary district')) {
    const base = norm.slice(0, -' sanitary district'.length).trim();
    if (base !== '') {
      variants.add(`${base} sanitary sewer district`);
    }
  } else if (norm.endsWith(' sanitary sewer district')) {
    const base = norm.slice(0, -' sanitary sewer district'.length).trim();
    if (base !== '') {
      variants.add(`${base} sanitary district`);
    }
  } else if (/(?:benefited )?(?:street )?light(?:ing)? district$/u.test(norm)) {
    const base = norm.replace(/\s+(?:benefited )?(?:street )?light(?:ing)? district$/u, '').trim();
    if (base !== '') {
      variants.add(`${base} light district`);
      variants.add(`${base} lighting district`);
      variants.add(`${base} street light district`);
      variants.add(`${base} street lighting district`);
      variants.add(`${base} benefited street light district`);
      variants.add(`${base} benefited street lighting district`);
    }
  } else if (/(?:benefited )?(?:recreational )?lake district$/u.test(norm)) {
    const base = norm.replace(/\s+(?:benefited )?(?:recreational )?lake district$/u, '').trim();
    if (base !== '') {
      variants.add(`${base} lake district`);
      variants.add(`${base} recreational lake district`);
      variants.add(`${base} benefited recreational lake district`);
    }
  }
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'special_district' && variants.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

const COUNTY_ROW_ROLES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly suffix: string }>
> = {
  auditor: { officeTypeId: 'county-clerk', suffix: 'auditor' },
  'auditor and commissioner of elections': { officeTypeId: 'county-clerk', suffix: 'auditor' },
  'auditor & commissioner of elections': { officeTypeId: 'county-clerk', suffix: 'auditor' },
  sheriff: { officeTypeId: 'sheriff', suffix: 'sheriff' },
  treasurer: { officeTypeId: 'county-treasurer', suffix: 'treasurer' },
  recorder: { officeTypeId: 'county-row-other', suffix: 'recorder' },
  attorney: { officeTypeId: 'district-attorney', suffix: 'attorney' },
  'agricultural extension council': {
    officeTypeId: 'special-district-other',
    suffix: 'agricultural extension council',
  },
};

export const IA_RESULTS_CONTEST_RULES: readonly IaResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx(`(?:united states|u\\.? ?s\\.?) (?:senator|senate)${PARTY_TAIL}`),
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
      `(?:(?:united states|u\\.? ?s\\.?) rep(?:resentative|\\.)|representative in congress)(?:${SEP}(?:congressional )?district 0*(?<n>\\d{1,2}))?${PARTY_TAIL}`,
    ),
    resolve: tigerSeat('us-house', 'cd', 2, 4),
  },
  {
    id: 'governor',
    test: rx(
      `governor(?: (?:and|\\/|&) (?:lieutenant|lt\\.?) governor|\\s*\\/\\s*(?:lieutenant|lt\\.?) governor)?${PARTY_TAIL}`,
    ),
    resolve: statewideByTitle('governor', 'governor of iowa'),
  },
  {
    id: 'lieutenant-governor',
    test: rx(`(?:lieutenant|lt\\.?) governor${PARTY_TAIL}`),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of iowa'),
  },
  {
    id: 'secretary-of-state',
    test: rx(`(?:iowa )?secretary of state${PARTY_TAIL}`),
    resolve: statewideByTitle('secretary-of-state', 'iowa secretary of state'),
  },
  {
    id: 'auditor-of-state',
    test: rx(`(?:(?:iowa )?auditor of state|state auditor)${PARTY_TAIL}`),
    resolve: statewideByTitle('statewide-executive-other', 'iowa auditor of state'),
  },
  {
    id: 'treasurer-of-state',
    test: rx(`(?:(?:iowa )?treasurer of state|state treasurer)${PARTY_TAIL}`),
    resolve: statewideByTitle('state-treasurer', 'iowa treasurer of state'),
  },
  {
    id: 'secretary-of-agriculture',
    test: rx(`(?:iowa )?secretary of agriculture${PARTY_TAIL}`),
    resolve: statewideByTitle('statewide-executive-other', 'iowa secretary of agriculture'),
  },
  {
    id: 'attorney-general',
    test: rx(`(?:iowa )?attorney general${PARTY_TAIL}`),
    resolve: statewideByTitle('attorney-general', 'iowa attorney general'),
  },
  {
    id: 'state-senate',
    test: rx(
      `(?:iowa )?state (?:senator|senate)(?:${SEP}district 0*(?<n>\\d{1,2}))?${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: tigerSeat('state-senate', 'sldu', 3, 50),
  },
  {
    id: 'state-house',
    test: rx(
      `(?:iowa )?state (?:representative|house)(?:${SEP}district 0*(?<n>\\d{1,3}))?${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: tigerSeat('state-house', 'sldl', 3, 100),
  },
  {
    id: 'county-supervisor',
    test: rx(
      `(?:(?:(?<county>(?!county\\b).+?) )?county )?(?:board of supervisors|supervisors?)(?:${SEP}district 0*(?<n>\\d{1,2}))?${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const county = iaCounty(group(m, 'county'), row, parse);
      if (county === null) return null;
      const districtNum = readNumber(m, row);
      const countyName = normaliseOfficeText(county.name);
      const expectedTitle =
        districtNum === null
          ? `${countyName} board of supervisors`
          : `${countyName} board of supervisors, district ${String(districtNum)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            normaliseOfficeText(office.title) === expectedTitle,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-office',
    test: rx(
      `(?:(?<county>(?!county\\b).+?) )?county (?<role>auditor(?: (?:and|&) commissioner of elections)?|sheriff|treasurer|recorder|attorney|agricultural extension council)${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const county = iaCounty(group(m, 'county'), row, parse);
      const role = COUNTY_ROW_ROLES[group(m, 'role')];
      if (county === null || role === undefined) return null;
      const expectedTitle = `${normaliseOfficeText(county.name)} ${role.suffix}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === role.officeTypeId &&
            normaliseOfficeText(office.title) === expectedTitle,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-hospital-trustees',
    test: rx(
      `(?:(?:(?<county>(?!county\\b).+?) )?county (?:(?:public )?hospital|health center) (?:board of )?tru(?:e)?stees?|(?<broadlawns>broadlawns)(?: (?:medical center|hospital))? trustees?|(?<sunnycrest>sunnycrest manor)(?: hospital)? trustees?)${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      let countyName = group(m, 'county');
      if (group(m, 'broadlawns') !== '') {
        if (row.jurisdiction_text !== null && countyBase(row.jurisdiction_text) !== 'polk') {
          return null;
        }
        countyName = 'polk';
      } else if (group(m, 'sunnycrest') !== '') {
        if (row.jurisdiction_text !== null && countyBase(row.jurisdiction_text) !== 'dubuque') {
          return null;
        }
        countyName = 'dubuque';
      }
      const county = iaCounty(countyName, row, parse);
      if (county === null) return null;
      const expectedTitle = `${normaliseOfficeText(county.name)} hospital trustees`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'hospital-district-board' &&
            normaliseOfficeText(office.title) === expectedTitle,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'community-college-board',
    test: rx(
      `(?<college>.+? community college|dmacc)(?:${SEP}| )(?:board of (?:directors|trustees)|directors?|trustees?)(?:${SEP}(?:director )?district 0*(?<n>\\d{1,2}))?${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const college = iaCommunityCollege(group(m, 'college'), parse);
      if (college === null) return null;
      const districtNum = readNumber(m, row);
      const base = normaliseOfficeText(college.name);
      const offices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === college.key &&
          office.officeTypeId === 'community-college-board',
      );
      if (districtNum === null) {
        return pickOne(
          offices.filter((office) => !/, district \d+$/u.test(normaliseOfficeText(office.title))),
          row,
          parse,
        );
      }
      const suffix = `, district ${String(districtNum)}`;
      return pickOne(
        offices.filter((office) => {
          const t = normaliseOfficeText(office.title);
          return t.startsWith(base) && t.endsWith(suffix);
        }),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      `(?<district>.+? (?:community school district|independent school district|school district|csd|isd)) (?:board of directors|school board(?: member| director)?|director)(?:${SEP}(?:director )?district 0*(?<n>\\d{1,2}))?${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const district = iaSchoolDistrict(group(m, 'district'), parse);
      if (district === null) return null;
      const districtNum = readNumber(m, row);
      const base = normaliseOfficeText(district.name);
      const offices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === district.key &&
          office.officeTypeId === 'school-board',
      );
      if (districtNum !== null) {
        const expectedTitle = `${base} board of directors, district ${String(districtNum)}`;
        return resolveBoardSeat({
          offices,
          matched: offices.filter((office) => normaliseOfficeText(office.title) === expectedTitle),
          seat: { kind: 'district', value: districtNum },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const expectedTitle = `${base} board of directors`;
      return pickOne(
        offices.filter((office) => normaliseOfficeText(office.title) === expectedTitle),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-director',
    test: rx(
      `(?<district>.+?) school director${VACANCY_TAIL} (?:(?<atlarge>at[- ]large)|district 0*(?<n>\\d{1,2})(?: ?[a-z])?(?: at[- ]large)?|(?<area>.+?))${TERM_TAIL}${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const district = iaSchoolDistrict(group(m, 'district'), parse);
      if (district === null) return null;
      const districtNum = readNumber(m, row);
      const base = normaliseOfficeText(district.name);
      const offices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === district.key &&
          office.officeTypeId === 'school-board',
      );
      if (districtNum !== null) {
        const expectedTitle = `${base} board of directors, district ${String(districtNum)}`;
        const exact = pickOne(
          offices.filter((office) => normaliseOfficeText(office.title) === expectedTitle),
          row,
          parse,
        );
        if (exact !== null) return exact;
      }
      const boardWide = pickOne(
        offices.filter(
          (office) => normaliseOfficeText(office.title) === `${base} board of directors`,
        ),
        row,
        parse,
      );
      return boardWide ?? pickOne(offices, row, parse);
    },
  },
  {
    id: 'soil-water',
    test: rx(
      `(?:(?<county>(?!county\\b).+?) county )?soil and water conservation district commissioners?${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const county = iaCounty(group(m, 'county'), row, parse);
      if (county === null) return null;
      const wanted = countyBase(county.name);
      const districts = parse.jurisdictions.filter(
        (unit) =>
          unit.kind === 'special_district' &&
          (normaliseOfficeText(unit.name) ===
            `${wanted} county soil and water conservation district` ||
            normaliseOfficeText(unit.name) === `${wanted} soil and water conservation district`),
      );
      if (districts.length !== 1 || districts[0] === undefined) return null;
      const unitKey = districts[0].key;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unitKey &&
            office.officeTypeId === 'soil-water-conservation-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'sanitary-light-lake-district',
    test: rx(
      `(?<district>.+? (?:sanitary(?: sewer)?|(?:benefited )?(?:street )?light(?:ing)?|(?:benefited )?(?:recreational )?lake) district)(?:(?:, | - | )(?:board of trustees|board of directors|trustees?|directors?|commissioners?|board))?${TERM_YEARS_TAIL}${VACANCY_TAIL}${TERM_YEARS_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const district = iaSanitaryLightLakeDistrict(group(m, 'district'), parse);
      if (district === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === district.key &&
            (office.officeTypeId === 'water-district-board' ||
              office.officeTypeId === 'special-district-other'),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-mayor',
    test: rx(
      `(?:(?:(?<city>.+?)(?: - | ))?mayor|mayor - (?<city2>.+?))${TERM_TAIL}${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const cityName = group(m, 'city') || group(m, 'city2') || (row.jurisdiction_text ?? '');
      const city = iaCity(cityName, parse);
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
    id: 'municipal-council',
    test: rx(
      `(?:(?<city>.+?)(?: - | ))?(?:city )?council(?: member|person)?${VACANCY_TAIL}(?:(?:, | - |-| )(?:(?<atlarge>at[- ]large)|ward 0*(?<ward>\\d{1,2})))?${TERM_TAIL}${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const cityName = group(m, 'city') || (row.jurisdiction_text ?? '');
      const city = iaCity(cityName, parse);
      if (city === null) return null;
      const cityTitle = normaliseOfficeText(city.name);
      const ward = group(m, 'ward');
      const atLarge = group(m, 'atlarge') !== '';
      const councilOffices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (ward !== '') {
        const expectedTitle = `${cityTitle} council, ward ${String(Number(ward))}`;
        return resolveBoardSeat({
          offices: councilOffices,
          matched: councilOffices.filter(
            (office) => normaliseOfficeText(office.title) === expectedTitle,
          ),
          seat: { kind: 'ward', value: Number(ward) },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      if (atLarge) {
        const resolved = resolveBoardSeat({
          offices: councilOffices,
          matched: councilOffices.filter(
            (office) => normaliseOfficeText(office.title) === `${cityTitle} council, at large`,
          ),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
        if (resolved !== null) return resolved;
        const hasWardSeats = councilOffices.some((office) =>
          /,\s*(?:ward|district)\s+\d+$/u.test(normaliseOfficeText(office.title)),
        );
        if (hasWardSeats) return null;
      }
      return pickOne(
        councilOffices.filter(
          (office) => normaliseOfficeText(office.title) === `${cityTitle} council`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-hospital-trustees',
    test: rx(
      `(?:(?<city>.+?)(?: - | ))?(?:city )?hospital(?: board of)? trustees?${TERM_TAIL}${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const cityName = group(m, 'city') || (row.jurisdiction_text ?? '');
      const city = iaCity(cityName, parse);
      if (city === null) return null;
      const cityTitle = normaliseOfficeText(city.name);
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title) === `${cityTitle} hospital board of trustees`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-park-board',
    test: rx(
      `(?:(?<city>.+?)(?: - | ))?park (?:board(?: member)?|commissioner|trustee)s?${TERM_TAIL}${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const cityName = group(m, 'city') || (row.jurisdiction_text ?? '');
      const city = iaCity(cityName, parse);
      if (city === null) return null;
      const cityTitle = normaliseOfficeText(city.name);
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title) === `${cityTitle} park board`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-treasurer',
    test: rx(`(?:(?<city>.+?)(?: - | ))?city treasurer${TERM_TAIL}${VACANCY_TAIL}${PARTY_TAIL}`),
    resolve: (m, row, parse) => {
      const cityName = group(m, 'city') || (row.jurisdiction_text ?? '');
      const city = iaCity(cityName, parse);
      if (city === null) return null;
      const cityTitle = normaliseOfficeText(city.name);
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title) === `${cityTitle} treasurer`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-library-trustees',
    test: rx(
      `(?:(?<city>.+?)(?: - | ))?(?:city |public )?library(?: board of)? trustees?${TERM_TAIL}${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const cityName = group(m, 'city') || (row.jurisdiction_text ?? '');
      const city = iaCity(cityName, parse);
      if (city === null) return null;
      const cityTitle = normaliseOfficeText(city.name);
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === city.key &&
            office.officeTypeId === 'city-officer' &&
            normaliseOfficeText(office.title) === `${cityTitle} library board of trustees`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'township-trustee',
    test: rx(
      `(?<township>.+?)\\s*(?:township township|township|twp\\.?) (?:trustees?|tustee)(?: (?:20\\d{2} term|\\d+ year term|\\(?unexpired term\\)?))?${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const township = iaTownship(group(m, 'township'), row, parse);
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
    id: 'township-clerk',
    test: rx(
      `(?<township>.+?)\\s*(?:township township|township|twp\\.?) clerk(?: (?:20\\d{2} term|\\d+ year term|\\(?unexpired term\\)?))?${VACANCY_TAIL}${PARTY_TAIL}`,
    ),
    resolve: (m, row, parse) => {
      const township = iaTownship(group(m, 'township'), row, parse);
      if (township === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === township.key &&
            office.officeTypeId === 'township-officer',
        ),
        row,
        parse,
      );
    },
  },
];

/** The first rule whose test matches the contest name, with its match; null when none does. */
export function iaResultsRuleOf(
  contestName: string,
): { rule: IaResultsContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(contestName);
  if (IA_MEASURE_RE.test(text)) return null;
  for (const rule of IA_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The office slug and optional seat label of the one Iowa office a results contest places; null when none or several fit. */
export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'IA') return null;
  const found = iaResultsRuleOf(row.office_text);
  if (found === null) return null;
  const placed = found.rule.resolve(found.match, row, parse);
  if (placed === null) return null;
  return typeof placed === 'string' ? { officeSlug: placed, seatLabel: null } : placed;
}

/** The slug of the one Iowa office a results contest places; null when none or several fit. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveOfficeWithSeat(row, parse)?.officeSlug ?? null;
}
