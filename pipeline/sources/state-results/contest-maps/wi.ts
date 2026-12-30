// Wisconsin results contest map: federal, statewide, State Superintendent, legislative, Supreme
// Court, Court of Appeals (Districts I-IV), Circuit Courts (including multi-county circuits),
// District Attorneys (including Shawano and Menominee), county officers, municipal/village/town
// offices, and Milwaukee School Board matched against data/templates/wi/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:WI';
const STATE_FIPS = '55';

export type WiResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const APPEALS_ROMAN: Readonly<Record<string, string>> = {
  '1': 'i',
  i: 'i',
  '2': 'ii',
  ii: 'ii',
  '3': 'iii',
  iii: 'iii',
  '4': 'iv',
  iv: 'iv',
};

const MULTI_COUNTY_CIRCUITS: Readonly<Record<string, string>> = {
  'buffalo and pepin': 'buffalo and pepin counties',
  'pepin and buffalo': 'buffalo and pepin counties',
  'buffalo/pepin': 'buffalo and pepin counties',
  'florence and forest': 'florence and forest counties',
  'forest and florence': 'florence and forest counties',
  'florence/forest': 'florence and forest counties',
  'menominee and shawano': 'menominee and shawano counties',
  'shawano and menominee': 'menominee and shawano counties',
  'menominee/shawano': 'menominee and shawano counties',
  'shawano/menominee': 'menominee and shawano counties',
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|referendum|question \d|ballot (?:measure|question)|constitutional amendment|school referendum|recall)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|constitution|green|wisconsin green|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|constitution|green|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|lib|d|r|l|g|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired term|to fill (?:a )?vacancy|4[- ]?year term|full term|\(4[- ]?year term\)|\(full term\)|\(vote for [^)]+\)|vote for (?:not more than )?(?:\d+|one|two|three)))+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/^(?:for |office of (?:the )?)/u, '')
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
    /^(?:(?:congressional |senate |assembly |school )?(?:district|dist) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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
    .replace(/\bst\.?\s+/gu, 'st ')
    .replace(/\bsaint\s+/gu, 'st ')
    .replace(/\s+count(?:y|ies)$/u, '')
    .trim();
  return norm === 'county' ? '' : norm;
}

function wiCounty(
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

function wiCityOrVillage(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:city|village) of /u, '')
    .replace(/ (?:city|village)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`, `${norm} village`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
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

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  executive: { type: 'county-executive', suffix: 'executive' },
  comptroller: { type: 'county-row-other', suffix: 'comptroller' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  'clerk of circuit court': { type: 'county-row-other', suffix: 'clerk of circuit court' },
  'clerk of circuit courts': { type: 'county-row-other', suffix: 'clerk of circuit court' },
  'clerk of the circuit court': { type: 'county-row-other', suffix: 'clerk of circuit court' },
  'clerk of courts': { type: 'county-row-other', suffix: 'clerk of circuit court' },
  'clerk of court': { type: 'county-row-other', suffix: 'clerk of circuit court' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  'register of deeds': { type: 'county-row-other', suffix: 'register of deeds' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
  'district attorney': { type: 'district-attorney', suffix: 'district attorney' },
};

export const WI_RESULTS_CONTEST_RULES: readonly WiResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>[1-8]))?|(?<ord>[1-8])(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 8)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:wisconsin )?governor(?: (?:and|&|/) lieutenant governor)?(?: of wisconsin)?'),
    resolve: statewideByTitle('governor', 'governor of wisconsin'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:wisconsin )?lieutenant governor(?: of wisconsin)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of wisconsin'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:wisconsin )?secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'wisconsin secretary of state'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:wisconsin )?state treasurer'),
    resolve: statewideByTitle('state-treasurer', 'wisconsin state treasurer'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:wisconsin )?(?:state )?attorney general(?: of wisconsin)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of wisconsin'),
  },
  {
    id: 'state-superintendent',
    test: rx('(?:wisconsin )?(?:state )?superintendent of public instruction'),
    resolve: statewideByTitle(
      'state-education-board',
      'state superintendent of public instruction',
    ),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:wisconsin )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 33)(merged, row, parse);
    },
  },
  {
    id: 'state-assembly',
    test: rx(
      String.raw`(?:state )?(?:representative to the assembly|assembly representative|assembly)(?: (?:assembly )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) assembly district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 99)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx('justice of the (?:wisconsin )?supreme court'),
    resolve: statewideByTitle('state-appellate-judge', 'justice of the wisconsin supreme court'),
  },
  {
    id: 'court-of-appeals',
    test: rx(
      String.raw`(?:judge of the )?(?:wisconsin )?court of appeals(?: judge)? district (?<d>iv|iii|ii|i|[1-4])`,
    ),
    resolve: (m, row, parse) => {
      const roman = APPEALS_ROMAN[m.groups?.['d'] ?? ''];
      if (roman === undefined) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `judge of the wisconsin court of appeals, district ${roman}`,
      )(m, row, parse);
    },
  },
  {
    id: 'circuit-court-judge',
    test: rx(
      String.raw`(?:(?<c1>[a-z ./]+?) count(?:y|ies) )?circuit court judge(?: (?<c2>[a-z ./]+?) count(?:y|ies))?(?: branch \d{1,2})?`,
    ),
    resolve: (m, row, parse) => {
      const rawPlace = countyBase(
        m.groups?.['c1'] || m.groups?.['c2'] || row.jurisdiction_text || '',
      );
      if (rawPlace === '') return null;
      const multi = MULTI_COUNTY_CIRCUITS[rawPlace];
      const place = multi ?? `${rawPlace} county`;
      return statewideByTitle('trial-judge', `circuit court judge, ${place}`)(m, row, parse);
    },
  },
  {
    id: 'multi-county-da',
    test: rx(
      String.raw`(?:(?<c1>shawano\s*(?:and|\/)\s*menominee|menominee\s*(?:and|\/)\s*shawano)(?: counties)? )?district attorney(?: (?<c2>shawano\s*(?:and|\/)\s*menominee|menominee\s*(?:and|\/)\s*shawano)(?: counties)?)?`,
    ),
    resolve: (m, row, parse) => {
      if (!m.groups?.['c1'] && !m.groups?.['c2']) return null;
      return statewideByTitle(
        'district-attorney',
        'district attorney, shawano and menominee counties',
      )(m, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:county of (?<countyOf>[a-z .]+?) |(?<county>[a-z .]+?) )?(?:county )?(?<role>clerk of (?:the )?(?:circuit )?courts?|register of deeds|district attorney|executive|comptroller|sheriff|coroner|clerk|treasurer|surveyor)(?: (?:of |for )?(?:county of )?(?<county2>[a-z .]+?)(?: county)?)?`,
    ),
    resolve: (m, row, parse) => {
      const county = wiCounty(
        m.groups?.['countyOf'] || m.groups?.['county'] || m.groups?.['county2'] || '',
        row,
        parse,
      );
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
    id: 'milwaukee-school-board',
    test: rx(
      String.raw`milwaukee (?:school district )?(?:board of school directors|school board)(?: (?<atlarge>at[- ]large)| district (?<n>[1-8]))?`,
    ),
    resolve: (m, row, parse) => {
      const mps = parse.jurisdictions.find(
        (u) =>
          u.kind === 'school_district' &&
          normaliseOfficeText(u.name) === 'milwaukee school district',
      );
      if (mps === undefined) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === mps.key &&
          office.officeTypeId === 'school-board',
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
      if (n === null || n > 8) return null;
      return resolveBoardSeat({
        offices: seats,
        matched: seats.filter((office) => seatMatches(office, mps.key, 'district', n)),
        seat: { kind: 'district', value: n },
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
    },
  },
  {
    id: 'city-or-village-executive',
    test: rx(
      String.raw`(?:(?<city1>[a-z .]+?) )?(?<role>mayor|village president|president)(?: (?:city|village) of (?<city2>[a-z .]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = wiCityOrVillage(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'WI') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of WI_RESULTS_CONTEST_RULES) {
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
