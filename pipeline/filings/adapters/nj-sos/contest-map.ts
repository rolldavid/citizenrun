// New Jersey's contest map: the official lists' office headings placed on the
// state's offices. Each rule reads `normaliseOfficeText` of the row's office text, which the parser
// builds from the list's heading (`Candidates for US Senate`, `Candidates for House of
// Representatives`) and, for a districted office, the district number of the district heading
// (`First Congressional District: ...`): `US Senate`, `House of Representatives District 1`. A rule
// places a row only when exactly one office qualifies (an office with an election on the row's date
// wins a tie of several); otherwise the hint is null and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import type { ContestRule } from '../wa-sos/contest-map.ts';

const STATE_KEY = 'state:NJ';
const STATE_FIPS = '34';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

/** ` District 5` after the office, as the parser writes it. */
const DISTRICT = String.raw`,? district (?<n>\d{1,2})`;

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

/** A seat of a state-wide body by its TIGER district: `tiger:<layer>:34` and the number padded to `width` digits. */
function numberedSeat(officeTypeId: string, layer: 'cd' | 'sldu' | 'sldl', width: number) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = m.groups?.['n'] ?? '';
    if (number === '') {
      return null;
    }
    const districtKey = `tiger:${layer}:${STATE_FIPS}${String(Number(number)).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) => office.officeTypeId === officeTypeId && office.districtKey === districtKey,
      ),
      row,
      parse,
    );
  };
}

/** A statewide office of the state by its office type and, where a type holds several, its title. */
function statewide(officeTypeId: string, title?: RegExp) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          (title === undefined || title.test(normaliseOfficeText(office.title))),
      ),
      row,
      parse,
    );
}

/** The contest rules, in the order they are tried. */
export const NJ_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`(?:us|u\.s\.|united states) senate`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((office) => office.officeTypeId === 'us-senate'),
        row,
        parse,
      ),
  },
  {
    id: 'us-house',
    test: rx(String.raw`(?:(?:us|u\.s\.|united states) )?house of representatives${DISTRICT}`),
    resolve: numberedSeat('us-house', 'cd', 2),
  },
  {
    id: 'state-senate',
    test: rx(`(?:state |new jersey )?senate${DISTRICT}`),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx(`(?:general )?assembly${DISTRICT}`),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
  {
    id: 'lieutenant-governor',
    test: rx('lieutenant governor'),
    resolve: statewide('statewide-executive-other', /^lieutenant governor\b/u),
  },
  { id: 'governor', test: rx('governor'), resolve: statewide('governor') },
];

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = normaliseOfficeText(row.office_text);
  for (const contestRule of NJ_CONTEST_RULES) {
    const m = contestRule.test.exec(text);
    if (m !== null) {
      return contestRule.resolve(m, row, parse);
    }
  }
  return null;
}
