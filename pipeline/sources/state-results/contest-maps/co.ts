// Colorado's results contest map (08 section 8.4 rule 4): the contest names of the Secretary of
// State's Clarity detail exports (`co-sos-results`) placed on offices through the state's filing
// contest map. Each rule rewrites one family of Clarity contest names into the Office and District
// cells the candidate lists write, then the filing map places the row; a name no rule rewrites is
// left to the contest inventory (null here).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { resolveOffice as resolveFilingOffice } from '../../../filings/adapters/co-sos/contest-map.ts';
import { ordinal } from '../../../filings/adapters/ks-sos/contest-map.ts';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';

/** Clarity primary contest party tail (` - Democratic Party`, ` - Republican Party`). */
const PARTY_TAIL =
  /\s+-\s+(?:democratic|republican|libertarian|green|american constitution|unity|approval voting)\s+party$/u;

function stripCoParty(text: string): string {
  return normaliseOfficeText(text).replace(PARTY_TAIL, '').trim();
}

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
  /^(?:(?<county>(?!county\b).+?) county |county )?(?<role>clerk and recorder|treasurer|assessor|sheriff|coroner|surveyor)$/u;

function pickOneCo(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const live = offices.filter((o) => !o.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((o) =>
    parse.elections.some((e) => e.officeSlug === o.slug && e.date === row.election_date),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

function resolveCoDistrictAttorney(
  text: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const m =
    /^district attorney(?: - |, )(?<ord>([1-9]\d?)(?:st|nd|rd|th)) judicial district$/u.exec(text);
  if (m?.[2] === undefined) return null;
  const num = Number(m[2]);
  if (num < 1 || num > 23 || m.groups?.['ord'] !== ordinal(num)) return null;
  const expected = `district attorney, ${ordinal(num)} judicial district`;
  return pickOneCo(
    parse.offices.filter(
      (o) =>
        o.officeTypeId === 'district-attorney' &&
        o.seats === 1 &&
        normaliseOfficeText(o.title) === expected,
    ),
    row,
    parse,
  );
}

function resolveCoCountyAndLocal(row: AllowedFilingRow, parse: ParseContext): string | null {
  const text = stripCoParty(row.office_text);

  // District Attorney (23 judicial districts in data/templates/co/counties.yaml).
  const da = resolveCoDistrictAttorney(text, row, parse);
  if (da !== null) return da;

  // Denver Clerk and Recorder (city and county unit).
  if (
    text === 'denver clerk and recorder' ||
    (text === 'clerk and recorder' && normaliseOfficeText(row.jurisdiction_text ?? '') === 'denver')
  ) {
    const found = pickOneCo(
      parse.offices.filter(
        (o) =>
          o.officeTypeId === 'county-clerk' &&
          normaliseOfficeText(o.title) === 'denver clerk and recorder',
      ),
      row,
      parse,
    );
    if (found !== null) return found;
  }

  // County Commissioner (by district for Adams/El Paso or single-seat county board match).
  const comm =
    /^(?:(?<county>(?!county\b).+?) )?(?:county )?(?:commissioner|board of county commissioners)(?:(?: - |,? )(?:district|dist\.?) (?<dist>[1-5]))?$/u.exec(
      text,
    );
  if (comm !== null) {
    const rawCounty = (comm.groups?.['county'] ?? row.jurisdiction_text ?? '')
      .trim()
      .replace(/\s+county$/iu, '');
    if (rawCounty !== '') {
      const wanted = normaliseOfficeText(`${rawCounty} county`);
      const counties = parse.jurisdictions.filter(
        (u) => u.kind === 'county' && normaliseOfficeText(u.name) === wanted,
      );
      const [county] = counties;
      if (counties.length === 1 && county !== undefined) {
        const dist = comm.groups?.['dist'];
        if (dist !== undefined) {
          const byDist = parse.offices.filter(
            (o) =>
              o.jurisdictionKey === county.key &&
              o.officeTypeId === 'county-commission' &&
              o.districtKey.endsWith(`:district-${String(Number(dist))}`),
          );
          if (byDist.length > 0) return pickOneCo(byDist, row, parse);
        } else {
          const atLarge = parse.offices.filter(
            (o) =>
              o.jurisdictionKey === county.key &&
              o.officeTypeId === 'county-commission' &&
              !o.districtKey.startsWith('parent_fallback:'),
          );
          if (atLarge.length > 0) return pickOneCo(atLarge, row, parse);
        }
      }
    }
  }

  // County row offices (`Adams County Clerk and Recorder`, `County Sheriff` + jurisdiction `Adams`,
  // or `Sheriff` + jurisdiction `Adams`).
  const m = CO_COUNTY_ROW.exec(text);
  if (m !== null) {
    const role = CO_COUNTY_ROLES[m.groups?.['role'] ?? ''];
    const rawCounty = (m.groups?.['county'] ?? row.jurisdiction_text ?? '')
      .trim()
      .replace(/\s+county$/iu, '');
    if (role !== undefined && rawCounty !== '') {
      const wanted = normaliseOfficeText(`${rawCounty} county`);
      const counties = parse.jurisdictions.filter(
        (unit) => unit.kind === 'county' && normaliseOfficeText(unit.name) === wanted,
      );
      const [county] = counties;
      if (counties.length === 1 && county !== undefined) {
        const expectedTitle = `${normaliseOfficeText(county.name)} ${role.suffix}`;
        const found = pickOneCo(
          parse.offices.filter(
            (office) =>
              office.jurisdictionKey === county.key &&
              office.officeTypeId === role.officeTypeId &&
              normaliseOfficeText(office.title) === expectedTitle,
          ),
          row,
          parse,
        );
        if (found !== null) return found;
      }
    }
  }

  // Municipal offices (`City of <X> Mayor`, `Town of <X> Council Member - District 2`,
  // `City of <X> Council Member - At Large`, `Town of <X> Board of Trustees`).
  const muni =
    /^(?:city|town) of (?<place>[a-z][a-z .'-]+?) (?<role>mayor|council ?member|city council|town council|board of trustees|trustee|clerk|treasurer|auditor)(?:(?: - |,? )(?:district (?<dist>\d{1,2})|(?<atlarge>at[- ]large)))?$/u.exec(
      text,
    );
  if (muni?.groups?.['place'] !== undefined && muni.groups['role'] !== undefined) {
    const stripMuni = (v: string) =>
      normaliseOfficeText(v)
        .replace(/^(?:city|town) of /u, '')
        .replace(/\s+(?:city|town)$/u, '')
        .trim();
    const wanted = stripMuni(muni.groups['place']);
    const units = parse.jurisdictions.filter(
      (u) => u.kind === 'city' && stripMuni(u.name) === wanted,
    );
    const [unit] = units;
    if (units.length === 1 && unit !== undefined) {
      const role = muni.groups['role'];
      if (role === 'mayor') {
        return pickOneCo(
          parse.offices.filter((o) => o.jurisdictionKey === unit.key && o.officeTypeId === 'mayor'),
          row,
          parse,
        );
      }
      if (role === 'clerk' || role === 'treasurer' || role === 'auditor') {
        return pickOneCo(
          parse.offices.filter(
            (o) =>
              o.jurisdictionKey === unit.key &&
              o.officeTypeId === 'city-officer' &&
              normaliseOfficeText(o.title).endsWith(` ${role}`),
          ),
          row,
          parse,
        );
      }
      const dist = muni.groups['dist'];
      if (dist !== undefined) {
        return pickOneCo(
          parse.offices.filter(
            (o) =>
              o.jurisdictionKey === unit.key &&
              o.officeTypeId === 'city-council' &&
              o.districtKey.endsWith(`:district-${String(Number(dist))}`),
          ),
          row,
          parse,
        );
      }
      return pickOneCo(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === unit.key &&
            o.officeTypeId === 'city-council' &&
            !o.districtKey.startsWith('parent_fallback:'),
        ),
        row,
        parse,
      );
    }
  }

  // School district Board of Education (`<District> School District ... Director - District <N|A>` / At Large).
  const school =
    /^(?<dist>.+? school district(?: [a-z0-9-]+)?) (?:board of education|director)(?:(?: - |,? )(?:director )?(?:district (?<seat>[1-9]\d?|[a-z])|(?<atlarge>at[- ]large)))?$/u.exec(
      text,
    );
  if (school?.groups?.['dist'] !== undefined) {
    const wanted = normaliseOfficeText(school.groups['dist']);
    const units = parse.jurisdictions.filter(
      (u) => u.kind === 'school_district' && normaliseOfficeText(u.name) === wanted,
    );
    const [unit] = units;
    if (units.length === 1 && unit !== undefined) {
      const seat = school.groups['seat'];
      if (seat !== undefined) {
        const seatKey = /^\d+$/u.test(seat) ? String(Number(seat)) : seat.toLowerCase();
        return pickOneCo(
          parse.offices.filter(
            (o) =>
              o.jurisdictionKey === unit.key &&
              o.officeTypeId === 'school-board' &&
              o.districtKey.endsWith(`:district-${seatKey}`),
          ),
          row,
          parse,
        );
      }
      return pickOneCo(
        parse.offices.filter(
          (o) =>
            o.jurisdictionKey === unit.key &&
            o.officeTypeId === 'school-board' &&
            !o.districtKey.startsWith('parent_fallback:'),
        ),
        row,
        parse,
      );
    }
  }

  return null;
}

/** The office slug of a results contest row; null when no rule rewrites its name or the filing map places none. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = coResultsRuleOf(row.office_text);
  if (found === null) return resolveCoCountyAndLocal(row, parse);
  const cells = found.rule.cells(found.match);
  if (cells.office === '') return null;
  const placed = resolveFilingOffice(
    { ...row, office_text: cells.office, district_text: cells.district },
    parse,
  );
  if (placed !== null || found.rule.id !== 'us-senate') return placed;
  return senateSeatOfYear(row, parse);
}
