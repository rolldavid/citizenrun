// Pennsylvania results contest map: federal, statewide constitutional offices, General Assembly,
// Supreme Court, Superior Court, Commonwealth Court, Courts of Common Pleas (all 60 judicial
// districts), Philadelphia Municipal Court, county row officers (including Philadelphia), city &
// borough offices, township supervisors/officers, and school directors matched against
// data/templates/pa/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { normalizePaPrecinctNameForVtdMatch } from '../../pa-precincts.ts';
import { precinctDistrictKey } from '../../precinct-keys.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:PA';
const STATE_FIPS = '42';

export type PaResultsContestRule = {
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
  'twenty-eighth': 28,
  'twenty-ninth': 29,
  thirtieth: 30,
  'thirty-first': 31,
  'thirty-second': 32,
  'thirty-third': 33,
  'thirty-fourth': 34,
  'thirty-fifth': 35,
  'thirty-sixth': 36,
  'thirty-seventh': 37,
  'thirty-eighth': 38,
  'thirty-ninth': 39,
  fortieth: 40,
  'forty-first': 41,
  'forty-second': 42,
  'forty-third': 43,
  'forty-fourth': 44,
  'forty-fifth': 45,
  'forty-sixth': 46,
  'forty-seventh': 47,
  'forty-eighth': 48,
  'forty-ninth': 49,
  fiftieth: 50,
  'fifty-first': 51,
  'fifty-second': 52,
  'fifty-third': 53,
  'fifty-fourth': 54,
  'fifty-fifth': 55,
  'fifty-sixth': 56,
  'fifty-seventh': 57,
  'fifty-eighth': 58,
  'fifty-ninth': 59,
  sixtieth: 60,
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ORDINAL_WORDS).map(([word, n]) => [n, word]),
);

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|proposed constitutional amendment|constitutional amendment|referendum|ballot (?:measure|question)|delegate to the|alternate delegate|constable)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|d|r|l|np)\))+$/u;
const TERM_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:\d+[- ]?(?:year|yr\.?) term|full term|unexpired term|special(?: election)?|to fill (?:a )?vacancy|retention|vote for (?:not more than |up to )?\d+)\)?)+$/u;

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
  const norm = normaliseOfficeText(row.district_text);
  const parsed =
    /^(?:(?:congressional |senate |representative |legislative |judicial |council )?(?:district|dist|ward) )?([a-z0-9-]+)$/u.exec(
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

function paCounty(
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

function paCity(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:city|borough|boro\.?|town) of /u, '')
    .replace(/ (?:city|borough|boro\.?|town|municipality|muni\.?)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} city`, `${norm} borough`, `${norm} town`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function paTownship(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const norm = normaliseOfficeText(raw)
    .replace(/^(?:township|twp\.?) of /u, '')
    .replace(/ (?:township|twp\.?)$/u, '')
    .trim();
  if (norm === '') return null;
  const names = new Set([norm, `${norm} township`]);
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'township' && names.has(normaliseOfficeText(unit.name)),
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

function paSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    normaliseOfficeText(raw)
      .replace(
        / (?:(?:area |public |unified |regional |joint )?(?:school|sch\.?) (?:district|dist\.?)|sd)$/u,
        '',
      )
      .replace(/ board of school directors$/u, '')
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
  commissioner: { type: 'county-commission', suffix: 'commissioners' },
  commissioners: { type: 'county-commission', suffix: 'commissioners' },
  'board of commissioners': { type: 'county-commission', suffix: 'commissioners' },
  'city commissioners': { type: 'county-row-other', suffix: 'city commissioners' },
  'city commissioner': { type: 'county-row-other', suffix: 'city commissioners' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  'district attorney': { type: 'district-attorney', suffix: 'district attorney' },
  treasurer: { type: 'county-treasurer', suffix: 'treasurer' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  controller: { type: 'county-row-other', suffix: 'controller' },
  auditor: { type: 'county-row-other', suffix: 'auditors' },
  auditors: { type: 'county-row-other', suffix: 'auditors' },
  prothonotary: { type: 'county-row-other', suffix: 'prothonotary' },
  'clerk of courts': { type: 'county-row-other', suffix: 'clerk of courts' },
  'prothonotary and clerk of courts': {
    type: 'county-row-other',
    suffix: 'prothonotary and clerk of courts',
  },
  'prothonotary & clerk of courts': {
    type: 'county-row-other',
    suffix: 'prothonotary and clerk of courts',
  },
  'register of wills': { type: 'county-row-other', suffix: 'register of wills' },
  'register of wills and clerk of orphans court': {
    type: 'county-row-other',
    suffix: "register of wills and clerk of orphans' court",
  },
  "register of wills and clerk of orphans' court": {
    type: 'county-row-other',
    suffix: "register of wills and clerk of orphans' court",
  },
  'register of wills & clerk of orphans court': {
    type: 'county-row-other',
    suffix: "register of wills and clerk of orphans' court",
  },
  "register of wills & clerk of orphans' court": {
    type: 'county-row-other',
    suffix: "register of wills and clerk of orphans' court",
  },
  'recorder of deeds': { type: 'county-row-other', suffix: 'recorder of deeds' },
};

export const PA_RESULTS_CONTEST_RULES: readonly PaResultsContestRule[] = [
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
      return tigerSeat('us-house', 'cd', 2, 17)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx(
      '(?:pennsylvania )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of pennsylvania)?',
    ),
    resolve: statewideByTitle('governor', 'governor of pennsylvania'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:pennsylvania )?(?:lieutenant|lt\\.?) governor(?: of pennsylvania)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of pennsylvania'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:pennsylvania )?attorney general(?: of pennsylvania)?'),
    resolve: statewideByTitle('attorney-general', 'attorney general of pennsylvania'),
  },
  {
    id: 'auditor-general',
    test: rx('(?:pennsylvania )?auditor general(?: of pennsylvania)?'),
    resolve: statewideByTitle('statewide-executive-other', 'auditor general of pennsylvania'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:pennsylvania )?(?:state )?treasurer(?: of pennsylvania)?'),
    resolve: statewideByTitle('state-treasurer', 'state treasurer of pennsylvania'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:pennsylvania )?(?:state )?senat(?:or|e)(?: in the general assembly)?(?: (?:senate |senatorial )?(?:district|dist) (?<n>\d{1,2})| (?<ord2>\d{1,2})(?:st|nd|rd|th)(?: senatorial| senate)? district)?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:senatorial|state senate) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 50)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:pennsylvania )?(?:state )?representative(?: in the general assembly)?(?: (?:house |legislative )?(?:district|dist) (?<n>\d{1,3})| (?<ord2>\d{1,3})(?:st|nd|rd|th)(?: legislative| house)? district)?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:legislative|state house) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['ord2'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 203)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx(
      '(?:justice of the )?(?:pennsylvania )?supreme court(?: justice)?(?: of pennsylvania)?',
    ),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'justice of the supreme court of pennsylvania',
    ),
  },
  {
    id: 'superior-court',
    test: rx('(?:judge of the )?(?:pennsylvania )?superior court(?: judge)?(?: of pennsylvania)?'),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'judge of the superior court of pennsylvania',
    ),
  },
  {
    id: 'commonwealth-court',
    test: rx(
      '(?:judge of the )?(?:pennsylvania )?commonwealth court(?: judge)?(?: of pennsylvania)?',
    ),
    resolve: statewideByTitle(
      'state-appellate-judge',
      'judge of the commonwealth court of pennsylvania',
    ),
  },
  {
    id: 'philadelphia-municipal-court',
    test: rx('(?:judge of the )?philadelphia municipal court(?: judge)?'),
    resolve: statewideByTitle('trial-judge', 'judge of the philadelphia municipal court'),
  },
  {
    id: 'common-pleas',
    test: rx(
      String.raw`(?:judge of the )?court of common pleas(?: (?:of (?:the )?)?(?:(?<ord>[a-z0-9-]+) judicial district|judicial district (?<n>\d{1,2})|(?<county>[a-z .'-]+?) county))?`,
    ),
    resolve: (m, row, parse) => {
      const distRaw = m.groups?.['ord'] || m.groups?.['n'] || '';
      const distNum = distRaw !== '' ? parseOrdOrNum(distRaw) : readNumber(m, row);
      if (distNum !== null && distNum >= 1 && distNum <= 60) {
        const key = `county_union:PA:court-district-${String(distNum)}`;
        const ordWord = NUM_TO_ORDINAL[distNum];
        const expected =
          ordWord !== undefined
            ? `judge of the court of common pleas of the ${ordWord} judicial district`
            : '';
        const byDist = pickOne(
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
        if (byDist !== null) return byDist;
      }
      const base = countyBase(m.groups?.['county'] || row.jurisdiction_text || '');
      if (base === '') return null;
      const wanted = `judge of the court of common pleas of ${base} county`;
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
    id: 'election-board',
    test: rx(
      String.raw`(?:(?<role0>judge of elections?|(?:majority |minority )?inspectors? of elections?)(?: (?<precinct2>.+))?|(?<precinct1>.+?) (?<role1>judge of elections?|(?:majority |minority )?inspectors? of elections?))`,
    ),
    resolve: (m, row, parse) => {
      const roleRaw = m.groups?.['role0'] || m.groups?.['role1'] || '';
      const isJudge = roleRaw.includes('judge');
      const rolePhrase = isJudge ? 'judge of elections' : 'inspector of elections';
      const precinctRaw = (
        m.groups?.['precinct1'] ||
        m.groups?.['precinct2'] ||
        row.district_text ||
        ''
      ).trim();
      if (precinctRaw === '') return null;
      const wantedPrecinct = normalizePaPrecinctNameForVtdMatch(precinctRaw, {
        dropMuniKind: true,
      });
      if (wantedPrecinct === '') return null;

      const county = paCounty('', row, parse);
      const isPhila = county === null && countyBase(row.jurisdiction_text ?? '') === 'philadelphia';

      const matches = parse.offices.filter((office) => {
        if (
          office.placeholder ||
          office.officeTypeId !== 'county-clerk' ||
          !precinctDistrictKey(office.districtKey)
        ) {
          return false;
        }
        if (county !== null && office.jurisdictionKey !== county.key) return false;
        if (isPhila && !normaliseOfficeText(office.title).startsWith('philadelphia ')) return false;
        const idx = office.title.indexOf(', Precinct ');
        if (idx === -1) return false;
        const head = normaliseOfficeText(office.title.slice(0, idx));
        if (!head.endsWith(rolePhrase)) return false;
        const officePrecinct = normalizePaPrecinctNameForVtdMatch(
          office.title.slice(idx + ', Precinct '.length),
          { dropMuniKind: true },
        );
        return officePrecinct === wantedPrecinct;
      });
      return pickOne(matches, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>prothonotary (?:and|&) clerk of courts|register of wills (?:and|&) clerk of orphans'? court|board of commissioners|city commissioners?|district attorney|recorder of deeds|register of wills|clerk of courts|commissioners?|prothonotary|controller|treasurer|sheriff|coroner|auditors?)(?: (?:of )?(?<county2>[a-z .'-]+?) county)?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['county'] || m.groups?.['county2'] || '';
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
      if (role === undefined) return null;
      const base = countyBase(named !== '' ? named : (row.jurisdiction_text ?? ''));
      if (base === 'philadelphia') {
        const wantedPhila = `philadelphia ${role.suffix}`;
        const phila = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.officeTypeId === role.type &&
              normaliseOfficeText(office.title) === wantedPhila,
          ),
          row,
          parse,
        );
        if (phila !== null) return phila;
      }
      const county = paCounty(named, row, parse);
      if (county === null) return null;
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
      if (role.suffix === 'register of wills') {
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === county.key &&
              office.officeTypeId === 'county-row-other' &&
              normaliseOfficeText(office.title).includes('register of wills'),
          ),
          row,
          parse,
        );
      }
      return null;
    },
  },
  {
    id: 'township-supervisor',
    test: rx(
      String.raw`(?:(?:township )?(?:board of supervisors|supervisors?|township commissioners?) (?:of )?(?<twp2>[a-z .'-]+)|(?:(?<twp1>(?!township\b|board of\b)[a-z .'-]+?) )?(?:township )?(?:board of supervisors|supervisors?|township commissioners?))`,
    ),
    resolve: (m, row, parse) => {
      const twp = paTownship(m.groups?.['twp1'] || m.groups?.['twp2'] || '', row, parse);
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
    id: 'school-director',
    test: rx(
      String.raw`(?:(?<school1>[a-z .'-]+?) )?(?:board of school directors|school(?: board)? directors?)(?: (?<school2>[a-z .'-]+?))?`,
    ),
    resolve: (m, row, parse) => {
      const school = paSchoolDistrict(
        m.groups?.['school1'] || m.groups?.['school2'] || '',
        row,
        parse,
      );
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
  {
    id: 'city-mayor',
    test: rx(
      String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: (?:city|borough|town) of (?<city2>[a-z .'-]+)| (?<city3>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = paCity(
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
    id: 'city-council',
    test: rx(
      String.raw`(?:(?<city>[a-z .'-]+?) )?(?:(?:city|borough|town) council|members? of council|council ?members?|councilors?)(?: (?:of )?(?<city2>(?!at[- ]large\b|district\b|dist\b)[a-z .'-]+))?(?: (?<atlarge>at[- ]large)| (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const city = paCity(m.groups?.['city'] || m.groups?.['city2'] || '', row, parse);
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
    id: 'municipal-officer',
    test: rx(
      String.raw`(?:(?<place1>[a-z .'-]+?) )?(?<role>tax collector|controller|treasurer|auditor)(?: (?<place2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const named = m.groups?.['place1'] || m.groups?.['place2'] || '';
      const role = m.groups?.['role'] ?? '';
      if (role === '') return null;
      const city = paCity(named, row, parse);
      if (city !== null) {
        const wanted = `${normaliseOfficeText(city.name)} ${role}`;
        const found = pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === city.key &&
              office.officeTypeId === 'city-officer' &&
              normaliseOfficeText(office.title) === wanted,
          ),
          row,
          parse,
        );
        if (found !== null) return found;
      }
      const twp = paTownship(named, row, parse);
      if (twp === null) return null;
      const wantedTwp = `${normaliseOfficeText(twp.name)} ${role}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === twp.key &&
            office.officeTypeId === 'township-officer' &&
            normaliseOfficeText(office.title) === wantedTwp,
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
  if (parse.state !== 'PA') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of PA_RESULTS_CONTEST_RULES) {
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
