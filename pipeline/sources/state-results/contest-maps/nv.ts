// Nevada results contest map: federal, statewide, legislative, Supreme Court, Court of Appeals,
// District Courts (including Family Division and lettered/numbered Departments), State Board of
// Education, NSHE Board of Regents, county boards/officers (including Clark lettered districts and
// Carson City), municipal offices, and school trustees matched against data/templates/nv/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat, SubDistrictKind } from './sole-board.ts';

const STATE_KEY = 'state:NV';
const STATE_FIPS = '32';

export type NvResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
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
};

const WORD_TO_NUM: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(JUDICIAL_ORDINALS).map(([n, word]) => [word, Number(n)]),
);

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|none of these candidates|state question|question \d|ballot (?:measure|question)|initiative|referendum|recall)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|independent american|libertarian|nonpartisan|dem|rep|iap|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|independent american|libertarian|nonpartisan|dem|rep|iap|lib)(?: party)?|\s*\((?:democratic|republican|independent american|libertarian|dem|rep|iap|lib|d|r|l|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired term|2[- ]?year unexpired term|to fill (?:a )?vacancy))+$/u;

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

const ROMAN_WARD: Readonly<Record<string, number>> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
};

function readNumber(m: RegExpExecArray, row: AllowedFilingRow, name = 'n'): number | null {
  const fromTitle = (m.groups?.[name] ?? '').trim().toLowerCase();
  if (fromTitle !== '') {
    if (fromTitle in ROMAN_WARD) return ROMAN_WARD[fromTitle] ?? null;
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text);
  const parsed =
    /^(?:(?:congressional |senate |assembly |regent |commissioner |department |dept\.? )?(?:district|dist|ward|seat|dept\.?) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function readLetter(m: RegExpExecArray, row: AllowedFilingRow, name = 'letter'): string | null {
  const fromTitle = m.groups?.[name] ?? '';
  if (/^[a-z]$/iu.test(fromTitle)) return fromTitle.toLowerCase();
  if (row.district_text === null) return null;
  const parsed = /^(?:(?:district|dist|seat|dept\.?|department) )?([a-z])$/iu.exec(
    normaliseOfficeText(row.district_text),
  )?.[1];
  return parsed ? parsed.toLowerCase() : null;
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

function nvCountyOrCarson(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const raw = fromNamed !== '' ? fromNamed : countyBase(row.jurisdiction_text ?? '');
  if (raw === '') return null;
  if (raw === 'carson city') {
    const cc = parse.jurisdictions.filter((u) => normaliseOfficeText(u.name) === 'carson city');
    return cc.length === 1 ? (cc[0] ?? null) : null;
  }
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === raw,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function nvCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^city of /u, '')
    .trim();
  if (norm === '') return null;
  const trimmed = norm.replace(/ city$/u, '').trim();
  const names = new Set([norm, trimmed, `${trimmed} city`, `${norm} city`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function nvSchool(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const clean = (v: string) =>
    normaliseOfficeText(v)
      .replace(/\b(?:county )?school district$/u, '')
      .replace(/\bcounty$/u, '')
      .trim();
  const norm = clean(raw);
  if (norm === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && clean(unit.name) === norm,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function seatMatches(
  office: ContestOffice,
  unitKey: string,
  label: string,
  token: string,
): boolean {
  const slugLabel = `${label}-${token}`;
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return normTitle.endsWith(`, ${label} ${token}`) || normTitle.endsWith(` ${label} ${token}`);
}

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  'clerk-treasurer': { type: 'county-clerk', suffix: 'clerk-treasurer' },
  'clerk-recorder': { type: 'county-clerk', suffix: 'clerk-recorder' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  recorder: { type: 'county-row-other', suffix: 'recorder' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  'district attorney': { type: 'district-attorney', suffix: 'district attorney' },
  'public administrator': { type: 'county-row-other', suffix: 'public administrator' },
};

export const NV_RESULTS_CONTEST_RULES: readonly NvResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>[1-4]))?|(?<ord>[1-4])(?:st|nd|rd|th) congressional district(?: representative)?`,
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
    test: rx('(?:nevada )?governor(?: of nevada)?'),
    resolve: statewideByTitle('governor', 'governor of nevada'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:nevada )?lieutenant governor(?: of nevada)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of nevada'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:nevada )?secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'nevada secretary of state'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:nevada )?state treasurer'),
    resolve: statewideByTitle('state-treasurer', 'nevada state treasurer'),
  },
  {
    id: 'state-controller',
    test: rx('(?:nevada )?state controller'),
    resolve: statewideByTitle('state-treasurer', 'nevada state controller'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:nevada )?attorney general(?: of nevada)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of nevada'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:nevada )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 21)(merged, row, parse);
    },
  },
  {
    id: 'state-assembly',
    test: rx(
      String.raw`(?:member of the )?(?:nevada )?(?:state )?assembly(?: member)?(?: (?:assembly )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) assembly district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 42)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx(
      String.raw`(?:justice of the )?(?:nevada )?supreme court(?: justice)?(?: seat (?<letter>[a-g]))?`,
    ),
    resolve: (m, row, parse) => {
      const letter = readLetter(m, row);
      if (letter === null || !/^[a-g]$/u.test(letter)) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `justice of the nevada supreme court, seat ${letter}`,
      )(m, row, parse);
    },
  },
  {
    id: 'court-of-appeals',
    test: rx(
      String.raw`(?:nevada )?court of appeals judge(?: (?:department|dept\.?) (?<n>[1-3]))?`,
    ),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 3) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `nevada court of appeals judge, department ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'district-court-judge',
    test: rx(
      String.raw`(?:nevada )?district court judge(?: (?:(?<ord>\d{1,2})(?:st|nd|rd|th)|(?<word>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh)) judicial district| judicial district (?<num>\d{1,2}))(?: (?<family>family division))?(?: (?:department|dept\.?) (?<dept>\d{1,2}|[a-z]))?`,
    ),
    resolve: (m, row, parse) => {
      const wordRaw = m.groups?.['word'] ?? '';
      const numRaw = m.groups?.['ord'] || m.groups?.['num'] || '';
      const dist = wordRaw !== '' ? (WORD_TO_NUM[wordRaw] ?? null) : Number(numRaw);
      if (dist === null || !Number.isSafeInteger(dist) || dist < 1 || dist > 11) return null;
      const ordWord = JUDICIAL_ORDINALS[dist];
      if (ordWord === undefined) return null;
      const dept = m.groups?.['dept'] ?? '';
      const family = m.groups?.['family'] ? ', family division' : '';
      const deptPart = dept !== '' ? `, department ${dept}` : '';
      const wanted = `nevada district court judge, ${ordWord} judicial district${family}${deptPart}`;
      return statewideByTitle('trial-judge', wanted)(m, row, parse);
    },
  },
  {
    id: 'state-board-of-education',
    test: rx(String.raw`(?:nevada )?state board of education(?: district (?<n>[1-4]))?`),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 4) return null;
      return statewideByTitle(
        'state-education-board',
        `state board of education, district ${String(n)}`,
      )(m, row, parse);
    },
  },
  {
    id: 'board-of-regents',
    test: rx(String.raw`(?:nshe )?board of regents(?: district (?<n>\d{1,2}))?`),
    resolve: (m, row, parse) => {
      const n = readNumber(m, row);
      if (n === null || n > 13) return null;
      return statewideByTitle('university-regent', `board of regents, district ${String(n)}`)(
        m,
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commissioner',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) )?(?:county )?(?:board of county commissioners|commission(?:er)?)(?: district (?<tok>[a-g]|[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = nvCountyOrCarson(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      const tok =
        m.groups?.['tok'] ||
        readLetter(m, row, 'tok') ||
        (readNumber(m, row, 'tok') !== null ? String(readNumber(m, row, 'tok')) : '');
      if (tok !== '') {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, county.key, 'district', tok)),
          seat: { kind: 'district', value: tok },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(
        seats.filter((office) => !/,\s*district\s+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z ]+?) )?(?:county )?(?<role>clerk-treasurer|clerk-recorder|district attorney|public administrator|clerk|treasurer|assessor|recorder|sheriff)`,
    ),
    resolve: (m, row, parse) => {
      const county = nvCountyOrCarson(m.groups?.['county'] ?? '', row, parse);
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
    test: rx(String.raw`(?:(?<city1>[a-z ]+?) )?mayor(?: (?:city of )?(?<city2>[a-z ]+))?`),
    resolve: (m, row, parse) => {
      const city = nvCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
      String.raw`(?:city of )?(?<city>[a-z ]+?) (?:city )?council(?: ?member|man)?(?: (?<atlarge>at[- ]large)| (?<kind>ward|seat) (?<n>[1-6]|i{1,3}|iv|vi?))?`,
    ),
    resolve: (m, row, parse) => {
      const city = nvCity(m.groups?.['city'] ?? '', row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) =>
            /at[- ]large$/iu.test(normaliseOfficeText(office.title)),
          ),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const n = readNumber(m, row);
      if (n !== null) {
        const kind = (
          m.groups?.['kind'] || (/seat/iu.test(row.district_text ?? '') ? 'seat' : 'ward')
        ).toLowerCase() as SubDistrictKind;
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, city.key, kind, String(n))),
          seat: { kind, value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(
        seats.filter((office) => !/,\s*(?:ward|seat)\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:trustees? (?<school2>[a-z ]+?) school (?:board|district)(?: (?:district )?(?<letter2>[a-g]))?|(?:(?<school>[a-z ]+?) )?school (?:board|district)(?: of)? trustees?(?: (?:district )?(?<letter>[a-g]))?)`,
    ),
    resolve: (m, row, parse) => {
      const school = nvSchool(m.groups?.['school'] || m.groups?.['school2'] || '', row, parse);
      const letter = readLetter(m, row, m.groups?.['letter'] ? 'letter' : 'letter2');
      if (school === null || letter === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      return resolveBoardSeat({
        offices: seats,
        matched: seats.filter((office) => seatMatches(office, school.key, 'district', letter)),
        seat: { kind: 'district', value: letter },
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'NV') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of NV_RESULTS_CONTEST_RULES) {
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
