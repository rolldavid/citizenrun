// Colorado's results contest map (08 section 8.4 rule 4): the contest names of the Secretary of
// State's Clarity detail exports (`co-sos-results`) placed on offices through the state's filing
// contest map. Each rule rewrites one family of Clarity contest names into the Office and District
// cells the candidate lists write, then the filing map places the row; a name no rule rewrites is
// left to the contest inventory (null here).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/co-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** One family of contest names: its test over the normalised name and the cells it becomes. */
export type ResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly cells: (m: RegExpExecArray) => { office: string; district: string | null };
};

function rx(source: string): RegExp {
  return new RegExp(`^${source}$`, 'u');
}

function group(m: RegExpExecArray, name: string): string | null {
  return m.groups?.[name] ?? null;
}

/** `- Congressional District 5` or `- At Large` after a statewide board's name. */
const BOARD_SEAT = String.raw`(?: - (?:congressional district (?<number>\d{1,2})|(?<large>at large)))?`;

export const CO_RESULTS_CONTEST_RULES: readonly ResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx('united states senator'),
    cells: () => ({ office: 'US Senate', district: null }),
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:representative to the \d{2,3}(?:st|nd|rd|th) united states congress|united states representative) - district (?<number>\d{1,2})`,
    ),
    cells: (m) => ({ office: 'US House of Representatives', district: group(m, 'number') }),
  },
  {
    // The ticket is one contest; it is the governor's office.
    id: 'governor',
    test: rx('governor(?:/lieutenant governor)?'),
    cells: () => ({ office: 'Governor', district: null }),
  },
  {
    id: 'statewide',
    test: rx('(?<office>secretary of state|state treasurer|attorney general)'),
    cells: (m) => ({ office: group(m, 'office') ?? '', district: null }),
  },
  {
    id: 'state-board-of-education',
    test: rx(`state board of education member${BOARD_SEAT}`),
    cells: (m) => ({
      office: 'State Board of Education',
      district: group(m, 'large') ?? group(m, 'number'),
    }),
  },
  {
    id: 'university-regent',
    test: rx(`regent of the university of colorado${BOARD_SEAT}`),
    cells: (m) => ({
      office: 'University of Colorado Board of Regents',
      district: group(m, 'large') ?? group(m, 'number'),
    }),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`state senator - district (?<number>\d{1,3})`),
    cells: (m) => ({ office: 'State Senate', district: group(m, 'number') }),
  },
  {
    id: 'state-house',
    test: rx(String.raw`state representative - district (?<number>\d{1,3})`),
    cells: (m) => ({ office: 'State House of Representatives', district: group(m, 'number') }),
  },
  {
    id: 'rtd-director',
    test: rx(String.raw`regional transportation district director - district (?<letter>[a-z])`),
    cells: (m) => ({ office: 'RTD Board of Directors', district: group(m, 'letter') }),
  },
];

/** The first rule whose test matches the contest name, with its match; null when none does. */
export function coResultsRuleOf(
  contestName: string,
): { rule: ResultsContestRule; match: RegExpExecArray } | null {
  const text = normaliseOfficeText(contestName);
  for (const rule of CO_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

const CO_COUNTY_ROLES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly suffix: string }>
> = {
  'clerk and recorder': { officeTypeId: 'county-clerk', suffix: 'clerk and recorder' },
  treasurer: { officeTypeId: 'county-treasurer', suffix: 'treasurer' },
  assessor: { officeTypeId: 'county-assessor', suffix: 'assessor' },
  sheriff: { officeTypeId: 'sheriff', suffix: 'sheriff' },
  coroner: { officeTypeId: 'county-row-other', suffix: 'coroner' },
  surveyor: { officeTypeId: 'county-row-other', suffix: 'surveyor' },
};

const CO_COUNTY_ROW =
  /^(?:(?<county>(?!county\b).+?) )?county (?<role>clerk and recorder|treasurer|assessor|sheriff|coroner|surveyor)$/u;

function resolveCoCountyRow(row: AllowedFilingRow, parse: ParseContext): string | null {
  const m = CO_COUNTY_ROW.exec(normaliseOfficeText(row.office_text));
  if (m === null) return null;
  const role = CO_COUNTY_ROLES[m.groups?.['role'] ?? ''];
  const rawCounty = (m.groups?.['county'] ?? row.jurisdiction_text ?? '')
    .trim()
    .replace(/\s+county$/iu, '');
  if (role === undefined || rawCounty === '') return null;
  const wanted = normaliseOfficeText(`${rawCounty} county`);
  const counties = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && normaliseOfficeText(unit.name) === wanted,
  );
  const [county] = counties;
  if (counties.length !== 1 || county === undefined) return null;
  const expectedTitle = `${normaliseOfficeText(county.name)} ${role.suffix}`;
  const found = parse.offices.filter(
    (office) =>
      !office.placeholder &&
      office.jurisdictionKey === county.key &&
      office.officeTypeId === role.officeTypeId &&
      normaliseOfficeText(office.title) === expectedTitle,
  );
  return found.length === 1 ? (found[0]?.slug ?? null) : null;
}

/** The office slug of a results contest row; null when no rule rewrites its name or the filing map places none. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = coResultsRuleOf(row.office_text);
  if (found === null) return resolveCoCountyRow(row, parse);
  const cells = found.rule.cells(found.match);
  if (cells.office === '') return null;
  const placed = resolveFilingOffice(
    { ...row, office_text: cells.office, district_text: cells.district },
    parse,
  );
  if (placed !== null || found.rule.id !== 'us-senate') return placed;
  return senateSeatOfYear(row, parse);
}
