// Arkansas's results contest map (08 section 8.4): the contest names of the Secretary of State's
// precinct results workbook (`ar-results`) placed on the state's offices. Arkansas has no filing
// contest map, so each rule here reads the normalised contest name and places the row on the one
// office that qualifies (an office with an election on the row's date wins a tie of several):
// congressional and legislative seats by their TIGER district keys, statewide offices by the
// template's titles, and county offices by `<county> County <office>` in the county the row names.
// A name no rule places, or that no single office fits, gets null.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';

export type ArContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** Arkansas's state FIPS code, the prefix of its TIGER district codes. */
export const AR_FIPS = '05';
const STATE_KEY = 'state:AR';

function rx(source: string): RegExp {
  return new RegExp(`^${source}$`, 'u');
}

function group(m: RegExpExecArray, name: string): string {
  return m.groups?.[name] ?? '';
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const live = offices.filter((office) => !office.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** A seat of a numbered body by its TIGER district: `tiger:<layer>:05` and the number padded to `width` digits. */
function numberedSeat(officeTypeId: string, layer: 'cd' | 'sldu' | 'sldl', width: number) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = Number(group(m, 'number'));
    if (!Number.isInteger(number) || number < 1) return null;
    const key = `tiger:${layer}:${AR_FIPS}${String(number).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter((o) => o.officeTypeId === officeTypeId && o.districtKey === key),
      row,
      parse,
    );
  };
}

/** The template's title of each statewide office, by the contest's words. */
const STATEWIDE_TITLES: Readonly<Record<string, string>> = {
  governor: 'governor of arkansas',
  'lieutenant governor': 'lieutenant governor of arkansas',
  'attorney general': 'attorney general of arkansas',
  'secretary of state': 'secretary of state of arkansas',
  'state treasurer': 'treasurer of state of arkansas',
  'auditor of state': 'auditor of state of arkansas',
  'commissioner of state lands': 'commissioner of state lands of arkansas',
};

/** The words after `<county> County ` in the template's title of each county office, by the contest's words. */
const COUNTY_TITLES: Readonly<Record<string, string>> = {
  'county judge': 'judge',
  sheriff: 'sheriff',
  'circuit clerk': 'circuit clerk',
  'county clerk': 'clerk',
  assessor: 'assessor',
  coroner: 'coroner',
  treasurer: 'treasurer',
  'county treasurer': 'treasurer',
  surveyor: 'surveyor',
};

/** The county a row names, as the workbook writes it (`PULASKI`, `St. Francis`), normalised; null when none. */
function countyOf(row: AllowedFilingRow): string | null {
  const text = normaliseOfficeText(row.jurisdiction_text ?? '').replace(/\s+county$/u, '');
  return text === '' ? null : text;
}

export const AR_CONTEST_RULES: readonly ArContestRule[] = [
  {
    // Two classes: the class with an election on the row's date is the seat.
    id: 'us-senate',
    test: rx(String.raw`(?:u\.s\. senate|u\.s\. senator|united states senator)`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((o) => o.officeTypeId === 'us-senate'),
        row,
        parse,
      ),
  },
  {
    id: 'us-house',
    test: rx(String.raw`(?:u\.s\. congress|u\.s\. representative) district (?<number>\d{1,2})`),
    resolve: numberedSeat('us-house', 'cd', 2),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senat(?:e|or) district (?<number>\d{1,3})`),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state representative district (?<number>\d{1,3})`),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
  {
    id: 'statewide',
    test: rx(`(?<office>${Object.keys(STATEWIDE_TITLES).join('|')})`),
    resolve: (m, row, parse) => {
      const title = STATEWIDE_TITLES[group(m, 'office')];
      return title === undefined
        ? null
        : pickOne(
            parse.offices.filter(
              (o) => o.jurisdictionKey === STATE_KEY && normaliseOfficeText(o.title) === title,
            ),
            row,
            parse,
          );
    },
  },
  {
    // `Circuit Clerk` in the county the row names, or `Ouachita County Circuit Clerk`.
    id: 'county-office',
    test: rx(
      `(?:(?<county>[a-z][a-z .'-]*?) county )?(?<office>${Object.keys(COUNTY_TITLES).join('|')})`,
    ),
    resolve: (m, row, parse) => {
      const county = group(m, 'county') || countyOf(row);
      const words = COUNTY_TITLES[group(m, 'office')];
      if (county === null || words === undefined) return null;
      const title = `${county} county ${words}`;
      return pickOne(
        parse.offices.filter((o) => normaliseOfficeText(o.title) === title),
        row,
        parse,
      );
    },
  },
  {
    // The quorum court: one office per justice of the peace district, titled `<county> County
    // Justice of the Peace, District <n>`.
    id: 'justice-of-the-peace',
    test: rx(
      String.raw`justice of (?:the )?peace district (?<number>\d{1,2})(?: district \d{1,2})?`,
    ),
    resolve: (m, row, parse) => {
      const county = countyOf(row);
      if (county === null) return null;
      const title = `${county} county justice of the peace, district ${String(Number(group(m, 'number')))}`;
      return pickOne(
        parse.offices.filter((o) => normaliseOfficeText(o.title) === title),
        row,
        parse,
      );
    },
  },
];

/** The first rule whose test matches the contest name, with its match; null when none does. */
export function arContestRuleOf(
  contestName: string,
): { rule: ArContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(contestName);
  for (const rule of AR_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = arContestRuleOf(row.office_text);
  return found === null ? null : found.rule.resolve(found.match, row, parse);
}
