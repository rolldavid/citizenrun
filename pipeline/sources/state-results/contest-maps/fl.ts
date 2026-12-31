// Florida results contest map: federal, Cabinet/statewide, Legislature, Supreme Court, District
// Courts of Appeal (1st-6th), Circuit Courts (1st-20th), County Courts (including Duval), State
// Attorneys, Public Defenders, county officers, municipal offices, school boards, and special
// districts matched against data/templates/fl/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:FL';
const STATE_FIPS = '12';

export type FlResultsContestRule = {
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
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ORDINAL_TO_NUM).map(([word, n]) => [n, word]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|amendment \d|constitutional amendment|referendum|ballot (?:measure|question)|committeem[ae]n|committeewom[ae]n|state committeem|executive committee)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib|npa)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib|npa)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|d|r|l|np|npa)\))+$/u;
const GROUP_SEAT_TAIL =
  /(?:\s*(?:,|-|\u2013|\u2014)?\s*(?:group(?:\/seat)?|seat|division|div\.?)\s+[a-z0-9-]+|\s*(?:-|\u2013|\u2014|\()?\s*(?:unexpired term|special(?: election)?|to fill (?:a )?vacancy|retention)\)?)+$/u;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(GROUP_SEAT_TAIL, '')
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
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === '') return null;
  if (trimmed in ORDINAL_TO_NUM) return ORDINAL_TO_NUM[trimmed] ?? null;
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
    /^(?:(?:congressional |senate |house |judicial |appellate |school |council )?(?:district|dist|circuit|seat|group|zone|ward) )?0*(\d{1,3})(?:st|nd|rd|th)?$/u.exec(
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

function flCounty(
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

function flCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:city|town|village) of /u, '')
    .replace(/ (?:city|town|village)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`, `${norm} town`, `${norm} village`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function flSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    countyBase(
      normaliseOfficeText(raw)
        .replace(/ (?:county )?(?:public )?school(?:s| district| board)$/u, '')
        .trim(),
    );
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
  'property appraiser': { type: 'county-assessor', suffix: 'property appraiser' },
  'tax collector': { type: 'county-treasurer', suffix: 'tax collector' },
  'supervisor of elections': { type: 'county-clerk', suffix: 'supervisor of elections' },
  'clerk of the circuit court': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  'clerk of circuit court': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  'clerk of the circuit court and comptroller': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  'clerk of circuit court and comptroller': {
    type: 'county-row-other',
    suffix: 'clerk of the circuit court',
  },
  'county mayor': { type: 'county-executive', suffix: 'mayor' },
};

const SPECIAL_DISTRICT_WORDS = /\b(?:district|dist|authority)\b/u;

function foldSpecialName(name: string): string {
  return normaliseOfficeText(name)
    .replace(/&/gu, ' and ')
    .replace(/\bdist\.?\b/gu, 'district')
    .replace(/\b(?:commissioner|supervisor|trustee|board|member|director)s?\b/gu, '')
    .replace(/[^a-z0-9 ]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export const FL_RESULTS_CONTEST_RULES: readonly FlResultsContestRule[] = [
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
      return tigerSeat('us-house', 'cd', 2, 28)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:florida )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of florida)?'),
    resolve: statewideByTitle('governor', 'governor of florida'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:florida )?(?:lieutenant|lt\\.?) governor(?: of florida)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of florida'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:florida )?attorney general(?: of florida)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of florida'),
  },
  {
    id: 'chief-financial-officer',
    test: rx('(?:florida )?chief financial officer(?: of florida)?'),
    resolve: statewideByTitle('state-treasurer', 'chief financial officer of florida'),
  },
  {
    id: 'commissioner-of-agriculture',
    test: rx('(?:florida )?commissioner of agriculture(?: of florida)?'),
    resolve: statewideByTitle(
      'statewide-executive-other',
      'commissioner of agriculture of florida',
    ),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:florida )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 40)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:florida )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 120)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx('(?:justice of the )?(?:florida )?supreme court(?: justice)?(?: of florida)?'),
    resolve: statewideByTitle('state-appellate-judge', 'justice of the supreme court of florida'),
  },
  {
    id: 'district-court-of-appeal',
    test: rx(
      String.raw`(?:judge of the )?(?:(?<word1>first|second|third|fourth|fifth|sixth)|(?<ord1>\d)(?:st|nd|rd|th))? ?district court of appeal(?: judge)?(?: (?:(?<word2>first|second|third|fourth|fifth|sixth)|(?<ord2>\d)(?:st|nd|rd|th)) district| district (?<n>\d))?`,
    ),
    resolve: (m, row, parse) => {
      const raw =
        m.groups?.['word1'] ||
        m.groups?.['ord1'] ||
        m.groups?.['word2'] ||
        m.groups?.['ord2'] ||
        m.groups?.['n'] ||
        '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 6) return null;
      const key = `county_union:FL:court-dca-${String(dist)}`;
      const ordWord = NUM_TO_ORDINAL[dist];
      const expectedTitle =
        ordWord !== undefined ? `judge of the district court of appeal, ${ordWord} district` : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-appellate-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expectedTitle),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'circuit-judge',
    test: rx(
      String.raw`(?:(?<word1>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)|(?<ord1>\d{1,2})(?:st|nd|rd|th))? ?(?:judicial )?circuit(?: court)? judge(?: (?:judicial )?circuit (?<n>\d{1,2})| (?:(?<word2>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)|(?<ord2>\d{1,2})(?:st|nd|rd|th)) (?:judicial )?circuit)?`,
    ),
    resolve: (m, row, parse) => {
      const raw =
        m.groups?.['word1'] ||
        m.groups?.['ord1'] ||
        m.groups?.['word2'] ||
        m.groups?.['ord2'] ||
        m.groups?.['n'] ||
        '';
      const circuit = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (circuit === null || circuit < 1 || circuit > 20) return null;
      const key = `county_union:FL:court-circuit-${String(circuit)}`;
      const expectedTitle = `circuit judge, judicial circuit ${String(circuit)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expectedTitle),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-court-judge',
    test: rx(
      String.raw`(?:(?<county1>[a-z .'-]+?) county )?county(?: court)? judge(?: (?<county2>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county1'] || m.groups?.['county2'] || '';
      const base = countyBase(named !== '' ? named : (row.jurisdiction_text ?? ''));
      if (base === '') return null;
      if (base === 'duval') {
        const duval = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.officeTypeId === 'trial-judge' &&
              (office.districtKey === 'county_union:FL:court-county-duval' ||
                normaliseOfficeText(office.title) === 'county court judge, duval county'),
          ),
          row,
          parse,
        );
        if (duval !== null) return duval;
      }
      const county = flCounty(named, row, parse);
      if (county === null) return null;
      const wanted = `county court judge, ${normaliseOfficeText(county.name)}`;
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
    id: 'state-attorney',
    test: rx(
      String.raw`state attorney(?: (?:judicial )?circuit (?<n>\d{1,2})| (?:(?<word>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)|(?<ord>\d{1,2})(?:st|nd|rd|th)) (?:judicial )?circuit)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['word'] || m.groups?.['ord'] || m.groups?.['n'] || '';
      const circuit = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (circuit === null || circuit < 1 || circuit > 20) return null;
      const key = `county_union:FL:sa-pd-circuit-${String(circuit)}`;
      const expectedTitle = `state attorney, judicial circuit ${String(circuit)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'district-attorney' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expectedTitle),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'public-defender',
    test: rx(
      String.raw`public defender(?: (?:judicial )?circuit (?<n>\d{1,2})| (?:(?<word>first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)|(?<ord>\d{1,2})(?:st|nd|rd|th)) (?:judicial )?circuit)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['word'] || m.groups?.['ord'] || m.groups?.['n'] || '';
      const circuit = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (circuit === null || circuit < 1 || circuit > 20) return null;
      const key = `county_union:FL:sa-pd-circuit-${String(circuit)}`;
      const expectedTitle = `public defender, judicial circuit ${String(circuit)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'county-row-other' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expectedTitle),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:board of county commissioners|county commission(?:er)?|county council(?: member)?)(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const county = flCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      const n = readNumber(m, row);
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
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>clerk of (?:the )?circuit court(?: and comptroller)?|supervisor of elections|property appraiser|tax collector|county mayor|sheriff)`,
    ),
    resolve: (m, row, parse) => {
      const county = flCounty(m.groups?.['county'] ?? '', row, parse);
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
    id: 'school-superintendent',
    test: rx(String.raw`(?:(?<school>[a-z .'-]+?) )?(?:county )?superintendent of schools`),
    resolve: (m, row, parse) => {
      const school = flSchoolDistrict(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === school.key &&
            office.officeTypeId === 'school-superintendent',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<school>[a-z .'-]+?) )?(?:county )?(?:school board|board of education)(?: member)?(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const school = flSchoolDistrict(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, school.key, 'district', n)),
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: (?:city|town|village) of (?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = flCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
      String.raw`(?:(?<city>[a-z .'-]+?) )?(?:city |town |village )?(?:council|commission)(?: member|er)?(?: (?<atlarge>at[- ]large)| (?:district|dist|ward|zone) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city = flCity(m.groups?.['city'] ?? '', row, parse);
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
    test: SPECIAL_DISTRICT_WORDS,
    resolve: (_m, row, parse) => {
      const wanted = foldSpecialName(cleanHeading(row.office_text));
      if (wanted === '') return null;
      const units = parse.jurisdictions.filter(
        (unit) => unit.kind === 'special_district' && foldSpecialName(unit.name) === wanted,
      );
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) => !office.placeholder && office.jurisdictionKey === unit.key,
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
  if (parse.state !== 'FL') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of FL_RESULTS_CONTEST_RULES) {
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
