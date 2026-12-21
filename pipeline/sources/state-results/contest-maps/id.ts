// Idaho's results contest map (08 section 8.4 rule 4): the contest names of the Secretary of State's
// canvass workbooks and raw race files (`id-results`) placed on offices through the state's filing
// contest map. Each rule rewrites one family of contest names into the office text the candidate
// list adapter writes (`Office, District <n>, Seat <x>`), then the filing map places the row; a
// primary's ` - <party>` suffix is dropped, the party being the tally's own. A name no rule rewrites
// gets null.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/id-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** One family of contest names: its test over the normalised name and the office text it becomes (null: not placed). */
export type IdResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly officeText: (m: RegExpExecArray, county: string | null) => string | null;
};

/** A primary's party after the office: ` - Republican`. */
const PARTY = '(?: - [a-z ]+)?';

function rx(source: string): RegExp {
  return new RegExp(`^${source}${PARTY}$`, 'u');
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

const STATEWIDE =
  'governor|lieutenant governor|secretary of state|state controller|state treasurer|attorney general|superintendent of public instruction';

export const ID_RESULTS_CONTEST_RULES: readonly IdResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx('(?:united states|us) senator'),
    officeText: () => 'United States Senator',
  },
  {
    id: 'us-house',
    test: rx(String.raw`(?:united states|us) representative,? district (?<number>\d{1,2})`),
    officeText: (m) => `United States Representative, ${district(m)}`,
  },
  {
    id: 'statewide',
    test: rx(`(?<office>${STATEWIDE})`),
    officeText: (m) => group(m, 'office'),
  },
  {
    // `LEGISLATIVE DIST 4 ST SEN` (canvass) or `State Senator District 4` (raw races).
    id: 'state-senate',
    test: rx(
      String.raw`(?:legislative dist (?<number>\d{1,2}) st sen|state senator,? district (?<n2>\d{1,2}))`,
    ),
    officeText: (m) =>
      `State Senator, District ${String(Number(group(m, 'number') || group(m, 'n2')))}`,
  },
  {
    // `LEGISLATIVE DIST 4 ST REP A` (canvass) or `State Representative District 4 Seat A` (raw races).
    id: 'state-house',
    test: rx(
      String.raw`(?:legislative dist (?<number>\d{1,2}) st rep (?<seat>[ab])|state representative,? district (?<n2>\d{1,2}),? seat (?<s2>[ab]))`,
    ),
    officeText: (m) =>
      `State Representative, District ${String(Number(group(m, 'number') || group(m, 'n2')))}, Seat ${(group(m, 'seat') || group(m, 's2')).toUpperCase()}`,
  },
  {
    id: 'supreme-court',
    test: new RegExp(String.raw`^justice of the supreme court(?: - to succeed: .+)?$`, 'u'),
    officeText: () => 'Supreme Court Justice',
  },
  {
    id: 'court-of-appeals',
    test: new RegExp(String.raw`^judge of the court of appeals(?: - to succeed: .+)?$`, 'u'),
    officeText: () => 'Appellate Court Justice',
  },
  {
    // A county office of the raw files: the county is the row's own (`Ada County`).
    id: 'county-office',
    test: rx(
      String.raw`county (?<office>commissioner|assessor|coroner|sheriff|treasurer|prosecuting attorney)(?: district (?<number>\d{1,2}))?`,
    ),
    officeText: (m, county) => {
      if (county === null) return null;
      const seat = group(m, 'number') === '' ? '' : `, Seat ${String(Number(group(m, 'number')))}`;
      return `County ${group(m, 'office')}, ${county}${seat}`;
    },
  },
  {
    id: 'county-clerk',
    test: rx('(?:clerk of the district court|county clerk)'),
    officeText: (_m, county) => (county === null ? null : `County Clerk, ${county}`),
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

/** The office slug of a results contest row; null when no rule rewrites its name or the filing map places none. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = idResultsRuleOf(row.office_text);
  if (found === null) return null;
  const officeText = found.rule.officeText(found.match, countyOf(row.jurisdiction_text));
  if (officeText === null) return null;
  const placed = resolveFilingOffice(
    { ...row, office_text: officeText, district_text: null },
    parse,
  );
  if (placed !== null || found.rule.id !== 'us-senate') return placed;
  return senateSeatOfYear(row, parse);
}
