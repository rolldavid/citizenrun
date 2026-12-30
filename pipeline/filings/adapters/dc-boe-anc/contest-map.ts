// The District of Columbia's contest map for the ANC list: each row's single member
// district placed on its Advisory Neighborhood Commissioner office, whose title ends with the
// district's id (`Advisory Neighborhood Commissioner, Single Member District 1A01`). The list writes
// a commission that spans two wards with both ward numbers (`3/4G01`, `6/8F05`); the offices write
// one of them as the list does (`6/8F05`) and the other with the first ward alone (`3G01`), as the
// Office of Advisory Neighborhood Commissions numbers it. A rule places a row only when exactly one
// office qualifies, otherwise the hint is null and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import { pickOne } from '../dc-boe-general/contest-map.ts';
import type { ContestRule } from '../wa-sos/contest-map.ts';

const CITY_KEY = 'census:124214';

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

/** The single member district id an office's title ends with, lower-cased; null for any other office. */
function smdOf(office: ContestOffice): string | null {
  const m = /, single member district (\S+)$/u.exec(normaliseOfficeText(office.title));
  return m?.[1] ?? null;
}

/** The commissioner offices of the city whose district id is one of `ids`. */
function commissioners(parse: ParseContext, ids: readonly string[]): ContestOffice[] {
  return parse.offices.filter((office) => {
    const smd = smdOf(office);
    return (
      !office.placeholder &&
      office.officeTypeId === 'city-council' &&
      office.jurisdictionKey === CITY_KEY &&
      smd !== null &&
      ids.includes(smd)
    );
  });
}

/** The contest rules, in the order they are tried. */
export const DC_ANC_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'anc-smd',
    test: rx('advisory neighborhood commissioner (?<smd>[1-8][a-z][0-9]{2})'),
    resolve: (m, row, parse) =>
      pickOne(commissioners(parse, [m.groups?.['smd'] ?? '']), row, parse),
  },
  {
    id: 'anc-cross-ward',
    test: rx(
      'advisory neighborhood commissioner (?<first>[1-8])/(?<second>[1-8])(?<rest>[a-z][0-9]{2})',
    ),
    resolve: (m, row, parse) => {
      const first = m.groups?.['first'] ?? '';
      const rest = m.groups?.['rest'] ?? '';
      const written = commissioners(parse, [`${first}/${m.groups?.['second'] ?? ''}${rest}`]);
      return pickOne(
        written.length > 0 ? written : commissioners(parse, [`${first}${rest}`]),
        row,
        parse,
      );
    },
  },
];

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = normaliseOfficeText(row.office_text);
  for (const contestRule of DC_ANC_CONTEST_RULES) {
    const m = contestRule.test.exec(text);
    if (m !== null) {
      return contestRule.resolve(m, row, parse);
    }
  }
  return null;
}
