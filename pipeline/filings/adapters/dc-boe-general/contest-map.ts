// The District of Columbia's contest map for the general list: the list's office
// headings placed on the District's offices. Each rule reads `normaliseOfficeText` of the heading;
// a rule places a row only when exactly one office qualifies (an office with an election on the
// row's date wins a tie of several), otherwise the hint is null and the worker's matcher takes it.
// The ward Council seats are the District's SLDU wards (`tiger:sldu:11001` to `11008`) and the
// Delegate the at-large congressional district (`tiger:cd:1198`), as known bodies writes them. The
// shadow delegation (`United States Senator`, `United States Representative`) has no office in the
// template, so no rule places it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import type { ContestRule } from '../wa-sos/contest-map.ts';

const STATE_KEY = 'state:DC';
const STATE_FIPS = '11';
/** The Delegate's district: the District's at-large congressional district. */
const DELEGATE_DISTRICT = `tiger:cd:${STATE_FIPS}98`;

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
export function pickOne(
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

/** An office of the District's own jurisdiction by its exact title (normalised). */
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

/** An office of the District's own jurisdiction by its office type. */
function statewideType(officeTypeId: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId,
      ),
      row,
      parse,
    );
}

/** The contest rules, in the order they are tried. */
export const DC_GENERAL_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'delegate',
    test: rx('delegate to the house of representatives'),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter(
          (office) =>
            office.officeTypeId === 'us-house' && office.districtKey === DELEGATE_DISTRICT,
        ),
        row,
        parse,
      ),
  },
  { id: 'mayor', test: rx('mayor of the district of columbia'), resolve: statewideType('mayor') },
  {
    id: 'council-chair',
    test: rx('chairman of the council of the district of columbia'),
    resolve: statewide('chairman of the council of the district of columbia'),
  },
  {
    id: 'council-at-large',
    test: rx('at-large member of the council'),
    resolve: statewide('at-large member of the council of the district of columbia'),
  },
  {
    id: 'council-ward',
    test: rx('ward (?<n>[1-8]) member of the council'),
    resolve: (m, row, parse) => {
      const districtKey = `tiger:sldu:${STATE_FIPS}${(m.groups?.['n'] ?? '').padStart(3, '0')}`;
      return pickOne(
        parse.offices.filter(
          (office) => office.officeTypeId === 'state-senate' && office.districtKey === districtKey,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'attorney-general',
    test: rx('attorney general'),
    resolve: statewideType('attorney-general'),
  },
  {
    id: 'sboe-at-large',
    test: rx('at-large member of the state board of education'),
    resolve: statewide('state board of education, at-large member'),
  },
  {
    id: 'sboe-ward',
    test: rx('ward (?<n>[1-8]) member of the state board of education'),
    resolve: (m, row, parse) => {
      const title = `state board of education, ward ${m.groups?.['n'] ?? ''}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'state-education-board' &&
            normaliseOfficeText(office.title) === title,
        ),
        row,
        parse,
      );
    },
  },
];

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = normaliseOfficeText(row.office_text);
  for (const contestRule of DC_GENERAL_CONTEST_RULES) {
    const m = contestRule.test.exec(text);
    if (m !== null) {
      return contestRule.resolve(m, row, parse);
    }
  }
  return null;
}
