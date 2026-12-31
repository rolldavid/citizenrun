// South Dakota results contest map: federal (including At-Large U.S. House), statewide
// constitutional offices (including Commissioner of School and Public Lands and Public Utilities
// Commissioner), Legislature (mapped via SD_SENATE_GEOIDS and SD_HOUSE_GEOIDS including 26A/26B
// and 28A/28B), Supreme Court retention (Districts 1-5), Circuit Courts (Circuits 1-7), county
// officers, municipal offices, townships, school boards, and conservation districts matched
// against data/templates/sd/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { SD_HOUSE_GEOIDS, SD_SENATE_GEOIDS } from '../../openstates-districts/sd.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:SD';

export type SdResultsContestRule = {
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
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ORDINAL_WORDS).map(([word, n]) => [n, word]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|initiated measure|referred law|constitutional amendment|amendment [a-z]|ballot (?:measure|question)|referendum)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|independent|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|independent|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|d|r|l|np)\))+$/u;
const TERM_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:position [a-z0-9]+|unexpired term|special(?: election)?|to fill (?:a )?vacancy|retention)\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(TERM_TAIL, '')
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
  const norm = raw.trim().toLowerCase();
  if (norm === '') return null;
  if (norm in ORDINAL_WORDS) return ORDINAL_WORDS[norm] ?? null;
  const digits = /^0*(\d{1,2})(?:st|nd|rd|th)?$/u.exec(norm)?.[1];
  if (digits === undefined) return null;
  const n = Number(digits);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function readDistrictCode(m: RegExpExecArray, row: AllowedFilingRow): string | null {
  const fromTitle = (m.groups?.['code'] ?? '').trim().toUpperCase().replace(/^0+/u, '');
  if (fromTitle !== '') return fromTitle;
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text);
  const parsed = /^(?:(?:senate |house |legislative )?(?:district|dist) )?0*(\d{1,2}[ab]?)$/iu.exec(
    norm,
  )?.[1];
  return parsed ? parsed.toUpperCase() : null;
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

function countyBase(name: string): string {
  const norm = normaliseOfficeText(name)
    .replace(/\s+county$/u, '')
    .trim();
  return norm === 'county' ? '' : norm;
}

function sdCounty(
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

function sdCity(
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

function sdSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    normaliseOfficeText(raw)
      .replace(/ school(?:s| district| board)?$/u, '')
      .trim();
  const wanted = clean(named !== '' ? named : (row.jurisdiction_text ?? ''));
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'school_district' && clean(unit.name) === wanted,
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
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  auditor: { type: 'county-clerk', suffix: 'auditor' },
  'register of deeds': { type: 'county-row-other', suffix: 'register of deeds' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  "state's attorney": { type: 'district-attorney', suffix: "state's attorney" },
  'states attorney': { type: 'district-attorney', suffix: "state's attorney" },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
};

export const SD_RESULTS_CONTEST_RULES: readonly SdResultsContestRule[] = [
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
    test: rx('(?:(?:us|united states) representative|representative in congress)(?: at[- ]large)?'),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-house',
        ),
        row,
        parse,
      ),
  },
  {
    id: 'governor',
    test: rx(
      '(?:south dakota )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of south dakota)?',
    ),
    resolve: statewideByTitle('governor', 'governor of south dakota'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:south dakota )?(?:lieutenant|lt\\.?) governor(?: of south dakota)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of south dakota'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:south dakota )?secretary of state(?: of south dakota)?'),
    resolve: statewideByTitle('secretary-of-state', 'south dakota secretary of state'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:south dakota )?attorney general(?: of south dakota)?'),
    resolve: statewideByTitle('attorney-general', 'south dakota attorney general'),
  },
  {
    id: 'state-auditor',
    test: rx('(?:south dakota )?(?:state )?auditor(?: of south dakota)?'),
    resolve: statewideByTitle('statewide-executive-other', 'south dakota state auditor'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:south dakota )?(?:state )?treasurer(?: of south dakota)?'),
    resolve: statewideByTitle('state-treasurer', 'south dakota state treasurer'),
  },
  {
    id: 'school-and-public-lands',
    test: rx(
      '(?:south dakota )?commissioner of school (?:and|&) public lands(?: of south dakota)?',
    ),
    resolve: statewideByTitle(
      'oil-gas-land-commission',
      'south dakota commissioner of school and public lands',
    ),
  },
  {
    id: 'public-utilities-commissioner',
    test: rx('(?:south dakota )?public utilities commiss(?:ioner|ion)(?: of south dakota)?'),
    resolve: statewideByTitle('utility-commission', 'south dakota public utilities commissioner'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:south dakota )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<code>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const code = readDistrictCode(m, row);
      if (code === null || !Object.hasOwn(SD_SENATE_GEOIDS, code)) return null;
      const geoid = SD_SENATE_GEOIDS[code];
      if (geoid === undefined) return null;
      const key = `tiger:sldu:${geoid}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-senate' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:south dakota )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<code>\d{1,2}[ab]?))?`,
    ),
    resolve: (m, row, parse) => {
      const code = readDistrictCode(m, row);
      if (code === null || !Object.hasOwn(SD_HOUSE_GEOIDS, code)) return null;
      const geoid = SD_HOUSE_GEOIDS[code];
      if (geoid === undefined) return null;
      const key = `tiger:sldl:${geoid}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-house' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'supreme-court',
    test: rx(
      String.raw`(?:south dakota )?(?:justice of the )?supreme court(?: justice)?(?: (?:supreme court )?district (?<n>[1-5])| (?<ord>[1-5](?:st|nd|rd|th)|first|second|third|fourth|fifth)(?: supreme court)? district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || row.district_text || '';
      const dist = parseOrdOrNum(raw.replace(/^district /iu, ''));
      if (dist === null || dist < 1 || dist > 5) return null;
      const ordWord = NUM_TO_ORDINAL[dist];
      if (ordWord === undefined) return null;
      return statewideByTitle(
        'state-appellate-judge',
        `south dakota supreme court justice, ${ordWord} district (retention)`,
      )(m, row, parse);
    },
  },
  {
    id: 'circuit-court',
    test: rx(
      String.raw`(?:south dakota )?circuit(?: court)? judge(?: (?:judicial )?circuit (?<n>[1-7])| (?<ord>[1-7](?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh)(?: judicial)? circuit)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || row.district_text || '';
      const circuit = parseOrdOrNum(raw.replace(/^(?:judicial )?circuit /iu, ''));
      if (circuit === null || circuit < 1 || circuit > 7) return null;
      const key = `county_union:SD:court-circuit-${String(circuit)}`;
      const ordWord = NUM_TO_ORDINAL[circuit];
      const expected =
        ordWord !== undefined ? `south dakota circuit court judge, ${ordWord} circuit` : '';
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
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>register of deeds|state'?s attorney|sheriff|auditor|treasurer|coroner)`,
    ),
    resolve: (m, row, parse) => {
      const county = sdCounty(m.groups?.['county'] ?? '', row, parse);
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
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: (?:city|town) of (?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = sdCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
      String.raw`(?:(?<city>[a-z .'-]+?) )?(?:city )?council(?: member)?(?: (?<atlarge>at[- ]large)| (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city = sdCity(m.groups?.['city'] ?? '', row, parse);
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
      const nRaw = m.groups?.['n'] ?? row.district_text ?? '';
      const n = parseOrdOrNum(nRaw.replace(/^district /iu, ''));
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
    id: 'school-board',
    test: rx(String.raw`(?:(?<school>[a-z0-9 .'-]+?) )?school board(?: member)?`),
    resolve: (m, row, parse) => {
      const school = sdSchoolDistrict(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === school.key &&
            office.officeTypeId === 'school-board',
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
  if (parse.state !== 'SD') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of SD_RESULTS_CONTEST_RULES) {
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
