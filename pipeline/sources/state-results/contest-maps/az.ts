// Arizona results contest map: federal, statewide, legislative, judicial, county, municipal, and
// school board contests matched against the offices produced from data/templates/az/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat, SubDistrictKind } from './sole-board.ts';

const STATE_KEY = 'state:AZ';
const STATE_FIPS = '04';

export type AzResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|proposition|prop\.?\s*\d|ballot (?:measure|question)|initiative|referendum|constitutional amendment|recall|retain(?:ed|ing)?|retention|shall .+ be retained|precinct committee(?:man|woman|person)|state committee|central committee)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|no labels|nonpartisan|dem|rep|lib|grn)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib|grn)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|lib|grn|d|r|l|g|np)\))+$/u;
const TERM_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:\(?(?:unexpired|full|short|partial|2[- ]?year|4[- ]?year|2yr|4yr|2[- ]?yr|4[- ]?yr|to fill (?:a )?vacancy)(?: term)?\)?|special(?: election)?|\(?(?:vote for|elect)(?: up to)? \d{1,2}\)?))+$/u;

function cleanHeading(raw: string): string {
  let text = normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\bu\.?\s*s\.?\s*d\.?\b/gu, 'usd')
    .replace(/\be\.?\s*s\.?\s*d\.?\b/gu, 'esd')
    .replace(/\bu\.?\s*h\.?\s*s\.?\s*d\.?\b/gu, 'uhsd')
    .replace(/\bh\.?\s*s\.?\s*d\.?\b/gu, 'hsd')
    .replace(/\bs\.?\s*d\.?\b/gu, 'sd')
    .replace(/\bf\.?\s*d\.?\b/gu, 'fd')
    .replace(/\s*[-–—]\s*gbm(?:\s*[-–—]\s*(?:2|4)\s*yr)?\b/gu, ' governing board member')
    .replace(/\bgbm(?:\s*[-–—]?\s*(?:2|4)\s*yr)?\b/gu, 'governing board member')
    .replace(/\bno\.\s*/gu, 'no ')
    .replace(/#\s*(\d{1,3})\b/gu, 'no $1')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  for (let i = 0; i < 3; i += 1) {
    const next = text
      .replace(PARTY_PREFIX, '')
      .replace(PARTY_TAIL, '')
      .replace(TERM_TAIL, '')
      .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (next === text) break;
    text = next;
  }
  return text;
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
    /^(?:(?:congressional |legislative |senate |house |supervisorial )?(?:district|dist|ward|precinct|seat) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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
  return normaliseOfficeText(name)
    .replace(/\s+county$/u, '')
    .trim();
}

function azCounty(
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

function azCity(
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

function expandAzSchoolTokens(value: string): string {
  return normaliseOfficeText(value)
    .replace(/\s*\(\d{3,5}\)/gu, ' ')
    .replace(/\s*\(stedy\)/gu, ' ')
    .replace(/\bj\.?\s*u\.?\s*s\.?\s*d\.?\b/gu, 'joint unified school district')
    .replace(/\bu\.?\s*s\.?\s*d\.?\b/gu, 'unified school district')
    .replace(/\be\.?\s*s\.?\s*d\.?\b/gu, 'elementary school district')
    .replace(/\bu\.?\s*h\.?\s*s\.?\s*d\.?\b/gu, 'union high school district')
    .replace(/\bh\.?\s*s\.?\s*d\.?\b/gu, 'high school district')
    .replace(/\bs\.?\s*d\.?\b/gu, 'school district')
    .replace(/\bcted\b/gu, 'career technical education district')
    .replace(/\bjted\b/gu, 'joint technical education district')
    .replace(/#\s*(\d{1,3})\b/gu, 'no $1')
    .replace(/\bno\.?\s*0*(\d{1,3})\b/gu, 'no $1')
    .replace(/\s+/gu, ' ')
    .trim();
}

function extractAzDistrictNumber(value: string): string | null {
  const expanded = expandAzSchoolTokens(value);
  const m =
    /(?:\bno\s+|(?:school district|unified|elementary|union high|high school|sd)\s+)0*(\d{1,3})$/u.exec(
      expanded,
    );
  return m?.[1] ?? null;
}

function stripAzSchoolSuffixes(value: string, dropNumber: boolean): string {
  let s = expandAzSchoolTokens(value);
  if (dropNumber) {
    s = s.replace(/\s+(?:no\s+)?0*\d{1,3}$/u, '').trim();
  }
  s = s
    .replace(/\b(?:public schools?|school district|district)\b/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return s;
}

function narrowByCounty(
  units: readonly ContestJurisdiction[],
  row: AllowedFilingRow,
  parse: ParseContext,
): readonly ContestJurisdiction[] {
  if (units.length <= 1 || row.jurisdiction_text === null) return units;
  const county = azCounty('', row, parse);
  if (county === null) return units;
  const scoped = units.filter((u) => u.parentKey === county.key);
  return scoped.length > 0 ? scoped : units;
}

function azSchool(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const expandedRaw = expandAzSchoolTokens(raw);
  const baseNoNum = stripAzSchoolSuffixes(raw, true);
  if (baseNoNum === '') return null;
  const rawNum = extractAzDistrictNumber(raw);

  const schoolUnits = parse.jurisdictions.filter((unit) => unit.kind === 'school_district');

  // Tier 1: exact normalized match (preserving district numbers when both carry them).
  const exact = narrowByCounty(
    schoolUnits.filter((unit) => expandAzSchoolTokens(unit.name) === expandedRaw),
    row,
    parse,
  );
  if (exact.length === 1) return exact[0] ?? null;

  // Tier 2: base-name match enforcing district number agreement whenever BOTH sides carry one.
  const isKindOnly = /^(?:unified|elementary|union high|high)$/u.test(baseNoNum);
  const matched = narrowByCounty(
    schoolUnits.filter((unit) => {
      const unitNum = extractAzDistrictNumber(unit.name);
      if (rawNum !== null && unitNum !== null && rawNum !== unitNum) return false;
      const unitBase = stripAzSchoolSuffixes(unit.name, true);
      if (isKindOnly) {
        return rawNum !== null && unitNum === rawNum && unitBase.endsWith(baseNoNum);
      }
      if (unitBase === baseNoNum) return true;
      // Also allow matching when contest omitted "unified"/"elementary"/"union high" (e.g. `Holbrook SD #3` vs `Holbrook Unified School District`).
      const looseRaw = baseNoNum
        .replace(/\b(?:joint unified|union high|unified|elementary|high)\b/gu, '')
        .replace(/\s+/gu, ' ')
        .trim();
      const looseUnit = unitBase
        .replace(/\b(?:joint unified|union high|unified|elementary|high)\b/gu, '')
        .replace(/\s+/gu, ' ')
        .trim();
      return looseRaw !== '' && looseRaw === looseUnit;
    }),
    row,
    parse,
  );
  return matched.length === 1 ? (matched[0] ?? null) : null;
}

function cleanAzSpecialDistrict(value: string): string {
  return normaliseOfficeText(value)
    .replace(/\bfire\s*(?:&|and)\s*medical(?:\s+(?:authority|district))?\b/gu, 'fire district')
    .replace(/\bvolunteer\s+fire\s+district\b/gu, 'fire district')
    .replace(/\bfire\s+protection\s+district\b/gu, 'fire district')
    .replace(/\bf\.?\s*d\.?\b/gu, 'fire district')
    .replace(/\bdwid\b/gu, 'domestic water improvement district')
    .replace(/\bwid\b/gu, 'water improvement district')
    .replace(/\bcommunity\s+hospital\s+district\b/gu, 'hospital district')
    .replace(/\bhealth\s*care\s+district\b/gu, 'hospital district')
    .replace(/\bcted\b/gu, 'career technical education district')
    .replace(/\bjted\b/gu, 'joint technical education district')
    .replace(/#\s*(\d{1,3})\b/gu, 'no $1')
    .replace(/\bno\.?\s*0*(\d{1,3})\b/gu, 'no $1')
    .replace(/\s+/gu, ' ')
    .trim();
}

function azSpecialDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = cleanAzSpecialDistrict(raw);
  if (norm === '') return null;
  const noNum = norm.replace(/\s+(?:no\s+)?0*\d{1,3}$/u, '').trim();
  const units = parse.jurisdictions.filter(
    (unit) => unit.kind === 'special_district' || unit.kind === 'school_district',
  );
  const exact = narrowByCounty(
    units.filter((unit) => cleanAzSpecialDistrict(unit.name) === norm),
    row,
    parse,
  );
  if (exact.length === 1) return exact[0] ?? null;
  const matched = narrowByCounty(
    units.filter((unit) => {
      const unitNorm = cleanAzSpecialDistrict(unit.name);
      const unitNoNum = unitNorm.replace(/\s+(?:no\s+)?0*\d{1,3}$/u, '').trim();
      return unitNorm === norm || (noNum !== '' && unitNoNum === noNum);
    }),
    row,
    parse,
  );
  if (matched.length === 1) return matched[0] ?? null;
  const noDistrict = (v: string) =>
    cleanAzSpecialDistrict(v)
      .replace(/\s+(?:no\s+)?0*\d{1,3}$/u, '')
      .replace(
        /\b(?:domestic water improvement|water improvement|regional sanitary|special health care)\b/gu,
        (m) =>
          m.includes('water') ? 'water' : m.includes('sanitary') ? 'sanitary' : 'health care',
      )
      .replace(/\bdistrict\b/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
  const stripped = noDistrict(raw);
  if (stripped === '') return null;
  const strippedFound = narrowByCounty(
    units.filter((unit) => noDistrict(unit.name) === stripped),
    row,
    parse,
  );
  return strippedFound.length === 1 ? (strippedFound[0] ?? null) : null;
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
  attorney: { type: 'district-attorney', suffix: 'attorney' },
  'county attorney': { type: 'district-attorney', suffix: 'attorney' },
  recorder: { type: 'county-row-other', suffix: 'recorder' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  'clerk of the superior court': {
    type: 'county-row-other',
    suffix: 'clerk of the superior court',
  },
  'clerk of superior court': { type: 'county-row-other', suffix: 'clerk of the superior court' },
  'school superintendent': { type: 'school-superintendent', suffix: 'school superintendent' },
  'superintendent of schools': { type: 'school-superintendent', suffix: 'school superintendent' },
};

export const AZ_RESULTS_CONTEST_RULES: readonly AzResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative(?: in congress)?|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const alt = m.groups?.['ord'] ?? m.groups?.['n'] ?? '';
      const synthetic = Object.assign([], m, {
        groups: { n: alt },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 9)(synthetic, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:arizona )?governor(?: of arizona)?'),
    resolve: statewideByTitle('governor', 'governor of arizona'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:arizona )?lieutenant governor(?: of arizona)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of arizona'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:arizona )?secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'arizona secretary of state'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:arizona )?attorney general(?: of arizona)?'),
    resolve: statewideByTitle('attorney-general', 'arizona attorney general'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:arizona )?(?:state )?treasurer'),
    resolve: statewideByTitle('state-treasurer', 'arizona state treasurer'),
  },
  {
    id: 'mine-inspector',
    test: rx('(?:arizona )?(?:state )?mine inspector'),
    resolve: statewideByTitle('statewide-executive-other', 'arizona state mine inspector'),
  },
  {
    id: 'corporation-commissioner',
    test: rx('(?:arizona )?corporation commission(?:er)?'),
    resolve: statewideByTitle('utility-commission', 'arizona corporation commissioner'),
  },
  {
    id: 'superintendent-public-instruction',
    test: rx('(?:arizona )?(?:state )?superintendent of public instruction'),
    resolve: statewideByTitle('state-education-board', 'superintendent of public instruction'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:arizona )?state senat(?:or|e)(?: (?:legislative |senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const alt = m.groups?.['ord'] ?? m.groups?.['n'] ?? '';
      const synthetic = Object.assign([], m, { groups: { n: alt } }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 30)(synthetic, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:arizona )?state (?:representative|house)(?: (?:legislative |house )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const alt = m.groups?.['ord'] ?? m.groups?.['n'] ?? '';
      const synthetic = Object.assign([], m, { groups: { n: alt } }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 30)(synthetic, row, parse);
    },
  },
  {
    id: 'superior-court-judge',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) county )?(?:judge of the )?superior court(?: judge)?(?: (?:div(?:ision)?\.?|dept\.?) (?:[0-9]{1,2}|i{1,3}|iv|v|vi{0,3}|ix|x))?(?: (?<county2>[a-z ]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const county = azCounty(m.groups?.['county'] || m.groups?.['county2'] || '', row, parse);
      if (county === null) return null;
      const wanted = `judge of the superior court, ${normaliseOfficeText(county.name)}`;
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
    id: 'justice-of-the-peace',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) county )?justice of the peace(?: (?:justice )?(?:precinct|pct\.?|dist(?:rict)?)? ?(?<precinct>[a-z0-9 .'-]+?))?`,
    ),
    resolve: (m, row, parse) => {
      const county = azCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const rawPrecinct = (m.groups?.['precinct'] ?? row.district_text ?? '')
        .replace(/\b(?:justice\s+)?(?:precinct|pct\.?|court)\b/gu, '')
        .replace(/\s+/gu, ' ')
        .trim();
      const jps = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'justice-of-the-peace',
      );
      if (rawPrecinct !== '') {
        const numOnly = /^(?:no\.?\s*)?0*(\d{1,2})$/u.exec(rawPrecinct)?.[1];
        const byPrecinct = jps.filter((office) => {
          const norm = normaliseOfficeText(office.title);
          if (numOnly !== undefined) {
            return (
              norm.includes(`precinct ${numOnly} `) ||
              norm.endsWith(`precinct ${numOnly}`) ||
              norm.includes(` ${numOnly} precinct`)
            );
          }
          return norm.includes(rawPrecinct);
        });
        const hit = pickOne(byPrecinct, row, parse);
        if (hit !== null) return hit;
      }
      return pickOne(jps, row, parse);
    },
  },
  {
    id: 'constable',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) county )?constable(?: (?:justice )?(?:precinct|pct\.?|dist(?:rict)?)? ?(?<precinct>[a-z0-9 .'-]+?))?`,
    ),
    resolve: (m, row, parse) => {
      const county = azCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const rawPrecinct = (m.groups?.['precinct'] ?? row.district_text ?? '')
        .replace(/\b(?:justice\s+)?(?:precinct|pct\.?|court)\b/gu, '')
        .replace(/\s+/gu, ' ')
        .trim();
      const constables = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-row-other' &&
          normaliseOfficeText(office.title).includes('constable'),
      );
      if (rawPrecinct !== '') {
        const byPrecinct = constables.filter((office) =>
          normaliseOfficeText(office.title).includes(rawPrecinct),
        );
        const hit = pickOne(byPrecinct, row, parse);
        if (hit !== null) return hit;
      }
      return pickOne(constables, row, parse);
    },
  },
  {
    id: 'county-supervisors',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?)(?: county)? )?(?:board of supervisors?|county supervisor)(?: (?:district|dist) (?<n>[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = azCounty(m.groups?.['county'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (county === null || n === null || n > 5) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            seatMatches(office, county.key, 'district', n),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) county )?(?:county )?(?<role>sheriff|county attorney|attorney|recorder|treasurer|assessor|clerk of (?:the )?superior court|school superintendent|superintendent of schools)`,
    ),
    resolve: (m, row, parse) => {
      const county = azCounty(m.groups?.['county'] ?? '', row, parse);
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
    test: rx(String.raw`(?:(?<city1>[a-z ]+?) )?mayor(?: (?:city|town) of (?<city2>[a-z ]+))?`),
    resolve: (m, row, parse) => {
      const city = azCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
      String.raw`(?:(?<city1>[a-z ]+?) )?(?:city |town )?council ?(?:member|person)?(?: (?:- )?(?:city|town) of (?<city2>[a-z ]+?))?(?: (?<kind>district|ward) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city = azCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
      if (city === null) return null;
      const n = readNumber(m, row);
      const kind =
        m.groups?.['kind'] || (/ward/iu.test(row.district_text ?? '') ? 'ward' : 'district');
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (n !== null) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, city.key, kind, n)),
          seat: { kind: kind as SubDistrictKind, value: n },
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
    id: 'community-college-board',
    test: rx(
      String.raw`(?:(?:governing )?board(?: member)? )?(?<school>[a-z ]+? community college(?: district)?)(?: governing)?(?: board(?: member)?)?(?: (?<atlarge>at[- ]large)| (?:precinct|district) (?<n>[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      const school = azSchool(m.groups?.['school'] ?? '', row, parse);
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
        matched: seats.filter((office) => seatMatches(office, school.key, 'precinct', n)),
        seat: { kind: 'precinct', value: n },
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
    },
  },
  {
    id: 'technical-education-board',
    test: rx(
      String.raw`(?:(?:member of the )?(?:governing |district )?board(?: of (?:directors|trustees))? )?(?:member )?(?<school>[a-z0-9 .#'&-]+? (?:technology district|(?:career |joint )?technical education district(?: of [a-z ]+)?|institute of technology(?: district)?|vocational education(?: district)?|vocational district|jted|cted)(?: (?:no\.? |#)?\d{1,3})?)(?: governing)?(?: board(?: member)?| member| trustee)?(?: (?:district|ward) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const school = azSchool(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        const resolved = resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, school.key, 'district', n)),
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
        if (resolved !== null) return resolved;
      }
      return pickOne(
        seats.filter((office) => !/,\s*district\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?:member of the )?(?:governing|school) board(?: member)? |board member |trustee )?(?<school>[a-z0-9 .#'&-]+? (?:(?:joint )?unified|elementary|union high|high|jusd|uhsd|usd|esd|hsd|school district|sd|public schools?)(?: school district| district| sd)?(?: (?:no\.? |#)?\d{1,3})?)(?: (?:governing|school)? ?board(?: member)?| board member| member| trustee)?(?: (?:district|ward) (?<n>[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      const school = azSchool(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        const byDist = pickOne(
          seats.filter((office) => seatMatches(office, school.key, 'district', n)),
          row,
          parse,
        );
        if (byDist !== null) return byDist;
      }
      return pickOne(
        seats.filter((office) => !/,\s*district\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board-short',
    test: rx(
      String.raw`(?:governing board(?: member)? )?(?<school>(?:[a-z0-9 -]+? (?:unified|elementary|union high|high|uhsd|usd|esd|hsd)(?: school district| sd)?|(?:uhsd|usd|esd|hsd)|[a-z0-9 -]+?)(?: (?:no\.? |# ?)?\d{1,3})?)(?: governing)?(?: board(?: member)?)?(?: district (?<n>[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      const schoolText = (m.groups?.['school'] ?? '').trim();
      const rawClean = cleanHeading(row.office_text);
      // Require an explicit school/governing-board cue so non-school headings do not match loosely.
      if (
        !/\b(?:governing board|unified|elementary|union high|school district|uhsd|usd|esd|hsd)\b/u.test(
          rawClean,
        )
      ) {
        return null;
      }
      const school = azSchool(schoolText, row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        const resolved = resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, school.key, 'district', n)),
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
        if (resolved !== null) return resolved;
      }
      return pickOne(
        seats.filter((office) => !/,\s*district\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'fire-district-board',
    test: rx(
      String.raw`(?:(?:fire district |governing |district )?board(?: of (?:directors|trustees))? )?(?:member )?(?<dist>[a-z0-9 .#'&-]+? (?:fire(?: (?:&|and) medical| protection)? district|volunteer fire district|fire(?: (?:&|and) medical)?|fd)(?: (?:no\.? |#)?\d{1,3})?)(?: governing)?(?: board(?: of directors)?(?: member)?)?`,
    ),
    resolve: (m, row, parse) => {
      const dist = azSpecialDistrict(m.groups?.['dist'] ?? '', row, parse);
      if (dist === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === dist.key &&
            office.officeTypeId === 'fire-district-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'hospital-district-board',
    test: rx(
      String.raw`(?:(?:governing |district )?board(?: of directors)? )?(?:member )?(?<dist>[a-z0-9 .#'&-]+? (?:(?:community )?hospital|(?:special )?health ?care) district)(?: board(?: of directors)?(?: member)?| director)?`,
    ),
    resolve: (m, row, parse) => {
      const dist = azSpecialDistrict(m.groups?.['dist'] ?? '', row, parse);
      if (dist === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === dist.key &&
            office.officeTypeId === 'hospital-district-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'water-sanitary-district-board',
    test: rx(
      String.raw`(?:(?:governing |district )?board(?: of directors)? )?(?:member )?(?<dist>[a-z0-9 .#'&-]+? (?:(?:domestic )?water(?: improvement)? district|dwid|wid|(?:regional )?sanitary district|wastewater(?: improvement)? district))(?: board(?: of directors)?(?: member)?| director)?`,
    ),
    resolve: (m, row, parse) => {
      const dist = azSpecialDistrict(m.groups?.['dist'] ?? '', row, parse);
      if (dist === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === dist.key &&
            (office.officeTypeId === 'water-district-board' ||
              office.officeTypeId === 'sanitary-district-board' ||
              office.officeTypeId === 'special-district-other'),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'special-district-board',
    test: rx(
      String.raw`(?:(?:governing )?board(?: member| of directors)? |director |trustee )?(?<dist>[a-z0-9 .#'&-]+? (?:fire(?: (?:&|and) medical)?(?: protection)?(?: district| authority)?|fd|domestic water improvement district|dwid|water(?: conservation)?(?: improvement)? district|irrigation(?: and drainage)? district|sanitary district|hospital district|health ?care district|career technical education district|joint technical education district|technical education district|cted|jted)(?: (?:no\.? |#)?\d{1,3})?)(?: (?:governing )?board(?: member| of directors)?| board member| director)?`,
    ),
    resolve: (m, row, parse) => {
      const unit = azSpecialDistrict(m.groups?.['dist'] ?? '', row, parse);
      if (unit === null) return null;
      const allowedTypes = new Set([
        'fire-district-board',
        'water-district-board',
        'sanitary-district-board',
        'hospital-district-board',
        'special-district-board',
        'special-district-other',
        'school-board',
      ]);
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          allowedTypes.has(office.officeTypeId),
      );
      return pickOne(seats, row, parse);
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'AZ') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of AZ_RESULTS_CONTEST_RULES) {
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
