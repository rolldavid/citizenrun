// Colorado's results contest map (08 section 8.4 rule 4): the contest names of the Secretary of
// State's Clarity detail exports (`co-sos-results`) placed on offices through the state's filing
// contest map. Each rule rewrites one family of Clarity contest names into the Office and District
// cells the candidate lists write, then the filing map places the row; a name no rule rewrites is
// left to the contest inventory (null here).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { isSubUnitDistrictKey } from '../../../lib/district-keys.ts';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/co-sos/contest-map.ts';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** Trailing party label Clarity appends to primary contests (` - Democratic Party`, ` - REP`). */
const CLARITY_PARTY_SUFFIX =
  /\s*-\s*(?:(?:democratic|republican|libertarian|green|american constitution|unity|approval voting)\s+party|dem|rep|lib|lbr|grn)$/u;

function stripCoParty(contestName: string): string {
  return normaliseOfficeText(contestName).replace(CLARITY_PARTY_SUFFIX, '').trim();
}

/** One family of contest names: its test over the normalised name and the cells it becomes. */
export type ResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly cells: (m: RegExpExecArray) => { office: string; district: string | null };
};

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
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

/** The first rule whose test matches the contest name (with any primary party tail removed), with its match; null when none does. */
export function coResultsRuleOf(
  contestName: string,
): { rule: ResultsContestRule; match: RegExpExecArray } | null {
  const text = stripCoParty(contestName);
  for (const rule of CO_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) return { rule, match };
  }
  return null;
}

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

const CO_COUNTY_ROLES: Readonly<
  Record<string, { readonly officeTypeId: string; readonly suffix: string }>
> = {
  'clerk and recorder': { officeTypeId: 'county-clerk', suffix: 'clerk and recorder' },
  'clerk & recorder': { officeTypeId: 'county-clerk', suffix: 'clerk and recorder' },
  treasurer: { officeTypeId: 'county-treasurer', suffix: 'treasurer' },
  assessor: { officeTypeId: 'county-assessor', suffix: 'assessor' },
  sheriff: { officeTypeId: 'sheriff', suffix: 'sheriff' },
  coroner: { officeTypeId: 'county-row-other', suffix: 'coroner' },
  surveyor: { officeTypeId: 'county-row-other', suffix: 'surveyor' },
};

const CO_COUNTY_ROW =
  /^(?:(?<county>(?!county\b).+?) county |county )?(?<role>clerk (?:and|&) recorder|treasurer|assessor|sheriff|coroner|surveyor)$/u;

const CO_DISTRICT_ATTORNEY =
  /^district attorney(?:\s*-\s*|,?\s+)(?:(?<ord>\d{1,2})(?:st|nd|rd|th) judicial district|judicial district (?<num>\d{1,2}))$/u;

const CO_COUNTY_COMMISSIONER =
  /^(?:(?<county>(?!county\b).+?) )?(?:county )?(?:commissioner|board of county commissioners)(?:(?:\s*-\s*|,?\s+)(?:(?:district|dist\.?) 0*(?<dist>\d{1,2})|(?<atlarge>at[- ]large)))?$/u;

const CO_MUNICIPAL_MAYOR =
  /^(?:mayor(?:\s*-\s*|,?\s+)(?<kindA>city|town) of (?<placeA>.+?)|(?<kindB>city|town) of (?<placeB>.+?),?\s+mayor)$/u;

const CO_MUNICIPAL_OFFICER =
  /^(?<kind>city|town) of (?<place>.+?)\s+(?<role>clerk|treasurer|auditor)$/u;

const CO_MUNICIPAL_COUNCIL =
  /^(?<kind>city|town) of (?<place>.+?)\s+(?:(?<body>council(?: ?member)?|city council(?: ?member)?|town council(?: ?member)?|board of trustees|trustees?))(?:(?:\s*-\s*|,?\s+)(?:(?<unitType>district|ward) 0*(?<num>\d{1,2})|(?<roman>ward (?:i|ii|iii|iv|v|vi))|(?<atlarge>at[- ]large)))?$/u;

function coCountyJurisdiction(
  named: string | undefined,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const rawCounty = (named ?? row.jurisdiction_text ?? '').trim().replace(/\s+county$/iu, '');
  if (rawCounty === '') return null;
  const wanted = normaliseOfficeText(`${rawCounty} county`);
  const counties = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && normaliseOfficeText(unit.name) === wanted,
  );
  return counties.length === 1 ? (counties[0] ?? null) : null;
}

function coCityJurisdiction(
  place: string,
  kind: string,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = normaliseOfficeText(place).replace(/\s+(?:city|town)$/u, '');
  if (clean === '') return null;
  const exact = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' && normaliseOfficeText(unit.name) === `${clean} ${kind}`,
  );
  if (exact.length === 1) return exact[0] ?? null;
  const fallback = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'city' &&
      (normaliseOfficeText(unit.name) === `${clean} city` ||
        normaliseOfficeText(unit.name) === `${clean} town`),
  );
  return fallback.length === 1 ? (fallback[0] ?? null) : null;
}

function resolveCoDistrictAttorney(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const m = CO_DISTRICT_ATTORNEY.exec(text);
  if (m === null) return null;
  const raw = m.groups?.['ord'] ?? m.groups?.['num'] ?? '';
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1 || n > 23) return null;
  const expected = normaliseOfficeText(`District Attorney, ${ordinal(n)} Judicial District`);
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.officeTypeId === 'district-attorney' &&
        normaliseOfficeText(office.title) === expected,
    ),
    row,
    parse,
  );
}

function resolveCoDenverClerk(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  if (
    text !== 'denver clerk and recorder' &&
    text !== 'denver clerk & recorder' &&
    !(
      (text === 'clerk and recorder' || text === 'clerk & recorder') &&
      normaliseOfficeText(row.jurisdiction_text ?? '') === 'denver'
    )
  ) {
    return null;
  }
  return pickOne(
    parse.offices.filter(
      (o) =>
        !o.placeholder &&
        o.officeTypeId === 'county-clerk' &&
        normaliseOfficeText(o.title) === 'denver clerk and recorder',
    ),
    row,
    parse,
  );
}

function resolveCoCountyRow(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const m = CO_COUNTY_ROW.exec(text);
  if (m === null) return null;
  const role = CO_COUNTY_ROLES[m.groups?.['role'] ?? ''];
  const county = coCountyJurisdiction(m.groups?.['county'], row, parse);
  if (role === undefined || county === null) return null;
  const expectedTitle = `${normaliseOfficeText(county.name)} ${role.suffix}`;
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === county.key &&
        office.officeTypeId === role.officeTypeId &&
        normaliseOfficeText(office.title) === expectedTitle,
    ),
    row,
    parse,
  );
}

function resolveCoCountyCommissioner(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const m = CO_COUNTY_COMMISSIONER.exec(text);
  if (m === null) return null;
  const county = coCountyJurisdiction(m.groups?.['county'], row, parse);
  if (county === null) return null;
  const countyName = normaliseOfficeText(county.name);
  const dist = m.groups?.['dist'];
  if (dist !== undefined) {
    const num = String(Number(dist));
    const expected = `${countyName} commissioner, district ${num}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission' &&
          (normaliseOfficeText(office.title) === expected ||
            office.districtKey.endsWith(`:district-${num}`)),
      ),
      row,
      parse,
    );
  }
  const atLarge = m.groups?.['atlarge'] !== undefined;
  const expectedTitles = atLarge
    ? new Set([
        `${countyName} commissioner, at large`,
        `${countyName} board of county commissioners`,
      ])
    : new Set([`${countyName} board of county commissioners`]);
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === county.key &&
        office.officeTypeId === 'county-commission' &&
        expectedTitles.has(normaliseOfficeText(office.title)),
    ),
    row,
    parse,
  );
}

function resolveCoMunicipal(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const mayor = CO_MUNICIPAL_MAYOR.exec(text);
  if (mayor !== null) {
    const place = mayor.groups?.['placeA'] ?? mayor.groups?.['placeB'] ?? '';
    const kind = mayor.groups?.['kindA'] ?? mayor.groups?.['kindB'] ?? '';
    const unit = coCityJurisdiction(place, kind, parse);
    if (unit === null) return null;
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
  }
  const officer = CO_MUNICIPAL_OFFICER.exec(text);
  if (officer !== null) {
    const place = officer.groups?.['place'] ?? '';
    const kind = officer.groups?.['kind'] ?? '';
    const role = officer.groups?.['role'] ?? '';
    const unit = coCityJurisdiction(place, kind, parse);
    if (unit === null || role === '') return null;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-officer' &&
          normaliseOfficeText(office.title).endsWith(` ${role}`),
      ),
      row,
      parse,
    );
  }
  const council = CO_MUNICIPAL_COUNCIL.exec(text);
  if (council === null) return null;
  const place = council.groups?.['place'] ?? '';
  const kind = council.groups?.['kind'] ?? '';
  const body = council.groups?.['body'] ?? '';
  const unit = coCityJurisdiction(place, kind, parse);
  if (unit === null) return null;
  const unitName = normaliseOfficeText(unit.name);
  const unitType = council.groups?.['unitType'];
  const num = council.groups?.['num'];
  const roman = council.groups?.['roman'];
  const atLarge = council.groups?.['atlarge'] !== undefined;
  if (unitType !== undefined && num !== undefined) {
    const label = `${unitType} ${String(Number(num))}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-council' &&
          normaliseOfficeText(office.title).endsWith(`, ${label}`),
      ),
      row,
      parse,
    );
  }
  if (roman !== undefined) {
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-council' &&
          normaliseOfficeText(office.title).endsWith(`, ${roman}`),
      ),
      row,
      parse,
    );
  }
  if (atLarge) {
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === unit.key &&
          office.officeTypeId === 'city-council' &&
          normaliseOfficeText(office.title) === `${unitName} council, at large`,
      ),
      row,
      parse,
    );
  }
  const expected = body.includes('trustee')
    ? `${unitName} board of trustees`
    : `${unitName} council`;
  return pickOne(
    parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === unit.key &&
        office.officeTypeId === 'city-council' &&
        normaliseOfficeText(office.title) === expected,
    ),
    row,
    parse,
  );
}

function resolveCoSchoolBoard(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const school =
    /^(?<dist>.+? school district(?: [a-z0-9-]+)?) (?:board of education|director)(?:(?: - |,? )(?:director )?(?:district (?<seat>[1-9]\d?|[a-z])|(?<atlarge>at[- ]large)))?$/u.exec(
      text,
    );
  if (school?.groups?.['dist'] === undefined) return null;
  const wanted = normaliseOfficeText(school.groups['dist']);
  const units = parse.jurisdictions.filter(
    (u) => u.kind === 'school_district' && normaliseOfficeText(u.name) === wanted,
  );
  const [unit] = units;
  if (units.length !== 1 || unit === undefined) return null;
  const seat = school.groups['seat'];
  if (seat !== undefined) {
    const seatKey = /^\d+$/u.test(seat) ? String(Number(seat)) : seat.toLowerCase();
    return pickOne(
      parse.offices.filter(
        (o) =>
          !o.placeholder &&
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'school-board' &&
          o.districtKey.endsWith(`:district-${seatKey}`),
      ),
      row,
      parse,
    );
  }
  return pickOne(
    parse.offices.filter(
      (o) =>
        !o.placeholder &&
        o.jurisdictionKey === unit.key &&
        o.officeTypeId === 'school-board' &&
        !isSubUnitDistrictKey(o.districtKey),
    ),
    row,
    parse,
  );
}

/** The office slug of a results contest row; null when no rule rewrites its name or the filing map places none. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = stripCoParty(row.office_text);
  const found = coResultsRuleOf(text);
  if (found === null) {
    return (
      resolveCoDistrictAttorney(text, row, parse) ??
      resolveCoDenverClerk(text, row, parse) ??
      resolveCoCountyRow(text, row, parse) ??
      resolveCoCountyCommissioner(text, row, parse) ??
      resolveCoMunicipal(text, row, parse) ??
      resolveCoSchoolBoard(text, row, parse)
    );
  }
  const cells = found.rule.cells(found.match);
  if (cells.office === '') return null;
  const placed = resolveFilingOffice(
    { ...row, office_text: cells.office, district_text: cells.district },
    parse,
  );
  if (placed !== null || found.rule.id !== 'us-senate') return placed;
  return senateSeatOfYear(row, parse);
}
