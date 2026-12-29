// Oklahoma's contest map for the Candidate List Book: the book's office headings placed on the
// state's offices. Each rule reads `normaliseOfficeText` of the row's office text, which the parser
// builds from the page's office title and, for a districted office, the district heading without
// its county list (`UNITED STATES REPRESENTATIVE DISTRICT 01`, `DISTRICT JUDGE DISTRICT 7, OFFICE
// 5`, `ASSOCIATE DISTRICT JUDGE ADAIR COUNTY`). A rule places a row only when exactly one office
// qualifies (an office with an election on the row's date wins a tie of several); otherwise the
// hint is null and the worker's matcher takes it. Congressional and legislative seats are the
// state's TIGER districts (`tiger:cd:40` and two digits, `tiger:sldu:40` and `tiger:sldl:40` and
// three), as known bodies writes them; district judges and district attorneys are found by their
// template titles, the associate district judges by their county.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import type { ContestRule } from '../wa-sos/contest-map.ts';

const STATE_KEY = 'state:OK';
const STATE_FIPS = '40';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

/** The district heading's number after the office title, as the parser writes it; an unexpired term's note is allowed. */
const DISTRICT = String.raw` district (?<n>\d{1,3})(?: \(unexpired\))?`;

/** Letters only, lower-cased: `LeFLORE` and `Le Flore` compare equal. */
function letters(text: string): string {
  return text.toLowerCase().replace(/[^a-z]/gu, '');
}

/**
 * The one qualifying office's slug: alone, or the only one with an election on the row's date, or,
 * when none has one on that date, the only one with an election in the row's year (a United States
 * Senate seat whose primary the context does not hold, only the general that follows it); else null.
 */
export function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const [only] = offices;
  if (offices.length === 1 && only !== undefined) {
    return only.slug;
  }
  const withElection = (match: (date: string) => boolean): readonly ContestOffice[] =>
    offices.filter((office) =>
      parse.elections.some(
        (election) => election.officeSlug === office.slug && match(election.date),
      ),
    );
  const dated = withElection((date) => date === row.election_date);
  const year = row.election_date.slice(0, 4);
  const candidates = dated.length > 0 ? dated : withElection((date) => date.startsWith(year));
  const [first] = candidates;
  return candidates.length === 1 && first !== undefined ? first.slug : null;
}

/** A seat of a state-wide body by its TIGER district: `tiger:<layer>:40` and the number padded to `width` digits. */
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

/** An office of the type whose normalised title is exactly `title`, in any jurisdiction. */
function byTitle(officeTypeId: string, title: string, row: AllowedFilingRow, parse: ParseContext) {
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.officeTypeId === officeTypeId &&
        normaliseOfficeText(office.title) === title,
    ),
    row,
    parse,
  );
}

/** The contest rules, in the order they are tried. */
export const OK_SBE_CONTEST_RULES: readonly ContestRule[] = [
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
  { id: 'governor', test: rx('governor'), resolve: statewide('governor') },
  {
    id: 'lieutenant-governor',
    test: rx('lieutenant governor'),
    resolve: statewide('statewide-executive-other', /^lieutenant governor\b/u),
  },
  {
    id: 'state-auditor',
    test: rx('state auditor and inspector'),
    resolve: statewide('statewide-executive-other', /^state auditor and inspector\b/u),
  },
  {
    id: 'attorney-general',
    test: rx('attorney general'),
    resolve: statewide('attorney-general'),
  },
  { id: 'state-treasurer', test: rx('state treasurer'), resolve: statewide('state-treasurer') },
  {
    id: 'superintendent',
    test: rx('superintendent of public instruction'),
    resolve: statewide('state-education-board', /\bsuperintendent of public instruction$/u),
  },
  {
    id: 'labor-commissioner',
    test: rx('commissioner of labor'),
    resolve: statewide('labor-commissioner'),
  },
  {
    id: 'insurance-commissioner',
    test: rx('insurance commissioner'),
    resolve: statewide('insurance-commissioner'),
  },
  {
    id: 'corporation-commissioner',
    test: rx('corporation commissioner'),
    resolve: statewide('utility-commission'),
  },
  {
    id: 'associate-district-judge',
    test: rx('associate district judge (?<county>.+) county'),
    resolve: (m, row, parse) => {
      const county = letters(m.groups?.['county'] ?? '');
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            letters(office.title) === `${county}countyassociatedistrictjudge`,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'district-judge',
    test: rx('district judge district (?<d>\\d{1,2}), office (?<o>\\d{1,2})'),
    resolve: (m, row, parse) =>
      byTitle(
        'trial-judge',
        `district judge, district ${String(Number(m.groups?.['d'] ?? ''))}, office ${String(Number(m.groups?.['o'] ?? ''))}`,
        row,
        parse,
      ),
  },
  {
    id: 'district-attorney',
    test: rx('district attorney district (?<n>\\d{1,2})'),
    resolve: (m, row, parse) =>
      byTitle(
        'district-attorney',
        `district attorney, district ${String(Number(m.groups?.['n'] ?? ''))}`,
        row,
        parse,
      ),
  },
  {
    id: 'state-senate',
    test: rx(`state senator${DISTRICT}`),
    resolve: numberedSeat('state-senate', 'sldu', 3),
  },
  {
    id: 'state-house',
    test: rx(`state representative${DISTRICT}`),
    resolve: numberedSeat('state-house', 'sldl', 3),
  },
];

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = normaliseOfficeText(row.office_text);
  for (const contestRule of OK_SBE_CONTEST_RULES) {
    const m = contestRule.test.exec(text);
    if (m !== null) {
      return contestRule.resolve(m, row, parse);
    }
  }
  return null;
}
