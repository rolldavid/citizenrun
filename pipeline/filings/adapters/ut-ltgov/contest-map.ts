// Utah's contest map (PIPE-filings contest maps): the Lieutenant Governor's office texts placed on the
// offices of the state's stage outputs. Each rule reads the normalised office text (a retention
// question's office words for a judge); a rule places a row only when exactly one office qualifies
// (an office with an election on the row's date wins a tie of several), else the hint is null and
// the worker's matcher takes the row. Congressional and legislative seats are placed by their TIGER
// district keys (`tiger:cd:49NN`, `tiger:sldu:49NNN`, `tiger:sldl:49NNN`); the other offices by the
// titles the template gives them. The list carries no county or local office: those candidates file
// with county and municipal clerks.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';

export type ContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** Utah's state FIPS code, the prefix of its TIGER district codes. */
export const UT_FIPS = '49';

/** A trailing note in parentheses: `(Multi-County)`, `(2-Year Term)`. */
const NOTE = String.raw`(?: \([^()]*\))*`;

/** The ordinal words of Utah's eight judicial districts. */
const ORDINAL = String.raw`(?<ordinal>first|second|third|fourth|fifth|sixth|seventh|eighth)`;

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function named(m: RegExpExecArray, group: string): string {
  return m.groups?.[group] ?? '';
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const [only] = offices;
  if (offices.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** The office of a type whose district key is the TIGER key of the district number. */
function tigerSeat(officeTypeId: string, layer: 'cd' | 'sldu' | 'sldl') {
  const width = layer === 'cd' ? 2 : 3;
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = Number(named(m, 'number'));
    if (!Number.isInteger(number) || number < 1) {
      return null;
    }
    const key = `tiger:${layer}:${UT_FIPS}${String(number).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) => office.officeTypeId === officeTypeId && office.districtKey === key,
      ),
      row,
      parse,
    );
  };
}

/** The office of a type whose normalised title is `title`. */
function titled(
  officeTypeIds: readonly string[],
  title: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  return pickOne(
    parse.offices.filter(
      (office) =>
        officeTypeIds.includes(office.officeTypeId) && normaliseOfficeText(office.title) === title,
    ),
    row,
    parse,
  );
}

/** The template's title of each statewide office the list may name. */
const STATEWIDE_TITLES: Readonly<Record<string, string>> = {
  governor: 'governor of utah',
  'lieutenant governor': 'lieutenant governor of utah',
  'attorney general': 'utah attorney general',
  'state auditor': 'utah state auditor',
  'state treasurer': 'utah state treasurer',
};

const STATEWIDE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'state-treasurer',
];

/** The contest rules, in the order they are tried. */
export const UT_LTGOV_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`u\.s\. senate${NOTE}`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((office) => office.officeTypeId === 'us-senate'),
        row,
        parse,
      ),
  },
  {
    id: 'us-house',
    test: rx(String.raw`u\.s\. house district (?<number>\d{1,2})${NOTE}`),
    resolve: tigerSeat('us-house', 'cd'),
  },
  {
    id: 'statewide',
    test: rx(
      String.raw`(?:utah )?(?<office>governor|lieutenant governor|attorney general|state auditor|state treasurer)${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const title = STATEWIDE_TITLES[named(m, 'office')];
      return title === undefined ? null : titled(STATEWIDE_TYPES, title, row, parse);
    },
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senate district (?<number>\d{1,3})${NOTE}`),
    resolve: tigerSeat('state-senate', 'sldu'),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state house district (?<number>\d{1,3})${NOTE}`),
    resolve: tigerSeat('state-house', 'sldl'),
  },
  {
    id: 'state-school-board',
    test: rx(String.raw`state school board district (?<number>\d{1,2})${NOTE}`),
    resolve: (m, row, parse) =>
      titled(
        ['state-education-board'],
        `state board of education, district ${String(Number(named(m, 'number')))}`,
        row,
        parse,
      ),
  },
  {
    id: 'supreme-court',
    test: rx(String.raw`justice of the supreme court of utah`),
    resolve: (_m, row, parse) =>
      titled(['state-appellate-judge'], 'justice of the utah supreme court', row, parse),
  },
  {
    id: 'court-of-appeals',
    test: rx(String.raw`judge of the court of appeals of utah`),
    resolve: (_m, row, parse) =>
      titled(['state-appellate-judge'], 'judge of the utah court of appeals', row, parse),
  },
  {
    id: 'district-court',
    test: rx(String.raw`judge of the district court of the ${ORDINAL} judicial district`),
    resolve: (m, row, parse) =>
      titled(
        ['trial-judge'],
        `judge of the district court, ${named(m, 'ordinal')} judicial district`,
        row,
        parse,
      ),
  },
  {
    // The juvenile courts sit in the judicial districts; the list names them `<n> Juvenile Court District`.
    id: 'juvenile-court',
    test: rx(String.raw`judge of the juvenile court of the ${ORDINAL} juvenile court district`),
    resolve: (m, row, parse) =>
      titled(
        ['trial-judge'],
        `judge of the juvenile court, ${named(m, 'ordinal')} judicial district`,
        row,
        parse,
      ),
  },
];

/** The first rule whose test matches the office text, with its match; null when none does. */
function firstMatch(officeText: string): { rule: ContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(officeText);
  for (const rule of UT_LTGOV_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      return { rule, match };
    }
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = firstMatch(row.office_text);
  return found === null ? null : found.rule.resolve(found.match, row, parse);
}

/** The id of the first rule whose test matches the office text; null when none does. */
export function contestRuleOf(officeText: string): string | null {
  return firstMatch(officeText)?.rule.id ?? null;
}

/**
 * The district words of an office text as the list writes them (`District 12`, `Fourth Judicial
 * District`, `Third Juvenile Court District`); null for an office with none.
 */
export function utDistrictText(officeText: string): string | null {
  const written = officeText.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const match =
    /\b(District \d{1,3})\b/iu.exec(written) ??
    /\b((?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth) (?:Judicial|Juvenile Court) District)\b/iu.exec(
      written,
    );
  return match?.[1] ?? null;
}
