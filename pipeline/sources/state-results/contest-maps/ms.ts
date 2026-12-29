// Mississippi results contest map: federal, statewide constitutional offices, Public Service
// Commissioners & Transportation Commissioners (Northern/Central/Southern), Legislature, Supreme
// Court (1st-3rd), Court of Appeals (1st-5th), Circuit Courts (1st-22nd), Chancery Courts
// (1st-20th), County Courts, county officers (Board of Supervisors, Chancery/Circuit Clerks,
// Sheriff, Tax Assessor, Coroner, Surveyor, Election Commissioners), mayors, school boards, and
// levee commissioners matched against data/templates/ms/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

const STATE_KEY = 'state:MS';
const STATE_FIPS = '28';

export type MsResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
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
};

const NUM_TO_ORDINAL: Readonly<Record<number, string>> = Object.fromEntries(
  Object.entries(ORDINAL_WORDS).map(([word, n]) => [n, word]),
);

const REGION_BY_NUM: Readonly<Record<string, string>> = {
  '1': 'central',
  '2': 'southern',
  '3': 'northern',
  northern: 'northern',
  central: 'central',
  southern: 'southern',
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|initiative \d|ballot (?:measure|question)|constitutional amendment|referendum)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|dem|rep|d|r|l|np)\))+$/u;
const PLACE_TAIL =
  /(?:\s*(?:,|-|\u2013|\u2014|\()?\s*(?:position \d+|pos\.? \d+|place (?:[1-9]|one|two|three|four|five|six)|unexpired term|special(?: election)?|to fill (?:a )?vacancy)\)?)+$/u;

const PLACE_NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

function extractPlaceNumber(raw: string): number | null {
  const m = /\bplace\s+(?<p>[1-9]|one|two|three|four|five|six)\b/iu.exec(raw);
  const val = m?.groups?.['p']?.toLowerCase();
  if (!val) return null;
  return PLACE_NUMBER_WORDS[val] ?? Number(val);
}

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/\bsub-district\b/gu, 'subdistrict')
    .replace(/,\s*/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(PLACE_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(
      /\b(?:place|position|pos\.?)\s+(?:[1-9]|one|two|three|four|five|six)\s+(?=subdistrict\b)/gu,
      '',
    )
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
    /^(?:(?:congressional |senate |house |supervisor |election |school |supreme court |appeals |circuit |chancery )?(?:district|dist|beat) )?([a-z0-9-]+)$/u.exec(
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

function msCounty(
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

function msCity(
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

function msSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    normaliseOfficeText(raw)
      .replace(/ (?:consolidated |municipal |separate )?school(?:s| district)?$/u, '')
      .replace(/ board of (?:education|trustees)$/u, '')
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
  'chancery clerk': { type: 'county-row-other', suffix: 'chancery clerk' },
  'circuit clerk': { type: 'county-row-other', suffix: 'circuit clerk' },
  'tax assessor': { type: 'county-assessor', suffix: 'tax assessor' },
  'tax assessor/collector': { type: 'county-assessor', suffix: 'tax assessor' },
  'tax assessor and collector': { type: 'county-assessor', suffix: 'tax assessor' },
  coroner: { type: 'county-row-other', suffix: 'coroner' },
  surveyor: { type: 'county-row-other', suffix: 'surveyor' },
};

export const MS_RESULTS_CONTEST_RULES: readonly MsResultsContestRule[] = [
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
      return tigerSeat('us-house', 'cd', 2, 4)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx('(?:mississippi )?governor(?: of mississippi)?'),
    resolve: statewideByTitle('governor', 'governor of mississippi'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:mississippi )?(?:lieutenant|lt\\.?) governor(?: of mississippi)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of mississippi'),
  },
  {
    id: 'secretary-of-state',
    test: rx('(?:mississippi )?secretary of state(?: of mississippi)?'),
    resolve: statewideByTitle('secretary-of-state', 'mississippi secretary of state'),
  },
  {
    id: 'attorney-general',
    test: rx('(?:mississippi )?attorney general(?: of mississippi)?'),
    resolve: statewideByTitle('attorney-general', 'mississippi attorney general'),
  },
  {
    id: 'state-treasurer',
    test: rx('(?:mississippi )?(?:state )?treasurer(?: of mississippi)?'),
    resolve: statewideByTitle('state-treasurer', 'mississippi state treasurer'),
  },
  {
    id: 'state-auditor',
    test: rx('(?:mississippi )?(?:state )?auditor(?: of public accounts)?(?: of mississippi)?'),
    resolve: statewideByTitle('statewide-executive-other', 'mississippi state auditor'),
  },
  {
    id: 'commissioner-of-agriculture',
    test: rx(
      '(?:mississippi )?commissioner of agriculture(?: (?:and|&) commerce)?(?: of mississippi)?',
    ),
    resolve: statewideByTitle(
      'statewide-executive-other',
      'mississippi commissioner of agriculture and commerce',
    ),
  },
  {
    id: 'commissioner-of-insurance',
    test: rx(
      '(?:mississippi )?(?:commissioner of insurance|insurance commissioner)(?: of mississippi)?',
    ),
    resolve: statewideByTitle('insurance-commissioner', 'mississippi commissioner of insurance'),
  },
  {
    id: 'public-service-commissioner',
    test: rx(
      String.raw`(?:mississippi )?public service commiss(?:ioner|ion)(?: (?<region>northern|central|southern)(?: district)?| district (?<num>[1-3]))?`,
    ),
    resolve: (m, row, parse) => {
      const fromDist = normaliseOfficeText(row.district_text ?? '')
        .replace(/ district$/u, '')
        .trim();
      const region = REGION_BY_NUM[m.groups?.['region'] || m.groups?.['num'] || fromDist];
      if (region === undefined) return null;
      return statewideByTitle(
        'utility-commission',
        `public service commissioner, ${region} district`,
      )(m, row, parse);
    },
  },
  {
    id: 'transportation-commissioner',
    test: rx(
      String.raw`(?:mississippi )?transportation commiss(?:ioner|ion)(?: (?<region>northern|central|southern)(?: district)?| district (?<num>[1-3]))?`,
    ),
    resolve: (m, row, parse) => {
      const fromDist = normaliseOfficeText(row.district_text ?? '')
        .replace(/ district$/u, '')
        .trim();
      const region = REGION_BY_NUM[m.groups?.['region'] || m.groups?.['num'] || fromDist];
      if (region === undefined) return null;
      return statewideByTitle(
        'statewide-executive-other',
        `transportation commissioner, ${region} district`,
      )(m, row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:mississippi )?state senat(?:or|e)(?: (?:senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 52)(merged, row, parse);
    },
  },
  {
    id: 'state-house',
    test: rx(
      String.raw`(?:mississippi )?state (?:representative|house)(?: (?:house )?(?:district|dist) (?<n>\d{1,3}))?|(?<ord>\d{1,3})(?:st|nd|rd|th) (?:state )?(?:house|representative) district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 122)(merged, row, parse);
    },
  },
  {
    id: 'supreme-court',
    test: rx(
      String.raw`(?:justice of the )?(?:mississippi )?supreme court(?: justice)?(?: of mississippi)?(?: district (?<n>[1-3])| (?<ord>[1-3](?:st|nd|rd)|first|second|third) district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 3) return null;
      const key = `county_union:MS:court-supreme-district-${String(dist)}`;
      const ordWord = NUM_TO_ORDINAL[dist];
      const expected =
        ordWord !== undefined
          ? `justice of the supreme court of mississippi, ${ordWord} district`
          : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-appellate-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expected),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'court-of-appeals',
    test: rx(
      String.raw`(?:judge (?:of the )?)?(?:mississippi )?court of appeals(?: judge)?(?: of mississippi)?(?: (?:district|dist\.?) (?<n>[1-5])| (?<ord>[1-5](?:st|nd|rd|th)|first|second|third|fourth|fifth) district)?`,
    ),
    resolve: (m, row, parse) => {
      const raw = m.groups?.['n'] || m.groups?.['ord'] || '';
      const dist = raw !== '' ? parseOrdOrNum(raw) : readNumber(m, row);
      if (dist === null || dist < 1 || dist > 5) return null;
      const key = `county_union:MS:court-appeals-district-${String(dist)}`;
      const ordWord = NUM_TO_ORDINAL[dist];
      const expected =
        ordWord !== undefined
          ? `judge of the court of appeals of mississippi, ${ordWord} district`
          : '';
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'state-appellate-judge' &&
            (office.districtKey === key || normaliseOfficeText(office.title) === expected),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'circuit-court',
    test: rx(
      String.raw`(?:judge (?:of the )?)?(?:(?<ord1>[a-z0-9-]+) )?circuit(?: court)?(?: judge| district)?(?: (?:district|dist\.?) (?<n>\d{1,2})| (?<ord2>[a-z0-9-]+) (?:judicial |circuit )?(?:court )?district)?(?: subdistrict (?<sub>\d{1,2}-\d{1,2}|\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const rawSub = m.groups?.['sub'] ?? '';
      const raw = m.groups?.['n'] || m.groups?.['ord1'] || m.groups?.['ord2'] || '';
      const dist = rawSub.includes('-')
        ? Number(rawSub.split('-')[0])
        : raw !== ''
          ? parseOrdOrNum(raw)
          : readNumber(m, row);
      if (dist === null || !Number.isSafeInteger(dist) || dist < 1 || dist > 22) return null;
      const ordWord = NUM_TO_ORDINAL[dist];
      if (ordWord === undefined) return null;
      const sub = rawSub === '' ? '' : rawSub.includes('-') ? rawSub : `${String(dist)}-${rawSub}`;
      if (sub !== '') {
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === STATE_KEY &&
              office.officeTypeId === 'trial-judge' &&
              normaliseOfficeText(office.title).includes(`${ordWord} circuit court district`) &&
              normaliseOfficeText(office.title).includes(sub),
          ),
          row,
          parse,
        );
      }
      const key = `county_union:MS:court-circuit-district-${String(dist)}`;
      const expected = `judge of the ${ordWord} circuit court district`;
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
    id: 'chancery-court',
    test: rx(
      String.raw`(?:chancellor(?: of the)? |judge (?:of the )?)?(?:(?<ord1>[a-z0-9-]+) )?chancery(?: court)?(?: judge| district)?(?: (?:district|dist\.?) (?<n>\d{1,2})| (?<ord2>[a-z0-9-]+) (?:judicial |chancery )?(?:court )?district)?(?: subdistrict (?<sub>\d{1,2}-\d{1,2}|\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const rawSub = m.groups?.['sub'] ?? '';
      const raw = m.groups?.['n'] || m.groups?.['ord1'] || m.groups?.['ord2'] || '';
      const dist = rawSub.includes('-')
        ? Number(rawSub.split('-')[0])
        : raw !== ''
          ? parseOrdOrNum(raw)
          : readNumber(m, row);
      if (dist === null || !Number.isSafeInteger(dist) || dist < 1 || dist > 20) return null;
      const ordWord = NUM_TO_ORDINAL[dist];
      if (ordWord === undefined) return null;
      const sub = rawSub === '' ? '' : rawSub.includes('-') ? rawSub : `${String(dist)}-${rawSub}`;
      if (sub !== '') {
        return pickOne(
          parse.offices.filter(
            (office) =>
              !office.placeholder &&
              office.jurisdictionKey === STATE_KEY &&
              office.officeTypeId === 'trial-judge' &&
              normaliseOfficeText(office.title).includes(`${ordWord} chancery court district`) &&
              normaliseOfficeText(office.title).includes(sub),
          ),
          row,
          parse,
        );
      }
      const key = `county_union:MS:court-chancery-district-${String(dist)}`;
      const expected = `chancellor of the ${ordWord} chancery court district`;
      const place = extractPlaceNumber(row.office_text);
      if (place === 3) {
        const placeThree = parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === `${expected}, place three`,
        );
        if (placeThree.length === 1 && placeThree[0] !== undefined) {
          return placeThree[0].slug;
        }
      }
      const exactTitle = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === 'trial-judge' &&
          normaliseOfficeText(office.title) === expected,
      );
      if (exactTitle.length === 1 && exactTitle[0] !== undefined) {
        return exactTitle[0].slug;
      }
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
    id: 'county-court-judge',
    test: rx(
      String.raw`(?:(?<county1>[a-z .'-]+?) county )?(?:judge of the )?county court(?: judge)?(?: of (?<county2>[a-z .'-]+?)(?: county)?)?`,
    ),
    resolve: (m, row, parse) => {
      const county = msCounty(m.groups?.['county1'] || m.groups?.['county2'] || '', row, parse);
      if (county === null) return null;
      const wanted = `judge of the county court of ${normaliseOfficeText(county.name)}`;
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
    id: 'county-supervisor',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?:board of supervisors|supervisor)(?: (?:district|dist|beat) (?<n>[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = msCounty(m.groups?.['county'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (county === null || n === null || n < 1 || n > 5) return null;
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
    id: 'election-commissioner',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?election commissioner(?: (?:district|dist) (?<n>[1-5]))?`,
    ),
    resolve: (m, row, parse) => {
      const county = msCounty(m.groups?.['county'] ?? '', row, parse);
      const n = readNumber(m, row);
      if (county === null || n === null || n < 1 || n > 5) return null;
      const wanted = `${normaliseOfficeText(county.name)} election commissioner, district ${String(n)}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === 'county-clerk' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>tax assessor\/collector|tax assessor and collector|tax assessor|chancery clerk|circuit clerk|sheriff|coroner|surveyor)`,
    ),
    resolve: (m, row, parse) => {
      const county = msCounty(m.groups?.['county'] ?? '', row, parse);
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
      String.raw`(?:(?<city1>[a-z .'-]+?) )?mayor(?: (?:city|town|village) of (?<city2>[a-z .'-]+))?`,
    ),
    resolve: (m, row, parse) => {
      const city = msCity(m.groups?.['city1'] || m.groups?.['city2'] || '', row, parse);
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
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<school>[a-z .'-]+?) )?(?:school board|board of education|board of trustees)(?: member)?(?: (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const school = msSchoolDistrict(m.groups?.['school'] ?? '', row, parse);
      if (school === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === school.key &&
          office.officeTypeId === 'school-board',
      );
      const n = readNumber(m, row);
      if (n !== null) {
        return pickOne(
          seats.filter((office) => seatMatches(office, school.key, 'district', n)),
          row,
          parse,
        );
      }
      return pickOne(seats, row, parse);
    },
  },
];

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'MS') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of MS_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) return placed;
    }
  }
  return null;
}
