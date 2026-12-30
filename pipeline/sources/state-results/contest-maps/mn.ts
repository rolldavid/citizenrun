// Minnesota results contest map: federal, statewide, legislative (including 1A-67B House
// subdistricts), appellate and district courts, county, municipal, township, school board, and
// soil and water conservation district contests matched against data/templates/mn/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import {
  mnSchoolDistrictByCode,
  mnSchoolDistrictByUniqueNumber,
} from '../../state-local-rosters/mn-school-districts.ts';
import { toGeoid } from '../../openstates-districts/mn.ts';
import { isVoidMnTownshipElectionByCensusKey } from '../mn-void-elections.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat, SubDistrictKind } from './sole-board.ts';

const STATE_KEY = 'state:MN';
const STATE_FIPS = '27';

export type MnResolvedOffice = ResolvedOfficeWithSeat;

export type MnResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | MnResolvedOffice | null;
};

const JUDICIAL_DISTRICTS: Readonly<Record<number, string>> = {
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
};

const WORD_TO_NUM: Readonly<Record<string, number>> = Object.fromEntries(
  Object.entries(JUDICIAL_DISTRICTS).map(([n, word]) => [word, Number(n)]),
);

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|electors?|constitutional amendment|ballot (?:measure|question)|referendum|school district question|city question|county question|town question|recall|party committee)\b/u;

const PARTY_PREFIX =
  /^(?:(?:democratic[- ]farmer[- ]labor|dfl|democratic|republican|legal marijuana now|grassroots|libertarian|nonpartisan|dem|rep)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic[- ]farmer[- ]labor|dfl|democratic|republican|nonpartisan|dem|rep)(?: party)?|\s*\((?:dfl|democratic|republican|dem|rep|d|r|np)\))+$/u;
const SPECIAL_PREFIX = /^special election (?:for )?/u;
const ELECT_TAIL = /(?:\s*\(elect\s+[1-9]\d*\))+$/u;
const TERM_LENGTH_PAREN = /\s*\(\d+\s+year\s+term\)/gu;
const SPECIAL_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)?\s*(?:special(?: election)?|unexpired term|to fill (?:a )?vacancy))+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(TERM_LENGTH_PAREN, '')
    .replace(SPECIAL_PREFIX, '')
    .replace(ELECT_TAIL, '')
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(SPECIAL_TAIL, '')
    .replace(ELECT_TAIL, '')
    .replace(PARTY_TAIL, '')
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
  const trimmed = row.district_text.trim();
  // Minnesota school district codes (4 digits, e.g. `0319`, `0001`), SWCD codes (`3001`), and
  // city/town MCD/place codes (5 digits, e.g. `00172`, `17000`, `43000-01`) are unit identifiers,
  // never seat, ward, or subdistrict numbers.
  if (/^\d{4,5}(?:-\d+)?$/u.test(trimmed)) return null;
  const norm = normaliseOfficeText(trimmed);
  const parsed =
    /^(?:(?:congressional |senate |commissioner |judicial )?(?:(?:sub)?district|dist|ward|seat|position|pos) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function readHouseLabel(m: RegExpExecArray, row: AllowedFilingRow): string | null {
  const raw = m.groups?.['house'] || row.district_text || '';
  const match = /\b0*(\d{1,2})\s*([ab])\b/iu.exec(normaliseOfficeText(raw));
  if (!match?.[1] || !match[2]) return null;
  return `${String(Number(match[1]))}${match[2].toUpperCase()}`;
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

function normPlace(name: string): string {
  return normaliseOfficeText(name)
    .replace(/\./gu, '')
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\s+/gu, ' ')
    .trim();
}

function countyBase(name: string): string {
  return normPlace(name)
    .replace(/\s+county$/u, '')
    .trim();
}

function mnCounty(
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

function mnCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normPlace(raw)
    .replace(/^city of /u, '')
    .replace(/ city$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normPlace(unit.name)),
  );
  if (found.length === 1) return found[0] ?? null;
  if (found.length > 1 && named !== '' && row.jurisdiction_text !== null) {
    const county = mnCounty('', row, parse);
    if (county !== null) {
      const inCounty = found.filter((unit) => unit.parentKey === county.key);
      if (inCounty.length === 1) return inCounty[0] ?? null;
    }
  }
  return null;
}

function mnTownship(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const rawJurisdiction = row.jurisdiction_text ?? '';
  const commaParts = rawJurisdiction.split(',').map((part) => part.trim());
  const trailingCounty =
    commaParts.length >= 2 && /\bcounty$/iu.test(commaParts.at(-1) ?? '')
      ? (commaParts.at(-1) ?? '')
      : '';
  const rawPlace =
    named !== ''
      ? named
      : trailingCounty !== ''
        ? commaParts.slice(0, -1).join(', ')
        : rawJurisdiction;
  const norm = normPlace(rawPlace)
    .replace(/^town of /u, '')
    .replace(/ (?:township|twp)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} township`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'township' && names.has(normPlace(unit.name)),
  );
  if (found.length === 1) return found[0] ?? null;
  if (found.length > 1) {
    const countyHint = trailingCounty !== '' ? trailingCounty : named !== '' ? rawJurisdiction : '';
    const county = countyHint !== '' ? mnCounty(countyHint, row, parse) : null;
    if (county !== null) {
      const inCounty = found.filter((unit) => unit.parentKey === county.key);
      if (inCounty.length === 1) return inCounty[0] ?? null;
    }
  }
  return null;
}

function mnSwcd(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const county = mnCounty(named, row, parse);
  if (county === null) return null;
  const base = countyBase(county.name);
  const candidates = new Set([
    `${base} soil and water conservation district`,
    `${base} county soil and water conservation district`,
    `${base} swcd`,
  ]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'special_district' && candidates.has(normPlace(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

const MN_SCHOOL_NUM_RE =
  /\b(?<kind>isd|independent school district|ssd|special school district)\s*(?:no\.?\s*|#\s*)?0*(?<num>\d{1,4})\b/u;
const MN_UNIT_NUM_RE =
  /\b(?:(?<kind>isd|independent school district|ssd|special school district)|(?:public )?school district)\s*(?:no\.?\s*|#\s*)?0*(?<num>\d{1,4})\b|\bno\.?\s*0*(?<num2>\d{1,4})\b/u;

function mnSchoolIdOf(
  raw: string,
): { readonly kind: 'isd' | 'ssd' | null; readonly num: number } | null {
  const norm = normaliseOfficeText(raw);
  const m = MN_SCHOOL_NUM_RE.exec(norm) ?? MN_UNIT_NUM_RE.exec(norm);
  if (m === null) return null;
  const numStr = m.groups?.['num'] ?? m.groups?.['num2'];
  if (!numStr) return null;
  const num = Number(numStr);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  const rawKind = m.groups?.['kind'] ?? '';
  const kind: 'isd' | 'ssd' | null = rawKind.startsWith('s')
    ? 'ssd'
    : rawKind.startsWith('i')
      ? 'isd'
      : null;
  return { kind, num };
}

function mnSchool(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  // Match by ISD/SSD number first: official sdrace.txt titles identify districts by "(ISD #N)" or "(SSD #N)".
  const wantedId = mnSchoolIdOf(raw) ?? mnSchoolIdOf(row.jurisdiction_text ?? '');
  if (wantedId !== null) {
    const byNum = parse.jurisdictions.filter((unit) => {
      if (unit.kind !== 'school_district') return false;
      const unitId = mnSchoolIdOf(unit.name);
      if (unitId === null || unitId.num !== wantedId.num) return false;
      if (wantedId.kind !== null && unitId.kind !== null && wantedId.kind !== unitId.kind) {
        return false;
      }
      return true;
    });
    if (byNum.length === 1) return byNum[0] ?? null;

    // Census/NCES Minnesota school district names omit the state ISD/SSD number; resolve through
    // the verified state district directory so contests like "(ISD #1)" match their exact unit.
    const canonical =
      wantedId.kind !== null
        ? mnSchoolDistrictByCode(wantedId.kind === 'ssd' ? 'SSD' : 'ISD', wantedId.num)
        : mnSchoolDistrictByUniqueNumber(wantedId.num);
    if (canonical !== null) {
      const wantedName = normPlace(canonical.unitName);
      const byDirectory = parse.jurisdictions.filter(
        (unit) => unit.kind === 'school_district' && normPlace(unit.name) === wantedName,
      );
      if (byDirectory.length === 1) return byDirectory[0] ?? null;
    }
  }

  const norm = normaliseOfficeText(raw)
    .replace(
      /\b(?:independent school district|special school district|isd|ssd|public school district|school district)\b/gu,
      '',
    )
    .replace(/(?:no\.?\s*|#\s*)\d{1,4}\b/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (norm === '') return null;
  const found = parse.jurisdictions.filter((unit) => {
    if (unit.kind !== 'school_district') return false;
    const uNorm = normaliseOfficeText(unit.name);
    const uBase = uNorm
      .replace(
        /\b(?:independent school district|special school district|isd|ssd|public school district|school district)\b/gu,
        '',
      )
      .replace(/(?:no\.?\s*|#\s*)\d{1,4}\b/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();
    return uNorm === normaliseOfficeText(raw) || uBase === norm;
  });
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
  'county attorney': { type: 'district-attorney', suffix: 'attorney' },
  attorney: { type: 'district-attorney', suffix: 'attorney' },
  auditor: { type: 'county-clerk', suffix: 'auditor' },
  'auditor-treasurer': { type: 'county-clerk', suffix: 'auditor' },
  'auditor/treasurer': { type: 'county-clerk', suffix: 'auditor' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  recorder: { type: 'county-row-other', suffix: 'recorder' },
};

export const MN_RESULTS_CONTEST_RULES: readonly MnResultsContestRule[] = [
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
      const n = readNumber(merged, row);
      if (n === null || n > 8) return null;
      const key = `tiger:cd:${STATE_FIPS}${String(n).padStart(2, '0')}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-house' &&
            office.districtKey === key,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'governor',
    test: rx(
      '(?:minnesota )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of minnesota)?',
    ),
    resolve: statewideByTitle('governor', 'governor of minnesota'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:minnesota )?secretary of state'),
    resolve: statewideByTitle('secretary-of-state', 'minnesota secretary of state'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:minnesota )?attorney general(?: of minnesota)?'),
    resolve: statewideByTitle('attorney-general', 'minnesota attorney general'),
  },
  {
    id: 'state-auditor',
    test: rx('(?:minnesota )?state auditor'),
    resolve: statewideByTitle('statewide-executive-other', 'minnesota state auditor'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:minnesota )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      const n = readNumber(merged, row);
      if (n === null) return null;
      const geoid = toGeoid('upper', String(n));
      if (geoid === null) return null;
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
      String.raw`(?:minnesota )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<house>\d{1,2}[ab]))?`,
    ),
    resolve: (m, row, parse) => {
      const label = readHouseLabel(m, row);
      if (label === null) return null;
      const geoid = toGeoid('lower', label);
      if (geoid === null) return null;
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
    id: 'supreme-court-chief',
    test: rx('chief justice(?: (?:- )?(?:of the )?(?:minnesota )?supreme court)?'),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'chief justice of the minnesota supreme court',
    ),
  },
  {
    id: 'supreme-court-associate',
    test: rx(
      String.raw`associate justice(?: (?:- )?(?:of the )?(?:minnesota )?supreme court)?(?: (?:seat )?[1-6])?`,
    ),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'associate justice of the minnesota supreme court',
    ),
  },
  {
    id: 'court-of-appeals',
    test: rx(
      String.raw`judge(?: (?:- )?(?:of the )?(?:minnesota )?court of appeals)(?: (?:seat )?\d{1,2})?`,
    ),
    resolve: statewideByTitle('state-appellate-judge', 'judge of the minnesota court of appeals'),
  },
  {
    id: 'district-court-judge',
    test: rx(
      String.raw`judge(?: (?:- )?(?:of the )?)?(?:(?<ord>\d{1,2})(?:st|nd|rd|th) |(?<word>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) )?(?:judicial )?district court(?: (?<word2>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth) judicial district| (?<ord2>\d{1,2})(?:st|nd|rd|th) judicial district| district (?<num>\d{1,2}))?(?: (?:seat )?(?<seat>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const wordRaw = m.groups?.['word'] || m.groups?.['word2'] || '';
      const numRaw = m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['num'] || '';
      const n =
        wordRaw !== ''
          ? (WORD_TO_NUM[wordRaw] ?? null)
          : numRaw !== ''
            ? Number(numRaw)
            : readNumber(m, row);
      if (n === null || n < 1 || n > 10) return null;
      const word = JUDICIAL_DISTRICTS[n];
      if (word === undefined) return null;
      const wanted = `judge of the district court, ${word} judicial district`;
      const seatRaw = m.groups?.['seat'] ?? '';
      if (seatRaw !== '') {
        const seatNum = Number(seatRaw);
        if (Number.isSafeInteger(seatNum) && seatNum >= 1) {
          const bySeat = pickOne(
            parse.offices.filter(
              (office) =>
                !office.placeholder &&
                office.jurisdictionKey === STATE_KEY &&
                office.officeTypeId === 'trial-judge' &&
                office.seats === 1 &&
                normaliseOfficeText(office.title).startsWith(wanted) &&
                (normaliseOfficeText(office.title).endsWith(`seat ${String(seatNum)}`) ||
                  office.districtKey.endsWith(`:seat-${String(seatNum)}`)),
            ),
            row,
            parse,
          );
          if (bySeat !== null) return bySeat;
        }
      }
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
    id: 'county-commissioner',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) county )?county commissioner(?: district (?<n>[1-7]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = mnCounty(m.groups?.['county'] ?? '', row, parse);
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
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) county )?(?:county )?(?<role>sheriff|county attorney|attorney|auditor[-/]treasurer|auditor|treasurer|recorder)`,
    ),
    resolve: (m, row, parse) => {
      const county = mnCounty(m.groups?.['county'] ?? '', row, parse);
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
    id: 'swcd-supervisor',
    test: rx(
      String.raw`(?:(?<county>[a-z .]+?) county )?soil (?:and|&) water(?: conservation(?: district)?)? supervisor(?: district (?<n>[1-5]))?(?: \([^)]+\))?`,
    ),
    resolve: (m, row, parse) => {
      const unit = mnSwcd(m.groups?.['county'] ?? '', row, parse);
      if (unit === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'soil-water-conservation-board',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        const byDist = pickOne(
          seats.filter((office) => seatMatches(office, unit.key, 'district', n)),
          row,
          parse,
        );
        if (byDist !== null) return byDist;
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: \((?<city3>[a-z .'-]+)\)| (?:city of )?(?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = mnCity(
        m.groups?.['city1'] || m.groups?.['city3'] || m.groups?.['city2'] || '',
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
    id: 'city-council',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?(?:city )?council(?: member)?(?: (?<atlarge>at[- ]large)| (?<seatKind>ward|district|seat|position) (?<n>\d{1,2}))?(?: \((?<city2>[a-z .'-]+)\))?`,
    ),
    resolve: (m, row, parse) => {
      const city = mnCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
        const atLargeOffices = seats.filter((office) =>
          normaliseOfficeText(office.title).endsWith('at large'),
        );
        const resolved = resolveBoardSeat({
          offices: seats,
          matched: atLargeOffices,
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
        if (resolved !== null) return resolved;
        return pickOne(
          seats.filter((office) => !/,\s*ward\s+\d+/iu.test(office.title)),
          row,
          parse,
        );
      }
      const n = readNumber(m, row);
      if (n !== null) {
        const rawKind = (
          m.groups?.['seatKind'] ??
          /\b(ward|district|seat|position)\b/iu.exec(row.district_text ?? '')?.[1] ??
          'ward'
        ).toLowerCase() as SubDistrictKind;
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, city.key, 'ward', n)),
          seat: { kind: rawKind, value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(
        seats.filter((office) => !/,\s*ward\s+\d+/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
  {
    id: 'township-supervisor',
    test: rx(
      String.raw`(?:(?<twp1>[a-z .'-]+?) )?town(?:ship)? supervisor(?: seat [a-z0-9]+| at[- ]large)?(?: \((?<twp2>[a-z .'-]+)\))?`,
    ),
    resolve: (m, row, parse) => {
      const twp = mnTownship(m.groups?.['twp1'] || m.groups?.['twp2'] || '', row, parse);
      if (twp === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === twp.key &&
            office.officeTypeId === 'township-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'township-officer',
    test: rx(
      String.raw`(?:(?<twp1>[a-z .'-]+?) )?town(?:ship)? (?<role>clerk(?:(?:\s*[-/]\s*|\s+)treasurer)?|treasurer)(?: \((?<twp2>[a-z .'-]+)\))?`,
    ),
    resolve: (m, row, parse) => {
      const twp = mnTownship(m.groups?.['twp1'] || m.groups?.['twp2'] || '', row, parse);
      const rawRole = m.groups?.['role'] ?? '';
      if (twp === null) return null;
      const isJoint = /^clerk(?:\s*[-/]\s*|\s+)treasurer$/u.test(rawRole);
      const voidRole = isJoint ? 'clerk-treasurer' : rawRole;
      if (voidRole !== 'clerk' && voidRole !== 'treasurer' && voidRole !== 'clerk-treasurer') {
        return null;
      }
      if (isVoidMnTownshipElectionByCensusKey(row.election_date, twp.key, voidRole)) return null;
      const twpNorm = normaliseOfficeText(twp.name);
      const offices = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === twp.key &&
          office.officeTypeId === 'township-officer',
      );
      if (isJoint) {
        const jointWanted = `${twpNorm} clerk treasurer`;
        const joint = pickOne(
          offices.filter(
            (office) =>
              normaliseOfficeText(office.title).replace(/-/gu, ' ').replace(/\s+/gu, ' ') ===
              jointWanted,
          ),
          row,
          parse,
        );
        if (joint !== null) return joint;
      }
      // Combined clerk-treasurer towns (Minn. Stat. 367.36 Option D) fall back onto the township
      // clerk office when no separate clerk-treasurer office row exists.
      const officeSuffix = isJoint ? 'clerk' : rawRole;
      const wanted = `${twpNorm} ${officeSuffix}`;
      return pickOne(
        offices.filter((office) => normaliseOfficeText(office.title) === wanted),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<school1>[a-z0-9 .'-]+?) )?school board(?: member)?(?: (?<atlarge>at[- ]large)| (?<seatKind>(?:sub)?district|position|seat) (?<n>\d{1,2}))?(?: \((?<school2>[^)]+)\))?`,
    ),
    resolve: (m, row, parse) => {
      const school = mnSchool(m.groups?.['school1'] || m.groups?.['school2'] || '', row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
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
      if (n !== null) {
        const rawKind = (
          m.groups?.['seatKind'] ??
          /\b((?:sub)?district|position|seat)\b/iu.exec(row.district_text ?? '')?.[1] ??
          'district'
        ).toLowerCase();
        const kind = (rawKind === 'subdistrict' ? 'district' : rawKind) as SubDistrictKind;
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, school.key, 'district', n)),
          seat: { kind, value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(
        seats.filter((office) => !/,\s*(?:district\s+\d+|at large)/iu.test(office.title)),
        row,
        parse,
      );
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): MnResolvedOffice | null {
  if (parse.state !== 'MN') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of MN_RESULTS_CONTEST_RULES) {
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
