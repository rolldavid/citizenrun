// Tennessee results contest map: federal, Governor, legislative, District Attorneys General
// (Judicial Districts 1-32), county mayors/commissions/row officers (including metropolitan
// governments), Shelby County trial courts, municipal offices, and Shelby County School Board
// matched against data/templates/tn/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveTnFiling } from '../../../filings/adapters/tn-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:TN';
const STATE_FIPS = '47';

export type TnResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|constitutional amendment|amendment \d|referendum|ballot (?:measure|question)|retain(?:ed|ing)?|retention|shall .+ be retained|state executive committee|delegate)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|nonpartisan|general|dem|rep)(?: party)?|\s*\((?:democratic|republican|dem|rep|d|r|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired(?: term)?|unexp\.?|to fill (?:a )?vacancy|\(unexpired(?: term)?\)))+$/u;

const VOTE_FOR_TAIL =
  /(?:\s*\(?\s*(?:vote for|elect)(?: up to)? (?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:\(\d{1,2}\))?\s*\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\(\s*unexpired(?:\s+term)?\s*\)/gu, ' ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(VOTE_FOR_TAIL, '')
    .replace(SPECIAL_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(VOTE_FOR_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .replace(/\s+/gu, ' ')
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
    /^(?:(?:congressional |senate |house |judicial |commission )?(?:district|dist) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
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

function tnCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const wanted = fromNamed !== '' ? fromNamed : countyBase(row.jurisdiction_text ?? '');
  if (wanted === '') return null;
  if (wanted === 'davidson' || wanted === 'nashville' || wanted === 'nashville-davidson') {
    const metro = parse.jurisdictions.filter((u) =>
      normaliseOfficeText(u.name).startsWith('nashville-davidson'),
    );
    if (metro.length === 1) return metro[0] ?? null;
  }
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function tnCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^\((.+)\)$/u, '$1')
    .replace(/^(?:city|town) of /u, '')
    .replace(/^town-/u, '')
    .replace(/^s\.\s*carthage$/u, 'carthage')
    .replace(/ (?:city|town)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`, `${norm} town`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

/** The six Shelby County municipal school districts (`OR-06`). */
const SHELBY_TOWN_SCHOOLS: ReadonlySet<string> = new Set([
  'arlington',
  'bartlett',
  'collierville',
  'germantown',
  'lakeland',
  'millington',
]);

function tnShelbyTownSchool(townRaw: string, parse: ParseContext): ContestJurisdiction | null {
  const town = normaliseOfficeText(townRaw)
    .replace(/^(?:city|town) of /u, '')
    .replace(
      /\s+(?:community|city|municipal)?\s*(?:school(?:s|\s+district|\s+system)?|board of education)$/u,
      '',
    )
    .trim();
  if (!SHELBY_TOWN_SCHOOLS.has(town)) return null;
  const found = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'school_district') return false;
    const norm = normaliseOfficeText(unit.name);
    return norm === town || norm.startsWith(`${town} `);
  });
  return found.length === 1 ? (found[0] ?? null) : null;
}

function schoolBase(name: string): string {
  return normaliseOfficeText(name)
    .replace(
      /\s+(?:county\s+school\s+district|city\s+school\s+district|special\s+school\s+district|school\s+district|county\s+schools|city\s+schools|public\s+schools|schools)$/u,
      '',
    )
    .replace(/\s+(?:county|city|town)$/u, '')
    .trim();
}

function tnSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  opts: { readonly specialOnly?: boolean; readonly cityOnly?: boolean } = {},
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const cleanRaw = normaliseOfficeText(raw)
    .replace(/^(?:city|town) of /u, '')
    .trim();
  if (cleanRaw === '') return null;
  const wanted = schoolBase(cleanRaw);
  const candidates = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'school_district') return false;
    const normUnit = normaliseOfficeText(unit.name);
    if (opts.specialOnly && !normUnit.includes('special school')) return false;
    if (opts.cityOnly && normUnit.includes('county')) return false;
    if (normUnit === cleanRaw) return true;
    if (wanted !== '' && schoolBase(unit.name) === wanted) return true;
    if (opts.specialOnly && wanted !== '' && normUnit.startsWith(`${wanted} special school`)) {
      return true;
    }
    return false;
  });
  return candidates.length === 1 ? (candidates[0] ?? null) : null;
}

function pickSchoolBoardOffice(
  unit: ContestJurisdiction,
  labelKind: string | null,
  seatNum: number | null,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const boardOffices = parse.offices.filter(
    (office) => office.jurisdictionKey === unit.key && office.officeTypeId === 'school-board',
  );
  if (seatNum !== null && labelKind !== null) {
    const seated = boardOffices.filter((office) =>
      seatMatches(office, unit.key, labelKind, seatNum),
    );
    const placedSeat = pickOne(seated, row, parse);
    if (placedSeat !== null) return placedSeat;
  }
  const placedBoard = pickOne(boardOffices, row, parse);
  if (placedBoard !== null) return placedBoard;
  // When a county school board is still modeled as a single placeholder board-of-education entry,
  // place county/city/special school contests onto that unique unit board rather than dropping them.
  const [onlyBoard] = boardOffices;
  return boardOffices.length === 1 && onlyBoard !== undefined ? onlyBoard.slug : null;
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
  'county mayor': { type: 'county-executive', suffix: 'mayor' },
  'county executive': { type: 'county-executive', suffix: 'mayor' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  trustee: { type: 'county-treasurer', suffix: 'trustee' },
  'register of deeds': { type: 'county-row-other', suffix: 'register of deeds' },
  'county clerk': { type: 'county-clerk', suffix: 'clerk' },
  'assessor of property': { type: 'county-assessor', suffix: 'assessor of property' },
  'property assessor': { type: 'county-assessor', suffix: 'assessor of property' },
  'circuit court clerk': { type: 'county-row-other', suffix: 'circuit court clerk' },
  'criminal court clerk': { type: 'county-row-other', suffix: 'criminal court clerk' },
  'juvenile court clerk': { type: 'county-row-other', suffix: 'juvenile court clerk' },
  'probate court clerk': { type: 'county-row-other', suffix: 'probate court clerk' },
  'general sessions court clerk': {
    type: 'county-row-other',
    suffix: 'general sessions court clerk',
  },
  'circuit court judge': { type: 'trial-judge', suffix: 'circuit court judge' },
  'chancery court chancellor': { type: 'trial-judge', suffix: 'chancery court chancellor' },
  'probate court judge': { type: 'trial-judge', suffix: 'probate court judge' },
  'criminal court judge': { type: 'trial-judge', suffix: 'criminal court judge' },
  'general sessions civil court judge': {
    type: 'trial-judge',
    suffix: 'general sessions civil court judge',
  },
  'general sessions criminal court judge': {
    type: 'trial-judge',
    suffix: 'general sessions criminal court judge',
  },
  'environmental court judge': { type: 'trial-judge', suffix: 'environmental court judge' },
  'juvenile court judge': { type: 'trial-judge', suffix: 'juvenile court judge' },
};

export const TN_RESULTS_CONTEST_RULES: readonly TnResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) (?:house of representatives|representative)|representative in congress)(?: (?:congressional )?district (?<n>[1-9]))?|(?<ord>[1-9])(?:st|nd|rd|th) congressional district(?: representative)?`,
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
    test: rx('(?:tennessee )?governor(?: of tennessee)?'),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'governor',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:tennessee |state )?senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 33)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:tennessee |state )?(?:house of representatives|house|representative)(?: (?:house )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 99)(merged, row, parse);
    },
  },
  {
    id: 'district-attorney-general',
    test: rx(
      String.raw`district attorney general(?: (?:judicial )?district (?<n>\d{1,2})| (?<ord>\d{1,2})(?:st|nd|rd|th) judicial district)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n === null || n > 32) return null;
      const wanted = `district attorney general, judicial district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:member )?(?:county )?commission(?:er)?(?: member)?(?: (?:district|dist\.?) (?<n>\d{1,2}))?(?: (?:position|pos\.?|seat) (?<pos>\d{1,2}))?|(?:district|dist\.?) (?<nPre>\d{1,2}) (?:(?<countyPre>[a-z .]+?) )?(?:county )?commission(?:er)?(?: (?:position|pos\.?|seat) (?<posPre>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const county = tnCounty(m.groups?.['county'] || m.groups?.['countyPre'] || '', row, parse);
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['n'] || m.groups?.['nPre'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (county === null || n === null || n > 25) return null;
      const posRaw = m.groups?.['pos'] || m.groups?.['posPre'] || '';
      const pos = posRaw !== '' ? Number(posRaw) : null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      const matched = seats.filter((office) =>
        pos !== null
          ? seatMatches(office, county.key, 'district', n) &&
            (seatMatches(office, county.key, 'position', pos) ||
              office.districtKey.endsWith(`:district-${String(n)}-position-${String(pos)}`))
          : seatMatches(office, county.key, 'district', n),
      );
      return resolveBoardSeat({
        offices: seats,
        matched,
        seat:
          pos !== null
            ? { kind: 'district', value: n, subKind: 'position', subValue: pos }
            : { kind: 'district', value: n },
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
    },
  },
  {
    id: 'county-row-and-court',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?<role>county mayor|county executive|register of deeds|assessor of property|property assessor|general sessions civil court judge|general sessions criminal court judge|general sessions court clerk|circuit court clerk|criminal court clerk|juvenile court clerk|probate court clerk|circuit court judge|chancery court chancellor|probate court judge|criminal court judge|environmental court judge|juvenile court judge|county clerk|sheriff|trustee)`,
    ),
    resolve: (m, row, parse) => {
      const county = tnCounty(m.groups?.['county'] ?? '', row, parse);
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
    id: 'county-constable',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?constable(?: (?:(?:district|dist\.?) (?:\d{1,2}[a-z]?(?:(?:\s*-\s*|\s+and\s+)\d{1,2}[a-z]?)?(?: (?:seat|position|pos\.?) [a-z0-9]+)?)|seat \d{1,2}(?: districts? [\d ,and-]+)?))?`,
    ),
    resolve: (m, row, parse) => {
      const county = tnCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const wanted = `${normaliseOfficeText(county.name)} constable`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-row-other' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'shelby-school-board',
    test: rx(
      String.raw`(?:memphis[- ])?shelby county (?:board of education|school board|schools(?: board(?: of education)?)?)(?: member)?(?: (?:district|dist\.?) (?<n>[1-9]))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 9) return null;
      const wanted = `shelby county board of education member, district ${String(n)}`;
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
    // The six Shelby County municipal school boards (Arlington, Bartlett, Collierville,
    // Germantown, Lakeland, Millington).
    id: 'shelby-town-school-board',
    test: rx(
      String.raw`(?:(?:city|town) of )?(?<town>arlington|bartlett|collierville|germantown|lakeland|millington)(?: (?:community|city|municipal))? (?:schools?|school district|school system)? ?(?:board of education|school board|board)(?: members?)?(?: (?<kind>position|pos\.?|seat|district|dist\.?) (?<n>\d{1,2}))?|(?:board of education|school board)(?: members?)? (?:(?<kind2>position|pos\.?|seat|district|dist\.?) (?<n2>\d{1,2}) )?(?:(?:city|town) of )?(?<town2>arlington|bartlett|collierville|germantown|lakeland|millington)(?: (?:community|city|municipal))?(?: (?:schools?|school district|school system))?`,
    ),
    resolve: (m, row, parse) => {
      const school = tnShelbyTownSchool(m.groups?.['town'] || m.groups?.['town2'] || '', parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const rawN = m.groups?.['n'] || m.groups?.['n2'] || '';
      const merged = Object.assign([], m, { groups: { n: rawN } }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        const rawKind = (m.groups?.['kind'] || m.groups?.['kind2'] || 'position')
          .toLowerCase()
          .replace(/\.$/u, '');
        const kind =
          rawKind === 'pos'
            ? 'position'
            : rawKind === 'dist'
              ? 'district'
              : (rawKind as 'position' | 'seat' | 'district');
        const matched = seats.filter((office) => seatMatches(office, school.key, kind, n));
        return resolveBoardSeat({
          offices: seats,
          matched,
          seat: { kind, value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'special-school-district',
    test: rx(
      String.raw`(?<school>[a-z][a-z .'-]+?) special school(?: district)? (?:board(?: member)?|trustee)(?: .*)?`,
    ),
    resolve: (m, row, parse) => {
      const school = tnSchoolDistrict(m.groups?.['school'] ?? '', row, parse, {
        specialOnly: true,
      });
      if (school === null) return null;
      return pickSchoolBoardOffice(school, null, null, row, parse);
    },
  },
  {
    id: 'city-school-board',
    test: rx(
      String.raw`(?:(?<city1>[a-z][a-z .'-]+?) city (?:school board|board of education)(?: member)?(?: (?:district|zone|ward|seat) (?<n1>\d{1,2}))?|city (?:school board|board of education)(?: member)? (?:(?:city|town) of )?(?<city2>[a-z][a-z .'-]+?)(?: (?:district|zone|ward|seat) (?<n2>\d{1,2}))?)`,
    ),
    resolve: (m, row, parse) => {
      const cityName = m.groups?.['city1'] || m.groups?.['city2'] || '';
      const school = tnSchoolDistrict(cityName, row, parse, { cityOnly: true });
      if (school === null) return null;
      const rawNum = m.groups?.['n1'] || m.groups?.['n2'] || '';
      const num = rawNum !== '' ? Number(rawNum) : null;
      return pickSchoolBoardOffice(school, 'district', num, row, parse);
    },
  },
  {
    id: 'county-school-board',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?:school board|board of education)(?: member)?(?: (?:(?<kind>district|dist\.?|zone|ward) (?<n>\d{1,2})(?: seat [a-z0-9]+)?|seat (?<seat>\d{1,2})(?: districts? [\d ,and-]+)?))?`,
    ),
    resolve: (m, row, parse) => {
      const namedCounty = m.groups?.['county'] ?? '';
      const school = tnSchoolDistrict(namedCounty, row, parse);
      if (school === null) return null;
      const rawKind = (m.groups?.['kind'] ?? '').toLowerCase();
      const labelKind = rawKind.startsWith('zone')
        ? 'zone'
        : rawKind.startsWith('ward')
          ? 'ward'
          : rawKind !== ''
            ? 'district'
            : null;
      const n = readNumber(m, row);
      return pickSchoolBoardOffice(school, labelKind, n, row, parse);
    },
  },
  {
    id: 'city-judge',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:city|municipal|town) judge(?: (?:(?:city|town) of )?(?<city2>[a-z .'-]+)|\((?<city3>[a-z .'-]+)\))?`,
    ),
    resolve: (m, row, parse) => {
      const city = tnCity(
        m.groups?.['city1'] || m.groups?.['city2'] || m.groups?.['city3'] || '',
        row,
        parse,
      );
      if (city === null) return null;
      const judgeOffices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          (office.officeTypeId === 'municipal-judge' ||
            office.officeTypeId === 'trial-judge' ||
            (office.officeTypeId === 'city-officer' &&
              /\bjudge\b/iu.test(normaliseOfficeText(office.title)))),
      );
      return pickOne(judgeOffices, row, parse);
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: (?:(?:city|town) of )?(?<city2>[a-z .'-]+)| \((?<city3>[a-z .'-]+)\))?`,
    ),
    resolve: (m, row, parse) => {
      const city = tnCity(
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
    id: 'city-aldermen',
    test: rx(
      String.raw`(?:(?:(?:city|town) of )?(?<city1>[a-z .'-]+?) (?:board of )?(?:alderm(?:an|en)|city council(?:\s*m(?:an|en|ember))?|town council(?:\s*m(?:an|en|ember))?|council(?:\s*m(?:an|en|ember))?|city commission(?:er)?)(?: (?<kind>position|pos\.?|seat|ward|district) (?<n>\d{1,2}))?|(?:board of )?(?:alderm(?:an|en)|city council(?:\s*m(?:an|en|ember))?|town council(?:\s*m(?:an|en|ember))?|council(?:\s*m(?:an|en|ember))?|city commission(?:er)?|city court clerk|town court clerk)(?: (?<kind2>position|pos\.?|seat|ward|district) (?<n2>\d{1,2}))?(?: (?:(?:city|town) of )?(?<city2>[a-z .'-]+)|-(?<city3>[a-z .'-]+)(?: (?<kind3>ward) (?<n3>\d{1,2}))?| \((?<city4>[a-z .'-]+)\))?)`,
    ),
    resolve: (m, row, parse) => {
      const city = tnCity(
        m.groups?.['city1'] ||
          m.groups?.['city2'] ||
          m.groups?.['city3'] ||
          m.groups?.['city4'] ||
          '',
        row,
        parse,
      );
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      const rawN = m.groups?.['n'] || m.groups?.['n2'] || m.groups?.['n3'] || '';
      const merged = Object.assign([], m, { groups: { n: rawN } }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n !== null) {
        const rawKind = (
          m.groups?.['kind'] ||
          m.groups?.['kind2'] ||
          m.groups?.['kind3'] ||
          'position'
        )
          .toLowerCase()
          .replace(/\.$/u, '');
        const kind =
          rawKind === 'pos' ? 'position' : (rawKind as 'position' | 'seat' | 'ward' | 'district');
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, city.key, kind, n)),
          seat: { kind, value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'TN') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const direct = resolveTnFiling(row, parse);
  if (direct !== null) return { officeSlug: direct, seatLabel: null };
  const text = cleanHeading(row.office_text);
  for (const rule of TN_RESULTS_CONTEST_RULES) {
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
