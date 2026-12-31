// Oregon results contest map: federal, statewide constitutional offices (including Commissioner of
// the Bureau of Labor and Industries), Legislative Assembly, Supreme Court, Court of Appeals, Tax
// Court, Circuit Courts (1st-27th Judicial Districts), county officers (Board of Commissioners,
// County Court, County Judge, Sheriff, Clerk, Assessor, Treasurer, District Attorney), municipal
// offices, community college boards, and special districts matched against data/templates/or/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat, SubDistrictKind } from './sole-board.ts';

const STATE_KEY = 'state:OR';
const STATE_FIPS = '41';

export type OrResultsContestRule = {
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
  'twenty-second': 22,
  'twenty-third': 23,
  'twenty-fourth': 24,
  'twenty-fifth': 25,
  'twenty-sixth': 26,
  'twenty-seventh': 27,
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ORDINAL_WORDS).map(([word, n]) => [n, word]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|measure \d|ballot (?:measure|question)|constitutional amendment|referendum|precinct committeeperson)\b|^president$/u;

/** Mount Angel Rural Fire Protection District dissolves December 31, 2026; never seat its board. */
const MOUNT_ANGEL_RFPD_REJECT =
  /\b(?:mount|mt\.?)\s+angel\b.*\b(?:rural\s+fire|fire(?:\s+protection)?(?:\s+district)?|rfpd|rfd)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|independent|pacific green|working families|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|independent|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|d|r|l|np)\))+$/u;
const POSITION_TAIL =
  /(?:\s*(?:,|-|\u2013|\u2014|\()?\s*(?:position \d+|pos\.? \d+|zone \d+|subdistrict \d+|seat \d+|at[- ]large|\d+[- ]?(?:year|yr\.?) term|full term|unexpired term|short term|special(?: election)?|to fill (?:a )?vacancy|vote for (?:not more than |up to )?\d+)\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(
      /\b(position|pos\.?|zone|subdistrict|seat)\s+([1-9])([24])\s*-?\s*(year|yr\.?)\s+term\b/gu,
      '$1 $2, $3 $4 term',
    )
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(POSITION_TAIL, '')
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

function parseOrdOrNum(raw: string): number | null {
  const norm = raw.trim().toLowerCase().replace(/\s+/gu, '-');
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
  const norm = normaliseOfficeText(row.district_text)
    .replace(/(?:,\s*|\s+)(?:position|pos\.?|zone|subdistrict)\s+\d+$/u, '')
    .trim();
  const parsed =
    /^(?:(?:congressional |senate |house |judicial |council )?(?:district|dist\.?|ward) )?([a-z0-9-]+)(?: (?:judicial )?district)?$/u.exec(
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

function orCounty(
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

function orCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^city of /u, '')
    .replace(/ city$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`]);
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
  'board of commissioners': { type: 'county-commission', suffix: 'board of commissioners' },
  'board of county commissioners': { type: 'county-commission', suffix: 'board of commissioners' },
  'county court commissioner': { type: 'county-commission', suffix: 'court, commissioners' },
  commissioner: { type: 'county-commission', suffix: 'board of commissioners' },
  commissioners: { type: 'county-commission', suffix: 'board of commissioners' },
  'county judge': { type: 'county-executive', suffix: 'judge' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  'clerk and recorder': { type: 'county-clerk', suffix: 'clerk' },
  'clerk & recorder': { type: 'county-clerk', suffix: 'clerk' },
  assessor: { type: 'county-assessor', suffix: 'assessor' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  'district attorney': { type: 'district-attorney', suffix: 'district attorney' },
};

function foldSpecialName(name: string): string {
  return normaliseOfficeText(name)
    .replace(/&/gu, ' and ')
    .replace(/\bpud\b/gu, 'people s utility district')
    .replace(/\brfpd\b/gu, 'rural fire protection district')
    .replace(/\brfd\b/gu, 'rural fire district')
    .replace(/\bswcd\b/gu, 'soil and water conservation district')
    .replace(/\bdwsd\b/gu, 'domestic water supply district')
    .replace(/\besd\b/gu, 'education service district')
    .replace(/\bsch\.?\s*dist\.?\b/gu, 'school district')
    .replace(/\bschl\.?\s*dist\.?\b/gu, 'school district')
    .replace(/\bsd\b/gu, 'school district')
    .replace(/\bcomm\.?\s*coll\.?\b/gu, 'community college')
    .replace(/\bhosp\.?\b/gu, 'hospital')
    .replace(/\brec\.?\b/gu, 'recreation')
    .replace(/\b(?:no\.?|#)\s*(\d+[a-z]?)\b/gu, '$1')
    .replace(
      /\b(?:board\s+of\s+(?:directors|commissioners|education|trustees)|director|commissioner|board|member|trustee)s?\b/gu,
      '',
    )
    .replace(/[^a-z0-9 ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export const OR_RESULTS_CONTEST_RULES: readonly OrResultsContestRule[] = [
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
      String.raw`(?:(?:us|united states) representative|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2})| (?<ord2>\d{1,2})(?:st|nd|rd|th)(?: congressional)? district)?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 6)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:oregon )?governor(?: of oregon)?'),
    resolve: statewideByTitle('governor', 'governor of oregon'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:oregon )?secretary of state(?: of oregon)?'),
    resolve: statewideByTitle('secretary-of-state', 'oregon secretary of state'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:oregon )?(?:state )?treasurer(?: of oregon)?'),
    resolve: statewideByTitle('state-treasurer', 'oregon state treasurer'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:oregon )?attorney general(?: of oregon)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of oregon'),
  },
  {
    id: 'labor-commissioner',
    test: rx(
      '(?:oregon )?commissioner of (?:the )?bureau of labor and industries|boli commissioner',
    ),
    resolve: statewideByTitle(
      'labor-commissioner',
      'commissioner of the bureau of labor and industries',
    ),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:oregon )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2})| (?<ord2>\d{1,2})(?:st|nd|rd|th)(?: senate)? district)?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 30)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:oregon )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,2})| (?<ord2>\d{1,2})(?:st|nd|rd|th)(?: house)? district)?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 60)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx(
      '(?:judge|justice) of the (?:oregon )?supreme court|(?:oregon )?supreme court (?:justice|judge)',
    ),
    resolve: statewideByTitle('state-appellate-judge', 'justice of the oregon supreme court'),
  },
  {
    id: 'court-of-appeals',
    test: rx('(?:judge of the )?(?:oregon )?court of appeals(?: judge)?'),
    resolve: statewideByTitle('state-appellate-judge', 'judge of the oregon court of appeals'),
  },
  {
    id: 'tax-court',
    test: rx('(?:judge of the )?(?:oregon )?tax court(?: judge)?'),
    resolve: statewideByTitle('trial-judge', 'judge of the oregon tax court'),
  },
  {
    id: 'circuit-court',
    test: rx(
      String.raw`(?:judge of the )?circuit court(?: judge)?(?: (?:judicial )?district (?<n>\d{1,2})| (?<ord>[a-z0-9-]+) (?:judicial )?district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 27) return null;
      const key = `county_union:OR:court-district-${String(dist)}`;
      const ordWord = NUM_TO_ORDINAL[dist];
      const expected =
        ordWord !== undefined ? `judge of the circuit court, ${ordWord} judicial district` : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expected),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>board of (?:county )?commissioners|county court commissioner|district attorney|clerk (?:and|&) recorder|county judge|commissioners?|sheriff|clerk|assessor|treasurer)`,
    ),
    resolve: (m, row, parse) => {
      const county = orCounty(m.groups?.['county'] ?? '', row, parse);
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
      if (county === null || role === undefined) return null;
      const wanted = `${normaliseOfficeText(county.name)} ${role.suffix}`;
      const exact = pickOne(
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
      if (exact !== null) return exact;
      if (role.type === 'county-commission') {
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === county.key &&
              office.officeTypeId === 'county-commission',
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
    test: rx(String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: city of (?<city2>[a-z .'-]+))?`),
    resolve: (m, row, parse) => {
      const city = orCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
    id: 'city-auditor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:city )?auditor(?: city of (?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = orCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
  {
    id: 'city-council',
    test: rx(
      String.raw`(?:(?<city>[a-z .'-]+?) )?(?:city )?councill?(?:or| member)?(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city = orCity(m.groups?.['city'] ?? '', row, parse);
      if (city === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === city.key &&
          office.officeTypeId === 'city-council',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, city.key, 'district', n)),
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'special-district',
    test: /\b(?:district|pud|rfpd|rfd|swcd|dwsd|esd|sd|sch\.?\s*dist\.?|school|authority|transit|college|port|fire|water|hospital|health|library|recreation|sanitary|cemetery)\b/u,
    resolve: (_m, row, parse) => {
      const wanted = foldSpecialName(cleanHeading(row.office_text));
      if (wanted === '') return null;
      const units = parse.jurisdictions.filter(
        (unit) =>
          (unit.kind === 'special_district' || unit.kind === 'school_district') &&
          foldSpecialName(unit.name) === wanted,
      );
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      const unitOffices = parse.offices.filter(
        (office) => !office.placeholder && office.jurisdictionKey === unit.key,
      );
      const seatSource = row.district_text ?? row.office_text;
      const seatMatch = /\b(position|pos\.?|zone|subdistrict|seat)\s+(\d{1,2})\b/iu.exec(
        normaliseOfficeText(seatSource).replace(
          /\b(position|pos\.?|zone|subdistrict|seat)\s+([1-9])([24])\s*-?\s*(year|yr\.?)\s+term\b/gu,
          '$1 $2, $3 $4 term',
        ),
      );
      if (seatMatch?.[1] !== undefined && seatMatch[2] !== undefined) {
        const raw = seatMatch[1].toLowerCase().replace(/\.$/u, '');
        const label = raw.startsWith('pos') ? 'position' : raw;
        const kind = (label === 'subdistrict' ? 'district' : label) as SubDistrictKind;
        const num = Number(seatMatch[2]);
        const bySeat = unitOffices.filter((office) => seatMatches(office, unit.key, label, num));
        const resolved = resolveBoardSeat({
          offices: unitOffices,
          matched: bySeat,
          seat: { kind, value: num },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
        if (resolved !== null) return resolved;
      }
      return pickOne(unitOffices, row, parse);
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'OR') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw) || MOUNT_ANGEL_RFPD_REJECT.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of OR_RESULTS_CONTEST_RULES) {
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
