// California's contest map (08 section 8.4): the certified list's office headings placed on the
// state's offices. Each rule reads `normaliseOfficeText` of the heading (office text and district);
// a rule places a row only when exactly one office qualifies (an office with an election on the
// row's date wins a tie of several), otherwise the hint is null and the worker's matcher takes it.
// The headings are the saved lists' own: `United States Representative District 1`, `State Senate
// District 2`, `State Assembly Member District 3`, `Board of Equalization Member District 4` and
// the statewide offices by name.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import type { ContestRule } from '../wa-sos/contest-map.ts';

const STATE_KEY = 'state:CA';
const STATE_FIPS = '06';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

/** `District 5` after the office, as the headings write it. */
const DISTRICT = String.raw`,? district (?<n>\d{1,3})`;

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

/** A seat of a state-wide body by its TIGER district: `tiger:<layer>:06` and the number padded to `width` digits. */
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

/** A statewide office of the state by its exact title (normalised). */
function statewide(title: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
}

/** The contest rules, in the order they are tried. */
export const CA_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'us-senate',
    test: rx('united states senator'),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((office) => office.officeTypeId === 'us-senate'),
        row,
        parse,
      ),
  },
  {
    id: 'us-house',
    test: rx(`united states representative${DISTRICT}`),
    resolve: numberedSeat('us-house', 'cd', 2),
  },
  {
    id: 'state-senate',
    test: rx(`state senate${DISTRICT}`),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx(`state assembly member${DISTRICT}`),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
  {
    id: 'board-of-equalization',
    test: rx(`board of equalization member${DISTRICT}`),
    resolve: (m, row, parse) =>
      statewide(`member, state board of equalization, district ${String(Number(m.groups?.['n']))}`)(
        m,
        row,
        parse,
      ),
  },
  { id: 'governor', test: rx('governor'), resolve: statewide('governor') },
  {
    id: 'lieutenant-governor',
    test: rx('lieutenant governor'),
    resolve: statewide('lieutenant governor'),
  },
  {
    id: 'secretary-of-state',
    test: rx('secretary of state'),
    resolve: statewide('secretary of state'),
  },
  { id: 'controller', test: rx('controller'), resolve: statewide('controller') },
  { id: 'treasurer', test: rx('treasurer'), resolve: statewide('treasurer') },
  {
    id: 'attorney-general',
    test: rx('attorney general'),
    resolve: statewide('attorney general'),
  },
  {
    id: 'insurance-commissioner',
    test: rx('insurance commissioner'),
    resolve: statewide('insurance commissioner'),
  },
  {
    id: 'superintendent-of-public-instruction',
    test: rx('superintendent of public instruction'),
    resolve: statewide('superintendent of public instruction'),
  },
];

/** The text the rules read: the office text, which holds the heading's district. */
function ruleText(row: AllowedFilingRow): string {
  return normaliseOfficeText(row.office_text);
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = ruleText(row);
  for (const contestRule of CA_CONTEST_RULES) {
    const m = contestRule.test.exec(text);
    if (m !== null) {
      return contestRule.resolve(m, row, parse);
    }
  }
  return null;
}
