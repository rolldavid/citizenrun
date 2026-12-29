// Idaho results contest map: places federal, statewide, legislative, appellate and district court
// judicial, county, party precinct committeeman, community college, highway district, school
// board, municipal, and special-district contests from Secretary of State canvass workbooks and
// raw race exports onto non-placeholder offices.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/id-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import { filingParty } from '../../../filings/status-map.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** One family of contest names: its test over the normalised name and either a filing-map rewrite or direct resolver. */
export type IdResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly officeText: (m: RegExpExecArray, county: string | null) => string | null;
  readonly resolve?: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** Optional term-length or vacancy tail and optional primary party suffix (in either order). */
const TERM_PART = String.raw`(?: ?- ?(?:\d+[- ]year(?: unexpired)? term|unexpired term|short term|to fill (?:a )?vacancy)| \((?:\d+[- ]year term|unexpired term)\))`;
const PARTY_PART = String.raw`(?: ?- ?(?<party>republican|democratic|libertarian|constitution|independent|nonpartisan|rep|dem|lib|con)| \((?<party2>republican|democratic|libertarian|constitution|rep|dem|lib|con)\))`;
const TAIL = String.raw`(?:${TERM_PART})?(?:${PARTY_PART})?(?:${TERM_PART})?`;

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})${TAIL}$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** `District 7` without leading zeros. */
function district(m: RegExpExecArray): string {
  return `District ${String(Number(group(m, 'number')))}`;
}

/** The county a county office's row names, as `Ada` (the raw files write `Ada County`). */
export function countyOf(jurisdictionText: string | null): string | null {
  const text = (jurisdictionText ?? '').trim().replace(/\s+county$/iu, '');
  return text === '' ? null : text;
}

/** The one qualifying non-placeholder office's slug: alone, or the only one with an election on the row's date. */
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

const STATEWIDE =
  'governor|lieutenant governor|secretary of state|state controller|state treasurer|attorney general|superintendent of public instruction';

const JUDICIAL_ORDINALS: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
};

const SPECIAL_DISTRICT_TYPES: Readonly<Record<string, string>> = {
  'fire protection': 'fire-district-board',
  'water and sewer': 'water-district-board',
  'water & sewer': 'water-district-board',
  'water sewer': 'water-district-board',
  hospital: 'hospital-district-board',
  'soil and water conservation': 'soil-water-conservation-board',
  'soil & water conservation': 'soil-water-conservation-board',
  cemetery: 'special-district-other',
  'cemetery maintenance': 'special-district-other',
  library: 'special-district-other',
  recreation: 'special-district-other',
  auditorium: 'special-district-other',
};

function stripCityName(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/^city of /u, '')
    .replace(/(?: city)+$/u, '')
    .trim();
}

/**
 * Extracts a magistrate judge's name from an Idaho retention ballot title such as
 * `Retain Magistrate Jane Doe`, `Retain Magistrate Judge John Smith`,
 * `Shall Magistrate Judge Jane Doe be retained in office?`, or `Magistrate Retention - Jane Doe`.
 */
export function parseIdRetainMagistrateTitle(contestName: string): string | null {
  const cleaned = contestName.replace(/\s+/gu, ' ').trim();
  const patterns: readonly RegExp[] = [
    /^retain\s+magistrate(?:\s+judge)?\s*[:\-\u2013\u2014]?\s*(?<name>[A-Za-z][A-Za-z.' -]{2,80}?)(?:\s*\?|\s+in\s+office\??)?$/iu,
    /^shall\s+(?:magistrate(?:\s+judge)?|judge)\s+(?<name>[A-Za-z][A-Za-z.' -]{2,80}?)\s+be\s+retained(?:\s+in\s+office)?\??$/iu,
    /^(?:[A-Za-z .'-]+?\s+county\s+)?magistrate(?:\s+judge)?\s+retention\s*[:\-\u2013\u2014]\s*(?<name>[A-Za-z][A-Za-z.' -]{2,80}?)$/iu,
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(cleaned);
    const raw = match?.groups?.['name']?.replace(/^(?:hon\.?|judge|magistrate)\s+/iu, '').trim();
    if (raw && raw.includes(' ')) return raw;
  }
  return null;
}

/**
 * Extracts a district judge seat label such as `Seat Ada A`, `Seat Canyon B`, or `Seat 1` from
 * an Idaho district judge ballot heading.
 */
export function extractIdDistrictSeatLabel(contestName: string): string | null {
  const cleaned = contestName.replace(/\s+/gu, ' ').trim();
  const match =
    /(?:^|[,;\-\u2013\u2014]|\s)(seat\s+(?:[A-Za-z][A-Za-z.'-]+(?:\s+[A-Za-z][A-Za-z.'-]+)?\s+[A-Z0-9]{1,3}|[A-Z]|\d{1,2}[A-Z]?))(?=$|\s*[-–—,(]|\s+to\s+succeed\b)/iu.exec(
      cleaned,
    );
  const raw = match?.[1]?.trim() ?? '';
  if (raw === '') return null;
  return raw
    .split(/\s+/u)
    .map((token) =>
      token.length === 1
        ? token.toUpperCase()
        : `${token.slice(0, 1).toUpperCase()}${token.slice(1).toLowerCase()}`,
    )
    .join(' ');
}

export const ID_RESULTS_CONTEST_RULES: readonly IdResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`(?:united states|u\.? ?s\.?) (?:senator|senate)`),
    officeText: () => 'United States Senator',
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:(?:united states|u\.? ?s\.?) representative|representative in congress),? (?:congressional )?dist(?:rict|\.)? 0*(?<number>\d{1,2})`,
    ),
    officeText: (m) => `United States Representative, ${district(m)}`,
  },
  {
    id: 'statewide',
    test: rx(`(?<office>${STATEWIDE})`),
    officeText: (m) => group(m, 'office'),
  },
  {
    // `LEGISLATIVE DIST 4 ST SEN`, `LD 4 State Senator`, or `State Senator District 4`.
    id: 'state-senate',
    test: rx(
      String.raw`(?:(?:legislative dist(?:rict|\.)?|ld) 0*(?<number>\d{1,2}) (?:st(?:ate)? )?sen(?:ator)?|state senat(?:or|e),? dist(?:rict|\.)? 0*(?<n2>\d{1,2}))`,
    ),
    officeText: (m) =>
      `State Senator, District ${String(Number(group(m, 'number') || group(m, 'n2')))}`,
  },
  {
    // `LEGISLATIVE DIST 4 ST REP A` or `State Representative District 4 Seat A` / `Position A`.
    id: 'state-house',
    test: rx(
      String.raw`(?:(?:legislative dist(?:rict|\.)?|ld) 0*(?<number>\d{1,2}) (?:st(?:ate)? )?rep(?:resentative)?(?: (?:seat|pos(?:ition)?))? (?<seat>[ab])|state rep(?:resentative)?,? dist(?:rict|\.)? 0*(?<n2>\d{1,2}),? (?:seat|pos(?:ition)?) (?<s2>[ab]))`,
    ),
    officeText: (m) =>
      `State Representative, District ${String(Number(group(m, 'number') || group(m, 'n2')))}, Seat ${(group(m, 'seat') || group(m, 's2')).toUpperCase()}`,
  },
  {
    id: 'supreme-court',
    test: new RegExp(
      String.raw`^(?:justice of the (?:idaho )?supreme court|(?:idaho )?supreme court justice)(?: - to succeed:? .+)?$`,
      'u',
    ),
    officeText: () => 'Supreme Court Justice',
  },
  {
    id: 'court-of-appeals',
    test: new RegExp(
      String.raw`^(?:judge of the (?:idaho )?court of appeals|(?:idaho )?(?:court of appeals|appellate court) (?:judge|justice))(?: - to succeed:? .+)?$`,
      'u',
    ),
    officeText: () => 'Appellate Court Justice',
  },
  {
    id: 'district-judge',
    test: new RegExp(
      String.raw`^(?:(?:(?:district judge|judge of the district court)(?:,? | - )?(?:dist(?:rict|\.)? 0*(?<n1>[1-7])|0*(?<n2>[1-7])(?:st|nd|rd|th) (?:judicial )?district|(?<w1>first|second|third|fourth|fifth|sixth|seventh) (?:judicial )?district))|(?:0*(?<n3>[1-7])(?:st|nd|rd|th)|(?<w2>first|second|third|fourth|fifth|sixth|seventh)) (?:judicial )?district judge|district 0*(?<n4>[1-7]) judge)(?:(?:,? | - | )(?:seat .+|to succeed:? .+))?$`,
      'u',
    ),
    officeText: (m) => {
      const n = group(m, 'n1') || group(m, 'n2') || group(m, 'n3') || group(m, 'n4');
      if (n !== '') return `District Judge, District ${String(Number(n))}`;
      const w = group(m, 'w1') || group(m, 'w2');
      const num = JUDICIAL_ORDINALS[w];
      return num === undefined ? null : `District Judge, District ${String(num)}`;
    },
  },
  {
    id: 'magistrate-retention',
    test: new RegExp(
      String.raw`^(?:retain magistrate(?: judge)?(?:[: -]+.+)?|shall magistrate(?: judge)? .+ be retained(?: in office)?\??|(?:[a-z .'-]+? county )?magistrate(?: judge)? retention[: -]+.+)$`,
      'u',
    ),
    officeText: () => null,
    resolve: (_m, row, parse) => {
      if (parseIdRetainMagistrateTitle(row.office_text) === null) return null;
      const county = countyOf(row.jurisdiction_text);
      if (county === null) return null;
      const wanted = `${normaliseOfficeText(county)} county magistrate judge`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    // A county office of the raw files: the county is the row's own (`Ada County`).
    id: 'county-office',
    test: rx(
      String.raw`(?:county )?(?<office>commissioner|assessor|coroner|sheriff|treasurer|prosecuting attorney|prosecutor)(?:(?:,? | - )?(?:dist(?:rict|\.)? (?:no\.? )?0*(?<number>\d{1,2})|seat 0*(?<seatNum>\d{1,2})|(?<ordNum>[1-3])(?:st|nd|rd) dist(?:rict|\.)?))?`,
    ),
    officeText: (m, county) => {
      if (county === null) return null;
      const officeName =
        group(m, 'office') === 'prosecutor' ? 'prosecuting attorney' : group(m, 'office');
      const rawSeat = group(m, 'number') || group(m, 'seatNum') || group(m, 'ordNum');
      const seat = rawSeat === '' ? '' : `, Seat ${String(Number(rawSeat))}`;
      return `County ${officeName}, ${county}${seat}`;
    },
  },
  {
    id: 'county-clerk',
    test: rx('(?:(?:county )?clerk of (?:the )?district court|county clerk)'),
    officeText: (_m, county) => (county === null ? null : `County Clerk, ${county}`),
  },
  {
    id: 'precinct-committee',
    test: rx(
      String.raw`(?:(?<pLead>republican|democratic|libertarian|constitution|rep|dem|lib|con) )?(?:(?<p1>.+?) precinct committee(?:man|men|person)|(?:precinct|pct\.?) (?<p2>.+?) committee(?:man|men|person)|precinct committee(?:man|men|person)(?:,? | - | )(?:precinct |pct\.? )?(?<p3>.+?))`,
    ),
    officeText: () => null,
    resolve: (m, row, parse) => {
      const county = countyOf(row.jurisdiction_text);
      const rawPrecinct = (group(m, 'p1') || group(m, 'p2') || group(m, 'p3'))
        .replace(/^(?:precinct|pct\.?)\s+/iu, '')
        .trim();
      const rawParty = group(m, 'party') || group(m, 'party2') || group(m, 'pLead');
      const party = row.party ?? (rawParty !== '' ? filingParty(rawParty) : null);
      if (county === null || rawPrecinct === '' || party === null) return null;
      return resolveFilingOffice(
        {
          ...row,
          office_text: `Precinct Committeemen, ${county} - ${rawPrecinct}`,
          district_text: `${county} - ${rawPrecinct}`,
          party,
        },
        parse,
        'primary',
      );
    },
  },
  {
    id: 'community-college',
    test: rx(
      String.raw`(?:(?<d1>(?:college of [a-z ]+|[a-z ]+? college)(?: district)?) (?:board of )?trustees?|community college(?: trustee)?(?: - |,? )(?<d2>.+?)|(?:board of )?trustees?(?: - |,? )(?:trustee )?(?:zone|seat|district) 0*\d{1,2}(?: - |,? )(?<d3>(?:college of [a-z ]+|[a-z ]+? college)(?: district)?)|(?<bonn>college district)(?: (?:trustee )?(?:zone|seat|district))? 0*\d{1,2})(?:(?: - |,? )(?:trustee )?(?:zone|seat|district) 0*\d{1,2})?`,
    ),
    officeText: (m, county) => {
      if (group(m, 'bonn') !== '') {
        return county !== null && normaliseOfficeText(county) === 'bonneville'
          ? 'Community College, College of Eastern Idaho'
          : null;
      }
      const dist = (group(m, 'd1') || group(m, 'd2') || group(m, 'd3'))
        .replace(/\s+district$/u, '')
        .trim();
      return dist === '' ? null : `Community College, ${dist}`;
    },
  },
  {
    id: 'highway-district',
    test: rx(
      String.raw`(?:highway district commissioner(?: \(county wide\))?(?: - |,? )(?<d2>.+?)|(?<d1>.+? highway district)(?: (?:board of )?commissioners?(?: \(county wide\))?)?)(?:(?: - |,? )(?:subdistrict|zone|seat|district) 0*\d{1,2})?`,
    ),
    officeText: (m) => {
      const dist = (group(m, 'd2') || group(m, 'd1')).trim();
      return dist === '' ? null : `Highway District Commissioner, ${dist}`;
    },
  },
  {
    id: 'municipal-mayor',
    test: rx(
      String.raw`(?:(?:city of )?(?<c1>.+?) mayor|mayor(?:(?: - | of |,? )(?:city of )?(?<c2>.+?))?)`,
    ),
    officeText: () => null,
    resolve: (m, row, parse) => {
      const wanted = stripCityName(
        group(m, 'c1') || group(m, 'c2') || (row.jurisdiction_text ?? ''),
      );
      if (wanted === '') return null;
      const units = parse.jurisdictions.filter(
        (unit) => unit.kind === 'city' && stripCityName(unit.name) === wanted,
      );
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'boise-city-council',
    test: rx(
      String.raw`(?:city of )?boise(?: city)? (?:city )?council(?: member)?(?: - |,? )(?:seat|dist(?:rict|\.)?) 0*(?<number>[1-6])`,
    ),
    officeText: () => null,
    resolve: (m, row, parse) => {
      const expected = `boise city city council, district ${String(Number(group(m, 'number')))}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'city-council' &&
            normaliseOfficeText(office.title) === expected,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-council',
    test: rx(
      String.raw`(?:(?:city of )?(?<c1>[a-z][a-z .'-]+?) (?:(?:city )?council(?: member|man|person)?s?|alderm[ae]n)|(?:(?:city )?council(?: member|man|person)?s?|alderm[ae]n)(?: - | of |,? )(?:city of )?(?<c2>[a-z][a-z .'-]+?))(?:(?: - |,? )(?:seat|dist(?:rict|\.)?|pos(?:ition)?) ?#?0*\d{1,2})?`,
    ),
    officeText: () => null,
    resolve: (m, row, parse) => {
      const wanted = stripCityName(group(m, 'c1') || group(m, 'c2'));
      if (wanted === '') return null;
      const units = parse.jurisdictions.filter(
        (unit) => unit.kind === 'city' && stripCityName(unit.name) === wanted,
      );
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'city-council',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<district>.+? (?:school district|schools?)(?: (?:#|no\.?\s*)?\d+)?) (?:board of )?trustees?(?: - |,? )(?:trustee )?zone 0*(?<zone>[1-5])|(?:board of )?trustees?(?: - |,? )(?:trustee )?zone 0*(?<zone2>[1-5])(?: - |,? )(?<district2>.+? (?:school district|schools?)(?: (?:#|no\.?\s*)?\d+)?))`,
    ),
    officeText: () => null,
    resolve: (m, row, parse) => {
      const strip = (value: string) =>
        normaliseOfficeText(value)
          .replace(
            /\s+(?:joint |jt\.? |independent |elementary )?(?:school district|schools?)(?:\s+(?:no\.?\s*)?#?\d+)?$/u,
            '',
          )
          .trim();
      const wanted = strip(group(m, 'district') || group(m, 'district2'));
      if (wanted === '') return null;
      const units = parse.jurisdictions.filter(
        (unit) => unit.kind === 'school_district' && strip(unit.name) === wanted,
      );
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      const suffix = `, zone ${String(Number(group(m, 'zone') || group(m, 'zone2')))}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'school-board' &&
            normaliseOfficeText(office.title).endsWith(suffix),
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'special-district',
    test: rx(
      String.raw`(?<district>.+? (?<kind>fire protection|water (?:and|&) sewer|water sewer|hospital|soil (?:and|&) water conservation|cemetery(?: maintenance)?|library|recreation|auditorium) district) (?:board of )?(?:commissioners?|directors?|trustees?|supervisors?)(?:(?:,? | - )(?:subdistrict|zone|seat|district) 0*\d{1,2})?`,
    ),
    officeText: () => null,
    resolve: (m, row, parse) => {
      const officeTypeId = SPECIAL_DISTRICT_TYPES[group(m, 'kind')];
      if (officeTypeId === undefined) return null;
      const wanted = normaliseOfficeText(group(m, 'district'));
      const units = parse.jurisdictions.filter(
        (unit) => unit.kind === 'special_district' && normaliseOfficeText(unit.name) === wanted,
      );
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === officeTypeId,
        ),
        row,
        parse,
      );
    },
  },
];

/** The first rule whose test matches the contest name, with its match; null when none does. */
export function idResultsRuleOf(
  contestName: string,
): { rule: IdResultsContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(contestName);
  for (const rule of ID_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The office slug of a results contest row; null when no rule places a non-placeholder office. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = idResultsRuleOf(row.office_text);
  if (found === null) return null;
  if (found.rule.resolve !== undefined) {
    return found.rule.resolve(found.match, row, parse);
  }
  const officeText = found.rule.officeText(found.match, countyOf(row.jurisdiction_text));
  if (officeText === null) return null;
  const placed = resolveFilingOffice(
    { ...row, office_text: officeText, district_text: null },
    parse,
  );
  if (placed !== null || found.rule.id !== 'us-senate') return placed;
  return senateSeatOfYear(row, parse);
}
