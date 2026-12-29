// Missouri results contest map: federal, statewide, legislative, circuit and associate circuit
// courts, county officers (including Jackson County and Collector-Treasurer counties), St. Louis
// City offices, and school boards matched against data/templates/mo/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveMoFiling } from '../../../filings/adapters/mo-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:MO';
const STATE_FIPS = '29';

export type MoResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|constitutional amendment|proposition|question \d|ballot (?:measure|question)|initiative|referendum|recall|retain(?:ed|ing)?|retention|shall .+ be retained|committeeman|committeewoman|committee(?:person)?)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|constitution|nonpartisan|dem|rep|lib|grn)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|constitution|nonpartisan|dem|rep|lib|grn)(?: party)?|\s*\((?:democratic|republican|libertarian|green|constitution|dem|rep|lib|grn|d|r|l|g|c|np)\))+$/u;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired term|to fill (?:a )?vacancy))+$/u;

const LEADING_FOR = /^for\s+/u;
const REPORT_PREFIX =
  /^(?:[a-z]{2}\s+[a-z .'-]+\s+\d{6}\s+(?:general|primary|special)\s+election\S*\s+(?:[a-z]+\s+\d{1,2}\s+\d{4}\s+)?(?:[a-z .'-]+\s+county\s+missouri\s+)?|20\d{2}\s+(?:general|primary|special)\s+election\s+\d+\s+last\s+updated\s*:\s*[\d/:\s]+\s+[a-z .'-]+\s+county\s+summary\s+results\s+report\s+)/u;
const TERM_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|,)?\s*(?:(?:two|four|six|\d+)[- ]year\s+term|vote\s+for\s+(?:one|two|three|\d+)))+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(REPORT_PREFIX, '')
    .replace(LEADING_FOR, '')
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(TERM_TAIL, '')
    .replace(SPECIAL_TAIL, '')
    .replace(TERM_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .trim();
}

const ROMAN_DIVISIONS: Readonly<Record<string, number>> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
  xi: 11,
  xii: 12,
  xiii: 13,
  xiv: 14,
  xv: 15,
  xvi: 16,
  xvii: 17,
  xviii: 18,
  xix: 19,
  xx: 20,
};

function parseDivisionNumber(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase();
  if (/^\d{1,2}$/u.test(cleaned)) {
    const n = Number(cleaned);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  return ROMAN_DIVISIONS[cleaned] ?? null;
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
    /^(?:(?:congressional |senate |house |commissioner |legislative |sub)?(?:district|dist|ward|circuit) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function moCounty(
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

const COUNTY_ROLES: Readonly<
  Record<string, { readonly type: string; readonly suffixes: readonly string[] }>
> = {
  'presiding commissioner': { type: 'county-commission', suffixes: ['presiding commissioner'] },
  'county executive': { type: 'county-executive', suffixes: ['county executive', 'executive'] },
  executive: { type: 'county-executive', suffixes: ['county executive', 'executive'] },
  'clerk of the county commission': {
    type: 'county-clerk',
    suffixes: ['clerk of the county commission', 'county clerk'],
  },
  'county clerk': {
    type: 'county-clerk',
    suffixes: ['clerk of the county commission', 'county clerk'],
  },
  'director of elections': { type: 'county-clerk', suffixes: ['director of elections'] },
  'collector of revenue': { type: 'county-treasurer', suffixes: ['collector of revenue'] },
  'county collector': { type: 'county-treasurer', suffixes: ['collector of revenue'] },
  collector: { type: 'county-treasurer', suffixes: ['collector of revenue'] },
  'collector-treasurer': { type: 'county-treasurer', suffixes: ['collector-treasurer'] },
  'collector treasurer': { type: 'county-treasurer', suffixes: ['collector-treasurer'] },
  'county treasurer': { type: 'county-treasurer', suffixes: ['treasurer'] },
  treasurer: { type: 'county-treasurer', suffixes: ['treasurer'] },
  'county assessor': { type: 'county-assessor', suffixes: ['assessor'] },
  assessor: { type: 'county-assessor', suffixes: ['assessor'] },
  'prosecuting attorney': { type: 'district-attorney', suffixes: ['prosecuting attorney'] },
  'county sheriff': { type: 'sheriff', suffixes: ['sheriff'] },
  sheriff: { type: 'sheriff', suffixes: ['sheriff'] },
  'clerk of the circuit court': { type: 'county-row-other', suffixes: ['circuit clerk'] },
  'circuit clerk': { type: 'county-row-other', suffixes: ['circuit clerk'] },
  'circuit clerk and ex-officio recorder of deeds': {
    type: 'county-row-other',
    suffixes: ['circuit clerk'],
  },
  'circuit clerk and ex officio recorder of deeds': {
    type: 'county-row-other',
    suffixes: ['circuit clerk'],
  },
  'county recorder of deeds': { type: 'county-row-other', suffixes: ['recorder of deeds'] },
  'recorder of deeds': { type: 'county-row-other', suffixes: ['recorder of deeds'] },
  recorder: { type: 'county-row-other', suffixes: ['recorder of deeds'] },
  'public administrator': { type: 'county-row-other', suffixes: ['public administrator'] },
  'county coroner': { type: 'county-row-other', suffixes: ['coroner'] },
  coroner: { type: 'county-row-other', suffixes: ['coroner'] },
  'county surveyor': { type: 'county-row-other', suffixes: ['surveyor'] },
  surveyor: { type: 'county-row-other', suffixes: ['surveyor'] },
  'county auditor': { type: 'county-clerk', suffixes: ['auditor'] },
  auditor: { type: 'county-clerk', suffixes: ['auditor'] },
};

export const MO_RESULTS_CONTEST_RULES: readonly MoResultsContestRule[] = [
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
    test: rx('(?:missouri )?governor(?: of missouri)?'),
    resolve: statewideByTitle('governor', 'governor of missouri'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:missouri )?lieutenant governor(?: of missouri)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of missouri'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:missouri )?secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'missouri secretary of state'),
  },
  {
    id: 'state-auditor',
    test: rx('(?:missouri )?state auditor'),
    resolve: statewideByTitle('statewide-executive-other', 'missouri state auditor'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:missouri )?state treasurer'),
    resolve: statewideByTitle('state-treasurer', 'missouri state treasurer'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:missouri )?attorney general(?: of missouri)?'),
    resolve: statewideByTitle('attorney-general', 'missouri attorney general'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:missouri )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 34)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:missouri )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 163)(merged, row, parse);
    },
  },
  {
    id: 'circuit-judge',
    test: rx(
      String.raw`circuit judge(?: circuit (?<circuit>\d{1,2}))?(?: (?:division|div\.?) (?<division>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const circuitNum = m.groups?.['circuit']
        ? Number(m.groups['circuit'])
        : readNumber(m, row, 'circuit');
      if (circuitNum === null || circuitNum < 1 || circuitNum > 46) return null;
      const divRaw = m.groups?.['division'] ?? '';
      if (divRaw !== '') {
        const div = String(Number(divRaw));
        const exact = parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) ===
              `circuit judge, circuit ${String(circuitNum)}, division ${div}`,
        );
        if (exact.length > 0) return pickOne(exact, row, parse);
        const prefix = `circuit judge, circuit ${String(circuitNum)}, `;
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.officeTypeId === 'trial-judge' &&
              normaliseOfficeText(office.title).startsWith(prefix) &&
              parse.elections.some(
                (election) =>
                  election.officeSlug === office.slug && election.date === row.election_date,
              ),
          ),
          row,
          parse,
        );
      }
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === `circuit judge, circuit ${String(circuitNum)}`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'associate-circuit-judge',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) county )?associate circuit judge(?: circuit \d{1,2})?(?: (?<stl>city of st\.? louis)| (?<county2>[a-z .]+?) county)?(?: (?:division|div\.?) (?<div1>\d{1,2}|[ivx]{1,4}))?`,
    ),
    resolve: (m, row, parse) => {
      if (m.groups?.['stl']) {
        return statewideByTitle('trial-judge', 'associate circuit judge, city of st. louis')(
          m,
          row,
          parse,
        );
      }
      const county = moCounty(m.groups?.['county'] || m.groups?.['county2'] || '', row, parse);
      if (county === null) return null;
      const base = `associate circuit judge, ${normaliseOfficeText(county.name)}`;
      const divRaw = m.groups?.['div1'] ?? '';
      const divNum = divRaw !== '' ? parseDivisionNumber(divRaw) : null;
      const wanted = divNum !== null ? `${base}, division ${String(divNum)}` : base;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            (office.jurisdictionKey === county.key ||
              (office.jurisdictionKey === STATE_KEY && office.districtKey === county.key)) &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'clay-charter-commissioner',
    test: rx(
      String.raw`(?:clay county )?(?<side>eastern|western)(?: district)? commissioner(?: (?<side2>eastern|western)(?: district)? commissioner)?(?: (?<seat>seat [12]|at[- ]large))?`,
    ),
    resolve: (m, row, parse) => {
      const county = moCounty('Clay County', row, parse);
      if (county === null) return null;
      const side = (m.groups?.['side'] ?? '').toLowerCase();
      const seatRaw = (m.groups?.['seat'] ?? '').toLowerCase().replace('-', ' ');
      const candidates = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission' &&
          normaliseOfficeText(office.title).includes(`${side} district`),
      );
      if (seatRaw !== '') {
        const exact = candidates.filter((office) =>
          normaliseOfficeText(office.title).endsWith(seatRaw),
        );
        return pickOne(exact, row, parse);
      }
      return pickOne(candidates, row, parse);
    },
  },
  {
    id: 'county-council-district',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?council(?: member)?(?: district (?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = moCounty(m.groups?.['county'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (county === null || n === null || n > 7) return null;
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
    id: 'county-commissioner-district',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?<role>commissioner|legislator)(?: (?<atlarge>at[- ]large))?(?: district (?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = moCounty(m.groups?.['county'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (county === null || n === null) return null;
      const isAtLarge =
        Boolean(m.groups?.['atlarge']) || /at[- ]large/iu.test(row.district_text ?? '');
      const label = isAtLarge ? 'at-large-district' : 'district';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-commission' &&
            (seatMatches(office, county.key, label, n) ||
              (isAtLarge &&
                normaliseOfficeText(office.title).endsWith(`at-large district ${String(n)}`))),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) )?(?:county )?(?<role>presiding commissioner|county executive|executive|clerk of the county commission|county clerk|director of elections|collector of revenue|county collector|collector-treasurer|collector treasurer|collector|county treasurer|treasurer|county assessor|assessor|prosecuting attorney|county sheriff|sheriff|clerk of the circuit court|circuit clerk and ex-?officio recorder of deeds|circuit clerk|county recorder of deeds|recorder of deeds|recorder|public administrator|county coroner|coroner|county surveyor|surveyor|county auditor|auditor)`,
    ),
    resolve: (m, row, parse) => {
      const county = moCounty(m.groups?.['county'] ?? '', row, parse);
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
      if (county === null || role === undefined) return null;
      const countyPrefix = normaliseOfficeText(county.name);
      const wanted = new Set(role.suffixes.map((s) => `${countyPrefix} ${s}`));
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === role.type &&
            wanted.has(normaliseOfficeText(office.title)),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'st-louis-city',
    test: rx(
      String.raw`(?:(?:city of )?st\.? louis )?(?<role>mayor|comptroller|president of the board of aldermen|alder(?:person|man|woman))(?: ward (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const stl = parse.jurisdictions.find(
        (unit) => unit.kind === 'city' && normaliseOfficeText(unit.name) === 'st. louis city',
      );
      if (stl === undefined) return null;
      const role = m.groups?.['role'] ?? '';
      if (
        role === 'mayor' ||
        role === 'comptroller' ||
        role === 'president of the board of aldermen'
      ) {
        const wanted = `st. louis ${role}`;
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === stl.key &&
              normaliseOfficeText(office.title) === wanted,
          ),
          row,
          parse,
        );
      }
      const ward = readNumber(m, row);
      if (ward === null || ward > 14) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === stl.key &&
            office.officeTypeId === 'city-council' &&
            seatMatches(office, stl.key, 'ward', ward),
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'MO') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const direct = resolveMoFiling(row, parse);
  if (direct !== null) return direct;
  const text = cleanHeading(row.office_text);
  for (const rule of MO_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
